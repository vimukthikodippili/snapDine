import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import { ErrorCode } from '@snapdine/types';
import { AppException } from '../../common/errors';
import { isUniqueViolation } from '../../common/utils/prisma-errors';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditContext } from '../audit/audit-context';
import {
  SUBSCRIPTION_GATEWAY,
  SubscriptionEvent,
  SubscriptionGateway,
} from './gateway/subscription-gateway';
import { SubscriptionEventsService } from './subscription-events.service';

// Subscription state changes come ONLY from here (and the scheduler/support
// actions) — never from the browser. Gateways retry until they get a 2xx,
// so each event is recorded once (PaymentWebhookEvent, provider
// "billing:<name>") and replays are no-ops. A delivery whose handling throws
// is forgotten again so the gateway's retry is processed, not skipped.
@Injectable()
export class BillingWebhooksService {
  private readonly logger = new Logger(BillingWebhooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: SubscriptionEventsService,
    @Inject(SUBSCRIPTION_GATEWAY) private readonly gateway: SubscriptionGateway,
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
        'Unknown billing provider.',
      );
    }
    if (!rawBody?.length) {
      throw AppException.badRequest(
        ErrorCode.BAD_REQUEST,
        'Empty webhook body.',
      );
    }
    // Billing changes below are the gateway's doing, not a person's.
    this.auditContext.asWebhook(
      provider.charAt(0).toUpperCase() + provider.slice(1).toLowerCase(),
    );
    let parsed: SubscriptionEvent[];
    try {
      parsed = this.gateway.parseWebhook(rawBody, headers);
    } catch (error) {
      this.logger.warn(
        `Rejected ${provider} billing webhook: ${error instanceof Error ? error.message : error}`,
      );
      if (error instanceof AppException) throw error;
      throw new AppException(
        ErrorCode.PAYMENT_SIGNATURE_INVALID,
        'Invalid webhook.',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const source = `billing:${provider.toLowerCase()}`;
    let processed = 0;
    for (const event of parsed) {
      if (!(await this.firstDelivery(source, event))) continue;
      try {
        await this.events.apply(event);
      } catch (error) {
        this.logger.error(
          `${source} webhook ${event.eventId} (${event.type}) failed; awaiting retry: ${error instanceof Error ? error.message : error}`,
        );
        await this.prisma.paymentWebhookEvent
          .deleteMany({ where: { provider: source, eventId: event.eventId } })
          .catch(() => undefined);
        throw error;
      }
      await this.prisma.paymentWebhookEvent.updateMany({
        where: { provider: source, eventId: event.eventId },
        data: { processedAt: new Date() },
      });
      processed += 1;
    }
    return { received: true, processed };
  }

  private async firstDelivery(source: string, event: SubscriptionEvent) {
    try {
      await this.prisma.paymentWebhookEvent.create({
        data: {
          provider: source,
          eventId: event.eventId,
          type: event.type === 'ignored' ? event.name : event.type,
        },
      });
      return true;
    } catch (error) {
      if (isUniqueViolation(error)) return false;
      throw error;
    }
  }
}
