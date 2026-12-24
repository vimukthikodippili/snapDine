import { Prisma } from '@prisma/client';
import { ErrorCode, TEST_CARDS } from '@snapdine/types';
import { splitShares } from '../billing.service';
import { isLuhnValid, TestGateway } from './test-gateway';

const d = (v: string | number) => new Prisma.Decimal(v);

describe('equal split', () => {
  it.each([
    ['677.35', 3],
    ['100.00', 3],
    ['0.10', 3],
    ['999.99', 7],
  ])('%s split %i ways always adds back up exactly', (amount, parts) => {
    const { share, last } = splitShares(d(amount), parts);
    expect(
      share
        .mul(parts - 1)
        .add(last)
        .toFixed(2),
    ).toBe(d(amount).toFixed(2));
    // Nobody pays more than a paisa-ish over the fair share.
    expect(last.sub(share).abs().lte(d('0.10'))).toBe(true);
  });

  it('rounds shares half-up and gives the remainder to the last', () => {
    expect(splitShares(d('677.35'), 3)).toEqual({
      share: d('225.78'),
      last: d('225.79'),
    });
    expect(splitShares(d('100'), 3)).toEqual({
      share: d('33.33'),
      last: d('33.34'),
    });
  });
});

describe('TestGateway', () => {
  const gateway = new TestGateway(false);

  it('approves the success card and declines the decline card', () => {
    expect(gateway.charge('ref', TEST_CARDS.success).status).toBe('succeeded');
    expect(gateway.charge('ref', '4000 0000 0000 0002').status).toBe(
      'declined',
    );
  });

  it('rejects mistyped card numbers like a real form', () => {
    expect(isLuhnValid('4242424242424241')).toBe(false);
    expect(() => gateway.charge('ref', '4242 4242 4242 4241')).toThrow(
      expect.objectContaining({ code: ErrorCode.VALIDATION_FAILED }),
    );
  });

  it('is refused in production', async () => {
    const prod = new TestGateway(true);
    await expect(
      prod.createIntent({ amountMinor: 1000, currency: 'INR', reference: 'x' }),
    ).rejects.toMatchObject({ code: ErrorCode.PAYMENTS_TEST_DISABLED });
  });

  it('issues a client secret per intent', async () => {
    const a = await gateway.createIntent({
      amountMinor: 1000,
      currency: 'INR',
      reference: 'x',
    });
    const b = await gateway.createIntent({
      amountMinor: 1000,
      currency: 'INR',
      reference: 'x',
    });
    expect(a.clientSecret).not.toBe(b.clientSecret);
    expect(a.clientSecret.startsWith(a.providerRef)).toBe(true);
  });
});
