/**
 * Text extraction (S7.2, ADR 0033). Pulls the text out of PDF, Word and text files
 * with plain libraries, no model: unpdf (PDF.js) for PDF, mammoth for DOCX.
 * Text is kept per page so clauses can point to the page they start on.
 *
 * Scanned PDFs have no text layer. They are detected and reported as needing
 * OCR rather than guessed at; OCR runs in a later step (S7.2b).
 */
import mammoth from 'mammoth';
import { extractText, getDocumentProxy, inspectPages } from 'unpdf';

export const EXTRACTABLE_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
] as const;
export type ExtractableMimeType = (typeof EXTRACTABLE_MIME_TYPES)[number];

export function isExtractable(mimeType: string): mimeType is ExtractableMimeType {
  return (EXTRACTABLE_MIME_TYPES as readonly string[]).includes(mimeType);
}

export type ExtractionMethod = 'pdf_text' | 'docx' | 'plain_text';

export type ExtractionStatus =
  /** Text was read from every page that has content. */
  | 'ok'
  /** Some pages are scanned images; their text is missing until OCR. */
  | 'partial_scan'
  /** Every page is a scanned image: nothing to read without OCR. */
  | 'needs_ocr'
  /** The file has no text at all. */
  | 'empty';

export interface ExtractedText {
  method: ExtractionMethod;
  status: ExtractionStatus;
  /** One string per page; a Word file counts as one page. */
  pages: string[];
  /** 1-based numbers of pages that look scanned (no text, mostly image). */
  scannedPages: number[];
}

/** A page with fewer characters than this and mostly covered by images counts as scanned. */
const SCANNED_MAX_CHARS = 25;
const SCANNED_MIN_IMAGE_COVERAGE = 0.5;

export class ExtractionError extends Error {
  constructor(
    readonly code: 'unsupported_type' | 'unreadable' | 'encrypted',
    cause?: unknown,
  ) {
    super(`Text extraction failed: ${code}`, { cause });
    this.name = 'ExtractionError';
  }
}

function cleanPage(text: string): string {
  return text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function statusFor(pages: readonly string[], scannedPages: readonly number[]): ExtractionStatus {
  const withText = pages.filter((p) => p.trim().length > 0).length;
  if (scannedPages.length > 0 && withText === 0) return 'needs_ocr';
  if (scannedPages.length > 0) return 'partial_scan';
  return withText === 0 ? 'empty' : 'ok';
}

async function extractPdf(bytes: Uint8Array): Promise<ExtractedText> {
  let pdf;
  try {
    // PDF.js may detach the buffer it is given, so it gets a copy.
    pdf = await getDocumentProxy(new Uint8Array(bytes));
  } catch (e) {
    const name = (e as { name?: string })?.name;
    throw new ExtractionError(name === 'PasswordException' ? 'encrypted' : 'unreadable', e);
  }
  try {
    const [{ text }, { pages: inspected }] = await Promise.all([
      extractText(pdf, { mergePages: false }),
      inspectPages(pdf),
    ]);
    const pages = text.map(cleanPage);
    const scannedPages = inspected.flatMap((p, i) =>
      p.textLength - p.invisibleTextLength < SCANNED_MAX_CHARS &&
      p.imageCoverage >= SCANNED_MIN_IMAGE_COVERAGE &&
      (pages[i] ?? '').length < SCANNED_MAX_CHARS
        ? [i + 1]
        : [],
    );
    return { method: 'pdf_text', status: statusFor(pages, scannedPages), pages, scannedPages };
  } finally {
    // Frees PDF.js page caches; not every PDF.js build exposes it.
    await (pdf as { cleanup?: () => Promise<unknown> }).cleanup?.();
  }
}

async function extractDocx(bytes: Uint8Array): Promise<ExtractedText> {
  try {
    const { value } = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    const pages = [cleanPage(value)];
    return { method: 'docx', status: statusFor(pages, []), pages, scannedPages: [] };
  } catch (e) {
    throw new ExtractionError('unreadable', e);
  }
}

/** Reads the text of a PDF or Word file. Throws ExtractionError for other types or broken files. */
export async function extractDocumentText(
  bytes: Uint8Array,
  mimeType: string,
): Promise<ExtractedText> {
  if (mimeType === 'application/pdf') return extractPdf(bytes);
  if (mimeType === EXTRACTABLE_MIME_TYPES[1]) return extractDocx(bytes);
  if (mimeType === 'text/plain') {
    const pages = [cleanPage(new TextDecoder('utf-8').decode(bytes))];
    return { method: 'plain_text', status: statusFor(pages, []), pages, scannedPages: [] };
  }
  throw new ExtractionError('unsupported_type');
}
