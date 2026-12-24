import { Prisma } from '@prisma/client';
import {
  DiscountType,
  ErrorCode,
  PaymentMethod,
  TaxClass,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import {
  allocateRefund,
  discountOn,
  effectiveDiscountPercent,
  expectedCash,
  priceSale,
  prorate,
  settleTenders,
} from './pos-pricing';
import { businessDate } from './pos-support';

const D = (v: string | number) => new Prisma.Decimal(v);
const line = (price: string, quantity = 1, taxClass = TaxClass.STANDARD) => ({
  unitPrice: D(price),
  quantity,
  taxClass,
});
const exclusive = {
  taxRatePercent: D(5),
  serviceChargePercent: D(0),
  taxInclusive: false,
};
const inclusive = { ...exclusive, taxInclusive: true };

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as AppException).code;
  }
  return null;
};

describe('POS pricing', () => {
  it('adds tax on top when prices exclude it', () => {
    const sale = priceSale([line('100.00', 2), line('49.50')], null, exclusive);
    expect(sale.subtotal.toFixed(2)).toBe('249.50');
    expect(sale.taxAmount.toFixed(2)).toBe('12.48'); // 12.475 rounds half-up
    expect(sale.total.toFixed(2)).toBe('261.98');
  });

  it('backs the tax out of tax-inclusive prices', () => {
    const sale = priceSale([line('105.00')], null, inclusive);
    expect(sale.taxAmount.toFixed(2)).toBe('5.00');
    expect(sale.taxableAmount.toFixed(2)).toBe('100.00');
    expect(sale.total.toFixed(2)).toBe('105.00');
  });

  it('keeps exempt items out of the tax and lists both classes', () => {
    const sale = priceSale(
      [line('100.00'), line('50.00', 1, TaxClass.EXEMPT)],
      null,
      exclusive,
    );
    expect(sale.taxAmount.toFixed(2)).toBe('5.00');
    expect(sale.total.toFixed(2)).toBe('155.00');
    expect(sale.taxBreakdown.map((t) => t.taxClass)).toEqual([
      TaxClass.STANDARD,
      TaxClass.EXEMPT,
    ]);
  });

  it('applies line discounts, then the bill discount pro-rated over lines', () => {
    const sale = priceSale(
      [
        {
          ...line('200.00'),
          discount: { type: DiscountType.AMOUNT, value: D(20) },
        },
        line('100.00'),
      ],
      { type: DiscountType.PERCENT, value: D(10) },
      { ...exclusive, taxRatePercent: D(0) },
    );
    expect(sale.lineDiscounts.toFixed(2)).toBe('20.00');
    expect(sale.billDiscount.toFixed(2)).toBe('28.00'); // 10% of 280
    expect(sale.lines.map((l) => l.net.toFixed(2))).toEqual([
      '162.00',
      '90.00',
    ]);
    expect(sale.total.toFixed(2)).toBe('252.00');
    // (20 + 28) of 300 = 16%
    expect(effectiveDiscountPercent(sale).toFixed(2)).toBe('16.00');
  });

  it('charges service on the net, pre-tax amount', () => {
    const sale = priceSale([line('100.00')], null, {
      taxRatePercent: D(5),
      serviceChargePercent: D(10),
      taxInclusive: false,
    });
    expect(sale.serviceCharge.toFixed(2)).toBe('10.00');
    expect(sale.total.toFixed(2)).toBe('115.00');
  });

  it('never discounts below zero', () => {
    expect(
      discountOn(D(50), { type: DiscountType.AMOUNT, value: D(80) }).toFixed(2),
    ).toBe('50.00');
    expect(
      discountOn(D(50), { type: DiscountType.PERCENT, value: D(150) }).toFixed(
        2,
      ),
    ).toBe('50.00');
    expect(discountOn(D(50), null).toFixed(2)).toBe('0.00');
  });

  it('pro-rates to the paisa, so the parts add up exactly', () => {
    const parts = prorate(D('10.00'), [D(1), D(1), D(1)]);
    expect(parts.reduce((s, p) => s.add(p), D(0)).toFixed(2)).toBe('10.00');
    expect(parts.map((p) => p.toFixed(2)).sort()).toEqual([
      '3.33',
      '3.33',
      '3.34',
    ]);
  });
});

describe('POS tenders', () => {
  it('gives change only from cash', () => {
    const { change, tenders } = settleTenders(D('261.98'), [
      { method: PaymentMethod.CASH, amount: D('261.98'), tendered: D('500') },
    ]);
    expect(change.toFixed(2)).toBe('238.02');
    expect(tenders[0]!.change!.toFixed(2)).toBe('238.02');
  });

  it('splits across cash and card', () => {
    const { tenders, change } = settleTenders(D('1000'), [
      { method: PaymentMethod.CASH, amount: D('400') },
      { method: PaymentMethod.CARD, amount: D('600'), reference: ' 4242 ' },
    ]);
    expect(change.toFixed(2)).toBe('0.00');
    expect(tenders[1]!.reference).toBe('4242');
  });

  it('refuses underpayment, overpayment and over-tendered cards', () => {
    expect(
      codeOf(() =>
        settleTenders(D('100'), [
          { method: PaymentMethod.UPI, amount: D('90') },
        ]),
      ),
    ).toBe(ErrorCode.PAYMENT_INSUFFICIENT);
    expect(
      codeOf(() =>
        settleTenders(D('100'), [
          { method: PaymentMethod.CASH, amount: D('120') },
        ]),
      ),
    ).toBe(ErrorCode.INVALID_TENDER);
    expect(
      codeOf(() =>
        settleTenders(D('100'), [
          { method: PaymentMethod.CARD, amount: D('100'), tendered: D('200') },
        ]),
      ),
    ).toBe(ErrorCode.INVALID_TENDER);
    expect(
      codeOf(() =>
        settleTenders(D('100'), [
          { method: PaymentMethod.CASH, amount: D('100'), tendered: D('50') },
        ]),
      ),
    ).toBe(ErrorCode.PAYMENT_INSUFFICIENT);
  });
});

describe('POS refunds & drawer', () => {
  const payments = [
    { id: 'card', method: PaymentMethod.CARD, amount: D(600), refunded: D(0) },
    {
      id: 'cash',
      method: PaymentMethod.CASH,
      amount: D(400),
      refunded: D(100),
    },
  ];

  it('refunds cash first, then other tenders', () => {
    expect(
      allocateRefund(payments, D(500)).map((a) => [
        a.paymentId,
        a.amount.toFixed(2),
      ]),
    ).toEqual([
      ['cash', '300.00'],
      ['card', '200.00'],
    ]);
  });

  it('never refunds more than is left', () => {
    expect(codeOf(() => allocateRefund(payments, D(901)))).toBe(
      ErrorCode.REFUND_EXCEEDS_PAID,
    );
  });

  it('expects float + cash taken − cash returned ± movements in the drawer', () => {
    expect(
      expectedCash({
        openingFloat: D('1000'),
        cashSales: D('2450.50'),
        cashRefunds: D('120'),
        paidIn: D('500'),
        paidOut: D('300.25'),
      }).toFixed(2),
    ).toBe('3530.25');
  });

  it('dates pickup tokens by the restaurant-local day', () => {
    // 20:00 UTC on the 31st is already the 1st in Kolkata.
    expect(businessDate(new Date('2026-12-31T20:00:00Z'), 'Asia/Kolkata')).toBe(
      '2027-01-01',
    );
    expect(businessDate(new Date('2026-12-31T20:00:00Z'), 'UTC')).toBe(
      '2026-12-31',
    );
  });
});
