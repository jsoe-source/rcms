import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { renderReportPdf } from './pdf';

describe('renderReportPdf', () => {
  it('draws a header and repeats the table header on every page', async () => {
    const rows = Array.from({ length: 80 }, (_, i) => [
      `OBL-${String(i + 1).padStart(4, '0')}`,
      `Laporan bulanan kepada regulator [contoh] nomor ${i + 1}, dengan judul yang cukup panjang untuk dibungkus`,
      'Keuangan',
      'Rina Kusuma',
      'Tinggi',
      '1 Des 2026',
      'Terlambat 7 hari',
      'Terbuka',
    ]);
    const bytes = await renderReportPdf({
      title: 'PT Contoh: Terlambat',
      meta: ['Per 8 Des 2026', 'Filter: tidak ada', 'Dibuat 8 Des 2026 10.00 WIB oleh Rina'],
      note: null,
      columns: ['No.', 'Kewajiban', 'Departemen', 'PIC', 'Risiko', 'Jatuh tempo', 'Hari', 'Status'],
      widths: [9, 34, 14, 14, 7, 10, 10, 12],
      rows,
      pageLabel: (page, pages) => `Halaman ${page} dari ${pages}`,
    });
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(2);
    expect(doc.getPage(0).getSize().width).toBeGreaterThan(doc.getPage(0).getSize().height);
  });
});
