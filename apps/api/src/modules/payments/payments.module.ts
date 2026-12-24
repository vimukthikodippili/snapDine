import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RealtimeModule } from '../realtime/realtime.module';
import { TablesModule } from '../tables/tables.module';
import { BillingService } from './billing.service';
import {
  CustomerPaymentsController,
  PaymentWebhooksController,
  PublicReceiptsController,
  StaffReceiptsController,
} from './customer-payments.controller';
import { FetchHttpClient } from './gateway/http-client';
import { PAYMENT_GATEWAY, PaymentGateway } from './gateway/payment-gateway';
import { RazorpayGateway } from './gateway/razorpay-gateway';
import { TestGateway } from './gateway/test-gateway';
import { GuestPaymentsService } from './guest-payments.service';
import { PaymentsService } from './payments.service';
import { ReceiptService } from './receipts/receipt.service';
import { PaymentWebhooksService } from './webhooks/payment-webhooks.service';

/**
 * Picks the card/UPI processor at boot. Env validation already guarantees
 * production runs a real gateway with all its keys (Module 8).
 */
export function gatewayFromConfig(config: ConfigService): PaymentGateway {
  const provider = config.get<string>('PAYMENTS_PROVIDER') ?? 'test';
  if (provider === 'razorpay') {
    return new RazorpayGateway(
      {
        keyId: config.getOrThrow<string>('RAZORPAY_KEY_ID'),
        keySecret: config.getOrThrow<string>('RAZORPAY_KEY_SECRET'),
        webhookSecret: config.getOrThrow<string>('RAZORPAY_WEBHOOK_SECRET'),
      },
      new FetchHttpClient(),
    );
  }
  return new TestGateway(config.get<string>('NODE_ENV') === 'production');
}

// Diner → restaurant payments. Module 5 records cash/card taken at the
// table; Module 6 adds guest checkout (shares, tips) behind a gateway
// interface; Module 8 adds Razorpay, verified webhooks, refunds and receipts.
@Module({
  imports: [RealtimeModule, TablesModule],
  controllers: [
    CustomerPaymentsController,
    PaymentWebhooksController,
    PublicReceiptsController,
    StaffReceiptsController,
  ],
  providers: [
    BillingService,
    PaymentsService,
    GuestPaymentsService,
    ReceiptService,
    PaymentWebhooksService,
    {
      provide: PAYMENT_GATEWAY,
      inject: [ConfigService],
      useFactory: gatewayFromConfig,
    },
  ],
  exports: [
    BillingService,
    PaymentsService,
    GuestPaymentsService,
    ReceiptService,
  ],
})
export class PaymentsModule {}
