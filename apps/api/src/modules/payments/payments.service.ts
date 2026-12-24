import { Injectable } from '@nestjs/common';
import {
  OrderStatus as DbOrderStatus,
  Payment,
  PaymentMethod as DbPaymentMethod,
  PaymentSource as DbPaymentSource,
  PaymentStatus as DbPaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  AuditCategory,
  ErrorCode,
  ManualPaymentRequest,
  ManualPaymentResult,
  ManualTipRequest,
  OrderStatusChangedEvent,
  PaymentMethod,
  TableStatus,
  TablePaidEvent,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { orderRef } from '../audit/lib/refs';
import { EventsService } from '../realtime/events.service';
import {
  TableActor,
  TableStatusService,
  TransitionResult,
} from '../tables/table-status.service';
import { BillingService, money } from './billing.service';
import { nextReceiptNumber } from './receipts/receipt-number';
import { ReceiptService } from './receipts/receipt.service';
import { markOrdersPaid } from './settlement';

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;
type StaffActor = Extract<TableActor, { type: 'STAFF' }>;

const fmt = (d: Decimal | null | undefined) => (d ? d.toFixed(2) : null);

function decimal(value: string | undefined, field: string): Decimal | null {
  if (value === undefined || value === null || value === '') return null;
  try {
    return money(new Decimal(value));
  } catch {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'Please enter a valid amount.',
      [{ field, message: 'Must be a number like 249.50' }],
    );
  }
}

// Money in at the table (Module 5). Online guest payments and split bills
// (GuestPaymentsService) share the same Payment/Tip rows and BillingService.
@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly tableStatus: TableStatusService,
    private readonly events: EventsService,
    private readonly receipts: ReceiptService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Settles the whole table in one transaction: payment (+ tip), every
   * order → BILLED, table → CLEANING. Safe to retry: the same
   * idempotencyKey returns the first result instead of charging twice.
   */
  async settleManual(
    staff: StaffActor,
    restaurantId: string,
    dto: ManualPaymentRequest,
  ): Promise<ManualPaymentResult> {
    const replay = await this.findReplay(restaurantId, dto);
    if (replay) return replay;

    let outcome: {
      payment: Payment;
      tipAmount: Decimal;
      orderIds: string[];
      orderEvents: OrderStatusChangedEvent[];
      transitions: TransitionResult[];
    };
    try {
      outcome = await this.prisma.$transaction(async (tx) => {
        // Serialise payments on this table: a second device paying at the
        // same moment waits here, then sees the bill already settled.
        await tx.$queryRaw`SELECT id FROM "RestaurantTable" WHERE id = ${dto.tableId} AND "restaurantId" = ${restaurantId} FOR UPDATE`;
        const { bill, visit } = await this.billing.billFor(
          restaurantId,
          dto.tableId,
          tx,
        );
        const { totals } = visit;
        // What this payment settles: everything still unpaid (guests may
        // already have paid shares from their phones).
        const orderIds = visit.unpaidOrderIds;

        if (visit.balance.lte(0) || !visit.orders.length) {
          throw AppException.conflict(
            ErrorCode.BILL_NOTHING_TO_PAY,
            `Table ${bill.table.label} has nothing left to pay.`,
          );
        }
        if (bill.blockingOrderIds.length) {
          throw AppException.conflict(
            ErrorCode.BILL_FOOD_NOT_SERVED,
            'Some food is still on its way. Serve every order before taking payment.',
            bill.blockingOrderIds.map((id) => ({
              field: 'orders',
              message: 'Not served yet',
              orderId: id,
              status: bill.orders.find((o) => o.id === id)?.status,
            })),
          );
        }

        const amount = decimal(dto.amount, 'amount')!;
        if (!amount.eq(visit.balance)) {
          throw AppException.unprocessable(
            ErrorCode.PAYMENT_AMOUNT_MISMATCH,
            `The bill changed — ${bill.currency} ${bill.balance} is left to pay. Please review it and try again.`,
            [
              {
                field: 'amount',
                message: 'Does not match the balance',
                expected: bill.balance,
              },
            ],
          );
        }

        const tipAmount = decimal(dto.tipAmount, 'tipAmount') ?? new Decimal(0);
        if (tipAmount.gt(0) && !bill.tippingEnabled) {
          throw AppException.conflict(
            ErrorCode.TIP_NOT_ALLOWED,
            'Tipping is turned off for this restaurant.',
          );
        }

        let tendered: Decimal | null = null;
        let change: Decimal | null = null;
        if (dto.method === PaymentMethod.CASH) {
          tendered =
            decimal(dto.tenderedAmount, 'tenderedAmount') ??
            amount.add(tipAmount);
          const due = amount.add(tipAmount);
          if (tendered.lt(due)) {
            throw AppException.unprocessable(
              ErrorCode.PAYMENT_TENDER_TOO_LOW,
              `The guest handed over less than ${bill.currency} ${due.toFixed(2)}.`,
              [
                {
                  field: 'tenderedAmount',
                  message: 'Less than the amount due',
                  due: due.toFixed(2),
                },
              ],
            );
          }
          change = tendered.sub(due);
        }

        const now = new Date();
        const receiptNumber = await nextReceiptNumber(tx, restaurantId, now);
        const payment = await tx.payment.create({
          data: {
            restaurantId,
            orderId: orderIds[0] ?? visit.orders[0]!.id,
            tableId: dto.tableId,
            seatingId: visit.table.seatingId,
            amount,
            method: dto.method as unknown as DbPaymentMethod,
            status: DbPaymentStatus.PAID,
            source: DbPaymentSource.WAITER_MANUAL,
            subtotal: totals.subtotal,
            taxAmount: totals.taxAmount,
            serviceCharge: totals.serviceCharge,
            tenderedAmount: tendered,
            changeGiven: change,
            receivedByUserId: staff.userId,
            receiptNumber,
            methodLabel: dto.method === PaymentMethod.CASH ? 'Cash' : 'Card',
            idempotencyKey: dto.idempotencyKey,
            createdAt: now,
          },
        });
        if (tipAmount.gt(0)) {
          await tx.tip.create({
            data: {
              restaurantId,
              orderId: payment.orderId,
              amount: tipAmount,
              recipientUserId: staff.userId,
              source: DbPaymentSource.WAITER_MANUAL,
              method: dto.method as unknown as DbPaymentMethod,
              paymentId: payment.id,
              createdAt: now,
            },
          });
        }

        // Money taken by hand is always traceable to the person who took it.
        await this.audit.record(
          {
            category: AuditCategory.PAYMENTS,
            action: 'payments.manual_recorded',
            restaurantId,
            entity: {
              type: 'Payment',
              id: payment.id,
              label: `Table ${bill.table.label}`,
            },
            metadata: {
              method: dto.method,
              amount: amount.toFixed(2),
              tip: tipAmount.gt(0) ? tipAmount.toFixed(2) : null,
              receiptNumber,
              orderIds,
            },
            vars: {
              amount: amount.toFixed(2),
              detail: dto.method === PaymentMethod.CASH ? 'cash' : 'card',
            },
          },
          { db: tx },
        );

        // Every order of the visit is now paid for (including ones guests
        // paid for earlier but that were still marked SERVED).
        const orderEvents = await markOrdersPaid(
          tx,
          visit,
          visit.orders.map((o) => o.id),
          now,
        );

        // Then the table: (OCCUPIED →) NEEDS_BILL → CLEANING, each step logged.
        const transitions: TransitionResult[] = [];
        if (bill.table.status !== TableStatus.NEEDS_BILL) {
          transitions.push(
            await this.tableStatus.transition(
              {
                restaurantId,
                tableId: dto.tableId,
                to: TableStatus.NEEDS_BILL,
                actor: staff,
              },
              tx,
            ),
          );
        }
        transitions.push(
          await this.tableStatus.transition(
            {
              restaurantId,
              tableId: dto.tableId,
              to: TableStatus.CLEANING,
              actor: staff,
              reason: 'Bill settled',
            },
            tx,
          ),
        );

        return { payment, tipAmount, orderIds, orderEvents, transitions };
      });
    } catch (error) {
      // Two requests with the same key raced: the loser returns the winner.
      if (isUniqueViolation(error)) {
        const winner = await this.findReplay(restaurantId, dto);
        if (winner) return winner;
      }
      throw error;
    }

    const { payment, tipAmount, orderIds, orderEvents, transitions } = outcome;
    orderEvents.forEach((e) => this.events.emitOrderStatusChanged(e));
    transitions.forEach((t) => this.tableStatus.emit(t));
    const paid: TablePaidEvent = {
      restaurantId,
      tableId: dto.tableId,
      paymentId: payment.id,
      total: payment.amount.toFixed(2),
      method: payment.method as unknown as PaymentMethod,
    };
    this.events.emitTablePaid(paid);
    return this.toResult(payment, tipAmount, orderIds, false);
  }

  /** A tip logged after the fact (cash left on the table), credited to the waiter. */
  async logTip(staff: StaffActor, restaurantId: string, dto: ManualTipRequest) {
    const amount = decimal(dto.amount, 'amount')!;
    const order = await this.prisma.order.findFirst({
      where: { id: dto.orderId, restaurantId },
      select: {
        id: true,
        status: true,
        restaurant: { select: { tippingEnabled: true } },
      },
    });
    if (!order) {
      throw AppException.notFound(
        ErrorCode.ORDER_NOT_FOUND,
        'Order not found.',
      );
    }
    if (!order.restaurant.tippingEnabled) {
      throw AppException.conflict(
        ErrorCode.TIP_NOT_ALLOWED,
        'Tipping is turned off for this restaurant.',
      );
    }
    if (
      order.status !== DbOrderStatus.SERVED &&
      order.status !== DbOrderStatus.BILLED
    ) {
      throw AppException.conflict(
        ErrorCode.TIP_NOT_ALLOWED,
        'Tips can be logged once the food has been served.',
      );
    }
    const tip = await this.prisma.$transaction(async (tx) => {
      const created = await tx.tip.create({
        data: {
          restaurantId,
          orderId: order.id,
          amount,
          recipientUserId: staff.userId,
          source: DbPaymentSource.WAITER_MANUAL,
          method: dto.method as unknown as DbPaymentMethod,
        },
      });
      await this.audit.record(
        {
          category: AuditCategory.PAYMENTS,
          action: 'payments.tip_recorded',
          restaurantId,
          entity: { type: 'Order', id: order.id, label: orderRef(order.id) },
          metadata: { tipId: created.id, method: dto.method },
          vars: { amount: amount.toFixed(2) },
        },
        { db: tx },
      );
      return created;
    });
    return {
      id: tip.id,
      orderId: tip.orderId,
      amount: tip.amount.toFixed(2),
      method: dto.method,
      createdAt: tip.createdAt.toISOString(),
    };
  }

  private async findReplay(
    restaurantId: string,
    dto: ManualPaymentRequest,
  ): Promise<ManualPaymentResult | null> {
    const existing = await this.prisma.payment.findUnique({
      where: {
        restaurantId_idempotencyKey: {
          restaurantId,
          idempotencyKey: dto.idempotencyKey,
        },
      },
      include: { tips: { select: { amount: true } } },
    });
    if (!existing) return null;
    if (existing.tableId !== dto.tableId) {
      // A key is one attempt at one table; reusing it elsewhere is a client bug.
      throw AppException.conflict(
        ErrorCode.RESOURCE_CONFLICT,
        'This payment attempt was already used for another table. Please try again.',
      );
    }
    const orders = await this.prisma.order.findMany({
      where: { tableId: existing.tableId, paidAt: existing.createdAt },
      select: { id: true },
    });
    const tip = existing.tips.reduce((s, t) => s.add(t.amount), new Decimal(0));
    return this.toResult(
      existing,
      tip,
      orders.map((o) => o.id),
      true,
    );
  }

  private toResult(
    payment: Payment,
    tipAmount: Decimal,
    orderIds: string[],
    replayed: boolean,
  ): ManualPaymentResult {
    return {
      paymentId: payment.id,
      tableId: payment.tableId!,
      method: payment.method as unknown as PaymentMethod,
      amount: payment.amount.toFixed(2),
      tipAmount: tipAmount.toFixed(2),
      tenderedAmount: fmt(payment.tenderedAmount),
      changeGiven: fmt(payment.changeGiven),
      paidOrderIds: orderIds,
      createdAt: payment.createdAt.toISOString(),
      replayed,
      receiptNumber: payment.receiptNumber,
      receiptToken: payment.receiptNumber
        ? this.receipts.tokenFor(payment.id)
        : null,
    };
  }
}
