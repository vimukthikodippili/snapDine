import { Injectable } from '@nestjs/common';
import { RestaurantTable } from '@prisma/client';
import { PassThrough, Readable } from 'stream';
import { QrService } from './qr.service';
// pdfkit is CommonJS (`module.exports = PDFDocument`) and this project
// compiles without esModuleInterop, so TS's import-require form is the
// correct way to load it.
// eslint-disable-next-line @typescript-eslint/no-require-imports
import PDFDocument = require('pdfkit');

const A4 = { width: 595.28, height: 841.89 };
const COLS = 2;
const ROWS = 2;
const BRAND = '#c2410c';
const INK = '#1c1917';
const MUTED = '#78716c';

// Renders print-ready table tents: an A4 sheet with four cut-out cards per
// page (dashed cut lines), each with the restaurant name, a large QR code,
// the table number and a one-line instruction. Streamed, never buffered
// whole, so a 200-table restaurant doesn't spike memory.
@Injectable()
export class QrPrintService {
  constructor(private readonly qr: QrService) {}

  render(
    restaurantName: string,
    tables: Pick<RestaurantTable, 'label' | 'qrToken'>[],
  ): Readable {
    // Build every QR matrix up front so a failure surfaces as a clean API
    // error rather than a half-written PDF stream.
    const codes = tables.map((t) => this.qr.matrix(t.qrToken!));

    const doc = new PDFDocument({
      size: 'A4',
      margin: 0,
      info: {
        Title: `${restaurantName} — table QR codes`,
        Creator: 'SnapDine',
      },
    });
    const out = new PassThrough();
    doc.pipe(out);

    const cellW = A4.width / COLS;
    const cellH = A4.height / ROWS;
    tables.forEach((table, index) => {
      const slot = index % (COLS * ROWS);
      if (index > 0 && slot === 0) doc.addPage();
      const x = (slot % COLS) * cellW;
      const y = Math.floor(slot / COLS) * cellH;
      this.drawCard(
        doc,
        x,
        y,
        cellW,
        cellH,
        restaurantName,
        table.label,
        codes[index],
      );
    });

    doc.end();
    return out;
  }

  private drawCard(
    doc: PDFKit.PDFDocument,
    x: number,
    y: number,
    w: number,
    h: number,
    restaurantName: string,
    label: string,
    code: ReturnType<QrService['matrix']>,
  ) {
    // Cut guides.
    doc
      .save()
      .lineWidth(0.5)
      .dash(4, { space: 4 })
      .strokeColor('#d6d3d1')
      .rect(x, y, w, h)
      .stroke()
      .restore();

    const pad = 36;
    const inner = w - pad * 2;
    doc
      .save()
      .rect(x + pad, y + pad, inner, 4)
      .fill(BRAND)
      .restore();

    doc
      .fillColor(INK)
      .font('Helvetica-Bold')
      .fontSize(16)
      .text(restaurantName, x + pad, y + pad + 20, {
        width: inner,
        align: 'center',
        lineBreak: false,
        ellipsis: true,
      });

    const qrSize = Math.min(inner, 190);
    this.drawQr(doc, code, x + (w - qrSize) / 2, y + pad + 52, qrSize);

    doc
      .font('Helvetica-Bold')
      .fontSize(30)
      .fillColor(INK)
      .text(`Table ${label}`, x + pad, y + pad + 60 + qrSize, {
        width: inner,
        align: 'center',
        lineBreak: false,
        ellipsis: true,
      });

    doc
      .font('Helvetica')
      .fontSize(12)
      .fillColor(MUTED)
      .text('Scan to see the menu & order', x + pad, y + pad + 100 + qrSize, {
        width: inner,
        align: 'center',
      });

    doc
      .fontSize(8)
      .fillColor('#a8a29e')
      .text('Powered by SnapDine', x + pad, y + h - pad - 10, {
        width: inner,
        align: 'center',
      });
  }

  // Vector QR: one filled rectangle per horizontal run of dark modules, on a
  // white quiet zone. Sharp at any print size, and cheap to generate.
  private drawQr(
    doc: PDFKit.PDFDocument,
    code: ReturnType<QrService['matrix']>,
    x: number,
    y: number,
    size: number,
  ) {
    const quiet = 2; // modules of margin
    const cell = size / (code.size + quiet * 2);
    doc.save().rect(x, y, size, size).fill('#ffffff');
    doc.fillColor('#000000');
    for (let row = 0; row < code.size; row++) {
      let runStart = -1;
      for (let col = 0; col <= code.size; col++) {
        const dark = col < code.size && code.isDark(row, col);
        if (dark && runStart === -1) runStart = col;
        if (!dark && runStart !== -1) {
          doc.rect(
            x + (quiet + runStart) * cell,
            y + (quiet + row) * cell,
            (col - runStart) * cell,
            cell,
          );
          runStart = -1;
        }
      }
    }
    doc.fill().restore();
  }
}
