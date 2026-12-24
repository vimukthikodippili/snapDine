import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { AuditCategory, AuditSeverity, ErrorCode } from '@snapdine/types';
import { AppException } from '../../../common/errors';
import { isUniqueViolation } from '../../../common/utils/prisma-errors';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditContext } from '../../audit/audit-context';
import { AuditService } from '../../audit/audit.service';
import { orderRef } from '../../audit/lib/refs';
import {
  GatewayEvent,
  PAYMENT_GATEWAY,
  PaymentGateway,
} from '../gateway/payment-gateway';
import { GuestPaymentsService } from '../guest-payments.service';

// Server-to-server confirmation from the gateway. A guest who pays and closes
// the tab before the browser reports back is still settled here. Gateways
// retry until they get a 2xx, so every event is recorded once (provider +
// event id) and replays are no-ops.
@Injectable()
export class PaymentWebhooksService {
  private readonly logger = new Logger(PaymentWebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly payments: GuestPaymentsService,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
    private readonly audit: AuditService,
    private readonly auditContext: AuditContext,
  ) {}

  async receive(
    provider: string,
    rawBody: Buffer | undefined,
    headers: Record<string, string | string[] | undefined>,
  ): Promise<{ received: true; processed: number }> {
    if (provider.toUpperCase() !== this.gateway.provider) {
      throw AppException.notFound(
        ErrorCode.NOT_FOUND,
        'Unknown payment provider.',
      );
    }
    if (!rawBody?.length) {
      throw AppException.badRequest(
        ErrorCode.BAD_REQUEST,
        'Empty webhook body.',
      );
    }
    let events: GatewayEvent[];
    try {
      events = this.gateway.parseWebhook(rawBody, headers);
    } catch (error) {
      // Logged for ops, never processed.
      this.logger.warn(
        `Rejected ${provider} webhook: ${error instanceof Error ? error.message : error}`,
      );
      if (error instanceof AppException) throw error;
      throw new AppException(
        ErrorCode.PAYMENT_SIGNATURE_INVALID,
        'Invalid webhook.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    // Everything below happened because the gateway said so, not a person.
    this.auditContext.asWebhook(providerName(provider));
    let processed = 0;
    for (const event of events) {
      if (!(await this.firstDelivery(provider, event))) continue;
      try {
        await this.handle(event);
      } catch (error) {
        // Forget the delivery so the gateway's retry (it gets a 5xx) is
        // processed instead of being skipped as a replay — otherwise money
        // captured during a DB blip would never settle.
        this.logger.error(
          `${provider} webhook ${event.eventId} (${event.type}) failed; awaiting retry: ${error instanceof Error ? error.message : error}`,
        );
        await this.prisma.paymentWebhookEvent
          .deleteMany({ where: { provider, eventId: event.eventId } })
          .catch(() => undefined);
        throw error;
      }
      await this.prisma.paymentWebhookEvent.updateMany({
        where: { provider, eventId: event.eventId },
        data: { processedAt: new Date() },
      });
      processed += 1;
    }
    return { received: true, processed };
  }

  private async firstDelivery(
    provider: string,
    event: GatewayEvent,
  ): Promise<boolean> {
    try {
      await this.prisma.paymentWebhookEvent.create({
        data: {
          provider,
          eventId: event.eventId,
          type: event.type === 'ignored' ? event.name : event.type,
        },
      });
      return true;
    } catch (error) {
      if (isUniqueViolation(error)) return false; // a replayed delivery
      throw error;
    }
  }

  private async handle(event: GatewayEvent) {
    switch (event.type) {
      case 'captured': {
        const paymentId = await this.payments.paymentIdForProviderRef(
          event.providerRef,
        );
        if (!paymentId) {
          this.logger.warn(
            `Captured payment for unknown order ${event.providerRef}`,
          );
          return;
        }
        await this.payments.applyPaid(paymentId, event);
        await this.recordOutcome(paymentId, 'a captured payment of {amount}');
        return;
      }
      case 'failed': {
        await this.payments.markFailed(event.providerRef, event.reason);
        const paymentId = await this.payments.paymentIdForProviderRef(
          event.providerRef,
        );
        if (paymentId) {
          await this.recordOutcome(paymentId, 'a failed payment of {amount}', {
            reason: event.reason.slice(0, 200),
            severity: AuditSeverity.NOTICE,
          });
        }
        return;
      }
      case 'refunded': {
        await this.payments.refundProcessed(event.refundId);
        const refund = await this.prisma.refund.findFirst({
          where: { providerRefundId: event.refundId },
          select: { paymentId: true },
        });
        if (refund) {
          await this.recordOutcome(
            refund.paymentId,
            'a completed refund on a payment of {amount}',
          );
        }
        return;
      }
      default:
        return; // events we don't use are acknowledged and ignored
    }
  }

  // Outcome only — ids and amounts, never the gateway's raw payload.
  private async recordOutcome(
    paymentId: string,
    detail: string,
    extra: { reason?: string; severity?: AuditSeverity } = {},
  ): Promise<void> {
    const payment = await this.prisma.payment.findUnique({
      where: { id: paymentId },
      select: {
        id: true,
        restaurantId: true,
        orderId: true,
        amount: true,
        status: true,
        receiptNumber: true,
      },
    });
    if (!payment) return;
    const amount = payment.amount.toFixed(2);
    await this.audit.record({
      category: AuditCategory.PAYMENTS,
      action: 'payments.webhook',
      severity: extra.severity,
      restaurantId: payment.restaurantId,
      entity: {
        type: 'Payment',
        id: payment.id,
        label: orderRef(payment.orderId),
      },
      reason: extra.reason,
      metadata: {
        status: payment.status,
        amount,
        receiptNumber: payment.receiptNumber,
      },
      vars: { detail: detail.replace('{amount}', amount) },
    });
  }
}

const providerName = (provider: string) =>
  provider.charAt(0).toUpperCase() + provider.slice(1).toLowerCase();
