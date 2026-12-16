import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { ExtractionError, extractDocumentText, isExtractable } from './extract';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

async function pdfWithPages(pages: string[][], options: { scannedPage?: number } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  // A 1x1 grey PNG, stretched over a page to stand in for a scan.
  const png = await doc.embedPng(
    Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=',
      ),
      (c) => c.charCodeAt(0),
    ),
  );
  pages.forEach((lines, i) => {
    const page = doc.addPage([595, 842]);
    if (options.scannedPage === i + 1) {
      page.drawImage(png, { x: 0, y: 0, width: 595, height: 842 });
      return;
    }
    lines.forEach((line, j) => page.drawText(line, { x: 50, y: 800 - j * 20, size: 12, font }));
  });
  return doc.save();
}

async function docxWithParagraphs(paragraphs: string[]) {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
  );
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  const body = paragraphs.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('');
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('extractDocumentText', () => {
  it('reads PDF text page by page', async () => {
    const bytes = await pdfWithPages([
      ['BAB I', 'Pasal 1', 'Isi pertama.'],
      ['Pasal 2', '(1) Isi kedua.'],
    ]);
    const r = await extractDocumentText(bytes, 'application/pdf');
    expect(r.method).toBe('pdf_text');
    expect(r.status).toBe('ok');
    expect(r.pages).toEqual(['BAB I\nPasal 1\nIsi pertama.', 'Pasal 2\n(1) Isi kedua.']);
    expect(r.scannedPages).toEqual([]);
  });

  it('flags scanned pages instead of guessing their text', async () => {
    const partly = await extractDocumentText(
      await pdfWithPages([['Pasal 1', 'Isi.'], []], { scannedPage: 2 }),
      'application/pdf',
    );
    expect(partly.status).toBe('partial_scan');
    expect(partly.scannedPages).toEqual([2]);

    const scanned = await extractDocumentText(
      await pdfWithPages([[]], { scannedPage: 1 }),
      'application/pdf',
    );
    expect(scanned.status).toBe('needs_ocr');
  });

  it('reports an empty PDF', async () => {
    const r = await extractDocumentText(await pdfWithPages([[]]), 'application/pdf');
    expect(r.status).toBe('empty');
  });

  it('reads Word text as one page', async () => {
    const bytes = await docxWithParagraphs(['Pasal 1', 'Para pihak sepakat.']);
    const r = await extractDocumentText(bytes, DOCX);
    expect(r).toMatchObject({
      method: 'docx',
      status: 'ok',
      pages: ['Pasal 1\n\nPara pihak sepakat.'],
    });
  });

  it('reads plain text', async () => {
    const r = await extractDocumentText(
      new TextEncoder().encode('Pasal 1\r\nIsi.\r\n'),
      'text/plain',
    );
    expect(r).toMatchObject({ method: 'plain_text', status: 'ok', pages: ['Pasal 1\nIsi.'] });
  });

  it('refuses other types and broken files', async () => {
    expect(isExtractable('image/png')).toBe(false);
    await expect(extractDocumentText(new Uint8Array([1]), 'image/png')).rejects.toMatchObject({
      code: 'unsupported_type',
    });
    await expect(
      extractDocumentText(new TextEncoder().encode('%PDF-1.7 broken'), 'application/pdf'),
    ).rejects.toBeInstanceOf(ExtractionError);
    await expect(extractDocumentText(new Uint8Array([80, 75, 3, 4]), DOCX)).rejects.toMatchObject({
      code: 'unreadable',
    });
  });
});
