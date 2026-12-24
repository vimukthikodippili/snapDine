import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  PaymentShareKind as DbShareKind,
  PaymentSource as DbPaymentSource,
  PaymentStatus as DbPaymentStatus,
  Prisma,
} from '@prisma/client';
import {
  ErrorCode,
  PaymentShareKind,
  PaymentStatus,
  ReceiptLine,
  ReceiptView,
} from '@snapdine/types';
import { AppConfig, AuthConfig } from '../../../config/config.type';
import { AppException } from '../../../common/errors';
import { PrismaService } from '../../../prisma/prisma.service';
import { MailService } from '../../mail/mail.service';
import { signReceiptToken, verifyReceiptToken } from './receipt-token';
import { SALE_STATUS } from '../../orders/order-scopes';

const { Decimal } = Prisma;
const METHOD_LABELS: Record<string, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  UPI: 'UPI',
  WALLET: 'Wallet',
};

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );

function money(value: string, currency: string) {
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
    }).format(Number(value));
  } catch {
    return `${currency} ${value}`;
  }
}

/** "5%" from the snapshot (tax ÷ subtotal), so later settings changes never rewrite a receipt. */
function rateLabel(
  part: Prisma.Decimal,
  subtotal: Prisma.Decimal,
): string | null {
  if (part.lte(0) || subtotal.lte(0)) return null;
  const pct = part.div(subtotal).mul(100).toDecimalPlaces(2).toNumber();
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2).replace(/0+$/, '')}%`;
}

// Digital receipts (Module 8): one per paid payment, numbered sequentially
// per restaurant. Built only from what was recorded when the money came in.
@Injectable()
export class ReceiptService {
  private readonly logger = new Logger(ReceiptService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly mail: MailService,
  ) {}

  private get secret() {
    return this.config.get<AuthConfig>('auth')!.guestJwtSecret;
  }

  tokenFor(paymentId: string): string {
    return signReceiptToken(paymentId, this.secret);
  }

  linkFor(paymentId: string): string {
    const web = this.config.get<AppConfig>('app')!.webBaseUrl;
    return `${web}/receipts/${this.tokenFor(paymentId)}`;
  }

  /** Public link → payment id, or RECEIPT_NOT_FOUND (tampered/expired look the same). */
  paymentIdFromToken(token: string): string {
    const id = verifyReceiptToken(token, this.secret);
    if (!id) throw this.notFound();
    return id;
  }

  async build(
    paymentId: string,
    scope: Prisma.PaymentWhereInput = {},
  ): Promise<ReceiptView> {
    const payment = await this.prisma.payment.findFirst({
      where: { id: paymentId, ...scope },
      include: {
        restaurant: {
          select: {
            name: true,
            addressLine1: true,
            addressLine2: true,
            city: true,
            postalCode: true,
            phone: true,
            currency: true,
            timezone: true,
          },
        },
        table: { select: { label: true } },
      },
    });
    // Only settled money has a receipt.
    if (!payment || !payment.receiptNumber) throw this.notFound();
    const r = payment.restaurant;

    // Module 11: a register sale's receipt covers exactly that sale.
    const pos = payment.source === DbPaymentSource.POS;
    const covered = pos
      ? { id: payment.orderId }
      : payment.shareKind === DbShareKind.MY_ITEMS &&
          payment.coveredOrderIds.length
        ? { id: { in: payment.coveredOrderIds } }
        : {
            tableId: payment.tableId,
            seatingId: payment.seatingId,
            status: SALE_STATUS,
          };
    const orders =
      pos || payment.seatingId || payment.coveredOrderIds.length
        ? await this.prisma.order.findMany({
            where: { restaurantId: payment.restaurantId, ...covered },
            select: {
              items: {
                select: {
                  quantity: true,
                  unitPrice: true,
                  nameOverride: true,
                  menuItem: { select: { name: true } },
                },
              },
            },
          })
        : [];
    // Same dish at the same price across rounds → one line.
    const byKey = new Map<
      string,
      { name: string; quantity: number; unit: Prisma.Decimal }
    >();
    for (const item of orders.flatMap((o) => o.items)) {
      const name = item.nameOverride ?? item.menuItem.name;
      const key = `${name}|${item.unitPrice.toFixed(2)}`;
      const line = byKey.get(key) ?? {
        name,
        quantity: 0,
        unit: item.unitPrice,
      };
      line.quantity += item.quantity;
      byKey.set(key, line);
    }
    const lines: ReceiptLine[] = [...byKey.values()].map((l) => ({
      name: l.name,
      quantity: l.quantity,
      unitPrice: l.unit.toFixed(2),
      total: l.unit.mul(l.quantity).toFixed(2),
    }));

    // My items: food + its share of taxes; otherwise the bill snapshot.
    const mine = payment.shareKind === DbShareKind.MY_ITEMS;
    const linesTotal = lines.reduce((s, l) => s.add(l.total), new Decimal(0));
    const subtotal = mine ? linesTotal : payment.subtotal;
    const taxes = mine ? payment.amount.sub(linesTotal) : payment.taxAmount;
    const billTotal = mine
      ? payment.amount
      : payment.subtotal.add(payment.taxAmount).add(payment.serviceCharge);

    let shareLabel: string | null = null;
    if (payment.shareKind === DbShareKind.EQUAL_SHARE && payment.seatingId) {
      const [split, before] = await Promise.all([
        this.prisma.billSplit.findUnique({
          where: { seatingId: payment.seatingId },
          select: { parts: true },
        }),
        this.prisma.payment.count({
          where: {
            seatingId: payment.seatingId,
            shareKind: DbShareKind.EQUAL_SHARE,
            receiptNumber: { not: null },
            createdAt: { lte: payment.createdAt },
          },
        }),
      ]);
      shareLabel = split
        ? `Your share · ${before} of ${split.parts}`
        : 'Your share';
    } else if (mine) {
      shareLabel = 'Your items';
    }

    const issuedAt = payment.updatedAt;
    return {
      paymentId: payment.id,
      receiptNumber: payment.receiptNumber,
      issuedAt: issuedAt.toISOString(),
      issuedAtLocal: new Intl.DateTimeFormat('en-IN', {
        timeZone: r.timezone,
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(issuedAt),
      restaurant: {
        name: r.name,
        address: [r.addressLine1, r.addressLine2, r.city, r.postalCode]
          .filter(Boolean)
          .join(', '),
        phone: r.phone,
      },
      table: payment.table?.label ?? null,
      currency: r.currency,
      kind: payment.shareKind as unknown as PaymentShareKind,
      shareLabel,
      lines,
      subtotal: subtotal.toFixed(2),
      taxLabel: mine
        ? taxes.gt(0)
          ? 'Taxes & charges'
          : null
        : rateLabel(payment.taxAmount, payment.subtotal) &&
          `Tax (${rateLabel(payment.taxAmount, payment.subtotal)})`,
      taxAmount: taxes.toFixed(2),
      serviceLabel: mine
        ? null
        : rateLabel(payment.serviceCharge, payment.subtotal) &&
          `Service (${rateLabel(payment.serviceCharge, payment.subtotal)})`,
      serviceCharge: mine ? '0.00' : payment.serviceCharge.toFixed(2),
      billTotal: billTotal.toFixed(2),
      amount: payment.amount.toFixed(2),
      tipAmount: payment.tipAmount.toFixed(2),
      charged: payment.amount.add(payment.tipAmount).toFixed(2),
      refundedAmount: payment.refundedAmount.toFixed(2),
      method:
        payment.methodLabel ?? METHOD_LABELS[payment.method] ?? payment.method,
      providerReference: payment.providerPaymentId ?? null,
      status: payment.status as unknown as PaymentStatus,
    };
  }

  /** Fire-and-forget: a failed email is logged and never affects the payment. */
  async email(paymentId: string, to: string): Promise<boolean> {
    try {
      const receipt = await this.build(paymentId);
      const link = this.linkFor(paymentId);
      const c = receipt.currency;
      const rows = receipt.lines
        .map(
          (l) =>
            `<tr><td>${l.quantity}× ${escapeHtml(l.name)}</td><td align="right">${money(l.total, c)}</td></tr>`,
        )
        .join('');
      const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;margin:auto">
<h2 style="margin:0">${escapeHtml(receipt.restaurant.name)}</h2>
<p style="color:#666;margin:4px 0 16px">Receipt ${receipt.receiptNumber} · ${escapeHtml(receipt.issuedAtLocal)}${receipt.table ? ` · Table ${escapeHtml(receipt.table)}` : ''}</p>
<table width="100%" cellpadding="4" style="border-collapse:collapse">${rows}</table>
<hr><p><strong>Paid ${money(receipt.charged, c)}</strong>${Number(receipt.tipAmount) > 0 ? ` (incl. ${money(receipt.tipAmount, c)} tip)` : ''} · ${escapeHtml(receipt.method)}</p>
<p><a href="${link}" style="background:#d03d11;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">View or download your receipt</a></p>
<p style="color:#999;font-size:12px">Thank you for dining with us. This link works for 90 days.</p></div>`;
      const text = `${receipt.restaurant.name}\nReceipt ${receipt.receiptNumber}\nPaid ${money(receipt.charged, c)} (${receipt.method})\nView or download: ${link}`;
      return await this.mail.send({
        to,
        subject: `Your receipt from ${receipt.restaurant.name} — ${receipt.receiptNumber}`,
        html,
        text,
      });
    } catch (error) {
      this.logger.warn(
        `Receipt email for ${paymentId} failed: ${error instanceof Error ? error.message : error}`,
      );
      return false;
    }
  }

  /** The receipts (paid payments) that cover one order — for the spec's per-order route. */
  async forOrder(
    orderId: string,
    scope: Prisma.PaymentWhereInput,
  ): Promise<ReceiptView[]> {
    const order = await this.prisma.order.findFirst({
      where: { id: orderId },
      select: { id: true, tableId: true, seatingId: true, restaurantId: true },
    });
    if (!order) throw this.notFound();
    const payments = await this.prisma.payment.findMany({
      where: {
        ...scope,
        restaurantId: order.restaurantId,
        receiptNumber: { not: null },
        status: {
          in: [DbPaymentStatus.PAID, DbPaymentStatus.PARTIALLY_REFUNDED],
        },
        OR: [
          { coveredOrderIds: { has: order.id } },
          {
            seatingId: order.seatingId,
            shareKind: { not: DbShareKind.MY_ITEMS },
          },
        ],
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true },
    });
    return Promise.all(payments.map((p) => this.build(p.id)));
  }

  private notFound() {
    return AppException.notFound(
      ErrorCode.RECEIPT_NOT_FOUND,
      'We couldn’t find that receipt.',
    );
  }
}
