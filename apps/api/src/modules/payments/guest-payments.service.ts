import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  Payment,
  PaymentMethod as DbPaymentMethod,
  PaymentProvider as DbProvider,
  PaymentShareKind as DbShareKind,
  PaymentSource as DbPaymentSource,
  PaymentStatus as DbPaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  ErrorCode,
  GuestBill,
  GuestJwtPayload,
  GuestPaymentRequest,
  OrderStatusChangedEvent,
  PaymentConfirmResult,
  PaymentIntentResult,
  PaymentMethod,
  PaymentProvider,
  PaymentShareKind,
  PaymentStatus,
  RazorpayVerifyRequest,
  SPLIT_PARTS_MAX,
  SPLIT_PARTS_MIN,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { EventsService } from '../realtime/events.service';
import { TablesService } from '../tables/tables.service';
import { TableStatusService } from '../tables/table-status.service';
import {
  BillingService,
  money,
  splitShares,
  toBillOrders,
  Visit,
} from './billing.service';
import {
  CapturedPayment,
  PAYMENT_GATEWAY,
  PaymentGateway,
  toMinorUnits,
} from './gateway/payment-gateway';
import { TestGateway } from './gateway/test-gateway';
import { nextReceiptNumber } from './receipts/receipt-number';
import { ReceiptService } from './receipts/receipt.service';
import { markOrdersPaid } from './settlement';

/** Payment method enum from a gateway's method label (for reports). */
export function methodFromLabel(label: string | null): DbPaymentMethod {
  if (!label) return DbPaymentMethod.CARD;
  if (/^upi/i.test(label)) return DbPaymentMethod.UPI;
  if (/^wallet/i.test(label)) return DbPaymentMethod.WALLET;
  return DbPaymentMethod.CARD;
}

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;

function amountOrZero(value: string | undefined, field: string): Decimal {
  if (!value) return new Decimal(0);
  try {
    return money(new Decimal(value));
  } catch {
    throw AppException.badRequest(
      ErrorCode.VALIDATION_FAILED,
      'Please enter a valid amount.',
      [{ field, message: 'Must be a number like 50.00' }],
    );
  }
}

function lockedMode(visit: Visit) {
  if (visit.payments.some((p) => p.shareKind === DbShareKind.EQUAL_SHARE)) {
    return PaymentShareKind.EQUAL_SHARE as const;
  }
  if (visit.payments.some((p) => p.shareKind === DbShareKind.MY_ITEMS)) {
    return PaymentShareKind.MY_ITEMS as const;
  }
  return null;
}

/** How long an unfinished share payment keeps its slot in an even split. */
const IN_FLIGHT_SHARE_MS = 15 * 60_000;

/** Statuses a captured payment may still settle from (see applyPaid). */
const SETTLEABLE: DbPaymentStatus[] = [
  DbPaymentStatus.PENDING,
  DbPaymentStatus.FAILED,
];
const isSettleable = (status: DbPaymentStatus) => SETTLEABLE.includes(status);

const paidShares = (visit: Visit) =>
  visit.payments.filter((p) => p.shareKind === DbShareKind.EQUAL_SHARE).length;

// Guests paying from their phones (Module 6): the whole table, an equal
// share, or just their own items — plus a tip for the waiter. Card details
// never touch SnapDine: the gateway's client SDK collects them (Module 8);
// the TEST simulator stands in until then.
@Injectable()
export class GuestPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly tableStatus: TableStatusService,
    private readonly tables: TablesService,
    private readonly events: EventsService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly receipts: ReceiptService,
  ) {}

  private readonly logger = new Logger(GuestPaymentsService.name);

  // --- Bill --------------------------------------------------------------------------

  async bill(guest: GuestJwtPayload): Promise<GuestBill> {
    await this.assertSeated(guest);
    const [visit, mine] = await Promise.all([
      this.billing.visit(guest.restaurantId, guest.tableId),
      this.prisma.payment.findMany({
        where: {
          restaurantId: guest.restaurantId,
          seatingId: guest.seatingId,
          guestSessionId: guest.sessionId,
          receiptNumber: { not: null },
        },
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          receiptNumber: true,
          amount: true,
          tipAmount: true,
        },
      }),
    ]);
    return {
      ...this.toGuestBill(visit, guest),
      paymentProvider: this.gateway.provider,
      myReceipts: mine.map((p) => ({
        paymentId: p.id,
        receiptNumber: p.receiptNumber!,
        charged: p.amount.add(p.tipAmount).toFixed(2),
        token: this.receipts.tokenFor(p.id),
      })),
    };
  }

  private toGuestBill(
    visit: Visit,
    guest: GuestJwtPayload,
  ): Omit<GuestBill, 'myReceipts' | 'paymentProvider'> {
    const { totals, settings, table } = visit;
    const split = visit.split
      ? (() => {
          const { share, last } = splitShares(
            visit.split.amount,
            visit.split.parts,
          );
          return {
            parts: visit.split.parts,
            shareAmount: share.toFixed(2),
            lastShareAmount: last.toFixed(2),
            paidShares: paidShares(visit),
          };
        })()
      : null;
    const mine = this.billing.myItemsAmount(visit, guest.sessionId);
    return {
      table: { id: table.id, label: table.label },
      currency: settings.currency,
      tippingEnabled: settings.tippingEnabled,
      waiterName: table.waiterFirstName,
      taxRatePercent: settings.taxRatePercent.toFixed(2),
      serviceChargePercent: settings.serviceChargePercent.toFixed(2),
      orders: toBillOrders(visit, guest.sessionId),
      subtotal: totals.subtotal.toFixed(2),
      taxAmount: totals.taxAmount.toFixed(2),
      serviceCharge: totals.serviceCharge.toFixed(2),
      total: totals.total.toFixed(2),
      paidAmount: visit.paidAmount.toFixed(2),
      balance: visit.balance.toFixed(2),
      settled: visit.orders.length > 0 && visit.balance.lte(0),
      lockedMode: lockedMode(visit),
      split,
      myItems: mine
        ? { amount: mine.amount.toFixed(2), orderIds: mine.orderIds }
        : null,
    };
  }

  // --- Intent ------------------------------------------------------------------------

  /**
   * Works out what this phone pays (server-side, never trusted from the
   * client) and opens a payment with the gateway. Idempotent per key.
   */
  async createIntent(
    guest: GuestJwtPayload,
    dto: GuestPaymentRequest,
  ): Promise<PaymentIntentResult> {
    await this.assertSeated(guest);
    const replay = await this.findReplay(guest, dto.idempotencyKey);
    if (replay) return replay;

    try {
      const payment = await this.prisma.$transaction(async (tx) => {
        await this.lockTable(tx, guest);
        const visit = await this.billing.visit(
          guest.restaurantId,
          guest.tableId,
          tx,
        );
        if (!visit.orders.length || visit.balance.lte(0)) {
          throw AppException.conflict(
            ErrorCode.BILL_NOTHING_TO_PAY,
            visit.orders.length
              ? 'Your table is all paid up — thank you!'
              : 'There’s nothing to pay yet. Order something first!',
          );
        }
        const tip = amountOrZero(dto.tipAmount, 'tipAmount');
        if (tip.gt(0) && !visit.settings.tippingEnabled) {
          throw AppException.conflict(
            ErrorCode.TIP_NOT_ALLOWED,
            'Tipping is turned off at this restaurant.',
          );
        }

        const { amount, covered } = await this.shareFor(tx, visit, guest, dto);
        // The gateway is called after commit (ensureIntent): a slow gateway
        // must never hold the table lock.
        return tx.payment.create({
          data: {
            restaurantId: guest.restaurantId,
            orderId: visit.orders[0]!.id,
            tableId: guest.tableId,
            seatingId: visit.table.seatingId,
            guestSessionId: guest.sessionId,
            shareKind: dto.mode as unknown as DbShareKind,
            amount,
            tipAmount: tip,
            method: DbPaymentMethod.CARD,
            status: DbPaymentStatus.PENDING,
            source: DbPaymentSource.ONLINE,
            provider: this.gateway.provider as unknown as DbProvider,
            receiptEmail: dto.receiptEmail?.trim().toLowerCase() || null,
            subtotal: visit.totals.subtotal,
            taxAmount: visit.totals.taxAmount,
            serviceCharge: visit.totals.serviceCharge,
            coveredOrderIds: covered,
            idempotencyKey: dto.idempotencyKey,
          },
        });
      });
      return this.ensureIntent(payment, false);
    } catch (error) {
      if (isUniqueViolation(error)) {
        const winner = await this.findReplay(guest, dto.idempotencyKey);
        if (winner) return winner;
      }
      throw error;
    }
  }

  private async shareFor(
    tx: Prisma.TransactionClient,
    visit: Visit,
    guest: GuestJwtPayload,
    dto: GuestPaymentRequest,
  ): Promise<{ amount: Decimal; covered: string[] }> {
    const locked = lockedMode(visit);
    switch (dto.mode) {
      case PaymentShareKind.FULL:
        // Whatever is left, however the others paid.
        return { amount: visit.balance, covered: [] };

      case PaymentShareKind.MY_ITEMS: {
        if (locked === PaymentShareKind.EQUAL_SHARE)
          throw this.modeConflict('split evenly');
        const mine = this.billing.myItemsAmount(visit, guest.sessionId);
        if (!mine) {
          throw AppException.conflict(
            ErrorCode.NOTHING_OF_YOURS_TO_PAY,
            'Everything you ordered is already paid for.',
          );
        }
        return { amount: mine.amount, covered: mine.orderIds };
      }

      case PaymentShareKind.EQUAL_SHARE: {
        if (locked === PaymentShareKind.MY_ITEMS)
          throw this.modeConflict('pay for their own items');
        const paid = paidShares(visit);
        let split = visit.split;
        if (dto.parts && split && dto.parts !== split.parts) {
          if (paid > 0) {
            throw AppException.conflict(
              ErrorCode.SPLIT_LOCKED,
              `The bill is already being split ${split.parts} ways and someone has paid their share.`,
              [
                {
                  field: 'parts',
                  message: 'Split is locked',
                  parts: split.parts,
                },
              ],
            );
          }
          split = await tx.billSplit.update({
            where: { seatingId: visit.table.seatingId! },
            data: { parts: dto.parts, amount: visit.balance },
            select: { parts: true, amount: true },
          });
        }
        if (!split) {
          if (
            !dto.parts ||
            dto.parts < SPLIT_PARTS_MIN ||
            dto.parts > SPLIT_PARTS_MAX
          ) {
            throw AppException.badRequest(
              ErrorCode.VALIDATION_FAILED,
              `Choose how many people are splitting (${SPLIT_PARTS_MIN}–${SPLIT_PARTS_MAX}).`,
              [{ field: 'parts', message: 'Required for an even split' }],
            );
          }
          split = await tx.billSplit.create({
            data: {
              restaurantId: guest.restaurantId,
              tableId: guest.tableId,
              seatingId: visit.table.seatingId!,
              parts: dto.parts,
              amount: visit.balance,
            },
            select: { parts: true, amount: true },
          });
        }
        // Shares other phones are paying right now count as claimed (the
        // table lock serialises this), so when everyone opens checkout at
        // once the last open share is still the exact remainder. Abandoned
        // attempts stop counting after a while.
        const inFlight = await tx.payment.findMany({
          where: {
            tableId: guest.tableId,
            seatingId: visit.table.seatingId,
            shareKind: DbShareKind.EQUAL_SHARE,
            status: DbPaymentStatus.PENDING,
            guestSessionId: { not: guest.sessionId },
            createdAt: { gt: new Date(Date.now() - IN_FLIGHT_SHARE_MS) },
          },
          select: { amount: true },
        });
        const claimed = inFlight.reduce(
          (sum, p) => sum.add(p.amount),
          new Decimal(0),
        );
        const open = visit.balance.sub(claimed);
        const remainingShares = split.parts - paid - inFlight.length;
        const { share } = splitShares(split.amount, split.parts);
        // The last share (or anything ordered after splitting) clears what's
        // left once the in-flight shares land.
        const amount =
          remainingShares <= 1 || share.gt(open)
            ? open.gt(0)
              ? open
              : visit.balance
            : share;
        return { amount, covered: [] };
      }
      default:
        throw AppException.badRequest(
          ErrorCode.VALIDATION_FAILED,
          'Unknown payment mode.',
        );
    }
  }

  // --- Confirm -------------------------------------------------------------------------

  /** TEST provider only: the simulator plays the bank. Real providers confirm by webhook. */
  async confirmTest(
    guest: GuestJwtPayload,
    paymentId: string,
    cardNumber: string,
  ): Promise<PaymentConfirmResult> {
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: paymentId,
        restaurantId: guest.restaurantId,
        tableId: guest.tableId,
        guestSessionId: guest.sessionId,
      },
    });
    if (!payment) {
      throw AppException.notFound(
        ErrorCode.PAYMENT_NOT_FOUND,
        'Payment not found.',
      );
    }
    if (
      payment.provider !== DbProvider.TEST ||
      !(this.gateway instanceof TestGateway)
    ) {
      throw AppException.badRequest(
        ErrorCode.BAD_REQUEST,
        'This payment is confirmed by the payment provider, not here.',
      );
    }
    if (payment.status === DbPaymentStatus.FAILED) {
      // A replay of a declined attempt: say so (not "already completed"),
      // so the client starts a fresh attempt.
      throw new AppException(
        ErrorCode.PAYMENT_DECLINED,
        'That attempt was declined. No money was taken — please try again.',
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    this.assertPending(payment);

    const outcome = this.gateway.charge(payment.providerRef ?? '', cardNumber);
    if (outcome.status === 'declined') {
      await this.prisma.payment.updateMany({
        where: { id: payment.id, status: DbPaymentStatus.PENDING },
        data: {
          status: DbPaymentStatus.FAILED,
          failureReason: outcome.reason,
          clientSecret: null,
        },
      });
      throw new AppException(
        ErrorCode.PAYMENT_DECLINED,
        'Your card was declined. No money was taken — please try another card.',
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    return this.applyPaid(payment.id, {
      providerPaymentId: payment.providerRef ?? payment.id,
      methodLabel: outcome.methodLabel,
    });
  }

  /**
   * Razorpay Checkout's success handler: verify the signature, fetch (and if
   * needed capture) the payment at Razorpay, then settle. Idempotent — the
   * webhook may already have settled it, in which case this just reports.
   */
  async verifyFromClient(
    guest: GuestJwtPayload,
    paymentId: string,
    body: RazorpayVerifyRequest,
  ): Promise<PaymentConfirmResult> {
    const payment = await this.prisma.payment.findFirst({
      where: {
        id: paymentId,
        restaurantId: guest.restaurantId,
        tableId: guest.tableId,
        guestSessionId: guest.sessionId,
      },
    });
    if (!payment) {
      throw AppException.notFound(
        ErrorCode.PAYMENT_NOT_FOUND,
        'Payment not found.',
      );
    }
    // A retry after a declined attempt arrives on a FAILED row: verify it too.
    if (!isSettleable(payment.status)) return this.resultFor(payment);
    if (!payment.providerRef || payment.providerRef !== body.razorpayOrderId) {
      throw new AppException(
        ErrorCode.PAYMENT_SIGNATURE_INVALID,
        'We couldn’t verify this payment.',
        HttpStatus.UNAUTHORIZED,
      );
    }
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: payment.restaurantId },
      select: { currency: true },
    });
    const captured = await this.gateway.confirmFromClient(
      {
        providerRef: payment.providerRef,
        providerPaymentId: body.razorpayPaymentId,
        signature: body.razorpaySignature,
      },
      {
        amountMinor: toMinorUnits(payment.amount.add(payment.tipAmount)),
        currency: restaurant.currency,
      },
    );
    return this.applyPaid(payment.id, captured);
  }

  /** Webhook: the gateway says this attempt failed (card declined, UPI timed out…). */
  async markFailed(providerRef: string, reason: string): Promise<void> {
    await this.prisma.payment.updateMany({
      where: { providerRef, status: DbPaymentStatus.PENDING },
      data: {
        status: DbPaymentStatus.FAILED,
        failureReason: reason.slice(0, 200),
        clientSecret: null,
      },
    });
  }

  /** Webhook: a refund we issued has been processed by the gateway. */
  async refundProcessed(refundId: string): Promise<void> {
    await this.prisma.refund.updateMany({
      where: { providerRefundId: refundId },
      data: { status: 'PROCESSED' },
    });
  }

  async paymentIdForProviderRef(providerRef: string): Promise<string | null> {
    const payment = await this.prisma.payment.findFirst({
      where: { providerRef },
      select: { id: true },
    });
    return payment?.id ?? null;
  }

  /**
   * The money is in: record it (with a receipt number), credit the tip, mark
   * what it paid for and — when the balance reaches zero — settle the visit.
   * The one settlement path for the simulator, the browser confirmation and
   * the gateway webhook. Idempotent: whichever arrives second just reports.
   * Money that arrives after someone else already paid is refunded.
   */
  async applyPaid(
    paymentId: string,
    capture: Pick<CapturedPayment, 'providerPaymentId' | 'methodLabel'> & {
      amountMinor?: number;
    },
  ): Promise<PaymentConfirmResult> {
    const result = await this.prisma.$transaction(async (tx) => {
      const payment = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      await tx.$queryRaw`SELECT id FROM "RestaurantTable" WHERE id = ${payment.tableId} FOR UPDATE`;
      const current = await tx.payment.findUniqueOrThrow({
        where: { id: paymentId },
      });
      // FAILED is not final: a Razorpay order accepts another attempt after a
      // decline (payment.failed), so a later capture must still settle.
      if (!isSettleable(current.status))
        return { kind: 'already' as const, payment: current };

      const now = new Date();
      const charged = payment.amount.add(payment.tipAmount);
      const before = await this.billing.visit(
        payment.restaurantId,
        payment.tableId!,
        tx,
      );
      const wrongAmount =
        capture.amountMinor !== undefined &&
        capture.amountMinor !== toMinorUnits(charged);
      if (wrongAmount || payment.amount.gt(before.balance)) {
        // Someone else paid first (or the gateway captured an unexpected
        // amount): the money goes straight back.
        const refunded = await tx.payment.update({
          where: { id: payment.id },
          data: {
            status: DbPaymentStatus.REFUNDED,
            refundedAmount: charged,
            providerPaymentId: capture.providerPaymentId,
            methodLabel: capture.methodLabel,
            failureReason: wrongAmount ? 'amount_mismatch' : 'bill_changed',
            clientSecret: null,
          },
        });
        const refund = await tx.refund.create({
          data: {
            paymentId: payment.id,
            amount: charged,
            reason: wrongAmount ? 'amount_mismatch' : 'bill_changed',
          },
        });
        return {
          kind: 'refund' as const,
          payment: refunded,
          refundRowId: refund.id,
          balance: before.balance,
        };
      }

      const receiptNumber = await nextReceiptNumber(
        tx,
        payment.restaurantId,
        now,
      );
      const { count } = await tx.payment.updateMany({
        where: { id: payment.id, status: { in: SETTLEABLE } },
        data: {
          status: DbPaymentStatus.PAID,
          failureReason: null,
          clientSecret: null,
          providerPaymentId: capture.providerPaymentId,
          methodLabel: capture.methodLabel,
          method: methodFromLabel(capture.methodLabel),
          receiptNumber,
          updatedAt: now,
        },
      });
      if (!count) throw this.alreadyFinal();
      if (payment.tipAmount.gt(0)) {
        await tx.tip.create({
          data: {
            restaurantId: payment.restaurantId,
            orderId: payment.orderId,
            amount: payment.tipAmount,
            // The table's waiter right now (nullable: no-waiter restaurants).
            recipientUserId: before.table.assignedWaiterId,
            source: DbPaymentSource.ONLINE,
            method: methodFromLabel(capture.methodLabel),
            paymentId: payment.id,
            createdAt: now,
          },
        });
      }

      const orderEvents: OrderStatusChangedEvent[] = [];
      if (payment.coveredOrderIds.length) {
        orderEvents.push(
          ...(await markOrdersPaid(tx, before, payment.coveredOrderIds, now)),
        );
      }
      const after = await this.billing.visit(
        payment.restaurantId,
        payment.tableId!,
        tx,
      );
      const settled = after.balance.lte(0);
      if (settled) {
        orderEvents.push(
          ...(await markOrdersPaid(
            tx,
            after,
            after.unpaidOrderIds.concat(
              after.orders
                .filter((o) => o.status === 'SERVED')
                .map((o) => o.id),
            ),
            now,
          )),
        );
      }
      const paid = await tx.payment.findUniqueOrThrow({
        where: { id: payment.id },
      });
      return {
        kind: 'paid' as const,
        payment: paid,
        after,
        settled,
        orderEvents,
      };
    });

    if (result.kind === 'already') return this.resultFor(result.payment);

    if (result.kind === 'refund') {
      await this.issueRefund(result.payment, result.refundRowId);
      return {
        paymentId: result.payment.id,
        status: PaymentStatus.REFUNDED,
        amount: result.payment.amount.toFixed(2),
        tipAmount: result.payment.tipAmount.toFixed(2),
        balance: result.balance.toFixed(2),
        settled: result.balance.lte(0),
        receiptNumber: null,
        receiptToken: null,
        refunded: true,
      };
    }

    const { payment, after, settled, orderEvents } = result;
    await this.announce(
      payment.restaurantId,
      payment.tableId!,
      after,
      settled,
      payment,
      orderEvents,
    );
    if (payment.receiptEmail)
      void this.receipts.email(payment.id, payment.receiptEmail);
    return {
      paymentId: payment.id,
      status: PaymentStatus.PAID,
      amount: payment.amount.toFixed(2),
      tipAmount: payment.tipAmount.toFixed(2),
      balance: after.balance.toFixed(2),
      settled,
      receiptNumber: payment.receiptNumber,
      receiptToken: this.receipts.tokenFor(payment.id),
      refunded: false,
    };
  }

  /** Sends money back through the gateway; failures stay PENDING for a retry/ops. */
  private async issueRefund(payment: Payment, refundRowId: string) {
    try {
      const charged = payment.amount.add(payment.tipAmount);
      const refund = await this.gateway.refund(
        payment.providerPaymentId ?? payment.providerRef ?? payment.id,
        toMinorUnits(charged),
        payment.failureReason ?? 'bill_changed',
      );
      await this.prisma.refund.update({
        where: { id: refundRowId },
        data: {
          providerRefundId: refund.refundId,
          status: refund.processed ? 'PROCESSED' : 'PENDING',
        },
      });
    } catch (error) {
      this.logger.error(
        `Refund for payment ${payment.id} could not be issued: ${error instanceof Error ? error.message : error}`,
      );
      await this.prisma.refund.update({
        where: { id: refundRowId },
        data: { status: 'FAILED' },
      });
    }
  }

  /** The outcome of a payment that is already final (idempotent replies). */
  private async resultFor(payment: Payment): Promise<PaymentConfirmResult> {
    if (payment.status === DbPaymentStatus.FAILED) {
      throw new AppException(
        ErrorCode.PAYMENT_DECLINED,
        'This payment didn’t go through. No money was taken — please try again.',
        HttpStatus.PAYMENT_REQUIRED,
      );
    }
    const visit = await this.billing.visit(
      payment.restaurantId,
      payment.tableId!,
    );
    const paid =
      payment.status === DbPaymentStatus.PAID ||
      payment.status === DbPaymentStatus.PARTIALLY_REFUNDED;
    return {
      paymentId: payment.id,
      status: payment.status as unknown as PaymentStatus,
      amount: payment.amount.toFixed(2),
      tipAmount: payment.tipAmount.toFixed(2),
      balance: visit.balance.toFixed(2),
      settled: visit.orders.length > 0 && visit.balance.lte(0),
      receiptNumber: payment.receiptNumber,
      receiptToken:
        paid && payment.receiptNumber
          ? this.receipts.tokenFor(payment.id)
          : null,
      refunded: payment.status === DbPaymentStatus.REFUNDED,
    };
  }

  /**
   * Opens the gateway side of a payment if it isn't yet (first try, or a
   * retry after the gateway was unreachable). Outside any transaction.
   */
  private async ensureIntent(
    payment: Payment,
    replayed: boolean,
  ): Promise<PaymentIntentResult> {
    if (payment.status !== DbPaymentStatus.PENDING || payment.providerRef)
      return this.toIntent(payment, replayed);
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: payment.restaurantId },
      select: { currency: true },
    });
    try {
      const intent = await this.gateway.createIntent({
        amountMinor: toMinorUnits(payment.amount.add(payment.tipAmount)),
        currency: restaurant.currency,
        reference: payment.id,
        notes: {
          paymentId: payment.id,
          restaurantId: payment.restaurantId,
          tableId: payment.tableId ?? '',
        },
      });
      const updated = await this.prisma.payment.update({
        where: { id: payment.id },
        data: {
          providerRef: intent.providerRef,
          clientSecret: intent.clientSecret,
          provider: this.gateway.provider as unknown as DbProvider,
          failureReason: null,
        },
      });
      return this.toIntent(updated, replayed);
    } catch (error) {
      // Keep the attempt PENDING: retrying with the same key picks it up.
      await this.prisma.payment.update({
        where: { id: payment.id },
        data: { failureReason: 'provider_unavailable' },
      });
      throw error;
    }
  }

  // --- Helpers ----------------------------------------------------------------------

  private async announce(
    restaurantId: string,
    tableId: string,
    visit: Visit,
    settled: boolean,
    payment: Payment,
    orderEvents: OrderStatusChangedEvent[],
  ) {
    orderEvents.forEach((e) => this.events.emitOrderStatusChanged(e));
    this.events.emitBillUpdated({
      restaurantId,
      tableId,
      total: visit.totals.total.toFixed(2),
      paidAmount: visit.paidAmount.toFixed(2),
      balance: visit.balance.toFixed(2),
      settled,
    });
    if (settled) {
      this.events.emitTablePaid({
        restaurantId,
        tableId,
        paymentId: payment.id,
        total: visit.totals.total.toFixed(2),
        method: PaymentMethod.CARD,
      });
      // The floor tile picks up its "Paid" chip.
      this.events.emitTableUpdated({
        restaurantId,
        table: await this.tables.getFloorTable(restaurantId, tableId),
      });
    }
  }

  private async assertSeated(guest: GuestJwtPayload) {
    const table = await this.tables.findOneScoped(
      guest.restaurantId,
      guest.tableId,
    );
    this.tableStatus.assertGuestSeating(table, guest);
  }

  private async lockTable(
    tx: Prisma.TransactionClient,
    guest: GuestJwtPayload,
  ) {
    await tx.$queryRaw`SELECT id FROM "RestaurantTable" WHERE id = ${guest.tableId} AND "restaurantId" = ${guest.restaurantId} FOR UPDATE`;
  }

  private assertPending(payment: Payment) {
    if (payment.status !== DbPaymentStatus.PENDING) throw this.alreadyFinal();
  }

  private alreadyFinal() {
    return AppException.conflict(
      ErrorCode.PAYMENT_ALREADY_FINAL,
      'This payment has already been completed.',
    );
  }

  private modeConflict(how: string) {
    return AppException.conflict(
      ErrorCode.SPLIT_MODE_CONFLICT,
      `Your table has already chosen to ${how}. Please pay the same way, or pay the rest in full.`,
    );
  }

  private async findReplay(
    guest: GuestJwtPayload,
    key: string,
  ): Promise<PaymentIntentResult | null> {
    const existing = await this.prisma.payment.findUnique({
      where: {
        restaurantId_idempotencyKey: {
          restaurantId: guest.restaurantId,
          idempotencyKey: key,
        },
      },
    });
    if (!existing) return null;
    if (existing.guestSessionId !== guest.sessionId) {
      throw AppException.conflict(
        ErrorCode.RESOURCE_CONFLICT,
        'This payment attempt belongs to someone else. Please try again.',
      );
    }
    return this.ensureIntent(existing, true);
  }

  private async toIntent(
    payment: Payment,
    replayed: boolean,
  ): Promise<PaymentIntentResult> {
    const restaurant = await this.prisma.restaurant.findUniqueOrThrow({
      where: { id: payment.restaurantId },
      select: { currency: true },
    });
    return {
      paymentId: payment.id,
      status: payment.status as unknown as PaymentStatus,
      provider: payment.provider as unknown as PaymentProvider,
      clientSecret: payment.clientSecret,
      mode: payment.shareKind as unknown as PaymentShareKind,
      amount: payment.amount.toFixed(2),
      tipAmount: payment.tipAmount.toFixed(2),
      charge: payment.amount.add(payment.tipAmount).toFixed(2),
      currency: restaurant.currency,
      checkout:
        payment.status === DbPaymentStatus.PENDING && payment.providerRef
          ? this.gateway.checkoutFor(
              payment.providerRef,
              toMinorUnits(payment.amount.add(payment.tipAmount)),
              restaurant.currency,
            )
          : null,
      replayed,
    };
  }
}
