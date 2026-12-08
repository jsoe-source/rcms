import { describe, expect, it } from 'vitest';
import { csvField, CsvError, detectDelimiter, parseCsv } from './csv';
import {
  IMPORT_COLUMNS,
  IMPORT_TEMPLATE_ROWS,
  mapHeader,
  parseBusinessDayRule,
  parseFrequency,
  parseImportDate,
  parseRiskRating,
  readImportRow,
} from './obligation-import';

describe('parseCsv', () => {
  it('reads quotes, doubled quotes, line breaks in quotes, CRLF and a BOM', () => {
    const text = '﻿a,b,c\r\n"x, y","say ""hi""","two\nlines"\r\n\r\n1,2,3';
    expect(parseCsv(text)).toEqual([
      { line: 1, fields: ['a', 'b', 'c'] },
      { line: 2, fields: ['x, y', 'say "hi"', 'two\nlines'] },
      { line: 5, fields: ['1', '2', '3'] },
    ]);
  });

  it('detects semicolons, as saved by Excel in Indonesian locales', () => {
    const text = 'judul;frekuensi;risiko\nLaporan "A";bulanan;tinggi\n';
    expect(detectDelimiter(text)).toBe(';');
    expect(parseCsv(text)[1]?.fields).toEqual(['Laporan "A"', 'bulanan', 'tinggi']);
    expect(detectDelimiter('"a;b",c\n')).toBe(',');
  });

  it('drops blank rows, including rows of empty fields, and keeps a last row without newline', () => {
    expect(parseCsv('a,b\n,\n  , \nc,d')).toEqual([
      { line: 1, fields: ['a', 'b'] },
      { line: 4, fields: ['c', 'd'] },
    ]);
    expect(parseCsv('')).toEqual([]);
  });

  it('rejects an unclosed quote', () => {
    expect(() => parseCsv('a,"b\n')).toThrow(CsvError);
  });

  it('writes fields that round-trip', () => {
    const values = ['plain', 'with, comma', 'with "quote"', 'two\nlines'];
    expect(parseCsv(values.map((v) => csvField(v)).join(','))[0]?.fields).toEqual(values);
  });
});

describe('mapHeader', () => {
  it('matches English and Indonesian names loosely and reports the rest', () => {
    const result = mapHeader(['Judul', 'PIC Email', 'Frekuensi', 'Jatuh Tempo', 'Risiko', 'Notes']);
    expect(result.columns).toEqual({
      title: 0,
      pic_email: 1,
      frequency: 2,
      first_due_date: 3,
      risk: 4,
    });
    expect(result.ignored).toEqual(['Notes']);
    expect(result.problems).toEqual([]);
  });

  it('needs title, frequency and risk, and flags a column given twice', () => {
    expect(mapHeader(['title', 'judul']).problems).toEqual([
      { code: 'duplicate_column', column: 'title' },
      { code: 'missing_column', column: 'frequency' },
      { code: 'missing_column', column: 'risk' },
    ]);
  });

  it('accepts the template header as is', () => {
    const { columns, problems } = mapHeader(IMPORT_TEMPLATE_ROWS[0]!);
    expect(problems).toEqual([]);
    expect(Object.keys(columns)).toEqual([...IMPORT_COLUMNS]);
  });
});

describe('cell values', () => {
  it('reads dates as ISO or day first, never month first', () => {
    expect(parseImportDate('2027-01-31')).toBe('2027-01-31');
    expect(parseImportDate('31/01/2027')).toBe('2027-01-31');
    expect(parseImportDate('3/4/2027')).toBe('2027-04-03');
    expect(parseImportDate('03-04-2027')).toBe('2027-04-03');
    expect(parseImportDate('29.02.2028')).toBe('2028-02-29');
    expect(parseImportDate('29/02/2027')).toBeNull();
    expect(parseImportDate('01/31/2027')).toBeNull();
    expect(parseImportDate('2027-02-30')).toBeNull();
    expect(parseImportDate('Jan 31 2027')).toBeNull();
  });

  it('reads frequency, business-day rule and risk in English or Indonesian', () => {
    expect(parseFrequency('Bulanan')).toBe('monthly');
    expect(parseFrequency('semi-annual')).toBe('semiannual');
    expect(parseFrequency('Triwulanan')).toBe('quarterly');
    expect(parseFrequency('weekly')).toBeNull();
    expect(parseFrequency('constructor')).toBeNull();
    expect(parseBusinessDayRule('Hari kerja berikutnya')).toBe('next_business_day');
    expect(parseBusinessDayRule('previous')).toBe('previous_business_day');
    expect(parseBusinessDayRule('tetap')).toBe('keep');
    expect(parseRiskRating('Tinggi')).toBe('high');
    expect(parseRiskRating('KRITIS')).toBe('critical');
    expect(parseRiskRating('severe')).toBeNull();
  });
});

describe('readImportRow', () => {
  const { columns } = mapHeader(IMPORT_TEMPLATE_ROWS[0]!);

  it('reads the template example rows without problems', () => {
    for (const fields of IMPORT_TEMPLATE_ROWS.slice(1)) {
      expect(readImportRow(fields, columns).problems).toEqual([]);
    }
    expect(readImportRow(IMPORT_TEMPLATE_ROWS[2]!, columns).row).toMatchObject({
      frequency: 'annual',
      firstDueOn: '2027-03-31',
      businessDayRule: 'previous_business_day',
      riskRating: 'medium',
      backupPicEmail: 'backup@example.com',
      legalEntity: null,
    });
  });

  it('lists every problem in a bad row', () => {
    const fields = [
      '',
      '',
      '',
      '',
      'not-an-email',
      '',
      'weekly',
      '31/02/2027',
      'sometimes',
      '',
      '',
    ];
    expect(readImportRow(fields, columns).problems).toEqual([
      'title_required',
      'frequency_invalid',
      'date_invalid',
      'rule_invalid',
      'risk_required',
      'email_invalid',
    ]);
  });

  it('treats missing trailing cells as empty and lowercases emails', () => {
    const { row, problems } = readImportRow(['Title', '', '', '', 'PIC@Example.COM', '', 'once'], {
      ...columns,
    });
    expect(problems).toEqual(['risk_required']);
    expect(row.picEmail).toBe('pic@example.com');
    expect(row.firstDueOn).toBeNull();
  });
});
