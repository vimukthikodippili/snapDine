import { randomInt, randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Cron } from '@nestjs/schedule';
import * as QRCode from 'qrcode';
import {
  OrderSource as DbOrderSource,
  OrderStatus as DbOrderStatus,
  OrderType as DbOrderType,
  Prisma,
} from '@prisma/client';
import {
  COUNTER_LIMITS,
  CounterInfo,
  CounterOrderStatus,
  CounterQr,
  ErrorCode,
  OrderSource,
  OrderStatus,
  TaxClass,
  AuditCategory,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { AppConfig, AuthConfig } from '../../config/config.type';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { orderRef } from '../audit/lib/refs';
import { BillingAccessService } from '../billing/access/billing-access.service';
import { InventoryMenuSyncService } from '../inventory/inventory-menu-sync.service';
import { InventoryService } from '../inventory/inventory.service';
import { moveOrder } from '../orders/order-transitions';
import { EventsService } from '../realtime/events.service';
import { CreateCounterOrderDto } from './dto/pos.dto';
import { priceSale } from './pos-pricing';
import { nextPickupToken } from './pos-support';

interface CounterTokenPayload {
  typ: 'counter';
  restaurantId: string;
}
interface CounterOrderTokenPayload {
  typ: 'counter-order';
  restaurantId: string;
  orderId: string;
}

/** Statuses an unpaid counter order can be in (paid later at the till). */
export const UNPAID_COUNTER_STATUSES = [
  DbOrderStatus.PENDING_PAYMENT,
  DbOrderStatus.PLACED,
  DbOrderStatus.ACCEPTED,
  DbOrderStatus.PREPARING,
  DbOrderStatus.READY,
];
const ACTIVE_CODE_STATUSES = UNPAID_COUNTER_STATUSES;
/** Arbitrary constant: one expiry sweep at a time across API instances. */
const EXPIRY_LOCK_KEY = 909_011;
const STATUS_TOKEN_TTL = '2d';

const restaurantSelect = {
  id: true,
  name: true,
  currency: true,
  isActive: true,
  payAtCounterEnabled: true,
  sendToKitchenBeforePayment: true,
  pendingOrderTtlMinutes: true,
  kitchenEnabled: true,
  taxInclusive: true,
  taxRatePercent: true,
  serviceChargePercent: true,
  timezone: true,
} satisfies Prisma.RestaurantSelect;
type CounterRestaurant = Prisma.RestaurantGetPayload<{
  select: typeof restaurantSelect;
}>;

const invalidQr = () =>
  AppException.notFound(
    ErrorCode.QR_INVALID,
    'This QR code isn’t valid any more. Please order at the counter.',
  );

/**
 * Module 11 (B2): customers order from a QR at the counter and pay at the
 * till. Deliberately separate from table guest sessions: there's no table,
 * no seating and no guest JWT, so table code paths are never reached. The
 * phone holds two capabilities — the printed counter token (which shop) and
 * a per-order status token (which order) — both signed, nothing guessable.
 */
@Injectable()
export class PosCounterService {
  private readonly logger = new Logger(PosCounterService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly billing: BillingAccessService,
    private readonly inventory: InventoryService,
    private readonly menuSync: InventoryMenuSyncService,
    private readonly events: EventsService,
    private readonly audit: AuditService,
  ) {}

  private get secret(): string {
    return this.config.get<AuthConfig>('auth')!.qrJwtSecret;
  }

  // --- The printed counter QR ------------------------------------------------------------

  async qr(restaurantId: string): Promise<CounterQr> {
    const payload: CounterTokenPayload = { typ: 'counter', restaurantId };
    // No expiry: it's printed and taped to the counter. Switching
    // "pay at the counter" off is the off switch.
    const token = this.jwt.sign(payload, {
      secret: this.secret,
      jwtid: randomUUID(),
    });
    const { webBaseUrl } = this.config.get<AppConfig>('app')!;
    const url = `${webBaseUrl}/order/counter/${token}`;
    const imageDataUrl = await QRCode.toDataURL(url, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 512,
    });
    return { token, url, imageDataUrl };
  }

  private restaurantIdFrom(token: string): string {
    try {
      const p = this.jwt.verify<CounterTokenPayload>(token, {
        secret: this.secret,
      });
      if (p.typ !== 'counter' || !p.restaurantId) throw invalidQr();
      return p.restaurantId;
    } catch {
      throw invalidQr();
    }
  }

  private async restaurantFor(token: string): Promise<CounterRestaurant> {
    const restaurant = await this.prisma.restaurant.findUnique({
      where: { id: this.restaurantIdFrom(token) },
      select: restaurantSelect,
    });
    if (!restaurant) throw invalidQr();
    return restaurant;
  }

  /** Why the counter can't take a phone order right now (null = it can). */
  private async closedReason(r: CounterRestaurant): Promise<string | null> {
    if (!r.isActive) return 'This place isn’t taking orders right now.';
    const access = await this.billing.check(r.id);
    // Same neutral words as the table QR: diners never hear about billing.
    if (access && !access.hasAccess) {
      return 'This place isn’t taking orders right now.';
    }
    if (!r.payAtCounterEnabled) {
      return 'Ordering from your phone is switched off here. Please order at the counter.';
    }
    return null;
  }

  async info(token: string): Promise<CounterInfo> {
    const r = await this.restaurantFor(token);
    const closedReason = await this.closedReason(r);
    return {
      restaurantId: r.id,
      restaurantName: r.name,
      currency: r.currency,
      open: !closedReason,
      closedReason,
      taxInclusive: r.taxInclusive,
      ttlMinutes: r.pendingOrderTtlMinutes,
    };
  }

  // --- Placing an order -------------------------------------------------------------------

  async create(
    token: string,
    dto: CreateCounterOrderDto,
  ): Promise<CounterOrderStatus> {
    const r = await this.restaurantFor(token);
    const closed = await this.closedReason(r);
    if (closed) {
      throw AppException.conflict(ErrorCode.RESTAURANT_UNAVAILABLE, closed);
    }

    // A retried checkout returns the order it already made.
    const prior = await this.prisma.order.findUnique({
      where: {
        restaurantId_clientRef: {
          restaurantId: r.id,
          clientRef: dto.idempotencyKey,
        },
      },
      select: { id: true },
    });
    if (prior) return this.view(r.id, prior.id);

    const ids = [...new Set(dto.items.map((i) => i.menuItemId))];
    const dishes = await this.prisma.menuItem.findMany({
      where: { id: { in: ids }, restaurantId: r.id, archivedAt: null },
      select: {
        id: true,
        name: true,
        price: true,
        isAvailable: true,
        isSystem: true,
        openPrice: true,
        isRetailProduct: true,
        taxClass: true,
        trackingMode: true,
      },
    });
    const byId = new Map(dishes.map((d) => [d.id, d]));
    // Open-price items need a cashier to set the price; system items are internal.
    const notForSale = dto.items
      .map((i, index) => ({ i, index, d: byId.get(i.menuItemId) }))
      .filter(({ d }) => !d || d.isSystem || d.openPrice);
    if (notForSale.length) {
      throw AppException.unprocessable(
        ErrorCode.MENU_ITEM_NOT_FOUND,
        'Some items can’t be ordered from your phone. Remove them and try again.',
        notForSale.map(({ i, index }) => ({
          field: `items.${index}.menuItemId`,
          menuItemId: i.menuItemId,
          message: 'Not available to order here',
        })),
      );
    }
    const off = dishes.filter((d) => !d.isAvailable);
    if (off.length) {
      throw AppException.conflict(
        ErrorCode.MENU_ITEM_UNAVAILABLE,
        `${off.map((d) => d.name).join(', ')} ${off.length === 1 ? 'is' : 'are'} sold out right now.`,
        off.map((d) => ({
          field: 'items',
          menuItemId: d.id,
          message: `${d.name} is sold out`,
          available: 0,
        })),
      );
    }

    const lines = dto.items.map((i) => {
      const d = byId.get(i.menuItemId)!;
      return { ...i, dish: d };
    });
    const priced = priceSale(
      lines.map((l) => ({
        unitPrice: l.dish.price,
        quantity: l.quantity,
        taxClass: l.dish.taxClass as TaxClass,
      })),
      null,
      r,
    );
    const cooks = r.kitchenEnabled && dishes.some((d) => !d.isRetailProduct);
    // With "send to the kitchen first", cooking starts now and payment
    // happens at pickup; otherwise the order waits at the counter.
    const toKitchenNow = cooks && r.sendToKitchenBeforePayment;
    const now = new Date();

    let orderId: string;
    try {
      orderId = await this.prisma.$transaction(async (tx) => {
        // Never take an order the shop can't fulfil (locks the stock rows).
        await this.inventory.assertCanFulfil(
          tx,
          r.id,
          lines.map((l) => ({
            menuItemId: l.menuItemId,
            quantity: l.quantity,
          })),
          dishes,
        );
        const counterCode = await this.uniqueCode(tx, r.id);
        const pickupToken = cooks
          ? await nextPickupToken(tx, r.id, now, r.timezone)
          : null;
        const created = await tx.order.create({
          data: {
            restaurantId: r.id,
            orderType: DbOrderType.TAKEAWAY,
            source: DbOrderSource.COUNTER_QR,
            status: toKitchenNow
              ? DbOrderStatus.PLACED
              : DbOrderStatus.PENDING_PAYMENT,
            statusChangedAt: now,
            clientRef: dto.idempotencyKey,
            customerName: dto.customerName || null,
            counterCode,
            pickupToken,
            expiresAt: toKitchenNow
              ? null
              : new Date(now.getTime() + r.pendingOrderTtlMinutes * 60_000),
            subtotal: priced.subtotal,
            discountTotal: priced.discountTotal,
            taxAmount: priced.taxAmount,
            serviceCharge: priced.serviceCharge,
            totalAmount: priced.total,
            items: {
              create: lines.map((l) => ({
                menuItemId: l.menuItemId,
                quantity: l.quantity,
                unitPrice: l.dish.price,
                notes: l.notes || null,
              })),
            },
          },
          select: { id: true },
        });
        return created.id;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // Two taps raced: the other one won — return its order.
        const winner = await this.prisma.order.findUnique({
          where: {
            restaurantId_clientRef: {
              restaurantId: r.id,
              clientRef: dto.idempotencyKey,
            },
          },
          select: { id: true },
        });
        if (winner) return this.view(r.id, winner.id);
      }
      throw error;
    }

    const view = await this.view(r.id, orderId);
    this.events.emitPosPendingOrder({
      restaurantId: r.id,
      orderId,
      counterCode: view.counterCode,
      pickupToken: view.pickupToken,
      total: view.total,
      status: view.status,
    });
    if (toKitchenNow) {
      this.events.emitOrderCreated({
        restaurantId: r.id,
        orderId,
        tableId: null,
        status: OrderStatus.PLACED,
        source: OrderSource.COUNTER_QR,
      });
      if (view.pickupToken !== null) {
        this.events.emitBoardToken(r.id, {
          token: view.pickupToken,
          state: 'PREPARING',
        });
      }
      // Reserved stock changes what's left on menus.
      void this.menuSync
        .announceDishes(r.id, ids, { onlyTracked: true })
        .catch(() => undefined);
    }
    return view;
  }

  /** A short code to read out at the till, unique among the shop's open counter orders. */
  private async uniqueCode(
    tx: Prisma.TransactionClient,
    restaurantId: string,
  ): Promise<string> {
    const { codeAlphabet: abc, codeLength } = COUNTER_LIMITS;
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = Array.from(
        { length: codeLength },
        () => abc[randomInt(abc.length)],
      ).join('');
      const taken = await tx.order.count({
        where: {
          restaurantId,
          counterCode: code,
          paidAt: null,
          status: { in: ACTIVE_CODE_STATUSES },
        },
      });
      if (!taken) return code;
    }
    // ~887k codes: eight misses in a row means something is badly wrong.
    throw AppException.conflict(
      ErrorCode.RESOURCE_CONFLICT,
      'Couldn’t place your order just now. Please try again.',
    );
  }

  // --- Following an order ----------------------------------------------------------------

  private statusToken(restaurantId: string, orderId: string): string {
    const payload: CounterOrderTokenPayload = {
      typ: 'counter-order',
      restaurantId,
      orderId,
    };
    return this.jwt.sign(payload, {
      secret: this.secret,
      expiresIn: STATUS_TOKEN_TTL,
    });
  }

  async status(statusToken: string): Promise<CounterOrderStatus> {
    let p: CounterOrderTokenPayload;
    try {
      p = this.jwt.verify<CounterOrderTokenPayload>(statusToken, {
        secret: this.secret,
      });
    } catch {
      throw this.orderGone();
    }
    if (p.typ !== 'counter-order') throw this.orderGone();
    return this.view(p.restaurantId, p.orderId);
  }

  private orderGone() {
    return AppException.notFound(
      ErrorCode.ORDER_NOT_FOUND,
      'We can’t find this order any more. Please ask at the counter.',
    );
  }

  private async view(
    restaurantId: string,
    orderId: string,
  ): Promise<CounterOrderStatus> {
    const o = await this.prisma.order.findFirst({
      where: { id: orderId, restaurantId, source: DbOrderSource.COUNTER_QR },
      include: {
        restaurant: { select: { name: true, currency: true } },
        items: {
          orderBy: { id: 'asc' },
          include: { menuItem: { select: { name: true } } },
        },
      },
    });
    if (!o) throw this.orderGone();
    return {
      orderId: o.id,
      statusToken: this.statusToken(restaurantId, o.id),
      status: o.status as OrderStatus,
      counterCode: o.counterCode ?? '',
      pickupToken: o.pickupToken,
      expiresAt: o.expiresAt?.toISOString() ?? null,
      paid: !!o.paidAt,
      restaurantName: o.restaurant.name,
      currency: o.restaurant.currency,
      customerName: o.customerName,
      lines: o.items.map((i) => ({
        name: i.nameOverride ?? i.menuItem.name,
        quantity: i.quantity,
        lineTotal: i.unitPrice.mul(i.quantity).sub(i.lineDiscount).toFixed(2),
      })),
      total: o.totalAmount.toFixed(2),
      // The receipt is shown at the till; the phone gets the number only.
      receiptUrl: null,
      serverTime: new Date().toISOString(),
    };
  }

  // --- Expiry ------------------------------------------------------------------------------

  @Cron('0 * * * * *', { name: 'counter-order-expiry' })
  async scheduledExpiry(): Promise<void> {
    try {
      const expired = await this.audit.runAsSystem('Counter order expiry', () =>
        this.expire(),
      );
      if (expired.length) {
        this.logger.log(`Expired ${expired.length} unpaid counter order(s)`);
      }
    } catch (error) {
      this.logger.error(
        `Counter order expiry failed: ${error instanceof Error ? error.message : error}`,
      );
    }
  }

  /** Unpaid counter orders past their time lapse to EXPIRED (nothing was reserved). */
  async expire(now = new Date()): Promise<string[]> {
    const done: Array<{ id: string; restaurantId: string }> = [];
    const events = await this.prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw<Array<{ locked: boolean }>>`
        SELECT pg_try_advisory_xact_lock(${EXPIRY_LOCK_KEY}) AS locked`;
      if (!locked) return [];
      const due = await tx.order.findMany({
        where: {
          status: DbOrderStatus.PENDING_PAYMENT,
          paidAt: null,
          expiresAt: { lte: now },
        },
        select: { id: true, restaurantId: true, status: true, tableId: true },
        take: 200,
      });
      const out = [];
      for (const order of due) {
        try {
          out.push(
            await moveOrder(
              tx,
              order,
              OrderStatus.EXPIRED,
              { type: 'SYSTEM' },
              { changedAt: now, data: { cancelledAt: now } },
            ),
          );
          await this.audit.record(
            {
              category: AuditCategory.ORDERS,
              action: 'orders.order.expired',
              restaurantId: order.restaurantId,
              entity: {
                type: 'Order',
                id: order.id,
                label: orderRef(order.id),
              },
              changes: {
                status: { from: order.status, to: OrderStatus.EXPIRED },
              },
            },
            { db: tx },
          );
          done.push(order);
        } catch {
          // Paid at the till a moment ago (status changed): leave it be.
        }
      }
      return out;
    });
    events.forEach((e) => this.events.emitOrderStatusChanged(e));
    done.forEach((o) =>
      this.events.emitPosPendingResolved({
        restaurantId: o.restaurantId,
        orderId: o.id,
        outcome: 'EXPIRED',
      }),
    );
    return done.map((o) => o.id);
  }
}
