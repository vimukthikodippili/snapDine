import { randomBytes } from 'crypto';
import {
  ErrorCode,
  GatewayCheckout,
  PaymentProvider,
  TEST_CARDS,
} from '@snapdine/types';
import { HttpStatus } from '@nestjs/common';
import { AppException } from '../../../common/errors';
import type {
  CapturedPayment,
  CreatedIntent,
  CreateIntentInput,
  GatewayEvent,
  PaymentGateway,
} from './payment-gateway';

/** Outcome of the simulator's "bank". */
export type ChargeOutcome =
  | { status: 'succeeded'; providerRef: string; methodLabel: string }
  | { status: 'declined'; providerRef: string; reason: string };

/** Luhn checksum — rejects typos the way a real card form would. */
export function isLuhnValid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return digits.length >= 12 && sum % 10 === 0;
}

// Built-in card simulator so the whole guest checkout works end-to-end
// without a gateway account: 4242 4242 4242 4242 succeeds, 4000 0000 0000
// 0002 is declined, anything else valid succeeds. Never used in production
// (refused at boot — see payments.module.ts).
export class TestGateway implements PaymentGateway {
  readonly provider = PaymentProvider.TEST;

  constructor(private readonly isProduction: boolean) {}

  private assertAllowed() {
    if (this.isProduction) {
      throw new AppException(
        ErrorCode.PAYMENTS_TEST_DISABLED,
        'Online payments are not available right now. Please pay your waiter.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }

  async createIntent(input: CreateIntentInput): Promise<CreatedIntent> {
    this.assertAllowed();
    if (input.amountMinor <= 0) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'There is nothing to charge.',
      );
    }
    const providerRef = `test_pi_${randomBytes(8).toString('hex')}`;
    return {
      providerRef,
      clientSecret: `${providerRef}_secret_${randomBytes(12).toString('hex')}`,
      checkout: { provider: PaymentProvider.TEST },
    };
  }

  checkoutFor(): GatewayCheckout {
    return { provider: PaymentProvider.TEST };
  }

  /** Decides what the "bank" says about a card number. */
  charge(providerRef: string, cardNumber: string): ChargeOutcome {
    this.assertAllowed();
    const digits = cardNumber.replace(/[\s-]/g, '');
    if (!/^\d{12,19}$/.test(digits) || !isLuhnValid(digits)) {
      throw AppException.badRequest(
        ErrorCode.VALIDATION_FAILED,
        'That card number doesn’t look right. Please check it and try again.',
        [{ field: 'cardNumber', message: 'Invalid card number' }],
      );
    }
    if (digits === TEST_CARDS.decline) {
      return { status: 'declined', providerRef, reason: 'card_declined' };
    }
    return {
      status: 'succeeded',
      providerRef,
      methodLabel: `Test card ••${digits.slice(-4)}`,
    };
  }

  // The simulator confirms through charge(); there is no browser SDK or webhook.
  confirmFromClient(): Promise<CapturedPayment> {
    throw AppException.badRequest(
      ErrorCode.BAD_REQUEST,
      'Test payments are confirmed with the simulator card form.',
    );
  }

  parseWebhook(): GatewayEvent[] {
    throw AppException.badRequest(
      ErrorCode.BAD_REQUEST,
      'The test payment provider does not send webhooks.',
    );
  }

  /** Simulated refunds settle instantly. */
  async refund(): Promise<{ refundId: string; processed: boolean }> {
    return {
      refundId: `test_rfnd_${randomBytes(8).toString('hex')}`,
      processed: true,
    };
  }
}
