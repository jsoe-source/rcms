/**
 * PDF rendering of an overdue or upcoming report (S6.2): A4 landscape, a
 * header saying what the report covers and who made it, then one table row
 * per deadline. Labels arrive already translated. renderTablesPdf draws
 * several headed tables in one document (the S6.3 evidence pack index).
 */
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import { pdfSafe, wrap } from '../letters/export';

export interface ReportPdf {
  title: string;
  /** Lines under the title: as-of date, range, filters, who generated it. */
  meta: string[];
  /** Shown above the table when rows were cut. */
  note: string | null;
  columns: string[];
  /** Relative column widths, one per column. */
  widths: number[];
  rows: string[][];
  /** "Page {page} of {pages}" with the numbers filled in by the caller's function. */
  pageLabel: (page: number, pages: number) => string;
}

export interface PdfTable {
  /** Drawn above the table; null for none. */
  heading: string | null;
  columns: string[];
  /** Relative column widths, one per column. */
  widths: number[];
  rows: string[][];
  /** Shown instead of the table when it has no rows. */
  empty?: string;
}

export interface TablesPdf {
  title: string;
  meta: string[];
  note: string | null;
  tables: PdfTable[];
  pageLabel: (page: number, pages: number) => string;
}

export function renderReportPdf(r: ReportPdf): Promise<Uint8Array> {
  return renderTablesPdf({
    title: r.title,
    meta: r.meta,
    note: r.note,
    tables: [{ heading: null, columns: r.columns, widths: r.widths, rows: r.rows }],
    pageLabel: r.pageLabel,
  });
}

const A4_LANDSCAPE = [841.89, 595.28] as const;
const MARGIN = 36;
const SIZE = 8.5;
const LEADING = 11;
const PAD = 4;

export async function renderTablesPdf(r: TablesPdf): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(pdfSafe(r.title));
  pdf.setCreator('RCMS');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const [W, H] = A4_LANDSCAPE;
  const tableWidth = W - 2 * MARGIN;
  const grey = rgb(0.85, 0.87, 0.9);

  let page: PDFPage = pdf.addPage([W, H]);
  let y = H - MARGIN;

  const text = (p: PDFPage, s: string, x: number, yy: number, font: PDFFont, size = SIZE) =>
    p.drawText(pdfSafe(s), { x, y: yy, size, font, color: rgb(0.1, 0.12, 0.15) });

  // Header (first page only).
  text(page, r.title, MARGIN, y - 14, bold, 15);
  y -= 26;
  for (const line of r.meta) {
    for (const l of wrap(line, regular, 9, tableWidth)) {
      text(page, l, MARGIN, y - 9, regular, 9);
      y -= 12;
    }
  }
  if (r.note) {
    text(page, r.note, MARGIN, y - 9, bold, 9);
    y -= 12;
  }
  y -= 6;

  const newPage = () => {
    page = pdf.addPage([W, H]);
    y = H - MARGIN;
  };

  for (const table of r.tables) {
    const total = table.widths.reduce((a, b) => a + b, 0);
    const colW = table.widths.map((w) => (w / total) * tableWidth);

    const drawHeaderRow = () => {
      const lines = table.columns.map((c, i) => wrap(c, bold, SIZE, colW[i]! - 2 * PAD));
      const h = Math.max(...lines.map((l) => l.length)) * LEADING + 2 * PAD;
      page.drawRectangle({
        x: MARGIN,
        y: y - h,
        width: tableWidth,
        height: h,
        color: rgb(0.94, 0.95, 0.97),
      });
      let x = MARGIN;
      lines.forEach((ls, i) => {
        ls.forEach((l, k) => text(page, l, x + PAD, y - PAD - (k + 1) * LEADING + 2, bold));
        x += colW[i]!;
      });
      y -= h;
    };

    if (table.heading) {
      // Keep a heading with at least a few lines of its table.
      if (y - 70 < MARGIN + 14) newPage();
      y -= 8;
      text(page, table.heading, MARGIN, y - 12, bold, 12);
      y -= 20;
    }
    if (!table.rows.length) {
      text(page, table.empty ?? '', MARGIN, y - 9, regular, 9);
      y -= 18;
      continue;
    }
    drawHeaderRow();

    for (const row of table.rows) {
      const lines = row.map((c, i) => wrap(c, regular, SIZE, colW[i]! - 2 * PAD));
      const h = Math.max(...lines.map((l) => l.length)) * LEADING + 2 * PAD;
      if (y - h < MARGIN + 14) {
        newPage();
        drawHeaderRow();
      }
      let x = MARGIN;
      lines.forEach((ls, i) => {
        ls.forEach((l, k) => text(page, l, x + PAD, y - PAD - (k + 1) * LEADING + 2, regular));
        x += colW[i]!;
      });
      y -= h;
      page.drawLine({
        start: { x: MARGIN, y },
        end: { x: W - MARGIN, y },
        thickness: 0.5,
        color: grey,
      });
    }
    y -= 6;
  }

  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    const label = pdfSafe(r.pageLabel(i + 1, pages.length));
    p.drawText(label, {
      x: W - MARGIN - regular.widthOfTextAtSize(label, 8),
      y: MARGIN / 2,
      size: 8,
      font: regular,
      color: rgb(0.4, 0.43, 0.48),
    });
  });
  return pdf.save();
}
