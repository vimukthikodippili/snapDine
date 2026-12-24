import { Prisma } from '@prisma/client';
import {
  DiscountType,
  ErrorCode,
  PaymentMethod,
  PosTotals,
  TaxClass,
} from '@snapdine/types';
import { AppException } from '../../common/errors';
import { money, percentOf } from '../payments/billing.service';

// The register's maths, pure and Decimal-only (no floats, no I/O), so every
// rule is unit-tested and the server is always the one that decides what a
// sale costs. Order of operations:
//   line gross → line discount → bill discount (pro-rated over the lines)
//   → tax (inclusive or on top) → service charge (on the net, pre-tax amount)

const { Decimal } = Prisma;
type Decimal = Prisma.Decimal;
const ZERO = new Decimal(0);

export interface Discount {
  type: DiscountType;
  value: Decimal;
}

export interface PricingLine {
  unitPrice: Decimal;
  quantity: number;
  taxClass: TaxClass;
  discount?: Discount | null;
}

export interface PricingSettings {
  taxRatePercent: Decimal;
  serviceChargePercent: Decimal;
  taxInclusive: boolean;
}

export interface PricedLine {
  gross: Decimal;
  lineDiscount: Decimal;
  /** Share of the bill discount. */
  billDiscount: Decimal;
  /** What the customer pays for this line (before any tax on top). */
  net: Decimal;
}

export interface PricedSale {
  lines: PricedLine[];
  subtotal: Decimal;
  lineDiscounts: Decimal;
  billDiscount: Decimal;
  discountTotal: Decimal;
  taxableAmount: Decimal;
  taxAmount: Decimal;
  serviceCharge: Decimal;
  total: Decimal;
  taxBreakdown: Array<{
    taxClass: TaxClass;
    ratePercent: Decimal;
    taxable: Decimal;
    tax: Decimal;
  }>;
}

/** What a discount takes off `base`: never more than the base, never negative. */
export function discountOn(base: Decimal, discount?: Discount | null): Decimal {
  if (!discount || discount.value.lte(0) || base.lte(0)) return ZERO;
  const off =
    discount.type === DiscountType.PERCENT
      ? percentOf(base, Decimal.min(discount.value, 100))
      : money(discount.value);
  return Decimal.min(off, base);
}

/**
 * Spreads `amount` over `weights` in proportion, in whole paise, so the parts
 * always add up to exactly `amount` (the remainder goes to the biggest line).
 */
export function prorate(amount: Decimal, weights: Decimal[]): Decimal[] {
  const total = weights.reduce((s, w) => s.add(w), ZERO);
  if (amount.lte(0) || total.lte(0)) return weights.map(() => ZERO);
  const parts = weights.map((w) =>
    amount.mul(w).div(total).toDecimalPlaces(2, Decimal.ROUND_DOWN),
  );
  const rest = amount.sub(parts.reduce((s, p) => s.add(p), ZERO));
  let biggest = 0;
  weights.forEach((w, i) => {
    if (w.gt(weights[biggest]!)) biggest = i;
  });
  parts[biggest] = parts[biggest]!.add(rest);
  return parts;
}

export function priceSale(
  lines: PricingLine[],
  billDiscount: Discount | null | undefined,
  settings: PricingSettings,
): PricedSale {
  const gross = lines.map((l) => money(l.unitPrice.mul(l.quantity)));
  const lineDisc = lines.map((l, i) => discountOn(gross[i]!, l.discount));
  const afterLine = gross.map((g, i) => g.sub(lineDisc[i]!));
  const afterLineSum = afterLine.reduce((s, v) => s.add(v), ZERO);
  const billOff = discountOn(afterLineSum, billDiscount);
  const billShares = prorate(billOff, afterLine);
  const net = afterLine.map((v, i) => v.sub(billShares[i]!));

  const sumBy = (cls: TaxClass) =>
    net.reduce((s, v, i) => (lines[i]!.taxClass === cls ? s.add(v) : s), ZERO);
  const standard = sumBy(TaxClass.STANDARD);
  const exempt = sumBy(TaxClass.EXEMPT);
  const rate = settings.taxRatePercent;

  // Inclusive: the price already contains the tax — back it out.
  // On top: add it, as the dine-in bill does.
  const standardTax = settings.taxInclusive
    ? money(standard.mul(rate).div(rate.add(100)))
    : percentOf(standard, rate);
  const standardTaxable = settings.taxInclusive
    ? standard.sub(standardTax)
    : standard;
  const taxableAmount = standardTaxable.add(exempt);
  const serviceCharge = percentOf(taxableAmount, settings.serviceChargePercent);
  const netSum = standard.add(exempt);
  const total = settings.taxInclusive
    ? netSum.add(serviceCharge)
    : netSum.add(standardTax).add(serviceCharge);

  const taxBreakdown: PricedSale['taxBreakdown'] = [];
  if (standard.gt(0) || exempt.isZero())
    taxBreakdown.push({
      taxClass: TaxClass.STANDARD,
      ratePercent: rate,
      taxable: standardTaxable,
      tax: standardTax,
    });
  if (exempt.gt(0))
    taxBreakdown.push({
      taxClass: TaxClass.EXEMPT,
      ratePercent: ZERO,
      taxable: exempt,
      tax: ZERO,
    });

  const lineDiscounts = lineDisc.reduce((s, v) => s.add(v), ZERO);
  return {
    lines: lines.map((_, i) => ({
      gross: gross[i]!,
      lineDiscount: lineDisc[i]!,
      billDiscount: billShares[i]!,
      net: net[i]!,
    })),
    subtotal: gross.reduce((s, v) => s.add(v), ZERO),
    lineDiscounts,
    billDiscount: billOff,
    discountTotal: lineDiscounts.add(billOff),
    taxableAmount,
    taxAmount: standardTax,
    serviceCharge,
    total,
    taxBreakdown,
  };
}

/** The effective % off the whole sale — what the cashier's limit is checked against. */
export function effectiveDiscountPercent(sale: PricedSale): Decimal {
  if (sale.subtotal.lte(0)) return ZERO;
  return sale.discountTotal.mul(100).div(sale.subtotal);
}

export function totalsView(sale: PricedSale, taxInclusive: boolean): PosTotals {
  return {
    subtotal: sale.subtotal.toFixed(2),
    lineDiscounts: sale.lineDiscounts.toFixed(2),
    billDiscount: sale.billDiscount.toFixed(2),
    discountTotal: sale.discountTotal.toFixed(2),
    taxableAmount: sale.taxableAmount.toFixed(2),
    taxAmount: sale.taxAmount.toFixed(2),
    serviceCharge: sale.serviceCharge.toFixed(2),
    total: sale.total.toFixed(2),
    taxInclusive,
    taxBreakdown: sale.taxBreakdown.map((t) => ({
      taxClass: t.taxClass,
      ratePercent: t.ratePercent.toFixed(2),
      taxable: t.taxable.toFixed(2),
      tax: t.tax.toFixed(2),
    })),
  };
}

// --- Tenders ----------------------------------------------------------------------------

export interface TenderInput {
  method: PaymentMethod;
  amount: Decimal;
  tendered?: Decimal | null;
  reference?: string | null;
}

export interface SettledTender {
  method: PaymentMethod;
  amount: Decimal;
  tendered: Decimal | null;
  change: Decimal | null;
  reference: string | null;
}

/**
 * Checks the tenders pay the bill exactly and works out the change. Only cash
 * may be over-tendered (the drawer gives change); a card or UPI payment is for
 * exactly what it says. 422 PAYMENT_INSUFFICIENT / INVALID_TENDER.
 */
export function settleTenders(
  total: Decimal,
  tenders: TenderInput[],
): { tenders: SettledTender[]; change: Decimal } {
  if (!tenders.length) {
    throw AppException.unprocessable(
      ErrorCode.PAYMENT_INSUFFICIENT,
      'Add a payment to finish the sale.',
    );
  }
  const settled: SettledTender[] = tenders.map((t, i) => {
    const amount = money(t.amount);
    if (amount.lte(0)) {
      throw AppException.unprocessable(
        ErrorCode.INVALID_TENDER,
        'Each payment must be more than zero.',
        [{ field: `payments.${i}.amount`, message: 'Must be more than zero' }],
      );
    }
    if (t.method !== PaymentMethod.CASH) {
      if (t.tendered != null && !money(t.tendered).eq(amount)) {
        throw AppException.unprocessable(
          ErrorCode.INVALID_TENDER,
          'Only cash can be over-paid — card and UPI are charged the exact amount.',
          [{ field: `payments.${i}.tendered`, message: 'Cash only' }],
        );
      }
      return {
        method: t.method,
        amount,
        tendered: null,
        change: null,
        reference: t.reference?.trim() || null,
      };
    }
    const tendered = t.tendered == null ? amount : money(t.tendered);
    if (tendered.lt(amount)) {
      throw AppException.unprocessable(
        ErrorCode.PAYMENT_INSUFFICIENT,
        'The cash handed over is less than the amount being paid in cash.',
        [{ field: `payments.${i}.tendered`, message: 'Less than the amount' }],
      );
    }
    return {
      method: t.method,
      amount,
      tendered,
      change: tendered.sub(amount),
      reference: null,
    };
  });
  const paid = settled.reduce((s, t) => s.add(t.amount), ZERO);
  if (paid.lt(total)) {
    throw AppException.unprocessable(
      ErrorCode.PAYMENT_INSUFFICIENT,
      `${total.sub(paid).toFixed(2)} still to pay.`,
      [
        {
          field: 'payments',
          message: 'Not enough',
          due: total.toFixed(2),
          paid: paid.toFixed(2),
        },
      ],
    );
  }
  if (paid.gt(total)) {
    throw AppException.unprocessable(
      ErrorCode.INVALID_TENDER,
      'The payments add up to more than the bill. Put the extra cash in "Cash given" so it shows as change.',
      [
        {
          field: 'payments',
          message: 'Too much',
          due: total.toFixed(2),
          paid: paid.toFixed(2),
        },
      ],
    );
  }
  const change = settled.reduce((s, t) => s.add(t.change ?? ZERO), ZERO);
  return { tenders: settled, change };
}

// --- Refunds ------------------------------------------------------------------------------

export interface RefundablePayment {
  id: string;
  method: PaymentMethod;
  amount: Decimal;
  refunded: Decimal;
}

/**
 * Which payments a refund goes back to: cash first (it comes out of the
 * drawer now), then the other tenders, newest first. 422 REFUND_EXCEEDS_PAID.
 */
export function allocateRefund(
  payments: RefundablePayment[],
  amount: Decimal,
): Array<{ paymentId: string; method: PaymentMethod; amount: Decimal }> {
  const left = payments.map((p) => ({ ...p, open: p.amount.sub(p.refunded) }));
  const refundable = left.reduce((s, p) => s.add(p.open), ZERO);
  if (amount.lte(0)) {
    throw AppException.unprocessable(
      ErrorCode.REFUND_EXCEEDS_PAID,
      'Refund must be more than zero.',
    );
  }
  if (amount.gt(refundable)) {
    throw AppException.unprocessable(
      ErrorCode.REFUND_EXCEEDS_PAID,
      `Only ${refundable.toFixed(2)} is left to refund on this sale.`,
      [
        {
          field: 'amount',
          message: 'Too much',
          refundable: refundable.toFixed(2),
        },
      ],
    );
  }
  const order = [
    ...left.filter((p) => p.method === PaymentMethod.CASH),
    ...left.filter((p) => p.method !== PaymentMethod.CASH).reverse(),
  ];
  const out: Array<{
    paymentId: string;
    method: PaymentMethod;
    amount: Decimal;
  }> = [];
  let rest = amount;
  for (const p of order) {
    if (rest.lte(0)) break;
    const take = Decimal.min(rest, p.open);
    if (take.lte(0)) continue;
    out.push({ paymentId: p.id, method: p.method, amount: take });
    rest = rest.sub(take);
  }
  return out;
}

// --- Cash drawer ----------------------------------------------------------------------------

export interface DrawerFigures {
  openingFloat: Decimal;
  cashSales: Decimal;
  cashRefunds: Decimal;
  paidIn: Decimal;
  paidOut: Decimal;
}

/** What should be in the drawer: float + cash taken − cash given back ± movements. */
export function expectedCash(f: DrawerFigures): Decimal {
  return money(
    f.openingFloat
      .add(f.cashSales)
      .sub(f.cashRefunds)
      .add(f.paidIn)
      .sub(f.paidOut),
  );
}
