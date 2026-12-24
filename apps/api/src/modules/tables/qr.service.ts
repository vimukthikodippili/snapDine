import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Prisma, Restaurant, RestaurantTable } from '@prisma/client';
import { randomUUID } from 'crypto';
import * as QRCode from 'qrcode';
import {
  BillingStatus,
  ErrorCode,
  hasBillingAccess,
  QrTokenPayload,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { parseDurationMs } from '../../common/utils/parse-duration';
import { AppConfig, AuthConfig } from '../../config/config.type';
import { PrismaService } from '../../prisma/prisma.service';
import {
  BillingAccessService,
  effectiveBillingStatus,
  guestUnavailable,
} from '../billing/access/billing-access.service';

// One customer-facing message for every QR failure mode. The precise reason
// is in `code` (for the frontend and logs); the guest only needs to know
// what to do next.
const RESCAN_MESSAGE = 'This QR code is no longer valid — ask staff to rescan.';

export type QrImageFormat = 'png' | 'svg';

export interface GeneratedTableQr {
  qrToken: string;
  orderUrl: string;
  qrImageDataUrl: string;
  issuedAt: string;
  /** null = never expires (printed codes; revoked by regenerating). */
  expiresAt: string | null;
}

export interface ResolvedQrScan {
  table: RestaurantTable;
  restaurant: Restaurant;
}

@Injectable()
export class QrService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
    private readonly billingAccess: BillingAccessService,
  ) {}

  private get authConfig(): AuthConfig {
    return this.configService.get<AuthConfig>('auth')!;
  }

  // Signs a fresh token with the dedicated QR_JWT_SECRET and stores it as
  // the table's only accepted token, revoking any earlier QR for the table.
  // Pass `db` to run inside a caller's transaction (table creation).
  // Callers must have already verified the table belongs to their tenant.
  async issueToken(
    table: Pick<RestaurantTable, 'id' | 'restaurantId'>,
    db: Pick<Prisma.TransactionClient, 'restaurantTable'> = this.prisma,
  ): Promise<{ qrToken: string; issuedAt: Date; expiresAt: Date | null }> {
    const payload: QrTokenPayload = {
      typ: 'qr',
      restaurantId: table.restaurantId,
      tableId: table.id,
    };
    const ttl = this.authConfig.qrJwtExpiresIn;
    // jwtid makes every token unique: `iat` has 1s resolution, so two QRs
    // generated within the same second would otherwise be identical and
    // regenerating wouldn't actually revoke the previous code.
    const qrToken = this.jwtService.sign(payload, {
      secret: this.authConfig.qrJwtSecret,
      jwtid: randomUUID(),
      // No TTL by default: printed codes stay valid until regenerated.
      ...(ttl ? { expiresIn: ttl } : {}),
    });

    const issuedAt = new Date();
    await db.restaurantTable.update({
      where: { id: table.id },
      data: { qrToken, qrIssuedAt: issuedAt },
    });
    return {
      qrToken,
      issuedAt,
      expiresAt: ttl
        ? new Date(issuedAt.getTime() + parseDurationMs(ttl))
        : null,
    };
  }

  orderUrl(qrToken: string): string {
    const { webBaseUrl } = this.configService.get<AppConfig>('app')!;
    return `${webBaseUrl}/order/${qrToken}`;
  }

  async render(qrToken: string, format: 'png'): Promise<Buffer>;
  async render(qrToken: string, format: 'svg' | 'data-url'): Promise<string>;
  async render(
    qrToken: string,
    format: QrImageFormat | 'data-url',
  ): Promise<Buffer | string> {
    const url = this.orderUrl(qrToken);
    // 'M' error correction survives a little wear on printed table tents.
    const options = { errorCorrectionLevel: 'M' as const, margin: 2 };
    if (format === 'svg')
      return QRCode.toString(url, { ...options, type: 'svg' });
    if (format === 'png')
      return QRCode.toBuffer(url, { ...options, width: 1024 });
    return QRCode.toDataURL(url, { ...options, width: 512 });
  }

  // Raw module grid, for vector rendering (print PDFs): crisp at any size
  // and orders of magnitude cheaper than rasterising a PNG per table.
  matrix(qrToken: string): {
    size: number;
    isDark: (row: number, col: number) => boolean;
  } {
    const qr = QRCode.create(this.orderUrl(qrToken), {
      errorCorrectionLevel: 'M',
    });
    const { size, data } = qr.modules;
    return { size, isDark: (row, col) => data[row * size + col] === 1 };
  }

  // Rotates the table's code and returns everything the admin UI shows.
  async generateTableQr(table: RestaurantTable): Promise<GeneratedTableQr> {
    const { qrToken, issuedAt, expiresAt } = await this.issueToken(table);
    return {
      qrToken,
      orderUrl: this.orderUrl(qrToken),
      qrImageDataUrl: await this.render(qrToken, 'data-url'),
      issuedAt: issuedAt.toISOString(),
      expiresAt: expiresAt?.toISOString() ?? null,
    };
  }

  // The *current* code as an image — never rotates (safe for GET/printing).
  async currentImage(
    table: Pick<RestaurantTable, 'qrToken'>,
    format: QrImageFormat,
  ): Promise<Buffer | string> {
    if (!table.qrToken) {
      throw AppException.notFound(
        ErrorCode.QR_NOT_ISSUED,
        "This table doesn't have a QR code yet. Generate one first.",
      );
    }
    return format === 'png'
      ? this.render(table.qrToken, 'png')
      : this.render(table.qrToken, 'svg');
  }

  // Full scan check, run before anything downstream trusts the token:
  //  1. signature + expiry (+ token type)    -> QR_INVALID
  //  2. table still exists                    -> QR_INVALID
  //  3. token is the table's *current* token  -> QR_REVOKED
  //  4. restaurant is active                  -> RESTAURANT_INACTIVE
  //  5. subscription allows ordering         -> RESTAURANT_UNAVAILABLE
  //     (neutral wording; checked before the table is seated)
  async resolveScan(token: string): Promise<ResolvedQrScan> {
    let payload: QrTokenPayload;
    try {
      payload = this.jwtService.verify<QrTokenPayload>(token, {
        secret: this.authConfig.qrJwtSecret,
      });
    } catch {
      throw AppException.unauthorized(ErrorCode.QR_INVALID, RESCAN_MESSAGE);
    }
    if (payload.typ !== 'qr') {
      throw AppException.unauthorized(ErrorCode.QR_INVALID, RESCAN_MESSAGE);
    }

    const table = await this.prisma.restaurantTable.findUnique({
      where: { id: payload.tableId },
      include: { restaurant: true },
    });
    if (!table || table.restaurantId !== payload.restaurantId) {
      throw AppException.unauthorized(ErrorCode.QR_INVALID, RESCAN_MESSAGE);
    }
    if (table.qrToken !== token) {
      throw AppException.unauthorized(ErrorCode.QR_REVOKED, RESCAN_MESSAGE);
    }
    if (!table.restaurant.isActive) {
      throw AppException.forbidden(
        ErrorCode.RESTAURANT_INACTIVE,
        'This restaurant is not taking orders right now.',
      );
    }
    const billing = effectiveBillingStatus(
      {
        ...table.restaurant,
        billingStatus: table.restaurant.billingStatus as BillingStatus,
      },
      this.billingAccess.graceDays,
    );
    if (!hasBillingAccess(billing)) throw guestUnavailable();
    // Module 11: a shop that switched tables / QR ordering off.
    if (
      !table.restaurant.tablesEnabled ||
      !table.restaurant.qrOrderingEnabled
    ) {
      throw AppException.conflict(
        ErrorCode.FEATURE_DISABLED,
        'This place takes orders at the counter. Please order there.',
      );
    }

    const { restaurant, ...tableOnly } = table;
    return { table: tableOnly, restaurant };
  }
}
