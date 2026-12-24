import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { User } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { randomUUID } from 'crypto';
import {
  AuthUserProfile,
  ErrorCode,
  GuestJwtPayload,
  GuestSessionResponse,
  JwtPayload,
  JwtRefreshPayload,
  StaffAuthResponse,
  TableStatus,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { parseDurationMs } from '../../common/utils/parse-duration';
import { AuthConfig } from '../../config/config.type';
import { PrismaService } from '../../prisma/prisma.service';
import {
  AuditActorType,
  AuditCategory,
  AuditOutcome,
  AuditSeverity,
} from '@snapdine/types';
import { staffRoleLabel } from '../audit/audit-context';
import { AuditService } from '../audit/audit.service';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { StorageService } from '../storage/storage.service';
import { QrService } from '../tables/qr.service';
import { TableStatusService } from '../tables/table-status.service';
import {
  BCRYPT_COST_FACTOR,
  toUserProfile,
  UsersService,
} from '../users/users.service';
import { RegisterDto } from './dto/register.dto';

const REFRESH_TOKEN_BCRYPT_COST_FACTOR = 10;

const invalidCredentials = () =>
  AppException.unauthorized(
    ErrorCode.AUTH_INVALID_CREDENTIALS,
    'Incorrect email or password.',
  );

const sessionRevoked = () =>
  AppException.unauthorized(
    ErrorCode.AUTH_SESSION_REVOKED,
    'Your session has ended. Please sign in again.',
  );

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  // Compared against when the email doesn't exist, so a login for an
  // unknown email costs the same bcrypt time as a wrong password — response
  // timing can't be used to discover which emails have accounts.
  private readonly dummyPasswordHash = bcrypt.hash(
    randomUUID(),
    BCRYPT_COST_FACTOR,
  );

  constructor(
    private readonly usersService: UsersService,
    private readonly restaurantsService: RestaurantsService,
    private readonly qrService: QrService,
    private readonly tableStatus: TableStatusService,
    private readonly storage: StorageService,
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private get authConfig(): AuthConfig {
    return this.configService.get<AuthConfig>('auth')!;
  }

  // --- Staff ---------------------------------------------------------------

  // Self-serve onboarding: the restaurant and its owner account are created
  // in one transaction, so there is never a restaurant without an owner (or
  // an owner pointing at nothing). The registering account is the owner —
  // the one-owner partial unique index backs this up at the DB level.
  async register(dto: RegisterDto): Promise<StaffAuthResponse> {
    const passwordHash = await this.usersService.hashPassword(
      dto.owner.password,
    );

    const owner = await this.prisma.$transaction(async (tx) => {
      const restaurant = await this.restaurantsService.create(
        dto.restaurant,
        tx,
      );
      return this.usersService.createUser(
        {
          restaurantId: restaurant.id,
          role: UserRole.RESTAURANT_ADMIN,
          isOwner: true,
          email: dto.owner.email,
          passwordHash,
          firstName: dto.owner.firstName,
          lastName: dto.owner.lastName,
        },
        tx,
      );
    });

    return this.issueStaffTokens(owner);
  }

  async login(email: string, password: string): Promise<StaffAuthResponse> {
    const user = await this.usersService.findByEmail(email);
    const passwordMatches = await bcrypt.compare(
      password,
      user?.passwordHash ?? (await this.dummyPasswordHash),
    );
    if (!user || !passwordMatches) {
      // Unknown emails have no restaurant to log into; known accounts get
      // an entry (alert rules count these per account).
      if (user) await this.recordSignIn(user, 'auth.login_failed');
      throw invalidCredentials();
    }
    // Checked only after the password, so a disabled account isn't
    // distinguishable from a wrong password to someone guessing.
    if (!user.isActive) {
      await this.recordSignIn(user, 'auth.login_disabled');
      throw AppException.forbidden(
        ErrorCode.AUTH_ACCOUNT_DISABLED,
        'This account has been disabled. Contact your restaurant admin.',
      );
    }

    const tokens = await this.issueStaffTokens(user);
    // Fail safe: a sign-in that can't be recorded doesn't happen.
    await this.recordSignIn(user, 'auth.login');
    return tokens;
  }

  /** Sign-in outcomes, written before replying (never queued). */
  private async recordSignIn(
    user: User,
    action: 'auth.login' | 'auth.login_failed' | 'auth.login_disabled',
  ): Promise<void> {
    if (!user.restaurantId) return; // SnapDine staff: platform logs only
    const self = {
      type: AuditActorType.USER,
      id: user.id,
      role: staffRoleLabel(user.role, user.isOwner),
    };
    await this.audit.record(
      {
        category: AuditCategory.AUTH,
        action,
        restaurantId: user.restaurantId,
        // A failed attempt is by whoever typed the password, not the owner of
        // the account: no actor id, the account is the entity.
        actor:
          action === 'auth.login'
            ? self
            : { type: AuditActorType.USER, id: null, role: null, name: null },
        outcome:
          action === 'auth.login'
            ? AuditOutcome.SUCCESS
            : action === 'auth.login_failed'
              ? AuditOutcome.FAILED
              : AuditOutcome.DENIED,
        severity:
          action === 'auth.login' ? AuditSeverity.INFO : AuditSeverity.NOTICE,
        entity: {
          type: 'User',
          id: user.id,
          label:
            [user.firstName, user.lastName].filter(Boolean).join(' ') ||
            user.email,
        },
      },
      { critical: true },
    );
  }

  // Rotates the refresh token. Each refresh token is single-use: presenting
  // one whose session was already rotated/revoked means it was copied, so
  // every session for that user is revoked (OAuth 2.0 refresh-token reuse
  // detection). The legitimate user just signs in again.
  async refresh(refreshToken: string): Promise<StaffAuthResponse> {
    let payload: JwtRefreshPayload;
    try {
      payload = this.jwtService.verify<JwtRefreshPayload>(refreshToken, {
        secret: this.authConfig.jwtRefreshSecret,
      });
    } catch {
      throw sessionRevoked();
    }
    if (payload.typ !== 'refresh') {
      throw sessionRevoked();
    }

    const session = await this.prisma.session.findUnique({
      where: { id: payload.sessionId },
    });
    if (!session || session.userId !== payload.sub) {
      throw sessionRevoked();
    }
    if (session.revokedAt) {
      await this.revokeAllSessions(payload.sub, 'refresh token reuse');
      await this.recordReuse(payload.sub);
      throw sessionRevoked();
    }
    if (session.expiresAt < new Date()) {
      throw sessionRevoked();
    }
    if (!(await bcrypt.compare(refreshToken, session.hashedRefreshToken))) {
      throw sessionRevoked();
    }

    // Atomic claim: only one concurrent refresh with this token can flip
    // revokedAt from null. The loser is treated as reuse.
    const claimed = await this.prisma.session.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count === 0) {
      await this.revokeAllSessions(payload.sub, 'concurrent refresh reuse');
      await this.recordReuse(payload.sub);
      throw sessionRevoked();
    }

    const user = await this.usersService.findById(payload.sub);
    if (!user || !user.isActive) {
      throw AppException.forbidden(
        ErrorCode.AUTH_ACCOUNT_DISABLED,
        'This account has been disabled. Contact your restaurant admin.',
      );
    }

    return this.issueStaffTokens(user);
  }

  // Revokes the refresh session the caller's access token belongs to. The
  // access token itself stays valid until its short expiry (stateless).
  async logout(user: JwtPayload): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: user.sessionId, userId: user.sub, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (user.restaurantId) {
      await this.audit.record({
        category: AuditCategory.AUTH,
        action: 'auth.logout',
        restaurantId: user.restaurantId,
      });
    }
  }

  /** A copied refresh token was replayed: every session was just revoked. */
  private async recordReuse(userId: string): Promise<void> {
    const user = await this.usersService.findById(userId);
    if (!user?.restaurantId) return;
    await this.audit.record(
      {
        category: AuditCategory.SECURITY,
        action: 'security.session_reuse',
        restaurantId: user.restaurantId,
        severity: AuditSeverity.CRITICAL,
        outcome: AuditOutcome.DENIED,
        actor: { type: AuditActorType.USER, id: null, role: null, name: null },
        entity: {
          type: 'User',
          id: user.id,
          label:
            [user.firstName, user.lastName].filter(Boolean).join(' ') ||
            user.email,
        },
      },
      { critical: true },
    );
  }

  async getProfile(userId: string): Promise<AuthUserProfile> {
    const user = await this.usersService.findById(userId);
    if (!user || !user.isActive) {
      throw sessionRevoked();
    }
    return toUserProfile(user);
  }

  // Starts a staff session (access + rotating refresh token). Public so
  // other flows that create an account (accepting an invite) sign in the
  // same way login does.
  async issueStaffTokens(user: User): Promise<StaffAuthResponse> {
    const sessionId = randomUUID();

    const refreshPayload: JwtRefreshPayload = {
      typ: 'refresh',
      sub: user.id,
      sessionId,
    };
    const refreshToken = this.jwtService.sign(refreshPayload, {
      secret: this.authConfig.jwtRefreshSecret,
      expiresIn: this.authConfig.jwtRefreshExpiresIn,
    });
    await this.prisma.session.create({
      data: {
        id: sessionId,
        userId: user.id,
        hashedRefreshToken: await bcrypt.hash(
          refreshToken,
          REFRESH_TOKEN_BCRYPT_COST_FACTOR,
        ),
        expiresAt: new Date(
          Date.now() + parseDurationMs(this.authConfig.jwtRefreshExpiresIn),
        ),
      },
    });

    const accessPayload: JwtPayload = {
      typ: 'staff',
      sub: user.id,
      role: user.role as unknown as UserRole,
      restaurantId: user.restaurantId,
      isOwner: user.isOwner,
      sessionId,
    };
    const accessToken = this.jwtService.sign(accessPayload, {
      secret: this.authConfig.jwtSecret,
      expiresIn: this.authConfig.jwtAccessExpiresIn,
    });

    return {
      accessToken,
      refreshToken,
      accessTokenExpiresAt: new Date(
        Date.now() + parseDurationMs(this.authConfig.jwtAccessExpiresIn),
      ).toISOString(),
      user: toUserProfile(user),
    };
  }

  private async revokeAllSessions(userId: string, reason: string) {
    const { count } = await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.logger.warn(
      { userId, reason, revoked: count },
      'Revoked all sessions',
    );
  }

  // --- Guests ----------------------------------------------------------------

  // Exchanges a scanned table QR for a stateless guest session JWT. The QR
  // is fully validated first (signature, expiry, still the table's current
  // code, restaurant active). Scanning an AVAILABLE table seats it through
  // the state machine (→ OCCUPIED) so staff see the table fill up live;
  // further scans while seated join the same party (same seatingId).
  async issueGuestSession(qrToken: string): Promise<GuestSessionResponse> {
    const { table, restaurant } = await this.qrService.resolveScan(qrToken);
    const seatingId = await this.seatGuest(table.id, restaurant.id);

    const guestPayload: GuestJwtPayload = {
      typ: 'guest',
      restaurantId: restaurant.id,
      tableId: table.id,
      sessionId: randomUUID(),
      seatingId,
    };
    const accessToken = this.jwtService.sign(guestPayload, {
      secret: this.authConfig.guestJwtSecret,
      expiresIn: this.authConfig.guestJwtExpiresIn,
    });

    return {
      accessToken,
      expiresAt: new Date(
        Date.now() + parseDurationMs(this.authConfig.guestJwtExpiresIn),
      ).toISOString(),
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        slug: restaurant.slug,
        logoUrl: this.storage.publicUrl(restaurant.logoKey),
      },
      table: { id: table.id, label: table.label },
    };
  }

  // Returns the seatingId of the party at the table, seating a new party
  // if the table is free. Re-reads the table rather than trusting the scan
  // snapshot, since another guest may have seated it a moment ago.
  private async seatGuest(tableId: string, restaurantId: string) {
    const table = await this.prisma.restaurantTable.findUniqueOrThrow({
      where: { id: tableId },
    });

    if (table.status === TableStatus.CLEANING) {
      throw AppException.conflict(
        ErrorCode.TABLE_NOT_READY,
        'Your table is being prepared — a member of staff will be right with you.',
      );
    }

    if (table.status === TableStatus.AVAILABLE) {
      try {
        const result = await this.tableStatus.transitionAndEmit({
          restaurantId,
          tableId,
          to: TableStatus.OCCUPIED,
          expectedFrom: TableStatus.AVAILABLE,
          actor: { type: 'GUEST' },
        });
        return result.table.seatingId!;
      } catch (error) {
        // Another guest at the same table seated it first: join their party.
        if (
          !(error instanceof AppException) ||
          error.code !== ErrorCode.TABLE_STATUS_CONFLICT
        ) {
          throw error;
        }
        return this.seatGuest(tableId, restaurantId);
      }
    }

    if (table.seatingId) return table.seatingId;

    // Seated before seatings existed (pre-Module 2 data): start one. The
    // conditional update makes concurrent scans agree on a single id.
    await this.prisma.restaurantTable.updateMany({
      where: { id: tableId, seatingId: null },
      data: { seatingId: randomUUID() },
    });
    const { seatingId } = await this.prisma.restaurantTable.findUniqueOrThrow({
      where: { id: tableId },
      select: { seatingId: true },
    });
    return seatingId!;
  }
}
