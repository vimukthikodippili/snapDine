import { Prisma } from '@prisma/client';
import { billTotals, money, percentOf } from './billing.service';

const d = (v: string | number) => new Prisma.Decimal(v);

describe('bill maths', () => {
  it('rounds money half-up to 2 decimals', () => {
    expect(money(d('12.475')).toFixed(2)).toBe('12.48');
    expect(money(d('12.474')).toFixed(2)).toBe('12.47');
  });

  it('takes a percentage without float drift', () => {
    // 5% of ₹249.50 = 12.475 → 12.48
    expect(percentOf(d('249.50'), d(5)).toFixed(2)).toBe('12.48');
    // 0.1 + 0.2 style traps stay exact.
    expect(percentOf(d('0.30'), d(100)).toFixed(2)).toBe('0.30');
  });

  it('adds tax and service charge on the food subtotal, each rounded', () => {
    const totals = billTotals(d('589'), d(5), d(10));
    expect({
      subtotal: totals.subtotal.toFixed(2),
      tax: totals.taxAmount.toFixed(2),
      service: totals.serviceCharge.toFixed(2),
      total: totals.total.toFixed(2),
    }).toEqual({
      subtotal: '589.00',
      tax: '29.45',
      service: '58.90',
      total: '677.35',
    });
  });

  it('charges nothing extra when settings are zero', () => {
    expect(billTotals(d('100'), d(0), d(0)).total.toFixed(2)).toBe('100.00');
  });
});
