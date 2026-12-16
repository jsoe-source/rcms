import { describe, expect, it } from 'vitest';
import {
  attachmentLine,
  bodyParagraphs,
  coverNoteBody,
  numberInWords,
  buildLetter,
  finalizeProblems,
  findPlaceholders,
  joinParagraphs,
  placeholderParts,
  formatLetterDate,
  formatLetterNumber,
  numberFormatProblem,
  romanMonth,
  type LetterTemplateFields,
} from './letters';

const template: LetterTemplateFields = {
  language: 'id',
  letterheadName: 'PT Contoh Sekuritas',
  letterheadLines: 'Jl. Contoh No. 1, Jakarta\n\nTelp. [nomor]',
  place: 'Jakarta',
  numberFormat: '{seq:3}/COMP/{month_roman}/{year}',
  signatoryName: null,
  signatoryTitle: 'Direktur Kepatuhan',
  closing: null,
};

describe('letter dates and numbers', () => {
  it('writes dates in the letter language', () => {
    expect(formatLetterDate('2026-12-16', 'id')).toBe('16 Desember 2026');
    expect(formatLetterDate('2027-01-05', 'en')).toBe('5 January 2027');
    expect(romanMonth('2026-04-01')).toBe('IV');
  });

  it('fills a number format', () => {
    expect(formatLetterNumber('{seq:3}/COMP/{month_roman}/{year}', 7, '2026-12-16')).toBe(
      '007/COMP/XII/2026',
    );
    expect(formatLetterNumber('S-{seq}/DIR/{month}.{yy}', 12, '2027-03-02')).toBe('S-12/DIR/03.27');
  });

  it('rejects formats without a sequence, with unknown tokens or stray braces', () => {
    expect(numberFormatProblem('{seq:3}/COMP/{year}')).toBeNull();
    expect(numberFormatProblem('')).toBe('empty');
    expect(numberFormatProblem('COMP/{year}')).toBe('no_seq');
    expect(numberFormatProblem('{seq}/{dept}')).toBe('unknown_token');
    expect(numberFormatProblem('{seq}/{year')).toBe('unknown_token');
    expect(numberFormatProblem('{year:2}/{seq}')).toBe('unknown_token');
    expect(numberFormatProblem('{seq:9}')).toBe('bad_padding');
    expect(() => formatLetterNumber('{year}', 1, '2026-12-16')).toThrow();
  });
});

describe('buildLetter', () => {
  it('lays out a letter with placeholders for what is missing', () => {
    const l = buildLetter(template, {
      date: '2026-12-16',
      number: null,
      attachment: '1 (satu) berkas',
      subject: 'Tanggapan atas Surat [contoh]',
      addressee: ['Kepala Departemen [contoh]', '', 'Otoritas Jasa Keuangan'],
      body: ['Paragraf satu.', ' ', 'Paragraf dua.'],
      cc: [],
    });
    expect(l.letterhead).toEqual({
      name: 'PT Contoh Sekuritas',
      lines: ['Jl. Contoh No. 1, Jakarta', 'Telp. [nomor]'],
    });
    expect(l.placeAndDate).toBe('Jakarta, 16 Desember 2026');
    expect(l.fields).toEqual([
      { label: 'Nomor', value: '[Nomor]' },
      { label: 'Lampiran', value: '1 (satu) berkas' },
      { label: 'Perihal', value: 'Tanggapan atas Surat [contoh]' },
    ]);
    expect(l.addressee).toEqual(['Kepala Departemen [contoh]', 'Otoritas Jasa Keuangan']);
    expect(l.body).toEqual(['Paragraf satu.', 'Paragraf dua.']);
    expect(l.closing).toBe('Hormat kami,');
    expect(l.signatory).toEqual({ name: '[Nama]', title: 'Direktur Kepatuhan' });
    expect(l.cc).toBeNull();
  });

  it('uses English words and a custom closing', () => {
    const l = buildLetter(
      { ...template, language: 'en', closing: 'Sincerely,' },
      {
        date: '2026-12-16',
        number: '001/COMP/XII/2026',
        attachment: null,
        subject: 'Reply',
        addressee: ['Regulator'],
        body: ['Text.'],
        cc: ['Board of Commissioners'],
      },
    );
    expect(l.fields.map((f) => f.label)).toEqual(['Number', 'Subject']);
    expect(l.closing).toBe('Sincerely,');
    expect(l.cc).toEqual({ label: 'Cc', lines: ['Board of Commissioners'] });
  });
});

describe('outgoing letter helpers', () => {
  it('splits and joins paragraphs', () => {
    expect(bodyParagraphs('Satu\nbaris dua\r\n\r\n\n  Dua  \n\n')).toEqual([
      'Satu\nbaris dua',
      'Dua',
    ]);
    expect(joinParagraphs([' a ', '', 'b'])).toBe('a\n\nb');
  });

  it('finds placeholders and splits text around them', () => {
    expect(findPlaceholders('Per [tanggal] ada [jumlah] dan [tanggal].')).toEqual([
      '[tanggal]',
      '[jumlah]',
    ]);
    expect(placeholderParts('a [b] c')).toEqual([
      { text: 'a ', placeholder: false },
      { text: '[b]', placeholder: true },
      { text: ' c', placeholder: false },
    ]);
  });

  it('refuses to finalize an empty or unfinished letter', () => {
    const tpl = {
      language: 'id' as const,
      letterheadName: 'PT Contoh',
      letterheadLines: null,
      place: 'Jakarta',
      numberFormat: '{seq}',
      signatoryName: 'Nama (contoh)',
      signatoryTitle: 'Direktur',
      closing: null,
    };
    const content = {
      date: '2026-12-16',
      number: null,
      attachment: null,
      subject: 'Tanggapan',
      addressee: ['Kepala Departemen (contoh)'],
      body: [],
      cc: [],
    };
    expect(finalizeProblems(buildLetter(tpl, content)).problem).toBe('empty_body');
    expect(
      finalizeProblems(buildLetter(tpl, { ...content, body: ['Data per [tanggal].'] })),
    ).toEqual({ problem: 'placeholders', placeholders: ['[tanggal]'] });
    // The unnumbered letter's [Nomor] placeholder does not block: finalizing fills it.
    expect(finalizeProblems(buildLetter(tpl, { ...content, body: ['Selesai.'] })).problem).toBe(
      null,
    );
    expect(
      finalizeProblems(
        buildLetter({ ...tpl, signatoryName: null }, { ...content, body: ['Selesai.'] }),
      ).placeholders,
    ).toEqual(['[Nama]']);
  });
});

describe('cover note helpers', () => {
  it('writes counts in words', () => {
    expect(numberInWords(3, 'id')).toBe('tiga');
    expect(numberInWords(11, 'id')).toBe('sebelas');
    expect(numberInWords(17, 'id')).toBe('tujuh belas');
    expect(numberInWords(40, 'id')).toBe('empat puluh');
    expect(numberInWords(21, 'en')).toBe('twenty-one');
    expect(attachmentLine(3, 'id')).toBe('3 (tiga) berkas');
    expect(attachmentLine(1, 'en')).toBe('1 (one) file');
  });

  it('writes the body from the items, with a placeholder when there are none', () => {
    const body = coverNoteBody('id', {
      obligationTitle: 'Laporan bulanan (contoh)',
      dueOn: '2027-01-15',
      items: ['Laporan bulanan', 'Surat pernyataan direksi'],
    });
    expect(body).toContain('batas waktu 15 Januari 2027');
    expect(body).toContain('1. Laporan bulanan\n2. Surat pernyataan direksi');
    expect(bodyParagraphs(body)).toHaveLength(2);
    expect(
      findPlaceholders(coverNoteBody('en', { obligationTitle: 'X', dueOn: null, items: [] })),
    ).toEqual(['[List of documents enclosed]']);
  });
});
