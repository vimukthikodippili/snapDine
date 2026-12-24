// pdfkit is CommonJS; see qr-print.service.ts for why the import-require form.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');
import { ShoppingList, UNIT_LABEL } from '@snapdine/types';

const A4 = { width: 595.28, height: 841.89 };
const BRAND = '#d03d11';
const MARGIN = 48;

/** Plain-text version for WhatsApp / SMS (the web app builds the same text). */
export function shoppingListText(list: ShoppingList): string {
  const date = new Date(list.generatedAt).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const out = [`Order from ${list.restaurantName} — ${date}`];
  for (const g of list.groups) {
    out.push('', g.supplier ? `*${g.supplier.name}*` : '*No supplier*');
    for (const l of g.lines) {
      out.push(
        `• ${l.item.name}: ${trimQty(l.suggestedQty)} ${UNIT_LABEL[l.item.unit]}`,
      );
    }
  }
  return out.join('\n');
}

export const trimQty = (q: string) => q.replace(/\.?0+$/, '') || '0';

export async function renderShoppingListPdf(
  list: ShoppingList,
): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    info: {
      Title: `Shopping list — ${list.restaurantName}`,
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
    .fontSize(20)
    .fillColor('#111')
    .text('Shopping list', MARGIN, MARGIN);
  doc
    .font('Helvetica')
    .fontSize(10)
    .fillColor('#666')
    .text(
      `${list.restaurantName} · ${new Date(list.generatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}`,
    );
  doc.moveDown(1.2);

  if (!list.groups.length) {
    doc
      .font('Helvetica')
      .fontSize(12)
      .fillColor('#111')
      .text('Nothing to order — everything is above its reorder level.');
  }
  const cols = {
    item: MARGIN,
    have: MARGIN + width * 0.5,
    order: MARGIN + width * 0.75,
  };
  for (const g of list.groups) {
    if (doc.y > A4.height - MARGIN - 80) doc.addPage();
    doc
      .font('Helvetica-Bold')
      .fontSize(13)
      .fillColor(BRAND)
      .text(g.supplier?.name ?? 'No supplier', MARGIN);
    const contact = [g.supplier?.phone, g.supplier?.email]
      .filter(Boolean)
      .join(' · ');
    if (contact)
      doc.font('Helvetica').fontSize(9).fillColor('#666').text(contact);
    doc.moveDown(0.4);
    let y = doc.y;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#666');
    doc
      .text('ITEM', cols.item, y)
      .text('IN STOCK', cols.have, y)
      .text('ORDER', cols.order, y);
    y += 14;
    doc
      .moveTo(MARGIN, y)
      .lineTo(MARGIN + width, y)
      .strokeColor('#ddd')
      .stroke();
    y += 6;
    doc.font('Helvetica').fontSize(11).fillColor('#111');
    for (const l of g.lines) {
      if (y > A4.height - MARGIN - 30) {
        doc.addPage();
        y = MARGIN;
      }
      const unit = UNIT_LABEL[l.item.unit];
      doc.text(l.item.name, cols.item, y, { width: width * 0.48 });
      doc
        .fillColor('#666')
        .text(`${trimQty(l.item.currentQty)} ${unit}`, cols.have, y);
      doc
        .font('Helvetica-Bold')
        .fillColor('#111')
        .text(`${trimQty(l.suggestedQty)} ${unit}`, cols.order, y);
      doc.font('Helvetica');
      y += 20;
    }
    doc.y = y + 10;
    doc.x = MARGIN;
  }
  doc.end();
  return done;
}
