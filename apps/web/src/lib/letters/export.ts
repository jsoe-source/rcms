/**
 * Letter export (S8.2, ADR 0038): DOCX for editing and signing in Word, PDF for
 * reading. Both render the layout from @rcms/core buildLetter, so they show
 * exactly what the page previews. Drafts carry a DRAFT mark. Nothing here
 * sends a letter anywhere.
 */
import {
  AlignmentType,
  BorderStyle,
  Document,
  ImageRun,
  Packer,
  Paragraph,
  TabStopType,
  TextRun,
} from 'docx';
import type { LetterLayout } from '@rcms/core';
import { PDFDocument, type PDFFont, type PDFPage, rgb, StandardFonts } from 'pdf-lib';
import type { LogoMimeType } from './templates';

export interface Logo {
  bytes: Uint8Array;
  mimeType: LogoMimeType;
}

export interface ExportOptions {
  draft: boolean;
  logo: Logo | null;
}

/** Width and height of a PNG or JPEG, read from its header; null when unreadable. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes.length >= 24) {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return { width: v.getUint32(16), height: v.getUint32(20) };
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1]!;
      const len = (bytes[i + 2]! << 8) | bytes[i + 3]!;
      // SOF0–SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return {
          height: (bytes[i + 5]! << 8) | bytes[i + 6]!,
          width: (bytes[i + 7]! << 8) | bytes[i + 8]!,
        };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Fits a logo into a box, keeping its proportions. */
function fit(size: { width: number; height: number }, maxW: number, maxH: number) {
  const scale = Math.min(maxW / size.width, maxH / size.height, 1);
  return { width: Math.round(size.width * scale), height: Math.round(size.height * scale) };
}

const DRAFT_MARK = { id: 'DRAF — BELUM FINAL', en: 'DRAFT — NOT FINAL' } as const;

// ------------------------------------------------ DOCX

export async function renderDocx(layout: LetterLayout, options: ExportOptions): Promise<Buffer> {
  const font = 'Times New Roman';
  const run = (text: string, extra: { bold?: boolean; underline?: boolean; size?: number } = {}) =>
    new TextRun({
      text,
      font,
      size: extra.size ?? 24,
      bold: extra.bold,
      underline: extra.underline ? {} : undefined,
    });
  // Line breaks typed inside a paragraph stay line breaks.
  const runs = (text: string) =>
    text
      .split('\n')
      .map((line, i) => new TextRun({ text: line, font, size: 24, break: i ? 1 : undefined }));
  const p = (children: TextRun[] | ImageRun[], extra: Record<string, unknown> = {}) =>
    new Paragraph({ children, spacing: { after: 0 }, ...extra });
  const blank = () => p([run('')]);

  const children: Paragraph[] = [];
  if (options.draft) {
    children.push(
      p(
        [
          new TextRun({
            text: DRAFT_MARK[layout.language],
            font,
            size: 20,
            bold: true,
            color: 'B91C1C',
          }),
        ],
        {
          alignment: AlignmentType.RIGHT,
        },
      ),
    );
  }
  const size = options.logo ? imageSize(options.logo.bytes) : null;
  if (options.logo && size) {
    children.push(
      p(
        [
          new ImageRun({
            type: options.logo.mimeType === 'image/png' ? 'png' : 'jpg',
            data: options.logo.bytes,
            transformation: fit(size, 220, 70),
          }),
        ],
        { alignment: AlignmentType.CENTER },
      ),
    );
  }
  children.push(
    p([run(layout.letterhead.name.toUpperCase(), { bold: true, size: 28 })], {
      alignment: AlignmentType.CENTER,
    }),
  );
  layout.letterhead.lines.forEach((l, i) =>
    children.push(
      p([run(l, { size: 20 })], {
        alignment: AlignmentType.CENTER,
        ...(i === layout.letterhead.lines.length - 1
          ? {
              border: { bottom: { style: BorderStyle.DOUBLE, size: 6, color: '000000', space: 4 } },
            }
          : {}),
      }),
    ),
  );
  if (!layout.letterhead.lines.length) {
    children.push(
      p([run('')], {
        border: { bottom: { style: BorderStyle.DOUBLE, size: 6, color: '000000', space: 4 } },
      }),
    );
  }
  children.push(blank(), p([run(layout.placeAndDate)], { alignment: AlignmentType.RIGHT }));
  const tabs = [
    { type: TabStopType.LEFT, position: 1400 },
    { type: TabStopType.LEFT, position: 1600 },
  ];
  for (const f of layout.fields) {
    children.push(p([run(`${f.label}\t:\t${f.value}`)], { tabStops: tabs }));
  }
  children.push(blank(), p([run(layout.toLabel)]));
  layout.addressee.forEach((l) => children.push(p([run(l)])));
  children.push(blank(), p([run(layout.salutation)]), blank());
  for (const para of layout.body) {
    children.push(p(runs(para), { alignment: AlignmentType.JUSTIFIED, spacing: { after: 200 } }));
  }
  children.push(blank(), p([run(layout.closing)]), blank(), blank(), blank(), blank());
  children.push(p([run(layout.signatory.name, { bold: true, underline: true })]));
  children.push(p([run(layout.signatory.title)]));
  if (layout.cc) {
    children.push(blank(), p([run(`${layout.cc.label}:`, { size: 20 })]));
    layout.cc.lines.forEach((l, i) => children.push(p([run(`${i + 1}. ${l}`, { size: 20 })])));
  }

  const doc = new Document({
    creator: 'RCMS',
    title: layout.fields.find((f) => f.label === 'Perihal' || f.label === 'Subject')?.value,
    sections: [
      {
        properties: {
          page: {
            size: { width: 11906, height: 16838 }, // A4
            margin: { top: 1134, bottom: 1134, left: 1418, right: 1134 },
          },
        },
        children,
      },
    ],
  });
  return Packer.toBuffer(doc);
}

// ------------------------------------------------ PDF

/** Characters the standard PDF fonts can draw (WinAnsi); others become "?". */
const WIN_ANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ');
export const pdfSafe = (s: string) =>
  [...s]
    .map((c) => {
      const code = c.codePointAt(0)!;
      if (c === '\t') return ' ';
      return (code >= 0x20 && code <= 0x7e) ||
        (code >= 0xa0 && code <= 0xff) ||
        WIN_ANSI_EXTRA.has(c)
        ? c
        : '?';
    })
    .join('');

/** Breaks text into lines that fit `width`, keeping typed line breaks. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const raw of text.split('\n')) {
    const words = pdfSafe(raw).trim().split(/ +/);
    let line = '';
    for (const word of words) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width || !line) {
        line = next;
        // A single word wider than the line is cut.
        while (font.widthOfTextAtSize(line, size) > width && line.length > 1) {
          let cut = line.length - 1;
          while (cut > 1 && font.widthOfTextAtSize(line.slice(0, cut), size) > width) cut--;
          out.push(line.slice(0, cut));
          line = line.slice(cut);
        }
      } else {
        out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

export async function renderPdf(layout: LetterLayout, options: ExportOptions): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(pdfSafe(layout.fields.at(-1)?.value ?? 'Letter'));
  pdf.setCreator('RCMS');
  const regular = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const A4 = [595.28, 841.89] as const;
  const margin = { left: 70, right: 56, top: 56, bottom: 56 };
  const width = A4[0] - margin.left - margin.right;
  const size = 12;
  const leading = 16;

  let page: PDFPage = pdf.addPage([...A4]);
  let y = A4[1] - margin.top;
  const newPage = () => {
    page = pdf.addPage([...A4]);
    y = A4[1] - margin.top;
    if (options.draft) drawDraftMark();
  };
  const drawDraftMark = () =>
    page.drawText(DRAFT_MARK[layout.language].replace('—', '-'), {
      x:
        A4[0] -
        margin.right -
        bold.widthOfTextAtSize(DRAFT_MARK[layout.language].replace('—', '-'), 10),
      y: A4[1] - 30,
      size: 10,
      font: bold,
      color: rgb(0.73, 0.11, 0.11),
    });
  const ensure = (h: number) => {
    if (y - h < margin.bottom) newPage();
  };
  const line = (
    text: string,
    opts: { font?: PDFFont; size?: number; align?: 'left' | 'center' | 'right'; x?: number } = {},
  ) => {
    const f = opts.font ?? regular;
    const s = opts.size ?? size;
    ensure(leading);
    const t = pdfSafe(text);
    const w = f.widthOfTextAtSize(t, s);
    const x =
      opts.x ??
      (opts.align === 'center'
        ? margin.left + (width - w) / 2
        : opts.align === 'right'
          ? margin.left + width - w
          : margin.left);
    page.drawText(t, { x, y: y - s, size: s, font: f });
    y -= s === size ? leading : s + 4;
    return { x, w };
  };

  if (options.draft) drawDraftMark();
  if (options.logo) {
    const img =
      options.logo.mimeType === 'image/png'
        ? await pdf.embedPng(options.logo.bytes)
        : await pdf.embedJpg(options.logo.bytes);
    const d = fit({ width: img.width, height: img.height }, 160, 52);
    page.drawImage(img, {
      x: margin.left + (width - d.width) / 2,
      y: y - d.height,
      width: d.width,
      height: d.height,
    });
    y -= d.height + 6;
  }
  line(layout.letterhead.name.toUpperCase(), { font: bold, size: 14, align: 'center' });
  for (const l of layout.letterhead.lines) line(l, { size: 10, align: 'center' });
  y -= 4;
  page.drawLine({
    start: { x: margin.left, y },
    end: { x: margin.left + width, y },
    thickness: 1.5,
  });
  page.drawLine({
    start: { x: margin.left, y: y - 2.5 },
    end: { x: margin.left + width, y: y - 2.5 },
    thickness: 0.5,
  });
  y -= 18;

  line(layout.placeAndDate, { align: 'right' });
  y -= 4;
  for (const f of layout.fields) {
    const valueLines = wrap(f.value, regular, size, width - 90);
    ensure(leading * valueLines.length);
    page.drawText(pdfSafe(f.label), { x: margin.left, y: y - size, size, font: regular });
    page.drawText(':', { x: margin.left + 75, y: y - size, size, font: regular });
    valueLines.forEach((v, i) =>
      page.drawText(v, { x: margin.left + 90, y: y - size - i * leading, size, font: regular }),
    );
    y -= leading * valueLines.length;
  }
  y -= leading;
  line(layout.toLabel);
  for (const a of layout.addressee) for (const l of wrap(a, regular, size, width)) line(l);
  y -= leading;
  line(layout.salutation);
  y -= 6;
  for (const para of layout.body) {
    for (const l of wrap(para, regular, size, width)) line(l);
    y -= 8;
  }
  y -= 8;
  ensure(leading * 6);
  line(layout.closing);
  y -= leading * 3.5;
  const name = line(layout.signatory.name, { font: bold });
  page.drawLine({
    start: { x: name.x, y: y + leading - size - 2 },
    end: { x: name.x + name.w, y: y + leading - size - 2 },
    thickness: 0.6,
  });
  line(layout.signatory.title);
  if (layout.cc) {
    y -= leading;
    line(`${layout.cc.label}:`, { size: 10 });
    layout.cc.lines.forEach((l, i) => line(`${i + 1}. ${l}`, { size: 10 }));
  }
  return pdf.save();
}
