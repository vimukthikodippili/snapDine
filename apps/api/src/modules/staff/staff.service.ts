import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, StaffInvite, User } from '@prisma/client';
import { createHash, randomBytes } from 'crypto';
import {
  ErrorCode,
  InviteCreatedResponse,
  InvitePreview,
  JwtPayload,
  PendingInvite,
  StaffAuthResponse,
  StaffMember,
  StaffOverview,
  UserRole,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { AppConfig } from '../../config/config.type';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditActorType, AuditCategory, AuditSeverity } from '@snapdine/types';
import { staffRoleLabel } from '../audit/audit-context';
import { AuditService } from '../audit/audit.service';
import { AuthService } from '../auth/auth.service';
import { MailService } from '../mail/mail.service';
import { staffInviteEmail } from '../mail/templates';
import { PlanLimitsService } from '../billing/access/plan-limits.service';
import { StorageService } from '../storage/storage.service';
import { displayName } from '../tables/table-status.service';
import { UsersService } from '../users/users.service';
import {
  AcceptInviteDto,
  UpdateAdminDto,
  UpdateStaffDto,
} from './dto/staff.dto';

const INVITE_TTL_MS = 72 * 60 * 60 * 1000;

// Only the hash is stored; the raw token exists in the email link alone.
const hashToken = (token: string) =>
  createHash('sha256').update(token).digest('hex');

const memberSelect = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  role: true,
  isOwner: true,
  isActive: true,
  createdAt: true,
  _count: { select: { assignedTables: true } },
  shifts: {
    where: { endedAt: null },
    select: { startedAt: true },
    take: 1,
  },
} satisfies Prisma.UserSelect;
type MemberRow = Prisma.UserGetPayload<{ select: typeof memberSelect }>;

type InviteRow = StaffInvite & {
  invitedBy: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null;
};

// Team management for one restaurant. Encodes the permission model:
// managers (non-owner admins) run waiters and kitchen staff; only the owner
// invites, demotes, deactivates or removes other admins; nobody can modify
// the owner, and nobody can lock themselves out.
@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly auth: AuthService,
    private readonly mail: MailService,
    private readonly storage: StorageService,
    private readonly config: ConfigService,
    private readonly planLimits: PlanLimitsService,
    private readonly audit: AuditService,
  ) {}

  async overview(restaurantId: string): Promise<StaffOverview> {
    const [members, invites] = await Promise.all([
      this.prisma.user.findMany({
        where: { restaurantId },
        select: memberSelect,
        orderBy: [{ isOwner: 'desc' }, { role: 'asc' }, { createdAt: 'asc' }],
      }),
      this.prisma.staffInvite.findMany({
        where: { restaurantId, acceptedAt: null, revokedAt: null },
        include: {
          invitedBy: {
            select: { firstName: true, lastName: true, email: true },
          },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return { members: members.map(toMember), invites: invites.map(toInvite) };
  }

  // --- Invites -------------------------------------------------------------------

  async invite(
    actor: JwtPayload,
    restaurantId: string,
    input: { email: string; role: UserRole; firstName?: string },
  ): Promise<InviteCreatedResponse> {
    if (await this.users.findByEmail(input.email)) {
      throw AppException.conflict(
        ErrorCode.EMAIL_ALREADY_IN_USE,
        'Someone with this email already has a SnapDine account.',
        [{ field: 'email', message: 'Already has an account' }],
      );
    }
    const pending = await this.prisma.staffInvite.findFirst({
      where: {
        restaurantId,
        email: { equals: input.email, mode: 'insensitive' },
        acceptedAt: null,
        revokedAt: null,
      },
    });
    if (pending) throw this.invitePending(pending.id);

    const token = randomBytes(32).toString('base64url');
    let invite: InviteRow;
    try {
      invite = await this.prisma.$transaction(async (tx) => {
        // Plan limit (Module 9): pending invites count as seats, and the row
        // lock stops two admins taking the last seat at once.
        await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE id = ${restaurantId} FOR UPDATE`;
        await this.planLimits.assertCanAdd(restaurantId, 'staff', tx);
        const created = await tx.staffInvite.create({
          data: {
            restaurantId,
            email: input.email,
            role: input.role,
            firstName: input.firstName || null,
            tokenHash: hashToken(token),
            invitedById: actor.sub,
            expiresAt: new Date(Date.now() + INVITE_TTL_MS),
          },
          include: {
            invitedBy: {
              select: { firstName: true, lastName: true, email: true },
            },
          },
        });
        const asAdmin = input.role === UserRole.RESTAURANT_ADMIN;
        await this.audit.record(
          {
            category: AuditCategory.STAFF,
            action: asAdmin ? 'staff.admin.invited' : 'staff.member.invited',
            restaurantId,
            entity: {
              type: 'StaffInvite',
              id: created.id,
              label: input.firstName || input.email,
            },
            metadata: { email: input.email, role: input.role },
            vars: { detail: roleWord(input.role) },
          },
          { db: tx },
        );
        return created;
      });
    } catch (error) {
      // Two admins inviting the same email at once: the partial unique
      // index lets exactly one through.
      if (isUniqueViolation(error)) throw this.invitePending();
      throw error;
    }
    return this.deliver(restaurantId, invite, token);
  }

  // New link (the old one stops working) and a fresh 72h window.
  async resend(
    actor: JwtPayload,
    restaurantId: string,
    inviteId: string,
    adminScope: boolean,
  ) {
    const invite = await this.findPendingInvite(
      restaurantId,
      inviteId,
      adminScope,
    );
    const token = randomBytes(32).toString('base64url');
    const updated = await this.prisma.staffInvite.update({
      where: { id: invite.id },
      data: {
        tokenHash: hashToken(token),
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        invitedById: actor.sub,
      },
      include: {
        invitedBy: { select: { firstName: true, lastName: true, email: true } },
      },
    });
    return this.deliver(restaurantId, updated, token);
  }

  async revoke(
    restaurantId: string,
    inviteId: string,
    adminScope: boolean,
  ): Promise<void> {
    const invite = await this.findPendingInvite(
      restaurantId,
      inviteId,
      adminScope,
    );
    await this.prisma.$transaction(async (tx) => {
      await tx.staffInvite.update({
        where: { id: invite.id },
        data: { revokedAt: new Date() },
      });
      await this.audit.record(
        {
          category: AuditCategory.STAFF,
          action: 'staff.invite_revoked',
          restaurantId,
          entity: {
            type: 'StaffInvite',
            id: invite.id,
            label: invite.firstName || invite.email,
          },
        },
        { db: tx },
      );
    });
  }

  // --- Accepting (public, by token) -------------------------------------------------

  async preview(token: string): Promise<InvitePreview> {
    const invite = await this.findUsableInvite(token);
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: invite.restaurantId },
      select: { name: true, logoKey: true },
    });
    return {
      email: invite.email,
      role: invite.role as UserRole,
      firstName: invite.firstName,
      restaurant: {
        name: restaurant.name,
        logoUrl: this.storage.publicUrl(restaurant.logoKey),
      },
      expiresAt: invite.expiresAt.toISOString(),
    };
  }

  async accept(
    token: string,
    dto: AcceptInviteDto,
  ): Promise<StaffAuthResponse> {
    const invite = await this.findUsableInvite(token);
    const passwordHash = await this.users.hashPassword(dto.password);

    const user = await this.prisma.$transaction(async (tx) => {
      // Single use, even under concurrent clicks: only one request can flip
      // acceptedAt from null.
      const claimed = await tx.staffInvite.updateMany({
        where: {
          id: invite.id,
          acceptedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { acceptedAt: new Date() },
      });
      if (claimed.count === 0) throw this.inviteInvalid();
      // The plan may have been downgraded since the invite was sent; this
      // invite no longer counts as pending (claimed above), so this checks
      // exactly "one more member".
      await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE id = ${invite.restaurantId} FOR UPDATE`;
      await this.planLimits.assertCanAdd(invite.restaurantId, 'staff', tx);
      const created = await this.users.createUser(
        {
          restaurantId: invite.restaurantId,
          role: invite.role,
          isOwner: false,
          email: invite.email,
          passwordHash,
          firstName: dto.firstName,
          lastName: dto.lastName,
        },
        tx,
      );
      // The newcomer is the actor: they accepted; the inviter is on record.
      const isAdmin = created.role === UserRole.RESTAURANT_ADMIN;
      await this.audit.record(
        {
          category: AuditCategory.STAFF,
          action: isAdmin ? 'staff.admin.added' : 'staff.member.created',
          restaurantId: invite.restaurantId,
          severity: isAdmin ? AuditSeverity.CRITICAL : AuditSeverity.INFO,
          actor: {
            type: AuditActorType.USER,
            id: created.id,
            role: staffRoleLabel(created.role, false),
          },
          entity: {
            type: 'User',
            id: created.id,
            label:
              [created.firstName, created.lastName].filter(Boolean).join(' ') ||
              created.email,
          },
          metadata: { role: created.role, invitedById: invite.invitedById },
        },
        { db: tx },
      );
      return created;
    });
    return this.auth.issueStaffTokens(user);
  }

  // --- Members -------------------------------------------------------------------------

  async updateMember(
    actor: JwtPayload,
    restaurantId: string,
    userId: string,
    dto: UpdateStaffDto | UpdateAdminDto,
    adminScope: boolean,
  ): Promise<StaffMember> {
    const target = await this.findTarget(
      restaurantId,
      userId,
      adminScope,
      'update',
    );
    if (dto.isActive === false && target.id === actor.sub) {
      throw AppException.forbidden(
        ErrorCode.AUTH_FORBIDDEN,
        "You can't deactivate your own account.",
      );
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { id: target.id },
        data: {
          firstName: 'firstName' in dto ? dto.firstName : undefined,
          lastName: 'lastName' in dto ? dto.lastName : undefined,
          role: dto.role,
          isActive: dto.isActive,
        },
        select: memberSelect,
      });
      await this.audit.change(tx, {
        model: 'User',
        before: target,
        after: user,
        vars: {
          detail:
            dto.isActive === false
              ? 'switched off the account of'
              : dto.isActive === true
                ? 'switched on the account of'
                : undefined,
        },
      });
      // Deactivating or changing role ends their sessions, so the new
      // permissions apply immediately rather than at the next token refresh.
      if (dto.isActive === false || (dto.role && dto.role !== target.role)) {
        await tx.session.updateMany({
          where: { userId: target.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
      }
      return user;
    });
    return toMember(updated);
  }

  async removeMember(
    actor: JwtPayload,
    restaurantId: string,
    userId: string,
    adminScope: boolean,
  ) {
    const target = await this.findTarget(
      restaurantId,
      userId,
      adminScope,
      'remove',
    );
    if (target.id === actor.sub) {
      throw AppException.forbidden(
        ErrorCode.AUTH_FORBIDDEN,
        "You can't remove your own account.",
      );
    }
    // Sessions cascade; assigned tables become unassigned (SetNull). The
    // entry keeps their name: audit rows have no foreign keys.
    const isAdmin = target.role === UserRole.RESTAURANT_ADMIN;
    await this.prisma.$transaction(async (tx) => {
      await tx.user.delete({ where: { id: target.id } });
      await this.audit.change(tx, {
        model: 'User',
        before: target,
        after: null,
        action: isAdmin ? 'staff.admin.removed' : 'staff.member.deleted',
        severity: isAdmin ? AuditSeverity.CRITICAL : AuditSeverity.NOTICE,
      });
    });
  }

  // --- Helpers ----------------------------------------------------------------------------

  // adminScope = request came through the owner-only /admins routes.
  // Floor routes may only touch WAITER/KITCHEN; admin routes only managers.
  private async findTarget(
    restaurantId: string,
    userId: string,
    adminScope: boolean,
    action: 'update' | 'remove',
  ): Promise<User> {
    const target = await this.prisma.user.findFirst({
      where: { id: userId, restaurantId },
    });
    if (!target)
      throw AppException.notFound(
        ErrorCode.USER_NOT_FOUND,
        'Team member not found.',
      );
    if (target.isOwner) {
      throw action === 'remove'
        ? AppException.forbidden(
            ErrorCode.CANNOT_REMOVE_OWNER,
            "The restaurant owner's account can't be removed.",
          )
        : AppException.forbidden(
            ErrorCode.CANNOT_MODIFY_OWNER,
            "The owner's account can't be changed here.",
          );
    }
    const isAdmin = target.role === UserRole.RESTAURANT_ADMIN;
    if (isAdmin && !adminScope) {
      throw AppException.forbidden(
        ErrorCode.AUTH_OWNER_ONLY,
        'Only the restaurant owner can change or remove an admin.',
      );
    }
    if (!isAdmin && adminScope) {
      throw AppException.notFound(ErrorCode.USER_NOT_FOUND, 'Admin not found.');
    }
    return target;
  }

  private async findPendingInvite(
    restaurantId: string,
    inviteId: string,
    adminScope: boolean,
  ) {
    const invite = await this.prisma.staffInvite.findFirst({
      where: { id: inviteId, restaurantId, acceptedAt: null, revokedAt: null },
    });
    if (!invite)
      throw AppException.notFound(
        ErrorCode.INVITE_INVALID,
        'Invitation not found.',
      );
    const isAdminInvite = invite.role === UserRole.RESTAURANT_ADMIN;
    if (isAdminInvite && !adminScope) {
      throw AppException.forbidden(
        ErrorCode.AUTH_OWNER_ONLY,
        'Only the restaurant owner can manage admin invitations.',
      );
    }
    if (!isAdminInvite && adminScope) {
      throw AppException.notFound(
        ErrorCode.INVITE_INVALID,
        'Invitation not found.',
      );
    }
    return invite;
  }

  private async findUsableInvite(token: string): Promise<StaffInvite> {
    const invite = token
      ? await this.prisma.staffInvite.findUnique({
          where: { tokenHash: hashToken(token) },
        })
      : null;
    if (!invite || invite.acceptedAt || invite.revokedAt)
      throw this.inviteInvalid();
    if (invite.expiresAt <= new Date()) {
      throw new AppException(
        ErrorCode.INVITE_EXPIRED,
        'This invitation has expired. Ask your manager to send a new one.',
        HttpStatus.GONE,
      );
    }
    return invite;
  }

  private async deliver(
    restaurantId: string,
    invite: InviteRow,
    token: string,
  ): Promise<InviteCreatedResponse> {
    const app = this.config.get<AppConfig>('app')!;
    const inviteUrl = `${app.webBaseUrl}/invite/${token}`;
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: { name: true },
    });
    const emailSent = await this.mail.send(
      staffInviteEmail({
        to: invite.email,
        firstName: invite.firstName,
        restaurantName: restaurant.name,
        inviterName: invite.invitedBy ? displayName(invite.invitedBy) : null,
        role: invite.role,
        inviteUrl,
        expiresAt: invite.expiresAt,
      }),
    );
    if (!emailSent) {
      this.logger.warn(
        { inviteId: invite.id },
        'Invite created but email failed',
      );
    }
    return {
      invite: toInvite(invite),
      emailSent: emailSent && !this.mail.isLogOnly,
      // Copyable link outside production, or whenever the email didn't go
      // out, so the admin is never stuck.
      ...(!app.isProduction || !emailSent ? { inviteUrl } : {}),
    };
  }

  private invitePending(inviteId?: string) {
    return AppException.conflict(
      ErrorCode.INVITE_PENDING,
      'This person already has a pending invitation. Resend it instead.',
      [
        {
          field: 'email',
          message: 'Invitation pending',
          ...(inviteId ? { inviteId } : {}),
        },
      ],
    );
  }

  private inviteInvalid() {
    return AppException.notFound(
      ErrorCode.INVITE_INVALID,
      'This invitation link is no longer valid. It may have been used already or withdrawn.',
    );
  }
}

function toMember(row: MemberRow): StaffMember {
  return {
    id: row.id,
    email: row.email,
    firstName: row.firstName,
    lastName: row.lastName,
    role: row.role as UserRole,
    isOwner: row.isOwner,
    isActive: row.isActive,
    assignedTableCount: row._count.assignedTables,
    onShiftSince: row.shifts[0]?.startedAt.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function toInvite(invite: InviteRow): PendingInvite {
  return {
    id: invite.id,
    email: invite.email,
    role: invite.role as UserRole,
    firstName: invite.firstName,
    invitedBy: invite.invitedBy ? displayName(invite.invitedBy) : null,
    expiresAt: invite.expiresAt.toISOString(),
    createdAt: invite.createdAt.toISOString(),
  };
}

/** "a waiter", "an admin" — for audit sentences. */
function roleWord(role: UserRole): string {
  const words: Partial<Record<UserRole, string>> = {
    [UserRole.RESTAURANT_ADMIN]: 'an admin',
    [UserRole.WAITER]: 'a waiter',
    [UserRole.KITCHEN]: 'kitchen staff',
    [UserRole.CASHIER]: 'a cashier',
  };
  return words[role] ?? String(role).toLowerCase();
}
