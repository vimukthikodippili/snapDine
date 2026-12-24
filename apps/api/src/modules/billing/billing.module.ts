import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ScheduleModule } from '@nestjs/schedule';
import { FetchHttpClient } from '../payments/gateway/http-client';
import { RealtimeModule } from '../realtime/realtime.module';
import { BillingStateService } from './billing-state.service';
import { BillingWebhooksService } from './billing-webhooks.service';
import {
  BillingController,
  BillingWebhooksController,
} from './billing.controller';
import { BillingScheduler } from './billing.scheduler';
import { BillingService } from './billing.service';
import { RazorpaySubscriptions } from './gateway/razorpay-subscriptions';
import {
  SUBSCRIPTION_GATEWAY,
  SubscriptionGateway,
} from './gateway/subscription-gateway';
import { TestSubscriptions } from './gateway/test-subscriptions';
import { SubscriptionEventsService } from './subscription-events.service';

/** Picks the subscriptions provider at boot (env validation guards prod). */
export function subscriptionGatewayFromConfig(
  config: ConfigService,
): SubscriptionGateway {
  if (config.get<string>('BILLING_PROVIDER') === 'razorpay') {
    return new RazorpaySubscriptions(
      {
        keyId: config.getOrThrow<string>('RAZORPAY_KEY_ID'),
        keySecret: config.getOrThrow<string>('RAZORPAY_KEY_SECRET'),
        webhookSecret: config.getOrThrow<string>(
          'RAZORPAY_BILLING_WEBHOOK_SECRET',
        ),
      },
      new FetchHttpClient(),
    );
  }
  return new TestSubscriptions(config.get<string>('NODE_ENV') === 'production');
}

// SaaS billing (Module 9): SnapDine ↔ restaurant subscriptions. Access
// enforcement itself lives in the global BillingAccessModule.
@Module({
  imports: [ScheduleModule.forRoot(), RealtimeModule],
  controllers: [BillingController, BillingWebhooksController],
  providers: [
    BillingStateService,
    BillingService,
    BillingWebhooksService,
    SubscriptionEventsService,
    BillingScheduler,
    {
      provide: SUBSCRIPTION_GATEWAY,
      inject: [ConfigService],
      useFactory: subscriptionGatewayFromConfig,
    },
  ],
  exports: [BillingStateService, BillingService, SUBSCRIPTION_GATEWAY],
})
export class BillingModule {}
