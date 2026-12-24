import { Injectable } from '@nestjs/common';
import {
  OrderSource as DbOrderSource,
  OrderStatus as DbOrderStatus,
  OrderType as DbOrderType,
  PaymentProvider as DbPaymentProvider,
  PaymentSource as DbPaymentSource,
  PaymentStatus as DbPaymentStatus,
  Prisma,
  Restaurant,
} from '@prisma/client';
import {
  AuditCategory,
  DiscountType,
  ErrorCode,
  OrderSource,
  OrderStatus,
  OrderType,
  PAYMENT_METHOD_LABEL,
  PaymentMethod,
  PosOrderView,
  PosPayResult,
  PosReceipt,
  PosTotals,
  TaxClass,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { InventoryMenuSyncService } from '../inventory/inventory-menu-sync.service';
import { InventoryService } from '../inventory/inventory.service';
import { StockOutbox } from '../inventory/stock-outbox';
import { moveOrder } from '../orders/order-transitions';
import { money } from '../payments/billing.service';
import { nextReceiptNumber } from '../payments/receipts/receipt-number';
import { ReceiptService } from '../payments/receipts/receipt.service';
import { EventsService } from '../realtime/events.service';
import {
  PayPosOrderDto,
  PosOrdersQueryDto,
  RefundPosOrderDto,
  UpsertPosOrderDto,
} from './dto/pos.dto';
import { ManagerPinService } from './manager-pin.service';
import { UNPAID_COUNTER_STATUSES } from './pos-counter.service';
import {
  allocateRefund,
  Discount,
  effectiveDiscountPercent,
  PricingLine,
  priceSale,
  PricedSale,
  settleTenders,
  totalsView,
} from './pos-pricing';
import {
  isManager,
  notEditable,
  PERSON,
  personName,
  PosActor,
  quickSaleItem,
  requireOpenShift,
  nextPickupToken,
  saleRef,
} from './pos-support';

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;
const ZERO = new Decimal(0);

const orderInclude = {
  items: {
    orderBy: { id: 'asc' },
    include: {
      menuItem: {
        select: {
          id: true,
          name: true,
          taxClass: true,
          isRetailProduct: true,
          isSystem: true,
          trackingMode: true,
          isAvailable: true,
          archivedAt: true,
        },
      },
    },
  },
  payments: { orderBy: { createdAt: 'asc' } },
  refunds: { orderBy: { createdAt: 'asc' }, include: { approvedBy: PERSON } },
  table: { select: { id: true, label: true } },
  cashier: PERSON,
  discountApprovedBy: PERSON,
  register: { select: { name: true, code: true } },
} satisfies Prisma.OrderInclude;
type OrderRow = Prisma.OrderGetPayload<{ include: typeof orderInclude }>;

type Settings = Pick<
  Restaurant,
  | 'taxRatePercent'
  | 'serviceChargePercent'
  | 'taxInclusive'
  | 'maxCashierDiscountPct'
  | 'tablesEnabled'
  | 'kitchenEnabled'
  | 'timezone'
>;

const settingsSelect = {
  taxRatePercent: true,
  serviceChargePercent: true,
  taxInclusive: true,
  maxCashierDiscountPct: true,
  tablesEnabled: true,
  kitchenEnabled: true,
  timezone: true,
} satisfies Prisma.RestaurantSelect;

const POS_TYPES: readonly OrderType[] = [OrderType.TAKEAWAY, OrderType.COUNTER];
const goesToKitchen = (m: { isRetailProduct: boolean; isSystem: boolean }) =>
  !m.isRetailProduct && !m.isSystem;

const staff = (actor: PosActor) =>
  ({ type: 'STAFF', userId: actor.userId, role: actor.role }) as const;

/** The pricing engine's view of a stored sale (line discounts are stored as amounts). */
function pricingOf(order: OrderRow, settings: Settings): PricedSale {
  const lines: PricingLine[] = order.items.map((i) => ({
    unitPrice: i.unitPrice,
    quantity: i.quantity,
    taxClass: i.menuItem.taxClass as TaxClass,
    discount: i.lineDiscount.gt(0)
      ? { type: DiscountType.AMOUNT, value: i.lineDiscount }
      : null,
  }));
  const bill: Discount | null =
    order.discountType && order.discountValue
      ? { type: order.discountType as DiscountType, value: order.discountValue }
      : null;
  return priceSale(lines, bill, settings);
}

@Injectable()
export class PosOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly menuSync: InventoryMenuSyncService,
    private readonly events: EventsService,
    private readonly pins: ManagerPinService,
    private readonly receipts: ReceiptService,
    private readonly audit: AuditService,
  ) {}

  private settings(restaurantId: string) {
    return this.prisma.restaurant.findUniqueOrThrow({
      where: { id: restaurantId },
      select: settingsSelect,
    });
  }

  private async load(
    db: Prisma.TransactionClient | PrismaService,
    restaurantId: string,
    orderId: string,
  ): Promise<OrderRow> {
    const order = await db.order.findFirst({
      where: { id: orderId, restaurantId },
      include: orderInclude,
    });
    if (!order) {
      throw AppException.notFound(
        ErrorCode.ORDER_NOT_FOUND,
        'That sale doesn’t exist.',
      );
    }
    return order;
  }

  async get(restaurantId: string, orderId: string): Promise<PosOrderView> {
    const [order, settings] = await Promise.all([
      this.load(this.prisma, restaurantId, orderId),
      this.settings(restaurantId),
    ]);
    return this.view(order, settings);
  }

  // --- Open sales --------------------------------------------------------------------

  /**
   * Creates (no id) or replaces (id) an open sale. The whole cart comes every
   * time; the server reprices it, checks the cashier's discount limit and, if
   * a manager's PIN came with it, records who approved.
   */
  async upsert(
    restaurantId: string,
    actor: PosActor,
    dto: UpsertPosOrderDto,
    orderId?: string,
    /** Offline replay: the items were already sold, so "switched off since" can't refuse them. */
    opts: { offline?: boolean } = {},
  ): Promise<PosOrderView> {
    const shift = await requireOpenShift(
      this.prisma,
      restaurantId,
      actor.userId,
    );
    const settings = await this.settings(restaurantId);
    if (!POS_TYPES.includes(dto.orderType)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'The register sells takeaway and counter orders. Table orders go through the waiter app.',
        [{ field: 'orderType', message: 'TAKEAWAY or COUNTER' }],
      );
    }
    if (dto.tableId) {
      throw settings.tablesEnabled
        ? AppException.badRequest(
            ErrorCode.VALIDATION_FAILED,
            'Open table tabs from the waiter app.',
            [{ field: 'tableId', message: 'Not supported at the register' }],
          )
        : AppException.conflict(
            ErrorCode.FEATURE_DISABLED,
            'This business doesn’t use tables.',
          );
    }

    const existing = orderId
      ? await this.prisma.order.findFirst({
          where: { id: orderId, restaurantId },
          select: {
            id: true,
            status: true,
            subtotal: true,
            discountTotal: true,
            discountApprovedById: true,
          },
        })
      : null;
    if (orderId && !existing) {
      throw AppException.notFound(
        ErrorCode.ORDER_NOT_FOUND,
        'That sale doesn’t exist.',
      );
    }
    if (existing && existing.status !== DbOrderStatus.DRAFT) {
      throw notEditable(
        existing.status === DbOrderStatus.HELD
          ? 'This sale is on hold. Recall it to change it.'
          : 'This sale can no longer be changed.',
      );
    }

    const lines = await this.resolveLines(restaurantId, dto, opts.offline);
    const billDiscount = dto.discount
      ? this.discountInput(dto.discount, 'discount.value')
      : null;
    const priced = priceSale(
      lines.map((l) => ({
        unitPrice: l.unitPrice,
        quantity: l.quantity,
        taxClass: l.taxClass,
        discount: l.discount,
      })),
      billDiscount,
      settings,
    );
    const reason = dto.discountReason?.trim() || null;
    if (priced.discountTotal.gt(0) && !reason) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Say why you’re giving a discount.',
        [{ field: 'discountReason', message: 'Required with a discount' }],
      );
    }
    const approvedById = await this.approveDiscount(
      restaurantId,
      actor,
      priced,
      settings.maxCashierDiscountPct,
      existing,
      dto.managerPin ?? null,
    );

    const orderData = {
      orderType: dto.orderType as DbOrderType,
      cashierId: actor.userId,
      shiftId: shift.id,
      registerId: shift.registerId,
      subtotal: priced.subtotal,
      discountTotal: priced.discountTotal,
      taxAmount: priced.taxAmount,
      serviceCharge: priced.serviceCharge,
      totalAmount: priced.total,
      discountType: billDiscount ? billDiscount.type : null,
      discountValue: billDiscount ? billDiscount.value : null,
      discountReason: priced.discountTotal.gt(0) ? reason : null,
      discountApprovedById: priced.discountTotal.gt(0) ? approvedById : null,
    };
    const itemRows = lines.map((l, i) => ({
      menuItemId: l.menuItemId,
      quantity: l.quantity,
      unitPrice: l.unitPrice,
      notes: l.notes,
      modifiers: l.modifiers,
      nameOverride: l.nameOverride,
      lineDiscount: priced.lines[i]!.lineDiscount,
    }));

    const id = await this.prisma.$transaction(async (tx) => {
      let saleId: string;
      if (existing) {
        // Compare-and-set: a sale paid or held on another screen meanwhile stays as it is.
        const { count } = await tx.order.updateMany({
          where: { id: existing.id, restaurantId, status: DbOrderStatus.DRAFT },
          data: orderData,
        });
        if (!count) throw notEditable();
        await tx.orderItem.deleteMany({ where: { orderId: existing.id } });
        await tx.orderItem.createMany({
          data: itemRows.map((r) => ({ ...r, orderId: existing.id })),
        });
        saleId = existing.id;
      } else {
        const created = await tx.order.create({
          data: {
            ...orderData,
            restaurantId,
            status: DbOrderStatus.DRAFT,
            source: DbOrderSource.POS,
            createdByUserId: actor.userId,
            items: { create: itemRows },
          },
          select: { id: true },
        });
        saleId = created.id;
      }
      const discountChanged =
        !priced.discountTotal.eq(existing?.discountTotal ?? ZERO) ||
        (approvedById ?? null) !== (existing?.discountApprovedById ?? null);
      if (priced.discountTotal.gt(0) && discountChanged) {
        const percent = effectiveDiscountPercent(priced).toFixed(2);
        const approver = approvedById
          ? await this.audit.nameOf(approvedById)
          : null;
        await this.audit.record(
          {
            category: AuditCategory.POS,
            action: 'pos.discount',
            restaurantId,
            entity: { type: 'Order', id: saleId, label: saleRef(saleId) },
            reason: reason ?? null,
            changes: {
              discountTotal: {
                from: existing?.discountTotal.toFixed(2) ?? '0.00',
                to: priced.discountTotal.toFixed(2),
              },
            },
            metadata: {
              percent,
              ...(approvedById ? { approvedById, approvedBy: approver } : {}),
            },
            vars: {
              detail: `${Number(percent)}%`,
              by: approvedById !== actor.userId ? approver : null,
            },
          },
          { db: tx },
        );
      }
      return saleId;
    });
    return this.get(restaurantId, id);
  }

  private discountInput(
    d: { type: DiscountType; value: string },
    field: string,
  ): Discount {
    const value = new Decimal(d.value);
    if (d.type === DiscountType.PERCENT && value.gt(100)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'A discount can’t be more than 100%.',
        [{ field, message: 'At most 100' }],
      );
    }
    return { type: d.type, value };
  }

  /**
   * Who approved the discount, or null when none is needed. Managers approve
   * their own; a cashier above the limit needs a manager's PIN (an earlier
   * approval still covers an equal or smaller discount on the same sale).
   */
  private async approveDiscount(
    restaurantId: string,
    actor: PosActor,
    priced: PricedSale,
    limitPct: Decimal,
    existing: {
      subtotal: Decimal;
      discountTotal: Decimal;
      discountApprovedById: string | null;
    } | null,
    managerPin: string | null,
  ): Promise<string | null> {
    if (priced.discountTotal.lte(0)) return null;
    if (isManager(actor)) return actor.userId;
    const pct = effectiveDiscountPercent(priced);
    if (pct.lte(limitPct)) return null;
    if (existing?.discountApprovedById && existing.subtotal.gt(0)) {
      const approvedPct = existing.discountTotal
        .mul(100)
        .div(existing.subtotal);
      if (pct.lte(approvedPct)) return existing.discountApprovedById;
    }
    if (managerPin) {
      return (await this.pins.verify(restaurantId, actor.userId, managerPin))
        .id;
    }
    throw new AppException(
      ErrorCode.DISCOUNT_APPROVAL_REQUIRED,
      `Discounts above ${limitPct.toFixed(0)}% need a manager’s PIN.`,
      403,
      [
        {
          field: 'managerPin',
          message: 'Manager approval needed',
          limitPercent: limitPct.toFixed(2),
          requestedPercent: pct.toFixed(2),
        },
      ],
    );
  }

  /** Cart lines → priced, validated rows. Prices come from the menu, not the client. */
  private async resolveLines(
    restaurantId: string,
    dto: UpsertPosOrderDto,
    offline = false,
  ) {
    const ids = [
      ...new Set(
        dto.lines.map((l) => l.menuItemId).filter((x): x is string => !!x),
      ),
    ];
    const items = ids.length
      ? await this.prisma.menuItem.findMany({
          where: {
            id: { in: ids },
            restaurantId,
            archivedAt: null,
            isSystem: false,
          },
          select: {
            id: true,
            name: true,
            price: true,
            isAvailable: true,
            openPrice: true,
            taxClass: true,
          },
        })
      : [];
    const byId = new Map(items.map((i) => [i.id, i]));
    const missing = dto.lines
      .map((l, index) => ({ l, index }))
      .filter(({ l }) => l.menuItemId && !byId.has(l.menuItemId));
    if (missing.length) {
      throw AppException.unprocessable(
        ErrorCode.MENU_ITEM_NOT_FOUND,
        'Some items are no longer for sale. Remove them and try again.',
        missing.map(({ l, index }) => ({
          field: `lines.${index}.menuItemId`,
          menuItemId: l.menuItemId,
          message: 'Not for sale',
        })),
      );
    }
    const unavailable = offline ? [] : items.filter((i) => !i.isAvailable);
    if (unavailable.length) {
      throw AppException.conflict(
        ErrorCode.MENU_ITEM_UNAVAILABLE,
        `${unavailable.map((i) => i.name).join(', ')} ${unavailable.length === 1 ? 'is' : 'are'} switched off right now.`,
        unavailable.map((i) => ({
          field: 'lines',
          menuItemId: i.id,
          message: `${i.name} is unavailable`,
          available: 0,
        })),
      );
    }

    const needsQuick = dto.lines.some((l) => !l.menuItemId);
    const quick = needsQuick
      ? await this.prisma.$transaction((tx) => quickSaleItem(tx, restaurantId))
      : null;

    return dto.lines.map((l, index) => {
      const item = l.menuItemId ? byId.get(l.menuItemId)! : null;
      const openPrice = !item || item.openPrice;
      if (openPrice && !l.unitPrice) {
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          item
            ? `Enter a price for ${item.name}.`
            : 'Enter a price for the quick sale.',
          [{ field: `lines.${index}.unitPrice`, message: 'Price required' }],
        );
      }
      const unitPrice = openPrice
        ? money(new Decimal(l.unitPrice!))
        : item!.price;
      return {
        menuItemId: item ? item.id : quick!.id,
        quantity: l.quantity,
        unitPrice,
        notes: l.notes?.trim() || null,
        modifiers: (l.modifiers ?? []).map((m) => m.trim()).filter(Boolean),
        nameOverride: item
          ? openPrice && l.name
            ? l.name
            : null
          : l.name || 'Quick sale',
        taxClass: (item?.taxClass ?? TaxClass.STANDARD) as TaxClass,
        discount: l.discount
          ? this.discountInput(l.discount, `lines.${index}.discount.value`)
          : null,
      };
    });
  }

  async hold(
    restaurantId: string,
    actor: PosActor,
    orderId: string,
    label?: string | null,
  ) {
    const order = await this.load(this.prisma, restaurantId, orderId);
    if (order.status !== DbOrderStatus.DRAFT)
      throw notEditable('Only an open sale can be put on hold.');
    await this.prisma.$transaction((tx) =>
      moveOrder(tx, order, OrderStatus.HELD, staff(actor), {
        data: { heldLabel: label?.trim() || null },
      }),
    );
    return this.get(restaurantId, orderId);
  }

  async recall(restaurantId: string, actor: PosActor, orderId: string) {
    const shift = await requireOpenShift(
      this.prisma,
      restaurantId,
      actor.userId,
    );
    const order = await this.load(this.prisma, restaurantId, orderId);
    if (order.status !== DbOrderStatus.HELD)
      throw notEditable('This sale isn’t on hold.');
    await this.prisma.$transaction((tx) =>
      moveOrder(tx, order, OrderStatus.DRAFT, staff(actor), {
        data: {
          cashierId: actor.userId,
          shiftId: shift.id,
          registerId: shift.registerId,
        },
      }),
    );
    return this.get(restaurantId, orderId);
  }

  /** Before payment only: the sale is dropped (kept for the audit, never billed). */
  async void(
    restaurantId: string,
    actor: PosActor,
    orderId: string,
    reason: string,
  ) {
    const order = await this.load(this.prisma, restaurantId, orderId);
    const voidable: DbOrderStatus[] = [
      DbOrderStatus.DRAFT,
      DbOrderStatus.HELD,
      DbOrderStatus.PENDING_PAYMENT,
    ];
    if (order.paidAt || !voidable.includes(order.status)) {
      throw notEditable(
        order.paidAt
          ? 'This sale is paid — refund it instead.'
          : 'This sale can no longer be voided.',
      );
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await moveOrder(tx, order, OrderStatus.CANCELLED, staff(actor), {
        data: { voidReason: reason, cancelledAt: now },
        changedAt: now,
      });
      await this.audit.record(
        {
          category: AuditCategory.POS,
          action: 'pos.void',
          restaurantId,
          entity: {
            type: 'Order',
            id: orderId,
            label: order.receiptNo ?? saleRef(orderId),
          },
          reason,
          changes: {
            status: { from: order.status, to: OrderStatus.CANCELLED },
          },
          metadata: { total: order.totalAmount.toFixed(2) },
        },
        { db: tx },
      );
    });
    if (order.status === DbOrderStatus.PENDING_PAYMENT) {
      this.events.emitPosPendingResolved({
        restaurantId,
        orderId,
        outcome: 'CANCELLED',
      });
    }
    return this.get(restaurantId, orderId);
  }

  // --- Payment -------------------------------------------------------------------------

  /**
   * Takes payment in one transaction: totals recomputed, tenders checked,
   * stock checked (oversell), receipt number + pickup token issued, payments
   * recorded, then the sale goes to the kitchen or straight to paid. A retry
   * with the same idempotency key returns the first result.
   */
  async pay(
    restaurantId: string,
    actor: PosActor,
    orderId: string,
    dto: PayPosOrderDto,
    opts: {
      /**
       * Replaying a sale made offline: the goods already left the shop, so
       * availability / oversell can't refuse it (stock may go negative and
       * the sale is flagged for review). Dated when it was rung up.
       */
      offline?: { soldAt: Date; offlineRef: string };
    } = {},
  ): Promise<PosPayResult> {
    const prior = await this.prisma.order.findFirst({
      where: { restaurantId, payIdempotencyKey: dto.idempotencyKey },
      select: { id: true },
    });
    if (prior) return this.replay(restaurantId, orderId, prior.id);

    const shift = await requireOpenShift(
      this.prisma,
      restaurantId,
      actor.userId,
    );
    const outbox = new StockOutbox();
    let outcome:
      | { replayed: true }
      | {
          replayed: false;
          toKitchen: boolean;
          wasPending: boolean;
          change: Decimal;
          tracked: string[];
        };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<
          Array<{
            status: string;
            source: string;
            paidAt: Date | null;
            payIdempotencyKey: string | null;
          }>
        >`
          SELECT status::text AS status, source::text AS source, "paidAt", "payIdempotencyKey" FROM "Order"
          WHERE id = ${orderId} AND "restaurantId" = ${restaurantId}
          FOR UPDATE`;
        if (!locked) {
          throw AppException.notFound(
            ErrorCode.ORDER_NOT_FOUND,
            'That sale doesn’t exist.',
          );
        }
        if (locked.paidAt) {
          if (locked.payIdempotencyKey === dto.idempotencyKey)
            return { replayed: true } as const;
          throw notEditable('This sale has already been paid.');
        }
        if (locked.status === DbOrderStatus.HELD) {
          throw notEditable('Recall this sale before taking payment.');
        }
        // A counter-QR order sent to the kitchen before payment is settled
        // where it stands: it's already cooking (or ready), so it doesn't move.
        const inKitchen =
          locked.source === DbOrderSource.COUNTER_QR &&
          (
            [
              DbOrderStatus.PLACED,
              DbOrderStatus.ACCEPTED,
              DbOrderStatus.PREPARING,
              DbOrderStatus.READY,
            ] as string[]
          ).includes(locked.status);
        if (
          !inKitchen &&
          locked.status !== DbOrderStatus.DRAFT &&
          locked.status !== DbOrderStatus.PENDING_PAYMENT
        ) {
          throw notEditable(
            locked.status === DbOrderStatus.EXPIRED
              ? 'This order waited too long and lapsed. Ring it up as a new sale.'
              : undefined,
          );
        }

        const order = await this.load(tx, restaurantId, orderId);
        const settings = await tx.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: settingsSelect,
        });
        if (!order.items.length) {
          throw AppException.unprocessable(
            ErrorCode.VALIDATION_FAILED,
            'This sale has no items.',
          );
        }
        const priced = pricingOf(order, settings);
        const { tenders, change } = settleTenders(
          priced.total,
          dto.payments.map((p) => ({
            method: p.method,
            amount: new Decimal(p.amount),
            tendered: p.tendered ? new Decimal(p.tendered) : null,
            reference: p.reference ?? null,
          })),
        );

        const gone = order.items.filter(
          (i) =>
            !opts.offline &&
            !i.menuItem.isSystem &&
            (!i.menuItem.isAvailable || i.menuItem.archivedAt),
        );
        if (gone.length) {
          throw AppException.conflict(
            ErrorCode.MENU_ITEM_UNAVAILABLE,
            `${gone.map((i) => i.menuItem.name).join(', ')} ${gone.length === 1 ? 'is' : 'are'} no longer available. Remove ${gone.length === 1 ? 'it' : 'them'} to continue.`,
            gone.map((i) => ({
              field: 'lines',
              menuItemId: i.menuItemId,
              message: 'Unavailable',
              available: 0,
            })),
          );
        }
        // Module 10: never sell what isn't there (locks the stock rows).
        // An order already in the kitchen holds its stock already.
        if (!inKitchen && !opts.offline)
          await this.inventory.assertCanFulfil(
            tx,
            restaurantId,
            order.items.map((i) => ({
              menuItemId: i.menuItemId,
              quantity: i.quantity,
            })),
            order.items.map((i) => i.menuItem),
          );

        // Offline sales belong to the day (and tax year) they happened.
        const now = opts.offline?.soldAt ?? new Date();
        const receiptNo = await nextReceiptNumber(tx, restaurantId, now);
        const toKitchen =
          !inKitchen &&
          settings.kitchenEnabled &&
          order.items.some((i) => goesToKitchen(i.menuItem));
        // Counter-QR orders got their token when the customer ordered.
        const pickupToken =
          order.pickupToken ??
          (toKitchen
            ? await nextPickupToken(tx, restaurantId, now, settings.timezone)
            : null);

        for (const [index, t] of tenders.entries()) {
          const first = index === 0;
          await tx.payment.create({
            data: {
              restaurantId,
              orderId,
              amount: t.amount,
              method: t.method,
              status: DbPaymentStatus.PAID,
              source: DbPaymentSource.POS,
              provider: DbPaymentProvider.MANUAL,
              providerRef: t.reference,
              methodLabel: PAYMENT_METHOD_LABEL[t.method],
              tenderedAmount: t.tendered,
              changeGiven: t.change,
              receivedByUserId: actor.userId,
              shiftId: shift.id,
              // The first tender carries the receipt and the bill snapshot,
              // so the public receipt link works for register sales too.
              receiptNumber: first ? receiptNo : null,
              receiptEmail: first ? (dto.receiptEmail ?? null) : null,
              subtotal: first ? priced.taxableAmount : ZERO,
              taxAmount: first ? priced.taxAmount : ZERO,
              serviceCharge: first ? priced.serviceCharge : ZERO,
            },
          });
        }

        const snapshot = totalsView(priced, settings.taxInclusive);
        const paidData = {
          paidAt: now,
          receiptNo,
          payIdempotencyKey: dto.idempotencyKey,
          pickupToken,
          cashierId: actor.userId,
          shiftId: shift.id,
          registerId: shift.registerId,
          subtotal: priced.subtotal,
          discountTotal: priced.discountTotal,
          taxAmount: priced.taxAmount,
          serviceCharge: priced.serviceCharge,
          totalAmount: priced.total,
          totalsSnapshot: snapshot as unknown as Prisma.InputJsonValue,
          expiresAt: null,
          ...(opts.offline ? { offlineRef: opts.offline.offlineRef } : {}),
        } satisfies Prisma.OrderUncheckedUpdateManyInput;
        if (inKitchen) {
          // Compare-and-set on "still unpaid", like moveOrder's status check.
          const { count } = await tx.order.updateMany({
            where: { id: orderId, restaurantId, paidAt: null },
            data: paidData,
          });
          if (!count) throw notEditable('This sale has already been paid.');
        } else {
          await moveOrder(
            tx,
            order,
            toKitchen ? OrderStatus.PLACED : OrderStatus.BILLED,
            staff(actor),
            {
              changedAt: now,
              data: { ...paidData, ...(toKitchen ? {} : { servedAt: now }) },
            },
          );
        }
        // Nothing to cook: it leaves the shop now, so stock goes now.
        if (!toKitchen && !inKitchen) {
          await this.inventory.deductForOrder(
            tx,
            restaurantId,
            orderId,
            actor.userId,
            outbox,
          );
        }
        await this.audit.record(
          {
            category: AuditCategory.POS,
            action: 'pos.sale',
            restaurantId,
            entity: { type: 'Order', id: orderId, label: receiptNo },
            summary: `${(await this.audit.nameOf(actor.userId)) ?? 'Someone'} sold ${receiptNo} for ${priced.total.toFixed(2)}`,
            metadata: {
              total: priced.total.toFixed(2),
              tenders: tenders.map((t) => ({
                method: t.method,
                amount: t.amount.toFixed(2),
              })),
              ...(opts.offline ? { offlineRef: opts.offline.offlineRef } : {}),
            },
          },
          { db: tx },
        );
        return {
          replayed: false,
          toKitchen,
          wasPending: order.source === DbOrderSource.COUNTER_QR,
          change,
          tracked: order.items
            .filter((i) => i.menuItem.trackingMode !== 'NONE')
            .map((i) => i.menuItemId),
        } as const;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        // The same key was just used for another sale on another screen.
        const winner = await this.prisma.order.findFirst({
          where: { restaurantId, payIdempotencyKey: dto.idempotencyKey },
          select: { id: true },
        });
        if (winner) return this.replay(restaurantId, orderId, winner.id);
      }
      throw error;
    }

    if (outcome.replayed) return this.replay(restaurantId, orderId, orderId);
    const done = outcome as Extract<typeof outcome, { replayed: false }>;

    await this.inventory.flush(outbox);
    const order = await this.get(restaurantId, orderId);
    if (done.toKitchen) {
      if (order.pickupToken !== null) {
        this.events.emitBoardToken(restaurantId, {
          token: order.pickupToken,
          state: 'PREPARING',
        });
      }
      this.events.emitOrderCreated({
        restaurantId,
        orderId,
        tableId: null,
        status: OrderStatus.PLACED,
        source: OrderSource.POS,
      });
      // The kitchen now holds these portions — open menus recount "Only N left".
      void this.menuSync
        .announceDishes(restaurantId, done.tracked, { onlyTracked: true })
        .catch(() => undefined);
    }
    if (done.wasPending) {
      this.events.emitPosPendingResolved({
        restaurantId,
        orderId,
        outcome: 'PAID',
      });
    }
    this.events.emitPosOrderPaid({
      restaurantId,
      orderId,
      receiptNo: order.receiptNo,
      total: order.totals.total,
      shiftId: shift.id,
      pickupToken: order.pickupToken,
    });
    return { order, change: done.change.toFixed(2), replayed: false };
  }

  private async replay(
    restaurantId: string,
    requestedId: string,
    paidId: string,
  ): Promise<PosPayResult> {
    if (paidId !== requestedId) {
      throw AppException.conflict(
        ErrorCode.RESOURCE_CONFLICT,
        'This payment attempt was already used for another sale. Please try again.',
      );
    }
    const order = await this.get(restaurantId, paidId);
    const change = order.payments.reduce(
      (s, p) => s.add(p.change ?? '0'),
      new Decimal(0),
    );
    return { order, change: change.toFixed(2), replayed: true };
  }

  /** Counter hand-over of a ready takeaway: READY → SERVED → BILLED (it's paid). */
  async collect(restaurantId: string, actor: PosActor, orderId: string) {
    const order = await this.load(this.prisma, restaurantId, orderId);
    if (order.status !== DbOrderStatus.READY) {
      throw notEditable(
        order.status === DbOrderStatus.SERVED ||
          order.status === DbOrderStatus.BILLED
          ? 'This order was already collected.'
          : 'This order isn’t ready yet.',
      );
    }
    const now = new Date();
    const events = await this.prisma.$transaction(async (tx) => {
      const served = await moveOrder(
        tx,
        order,
        OrderStatus.SERVED,
        staff(actor),
        {
          changedAt: now,
          data: { servedAt: now },
        },
      );
      if (!order.paidAt) return [served];
      const billed = await moveOrder(
        tx,
        { ...order, status: DbOrderStatus.SERVED },
        OrderStatus.BILLED,
        { type: 'SYSTEM' },
        { changedAt: now, trusted: true },
      );
      return [served, billed];
    });
    events.forEach((e) => this.events.emitOrderStatusChanged(e));
    return this.get(restaurantId, orderId);
  }

  // --- Refunds -------------------------------------------------------------------------

  /**
   * Gives money back on a paid sale — whole lines (with an optional restock)
   * or a plain amount. Always needs a manager: an admin acting themselves, or
   * a cashier with a manager's PIN. Cash comes out of the refunder's drawer.
   */
  async refund(
    restaurantId: string,
    actor: PosActor,
    orderId: string,
    dto: RefundPosOrderDto,
  ): Promise<PosOrderView> {
    const byLines = !!dto.lines?.length;
    if (byLines === !!dto.amount) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'Refund either some items or an amount.',
        [
          {
            field: byLines ? 'amount' : 'lines',
            message: 'Give one of lines or amount',
          },
        ],
      );
    }
    let approver: string;
    if (isManager(actor)) approver = actor.userId;
    else if (dto.managerPin) {
      approver = (
        await this.pins.verify(restaurantId, actor.userId, dto.managerPin)
      ).id;
    } else {
      throw AppException.forbidden(
        ErrorCode.MANAGER_PIN_REQUIRED,
        'Refunds need a manager’s PIN.',
      );
    }
    const shift = await this.prisma.posShift.findFirst({
      where: { restaurantId, cashierId: actor.userId, status: 'OPEN' },
      select: { id: true },
    });

    const outbox = new StockOutbox();
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "Order" WHERE id = ${orderId} AND "restaurantId" = ${restaurantId} FOR UPDATE`;
      const order = await this.load(tx, restaurantId, orderId);
      if (!order.paidAt) {
        throw notEditable(
          'This sale hasn’t been paid, so there is nothing to refund.',
        );
      }
      if (order.status === DbOrderStatus.PLACED) {
        throw notEditable(
          'The kitchen hasn’t started this order yet — ask them to reject it, then refund.',
        );
      }
      const paid = order.payments.reduce((s, p) => s.add(p.amount), ZERO);
      const refunded = order.payments.reduce(
        (s, p) => s.add(p.refundedAmount),
        ZERO,
      );

      // How much, and which quantities.
      let amount: Decimal;
      const lineRefunds: Array<{
        orderItemId: string;
        quantity: number;
        lineQuantity: number;
      }> = [];
      if (byLines) {
        const settings = await tx.restaurant.findUniqueOrThrow({
          where: { id: restaurantId },
          select: settingsSelect,
        });
        const snapshot = order.totalsSnapshot as unknown as PosTotals | null;
        const priced = pricingOf(order, {
          ...settings,
          // What the customer actually paid decides the refund, not today's settings.
          taxInclusive: snapshot?.taxInclusive ?? settings.taxInclusive,
        });
        const total = new Decimal(snapshot?.total ?? priced.total);
        const netSum = priced.lines.reduce((s, l) => s.add(l.net), ZERO);
        amount = ZERO;
        const wanted = new Map<string, number>();
        for (const l of dto.lines!)
          wanted.set(l.lineId, (wanted.get(l.lineId) ?? 0) + l.quantity);
        for (const [lineId, qty] of wanted) {
          const index = order.items.findIndex((i) => i.id === lineId);
          const item = order.items[index];
          if (!item) {
            throw AppException.unprocessable(
              ErrorCode.ORDER_ITEM_MISMATCH,
              'One of those items isn’t on this sale.',
              [{ field: 'lines', message: 'Not on this sale', lineId }],
            );
          }
          if (qty > item.quantity - item.refundedQty) {
            throw AppException.unprocessable(
              ErrorCode.REFUND_EXCEEDS_PAID,
              `Only ${item.quantity - item.refundedQty} × ${item.nameOverride ?? item.menuItem.name} can still be refunded.`,
              [
                {
                  field: 'lines',
                  message: 'Too many',
                  lineId,
                  refundable: item.quantity - item.refundedQty,
                },
              ],
            );
          }
          // The line's share of what was paid (incl. its tax and service).
          const net = priced.lines[index]!.net;
          if (netSum.gt(0)) {
            amount = amount.add(
              total.mul(net).mul(qty).div(netSum.mul(item.quantity)),
            );
          }
          lineRefunds.push({
            orderItemId: item.id,
            quantity: qty,
            lineQuantity: item.quantity,
          });
        }
        amount = money(amount);
        const everything = order.items.every(
          (i) => i.quantity - i.refundedQty === (wanted.get(i.id) ?? 0),
        );
        // The last refund takes whatever rounding left behind.
        if (everything) amount = paid.sub(refunded);
      } else {
        amount = money(new Decimal(dto.amount!));
      }

      const allocations = allocateRefund(
        order.payments.map((p) => ({
          id: p.id,
          method: p.method as PaymentMethod,
          amount: p.amount,
          refunded: p.refundedAmount,
        })),
        amount,
      );
      if (allocations.some((a) => a.method === PaymentMethod.CASH) && !shift) {
        throw AppException.forbidden(
          ErrorCode.SHIFT_REQUIRED,
          'Open a shift to give cash back — it comes out of your drawer.',
        );
      }

      for (const a of allocations) {
        const p = order.payments.find((x) => x.id === a.paymentId)!;
        const newRefunded = p.refundedAmount.add(a.amount);
        await tx.payment.update({
          where: { id: p.id },
          data: {
            refundedAmount: newRefunded,
            status: newRefunded.gte(p.amount)
              ? DbPaymentStatus.REFUNDED
              : DbPaymentStatus.PARTIALLY_REFUNDED,
          },
        });
        await tx.refund.create({
          data: {
            paymentId: p.id,
            orderId,
            amount: a.amount,
            method: a.method,
            reason: dto.reason,
            status: 'PROCESSED',
            restock: dto.restock && byLines,
            lines: byLines
              ? (lineRefunds.map((l) => ({
                  orderItemId: l.orderItemId,
                  quantity: l.quantity,
                })) as Prisma.InputJsonValue)
              : undefined,
            shiftId: shift?.id ?? null,
            approvedById: approver,
            issuedById: actor.userId,
          },
        });
      }
      for (const l of lineRefunds) {
        // Guarded increment: a racing refund can never push a line past its quantity.
        const { count } = await tx.orderItem.updateMany({
          where: {
            id: l.orderItemId,
            refundedQty: { lte: l.lineQuantity - l.quantity },
          },
          data: { refundedQty: { increment: l.quantity } },
        });
        if (!count) throw notEditable('Someone just refunded these items.');
      }
      if (dto.restock && byLines && order.stockDeductedAt) {
        await this.inventory.returnLines(
          tx,
          restaurantId,
          orderId,
          lineRefunds,
          actor.userId,
          outbox,
        );
      }
      // Fail safe: a refund that can't be logged doesn't happen (same tx).
      await this.audit.record(
        {
          category: AuditCategory.POS,
          action: 'pos.refund',
          restaurantId,
          entity: {
            type: 'Order',
            id: orderId,
            label: order.receiptNo ?? saleRef(orderId),
          },
          reason: dto.reason,
          metadata: {
            amount: amount.toFixed(2),
            restock: dto.restock,
            lines: lineRefunds.map((l) => ({
              orderItemId: l.orderItemId,
              quantity: l.quantity,
            })),
            ...(approver
              ? {
                  approvedById: approver,
                  approvedBy: await this.audit.nameOf(approver),
                }
              : {}),
          },
          vars: { amount: amount.toFixed(2) },
        },
        { db: tx },
      );
    });
    await this.inventory.flush(outbox);
    return this.get(restaurantId, orderId);
  }

  // --- Lists & receipts ----------------------------------------------------------------

  async list(restaurantId: string, actor: PosActor, query: PosOrdersQueryDto) {
    const settings = await this.settings(restaurantId);
    const view = query.view ?? 'today';
    let where: Prisma.OrderWhereInput;
    if (view === 'open') {
      where = { status: DbOrderStatus.DRAFT, cashierId: actor.userId };
    } else if (view === 'held') {
      where = { status: DbOrderStatus.HELD };
    } else if (view === 'pending') {
      // Waiting at the counter, plus phone orders already cooking unpaid.
      where = {
        paidAt: null,
        OR: [
          { status: DbOrderStatus.PENDING_PAYMENT },
          {
            source: DbOrderSource.COUNTER_QR,
            status: { in: UNPAID_COUNTER_STATUSES },
          },
        ],
      };
    } else if (view === 'shift') {
      const shift = await requireOpenShift(
        this.prisma,
        restaurantId,
        actor.userId,
      );
      where = { shiftId: shift.id, paidAt: { not: null } };
    } else {
      const [{ start }] = await this.prisma.$queryRaw<Array<{ start: Date }>>`
        SELECT (date_trunc('day', now() AT TIME ZONE ${settings.timezone}) AT TIME ZONE ${settings.timezone}) AS start`;
      where = {
        source: { in: [DbOrderSource.POS, DbOrderSource.COUNTER_QR] },
        OR: [
          { paidAt: { gte: start } },
          { status: DbOrderStatus.CANCELLED, cancelledAt: { gte: start } },
        ],
      };
    }
    const q = query.q?.trim();
    const search: Prisma.OrderWhereInput | null = q
      ? /^\d{1,4}$/.test(q)
        ? {
            OR: [
              { pickupToken: Number(q) },
              { receiptNo: { endsWith: q.padStart(6, '0') } },
            ],
          }
        : /^[A-Za-z0-9]{4}$/.test(q)
          ? {
              OR: [
                { counterCode: q.toUpperCase() },
                { receiptNo: { contains: q, mode: 'insensitive' } },
              ],
            }
          : { receiptNo: { contains: q, mode: 'insensitive' } }
      : null;
    const rows = await this.prisma.order.findMany({
      where: { restaurantId, ...where, ...(search ? { AND: [search] } : {}) },
      orderBy: { updatedAt: 'desc' },
      take: 100,
      include: orderInclude,
    });
    return rows.map((r) => this.view(r, settings));
  }

  async receipt(
    restaurantId: string,
    orderId: string,
    copy: boolean,
  ): Promise<PosReceipt> {
    const [order, r] = await Promise.all([
      this.load(this.prisma, restaurantId, orderId),
      this.prisma.restaurant.findUniqueOrThrow({ where: { id: restaurantId } }),
    ]);
    if (!order.paidAt) {
      throw AppException.notFound(
        ErrorCode.RECEIPT_NOT_FOUND,
        'A receipt is printed once the sale is paid.',
      );
    }
    if (copy) {
      // A duplicate receipt is a classic fraud lever: every copy is logged.
      await this.audit.record({
        category: AuditCategory.POS,
        action: 'pos.reprint',
        restaurantId,
        entity: {
          type: 'Order',
          id: order.id,
          label: order.receiptNo ?? order.offlineRef ?? saleRef(order.id),
        },
      });
    }
    const view = this.view(order, r);
    const first = order.payments[0];
    return {
      copy,
      restaurant: {
        name: r.name,
        address: [r.addressLine1, r.addressLine2, r.city, r.postalCode]
          .filter(Boolean)
          .join(', '),
        phone: r.phone,
        taxId: null,
      },
      header: r.receiptHeader,
      footer: r.receiptFooter,
      receiptNo: order.receiptNo,
      offlineRef: order.offlineRef,
      issuedAt: order.paidAt.toISOString(),
      cashier: view.cashier,
      register: order.register
        ? `${order.register.name} (${order.register.code})`
        : null,
      orderType: view.orderType,
      pickupToken: order.pickupToken,
      table: order.table?.label ?? null,
      lines: view.lines.map((l) => ({
        name: l.name,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        total: money(new Decimal(l.unitPrice).mul(l.quantity)).toFixed(2),
        discount: l.lineDiscount,
        modifiers: l.modifiers,
        notes: l.notes,
      })),
      totals: view.totals,
      discountReason: order.discountReason,
      payments: view.payments.map((p) => ({
        method: p.method,
        amount: p.amount,
        tendered: p.tendered,
        change: p.change,
        reference: p.reference,
      })),
      refunds: view.refunds.map((x) => ({
        amount: x.amount,
        method: x.method,
        reason: x.reason,
        createdAt: x.createdAt,
      })),
      currency: r.currency,
      publicUrl: first ? this.receipts.linkFor(first.id) : null,
    };
  }

  private view(order: OrderRow, settings: Settings): PosOrderView {
    const snapshot = order.totalsSnapshot as unknown as PosTotals | null;
    const totals =
      order.paidAt && snapshot
        ? snapshot
        : totalsView(pricingOf(order, settings), settings.taxInclusive);
    return {
      id: order.id,
      status: order.status as OrderStatus,
      orderType: order.orderType as OrderType,
      source: order.source as OrderSource,
      lines: order.items.map((i) => ({
        id: i.id,
        menuItemId: i.menuItemId,
        name: i.nameOverride ?? i.menuItem.name,
        quantity: i.quantity,
        unitPrice: i.unitPrice.toFixed(2),
        notes: i.notes,
        modifiers: i.modifiers,
        lineDiscount: i.lineDiscount.toFixed(2),
        lineTotal: money(i.unitPrice.mul(i.quantity))
          .sub(i.lineDiscount)
          .toFixed(2),
        refundedQty: i.refundedQty,
        taxClass: i.menuItem.taxClass as TaxClass,
        goesToKitchen: goesToKitchen(i.menuItem),
      })),
      totals,
      discount:
        order.discountTotal.gt(0) || order.discountType
          ? {
              type: (order.discountType ?? DiscountType.AMOUNT) as DiscountType,
              value: (order.discountValue ?? ZERO).toFixed(2),
              reason: order.discountReason ?? '',
              approvedBy: order.discountApprovedBy
                ? personName(order.discountApprovedBy)
                : null,
            }
          : null,
      table: order.table,
      heldLabel: order.heldLabel,
      customerName: order.customerName,
      pickupToken: order.pickupToken,
      counterCode: order.counterCode,
      receiptNo: order.receiptNo,
      offlineRef: order.offlineRef,
      cashier: order.cashier ? personName(order.cashier) : null,
      payments: order.payments.map((p) => ({
        id: p.id,
        method: p.method as PaymentMethod,
        amount: p.amount.toFixed(2),
        tendered: p.tenderedAmount?.toFixed(2) ?? null,
        change: p.changeGiven?.toFixed(2) ?? null,
        reference: p.providerRef,
        refunded: p.refundedAmount.toFixed(2),
        createdAt: p.createdAt.toISOString(),
      })),
      refunds: order.refunds.map((x) => ({
        id: x.id,
        amount: x.amount.toFixed(2),
        method: (x.method ?? PaymentMethod.OTHER) as PaymentMethod,
        reason: x.reason,
        restock: x.restock,
        approvedBy: x.approvedBy ? personName(x.approvedBy) : null,
        createdAt: x.createdAt.toISOString(),
      })),
      paidAt: order.paidAt?.toISOString() ?? null,
      createdAt: order.createdAt.toISOString(),
      expiresAt: order.expiresAt?.toISOString() ?? null,
    };
  }
}
