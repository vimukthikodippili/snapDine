import { ReceiptView } from '@snapdine/types';
// pdfkit is CommonJS; see qr-print.service.ts for why the import-require form.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');

const A6 = { width: 297.64, height: 419.53 };
const BRAND = '#d03d11';

function money(value: string, currency: string) {
  try {
    // pdfkit's standard fonts can't draw ₹: spell the code for non-ASCII symbols.
    const formatted = new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
    }).format(Number(value));
    return /^[\x20-\x7e]+$/.test(formatted)
      ? formatted
      : `${currency} ${Number(value).toFixed(2)}`;
  } catch {
    return `${currency} ${value}`;
  }
}

/** A6 till-slip receipt as a PDF buffer. */
export async function renderReceiptPdf(receipt: ReceiptView): Promise<Buffer> {
  const doc = new PDFDocument({
    size: [A6.width, Math.max(A6.height, 300 + receipt.lines.length * 16)],
    margins: { top: 24, bottom: 24, left: 22, right: 22 },
    info: {
      Title: `Receipt ${receipt.receiptNumber}`,
      Author: receipt.restaurant.name,
      Creator: 'SnapDine',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))),
  );

  const width = A6.width - 44;
  const c = receipt.currency;
  const row = (
    label: string,
    value: string,
    opts: { bold?: boolean; size?: number; color?: string } = {},
  ) => {
    const y = doc.y;
    doc
      .font(opts.bold ? 'Helvetica-Bold' : 'Helvetica')
      .fontSize(opts.size ?? 9)
      .fillColor(opts.color ?? '#111');
    doc.text(label, 22, y, { width: width - 90 });
    const after = doc.y;
    doc.text(value, 22 + width - 90, y, { width: 90, align: 'right' });
    doc.y = Math.max(after, doc.y);
  };
  const rule = () => {
    doc.moveDown(0.4);
    doc
      .moveTo(22, doc.y)
      .lineTo(22 + width, doc.y)
      .dash(2, { space: 2 })
      .strokeColor('#bbb')
      .stroke()
      .undash();
    doc.moveDown(0.5);
  };

  doc.rect(0, 0, A6.width, 6).fill(BRAND);
  doc
    .font('Helvetica-Bold')
    .fontSize(14)
    .fillColor('#111')
    .text(receipt.restaurant.name, 22, 24, { width, align: 'center' });
  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#555')
    .text(receipt.restaurant.address, { width, align: 'center' });
  if (receipt.restaurant.phone)
    doc.text(receipt.restaurant.phone, { width, align: 'center' });
  doc.moveDown(0.6);
  doc
    .fontSize(8)
    .fillColor('#333')
    .text(
      [
        `Receipt ${receipt.receiptNumber}`,
        receipt.issuedAtLocal,
        receipt.table ? `Table ${receipt.table}` : null,
      ]
        .filter(Boolean)
        .join('  ·  '),
      { width, align: 'center' },
    );
  rule();

  for (const line of receipt.lines)
    row(`${line.quantity} × ${line.name}`, money(line.total, c));
  rule();
  row('Subtotal', money(receipt.subtotal, c));
  if (receipt.taxLabel) row(receipt.taxLabel, money(receipt.taxAmount, c));
  if (receipt.serviceLabel)
    row(receipt.serviceLabel, money(receipt.serviceCharge, c));
  if (receipt.shareLabel && receipt.kind === 'EQUAL_SHARE') {
    row('Table total', money(receipt.billTotal, c));
    row(receipt.shareLabel, money(receipt.amount, c), { bold: true });
  }
  if (Number(receipt.tipAmount) > 0) row('Tip', money(receipt.tipAmount, c));
  rule();
  row('Paid', money(receipt.charged, c), { bold: true, size: 12 });
  row('Method', receipt.method, { color: '#555' });
  if (Number(receipt.refundedAmount) > 0)
    row('Refunded', `-${money(receipt.refundedAmount, c)}`, { color: BRAND });
  if (receipt.providerReference)
    row('Reference', receipt.providerReference, { color: '#777', size: 7 });
  doc.moveDown(1.2);
  doc
    .font('Helvetica-Oblique')
    .fontSize(9)
    .fillColor('#555')
    .text('Thank you for dining with us!', 22, doc.y, {
      width,
      align: 'center',
    });
  doc
    .font('Helvetica')
    .fontSize(7)
    .fillColor('#999')
    .text('Powered by SnapDine', { width, align: 'center' });
  doc.end();
  return done;
}
