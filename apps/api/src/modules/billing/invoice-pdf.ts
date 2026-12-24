// pdfkit is CommonJS; see qr-print.service.ts for why the import-require form.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');

const A4 = { width: 595.28, height: 841.89 };
const BRAND = '#d03d11';
const MARGIN = 56;

export interface InvoicePdfInput {
  number: string | null;
  status: string;
  amount: string;
  currency: string;
  planName: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date | null;
  createdAt: Date;
  restaurant: { name: string; addressLine1: string; city: string };
}

function money(value: string, currency: string) {
  // pdfkit's standard fonts can't draw ₹: spell out the code.
  const n = Number(value);
  try {
    const formatted = new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
    }).format(n);
    return /^[\x20-\x7e]+$/.test(formatted)
      ? formatted
      : `${currency} ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  } catch {
    return `${currency} ${n.toFixed(2)}`;
  }
}

const day = (d: Date | null) =>
  d
    ? d.toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      })
    : '—';

/** SnapDine → restaurant subscription invoice (A4) as a PDF buffer. */
export async function renderInvoicePdf(
  input: InvoicePdfInput,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    info: {
      Title: `SnapDine invoice ${input.number ?? ''}`.trim(),
      Author: 'SnapDine',
      Creator: 'SnapDine',
    },
  });
  const chunks: Buffer[] = [];
  doc.on('data', (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) =>
    doc.on('end', () => resolve(Buffer.concat(chunks))),
  );
  const width = A4.width - MARGIN * 2;

  doc.rect(0, 0, A4.width, 8).fill(BRAND);
  doc
    .font('Helvetica-Bold')
    .fontSize(22)
    .fillColor(BRAND)
    .text('SnapDine', MARGIN, MARGIN);
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#666')
    .text('Restaurant software · snapdine.app');

  doc
    .font('Helvetica-Bold')
    .fontSize(18)
    .fillColor('#111')
    .text('Invoice', MARGIN, MARGIN, { width, align: 'right' });
  doc
    .font('Helvetica')
    .fontSize(9)
    .fillColor('#444')
    .text(`No. ${input.number ?? '—'}`, { width, align: 'right' })
    .text(`Issued ${day(input.createdAt)}`, { width, align: 'right' })
    .text(
      input.status === 'PAID'
        ? `Paid ${day(input.paidAt)}`
        : `Status: ${input.status.toLowerCase()}`,
      {
        width,
        align: 'right',
      },
    );

  doc.moveDown(2.5);
  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor('#888')
    .text('BILLED TO', MARGIN);
  doc
    .font('Helvetica-Bold')
    .fontSize(12)
    .fillColor('#111')
    .text(input.restaurant.name)
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#444')
    .text(`${input.restaurant.addressLine1}, ${input.restaurant.city}`);

  doc.moveDown(2);
  const top = doc.y;
  doc.rect(MARGIN, top, width, 24).fill('#f4f4f5');
  doc
    .font('Helvetica-Bold')
    .fontSize(9)
    .fillColor('#555')
    .text('DESCRIPTION', MARGIN + 10, top + 8)
    .text('AMOUNT', MARGIN, top + 8, { width: width - 10, align: 'right' });
  const rowY = top + 36;
  doc
    .font('Helvetica')
    .fontSize(11)
    .fillColor('#111')
    .text(`SnapDine ${input.planName} subscription`, MARGIN + 10, rowY)
    .fontSize(9)
    .fillColor('#666')
    .text(`${day(input.periodStart)} – ${day(input.periodEnd)}`, MARGIN + 10);
  doc
    .font('Helvetica')
    .fontSize(11)
    .fillColor('#111')
    .text(money(input.amount, input.currency), MARGIN, rowY, {
      width: width - 10,
      align: 'right',
    });

  const totalY = rowY + 56;
  doc
    .moveTo(MARGIN, totalY)
    .lineTo(MARGIN + width, totalY)
    .strokeColor('#ddd')
    .stroke();
  doc
    .font('Helvetica-Bold')
    .fontSize(13)
    .fillColor('#111')
    .text('Total', MARGIN + 10, totalY + 12)
    .text(money(input.amount, input.currency), MARGIN, totalY + 12, {
      width: width - 10,
      align: 'right',
    });

  doc
    .font('Helvetica')
    .fontSize(8)
    .fillColor('#999')
    .text(
      'Thank you for running your restaurant on SnapDine. Questions about this invoice? Reply to your billing email or contact support.',
      MARGIN,
      A4.height - MARGIN - 24,
      { width, align: 'center' },
    );
  doc.end();
  return done;
}
