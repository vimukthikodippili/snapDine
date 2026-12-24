import { Injectable } from '@nestjs/common';
import {
  OrderStatus as DbOrderStatus,
  PaymentMethod as DbPaymentMethod,
  PaymentStatus as DbPaymentStatus,
  Prisma,
  ShiftStatus as DbShiftStatus,
} from '@prisma/client';
import {
  CashMovementType,
  ErrorCode,
  OrderStatus,
  OrderType,
  PaymentMethod,
  PosTotals,
  ShiftStatus,
  ShiftView,
  TaxClass,
  ZReport,
} from '@snapdine/types';
import { AuditCategory, AuditSeverity } from '@snapdine/types';
import { AuditService } from '../audit/audit.service';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { money } from '../payments/billing.service';
import { moveOrder } from '../orders/order-transitions';
import { CashMovementDto, CloseShiftDto, OpenShiftDto } from './dto/pos.dto';
import { expectedCash } from './pos-pricing';
import {
  isManager,
  PERSON,
  personName,
  PosActor,
  requireOpenShift,
  registerName,
  shiftRegisterName,
} from './pos-support';

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;
const ZERO = new Decimal(0);
const sum = (values: Array<Decimal | null | undefined>) =>
  values.reduce<Decimal>((s, v) => (v ? s.add(v) : s), ZERO);

const shiftInclude = {
  register: { select: { id: true, name: true, code: true } },
  cashier: { select: { id: true, ...PERSON.select } },
  cashMovements: {
    orderBy: { createdAt: 'asc' },
    include: { actor: PERSON },
  },
} satisfies Prisma.PosShiftInclude;
type ShiftRow = Prisma.PosShiftGetPayload<{ include: typeof shiftInclude }>;

/** Money that counts as taken: paid (even if later refunded — refunds are separate). */
const TAKEN: Prisma.EnumPaymentStatusFilter = {
  in: [
    DbPaymentStatus.PAID,
    DbPaymentStatus.PARTIALLY_REFUNDED,
    DbPaymentStatus.REFUNDED,
  ],
};

@Injectable()
export class PosShiftsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async current(
    restaurantId: string,
    userId: string,
  ): Promise<ShiftView | null> {
    const shift = await this.prisma.posShift.findFirst({
      where: { restaurantId, cashierId: userId, status: DbShiftStatus.OPEN },
      include: shiftInclude,
    });
    return shift ? this.view(shift) : null;
  }

  async list(
    restaurantId: string,
    actor: PosActor,
    limit = 30,
  ): Promise<ShiftView[]> {
    const rows = await this.prisma.posShift.findMany({
      where: {
        restaurantId,
        ...(isManager(actor) ? {} : { cashierId: actor.userId }),
      },
      orderBy: { openedAt: 'desc' },
      take: limit,
      include: shiftInclude,
    });
    return Promise.all(rows.map((r) => this.view(r)));
  }

  async open(
    restaurantId: string,
    actor: PosActor,
    dto: OpenShiftDto,
  ): Promise<ShiftView> {
    const register = await this.prisma.register.findFirst({
      where: { id: dto.registerId, restaurantId },
    });
    if (!register) {
      throw AppException.notFound(
        ErrorCode.REGISTER_NOT_FOUND,
        'That register doesn’t exist.',
      );
    }
    if (!register.isActive) {
      throw AppException.conflict(
        ErrorCode.REGISTER_NOT_FOUND,
        `${register.name} has been switched off. Ask a manager to turn it back on.`,
      );
    }
    try {
      const shift = await this.prisma.$transaction(async (tx) => {
        const created = await tx.posShift.create({
          data: {
            restaurantId,
            registerId: register.id,
            cashierId: actor.userId,
            openingFloat: new Decimal(dto.openingFloat),
          },
          include: shiftInclude,
        });
        await this.audit.record(
          {
            category: AuditCategory.POS,
            action: 'pos.shift_opened',
            restaurantId,
            entity: { type: 'PosShift', id: created.id, label: register.name },
            metadata: {
              registerId: register.id,
              openingFloat: dto.openingFloat,
            },
            vars: { amount: dto.openingFloat },
          },
          { db: tx },
        );
        return created;
      });
      return this.view(shift);
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw await this.alreadyOpen(restaurantId, actor.userId, register.id);
    }
  }

  /** 409 naming who has it open, so the cashier knows whom to ask. */
  private async alreadyOpen(
    restaurantId: string,
    userId: string,
    registerId: string,
  ) {
    const [mine, onRegister] = await Promise.all([
      this.prisma.posShift.findFirst({
        where: { restaurantId, cashierId: userId, status: DbShiftStatus.OPEN },
        include: { register: { select: { name: true } } },
      }),
      this.prisma.posShift.findFirst({
        where: { restaurantId, registerId, status: DbShiftStatus.OPEN },
        include: { cashier: PERSON },
      }),
    ]);
    if (mine) {
      return AppException.conflict(
        ErrorCode.SHIFT_ALREADY_OPEN,
        `You already have a shift open on ${mine.register.name}. Close it first.`,
        [
          {
            field: 'registerId',
            message: 'Already on shift',
            shiftId: mine.id,
          },
        ],
      );
    }
    return AppException.conflict(
      ErrorCode.SHIFT_ALREADY_OPEN,
      onRegister
        ? `${personName(onRegister.cashier)} is selling on this register right now.`
        : 'Someone is selling on this register right now.',
      [{ field: 'registerId', message: 'Register in use' }],
    );
  }

  async cashMovement(
    restaurantId: string,
    actor: PosActor,
    dto: CashMovementDto,
  ) {
    const shift = await requireOpenShift(
      this.prisma,
      restaurantId,
      actor.userId,
    );
    const amount = new Decimal(dto.amount);
    await this.prisma.$transaction(async (tx) => {
      if (dto.type === CashMovementType.PAID_OUT) {
        // Can't take out more cash than the drawer should hold.
        const figures = await this.drawer(tx, shift.id);
        if (amount.gt(expectedCash(figures))) {
          throw AppException.unprocessable(
            ErrorCode.INVALID_TENDER,
            `The drawer should only hold ${expectedCash(figures).toFixed(2)}.`,
            [{ field: 'amount', message: 'More than the drawer holds' }],
          );
        }
      }
      const row = await tx.cashMovement.create({
        data: {
          restaurantId,
          shiftId: shift.id,
          type: dto.type,
          amount,
          reason: dto.reason,
          actorId: actor.userId,
        },
      });
      await this.audit.record(
        {
          category: AuditCategory.POS,
          action: 'pos.cash_movement',
          restaurantId,
          entity: {
            type: 'PosShift',
            id: shift.id,
            label: await registerName(tx, shift.registerId),
          },
          reason: dto.reason,
          metadata: { movementId: row.id, type: dto.type, amount: dto.amount },
          vars: {
            amount: dto.amount,
            detail:
              dto.type === CashMovementType.PAID_IN ? 'paid in' : 'paid out',
          },
        },
        { db: tx },
      );
    });
    return this.current(restaurantId, actor.userId);
  }

  /**
   * Counts the drawer and closes the shift. Allowed even when the
   * subscription is suspended, so cash is never stranded in a register.
   * Open sales left on the shift are put on hold for later.
   */
  async close(
    restaurantId: string,
    actor: PosActor,
    shiftId: string,
    dto: CloseShiftDto,
  ): Promise<ZReport> {
    await this.prisma.$transaction(async (tx) => {
      const [locked] = await tx.$queryRaw<
        Array<{ id: string; status: string; cashierId: string }>
      >`
        SELECT id, status::text AS status, "cashierId" FROM "PosShift"
        WHERE id = ${shiftId} AND "restaurantId" = ${restaurantId}
        FOR UPDATE`;
      if (!locked) {
        throw AppException.notFound(
          ErrorCode.SHIFT_NOT_FOUND,
          'That shift doesn’t exist.',
        );
      }
      if (locked.cashierId !== actor.userId && !isManager(actor)) {
        throw AppException.forbidden(
          ErrorCode.AUTH_FORBIDDEN_ROLE,
          'Only the cashier who opened this shift, or a manager, can close it.',
        );
      }
      if (locked.status !== DbShiftStatus.OPEN) {
        throw AppException.conflict(
          ErrorCode.SHIFT_NOT_OPEN,
          'This shift is already closed.',
        );
      }

      const figures = await this.drawer(tx, shiftId);
      const expected = expectedCash(figures);
      const counted = money(new Decimal(dto.countedCash));
      await tx.posShift.update({
        where: { id: shiftId },
        data: {
          status: DbShiftStatus.CLOSED,
          closedAt: new Date(),
          expectedCash: expected,
          countedCash: counted,
          variance: counted.sub(expected),
          closeNote: dto.note ?? null,
        },
      });

      const open = await tx.order.findMany({
        where: { shiftId, status: DbOrderStatus.DRAFT },
        select: { id: true, restaurantId: true, tableId: true, status: true },
      });
      for (const order of open) {
        await moveOrder(
          tx,
          order,
          OrderStatus.HELD,
          { type: 'STAFF', userId: actor.userId, role: actor.role },
          { data: { heldLabel: 'Left open at shift close' } },
        );
      }
      const variance = counted.sub(expected);
      await this.audit.record(
        {
          category: AuditCategory.POS,
          action: 'pos.shift_closed',
          restaurantId,
          entity: {
            type: 'PosShift',
            id: shiftId,
            label: await shiftRegisterName(tx, shiftId),
          },
          // A drawer that doesn't balance deserves a look.
          ...(variance.isZero() ? {} : { severity: AuditSeverity.WARNING }),
          metadata: {
            expected: expected.toFixed(2),
            counted: counted.toFixed(2),
            variance: variance.toFixed(2),
          },
          vars: { amount: variance.toFixed(2) },
        },
        { db: tx },
      );
    });
    return this.report(restaurantId, actor, shiftId);
  }

  /** Cash figures for the drawer of one shift. */
  private async drawer(
    db: Prisma.TransactionClient | PrismaService,
    shiftId: string,
  ) {
    const [shift, cashSales, cashRefunds, movements] = await Promise.all([
      db.posShift.findUniqueOrThrow({
        where: { id: shiftId },
        select: { openingFloat: true },
      }),
      db.payment.aggregate({
        where: { shiftId, method: DbPaymentMethod.CASH, status: TAKEN },
        _sum: { amount: true },
      }),
      db.refund.aggregate({
        where: { shiftId, method: DbPaymentMethod.CASH },
        _sum: { amount: true },
      }),
      db.cashMovement.groupBy({
        by: ['type'],
        where: { shiftId },
        _sum: { amount: true },
      }),
    ]);
    const moved = (t: CashMovementType) =>
      movements.find((m) => m.type === t)?._sum.amount ?? ZERO;
    return {
      openingFloat: shift.openingFloat,
      cashSales: cashSales._sum.amount ?? ZERO,
      cashRefunds: cashRefunds._sum.amount ?? ZERO,
      paidIn: moved(CashMovementType.PAID_IN),
      paidOut: moved(CashMovementType.PAID_OUT),
    };
  }

  async report(
    restaurantId: string,
    actor: PosActor,
    shiftId: string,
  ): Promise<ZReport> {
    const shift = await this.prisma.posShift.findFirst({
      where: {
        id: shiftId,
        restaurantId,
        ...(isManager(actor) ? {} : { cashierId: actor.userId }),
      },
      include: {
        ...shiftInclude,
        restaurant: { select: { name: true, currency: true } },
      },
    });
    if (!shift) {
      throw AppException.notFound(
        ErrorCode.SHIFT_NOT_FOUND,
        'That shift doesn’t exist.',
      );
    }

    const [sales, voids, payments, refunds, figures] = await Promise.all([
      this.prisma.order.findMany({
        where: { shiftId, paidAt: { not: null } },
        select: {
          orderType: true,
          subtotal: true,
          discountTotal: true,
          discountApprovedById: true,
          taxAmount: true,
          serviceCharge: true,
          totalAmount: true,
          receiptNo: true,
          paidAt: true,
          totalsSnapshot: true,
        },
        orderBy: { paidAt: 'asc' },
      }),
      this.prisma.order.findMany({
        where: { shiftId, status: DbOrderStatus.CANCELLED, paidAt: null },
        select: { totalAmount: true },
      }),
      this.prisma.payment.groupBy({
        by: ['method'],
        where: { shiftId, status: TAKEN },
        _sum: { amount: true },
        _count: { _all: true },
        orderBy: { method: 'asc' },
      }),
      this.prisma.refund.findMany({
        where: { shiftId },
        select: { amount: true, method: true },
      }),
      this.drawer(this.prisma, shiftId),
    ]);

    const gross = sum(sales.map((s) => s.subtotal));
    const discounts = sum(sales.map((s) => s.discountTotal));
    const tax = sum(sales.map((s) => s.taxAmount));
    const service = sum(sales.map((s) => s.serviceCharge));
    const total = sum(sales.map((s) => s.totalAmount));

    const byType = new Map<OrderType, { count: number; amount: Decimal }>();
    for (const s of sales) {
      const t = s.orderType as OrderType;
      const row = byType.get(t) ?? { count: 0, amount: ZERO };
      byType.set(t, {
        count: row.count + 1,
        amount: row.amount.add(s.totalAmount),
      });
    }
    const refundByMethod = new Map<PaymentMethod, Decimal>();
    for (const r of refunds) {
      const m = (r.method ?? PaymentMethod.OTHER) as PaymentMethod;
      refundByMethod.set(m, (refundByMethod.get(m) ?? ZERO).add(r.amount));
    }
    const withDiscount = sales.filter((s) => s.discountTotal.gt(0));
    const expected = shift.expectedCash ?? expectedCash(figures);
    const receipts = sales
      .map((s) => s.receiptNo)
      .filter((n): n is string => !!n);

    return {
      shift: await this.view(shift),
      restaurantName: shift.restaurant.name,
      currency: shift.restaurant.currency,
      generatedAt: new Date().toISOString(),
      sales: {
        count: sales.length,
        gross: gross.toFixed(2),
        discounts: discounts.toFixed(2),
        net: gross.sub(discounts).toFixed(2),
        tax: tax.toFixed(2),
        serviceCharge: service.toFixed(2),
        total: total.toFixed(2),
      },
      byMethod: payments.map((p) => ({
        method: p.method as PaymentMethod,
        count: p._count._all,
        amount: (p._sum.amount ?? ZERO).toFixed(2),
      })),
      byOrderType: [...byType.entries()].map(([orderType, v]) => ({
        orderType,
        count: v.count,
        amount: v.amount.toFixed(2),
      })),
      refunds: {
        count: refunds.length,
        amount: sum(refunds.map((r) => r.amount)).toFixed(2),
        byMethod: [...refundByMethod.entries()].map(([method, amount]) => ({
          method,
          amount: amount.toFixed(2),
        })),
      },
      voids: {
        count: voids.length,
        amount: sum(voids.map((v) => v.totalAmount)).toFixed(2),
      },
      discounts: {
        count: withDiscount.length,
        amount: discounts.toFixed(2),
        approved: withDiscount.filter((s) => s.discountApprovedById).length,
      },
      cash: {
        openingFloat: figures.openingFloat.toFixed(2),
        cashSales: figures.cashSales.toFixed(2),
        cashRefunds: figures.cashRefunds.toFixed(2),
        paidIn: figures.paidIn.toFixed(2),
        paidOut: figures.paidOut.toFixed(2),
        expected: expected.toFixed(2),
        counted: shift.countedCash?.toFixed(2) ?? null,
        variance: shift.variance?.toFixed(2) ?? null,
      },
      tax: mergeTax(
        sales.map((s) => s.totalsSnapshot as unknown as PosTotals | null),
      ),
      receipts: {
        first: receipts[0] ?? null,
        last: receipts[receipts.length - 1] ?? null,
      },
    };
  }

  private async view(shift: ShiftRow): Promise<ShiftView> {
    const sales = await this.prisma.order.aggregate({
      where: { shiftId: shift.id, paidAt: { not: null } },
      _count: true,
      _sum: { totalAmount: true },
    });
    return {
      id: shift.id,
      status: shift.status as ShiftStatus,
      register: shift.register,
      cashier: { id: shift.cashier.id, name: personName(shift.cashier) },
      openedAt: shift.openedAt.toISOString(),
      closedAt: shift.closedAt?.toISOString() ?? null,
      openingFloat: shift.openingFloat.toFixed(2),
      expectedCash: shift.expectedCash?.toFixed(2) ?? null,
      countedCash: shift.countedCash?.toFixed(2) ?? null,
      variance: shift.variance?.toFixed(2) ?? null,
      note: shift.closeNote,
      salesCount: sales._count,
      salesTotal: (sales._sum.totalAmount ?? ZERO).toFixed(2),
      cashMovements: shift.cashMovements.map((m) => ({
        id: m.id,
        type: m.type as CashMovementType,
        amount: m.amount.toFixed(2),
        reason: m.reason,
        createdAt: m.createdAt.toISOString(),
        actor: m.actor ? personName(m.actor) : null,
      })),
    };
  }
}

/** Adds up the frozen tax lines of many sales, per class and rate. */
export function mergeTax(
  snapshots: Array<PosTotals | null>,
): PosTotals['taxBreakdown'] {
  const acc = new Map<
    string,
    { taxClass: TaxClass; ratePercent: string; taxable: Decimal; tax: Decimal }
  >();
  for (const snap of snapshots) {
    for (const t of snap?.taxBreakdown ?? []) {
      const key = `${t.taxClass}|${t.ratePercent}`;
      const row = acc.get(key) ?? {
        taxClass: t.taxClass,
        ratePercent: t.ratePercent,
        taxable: ZERO,
        tax: ZERO,
      };
      row.taxable = row.taxable.add(t.taxable);
      row.tax = row.tax.add(t.tax);
      acc.set(key, row);
    }
  }
  return [...acc.values()].map((r) => ({
    taxClass: r.taxClass,
    ratePercent: r.ratePercent,
    taxable: r.taxable.toFixed(2),
    tax: r.tax.toFixed(2),
  }));
}
