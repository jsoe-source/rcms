import { describe, expect, it } from 'vitest';
import {
  deadlineFolder,
  EVIDENCE_PACK_MAX_BYTES,
  EVIDENCE_PACK_MAX_DEADLINES,
  packPresets,
  packSizeProblem,
  parsePackPeriod,
  periodDays,
  zipSafeName,
  ZipPaths,
} from './evidence-pack';

describe('parsePackPeriod', () => {
  it('defaults to the last 90 days up to today', () => {
    expect(parsePackPeriod(undefined, undefined, '2026-12-26')).toEqual({
      ok: true,
      from: '2026-09-28',
      to: '2026-12-26',
    });
    expect(periodDays('2026-09-28', '2026-12-26')).toBe(90);
  });

  it('accepts a full leap year and refuses anything longer', () => {
    expect(parsePackPeriod('2028-01-01', '2028-12-31', '2026-12-26').ok).toBe(true);
    expect(parsePackPeriod('2026-01-01', '2027-01-02', '2026-12-26')).toMatchObject({
      ok: false,
      problem: 'too_long',
    });
  });

  it('reports malformed and reversed periods without changing them', () => {
    expect(parsePackPeriod('2026-02-30', '2026-03-01', '2026-12-26')).toMatchObject({
      ok: false,
      problem: 'invalid',
      from: '2026-02-30',
    });
    expect(parsePackPeriod('2026-06-01', '2026-05-01', '2026-12-26')).toMatchObject({
      ok: false,
      problem: 'order',
    });
    expect(parsePackPeriod('2026-06-01', '2026-06-01', '2026-12-26').ok).toBe(true);
  });
});

describe('packPresets', () => {
  const range = (today: string, key: string) => {
    const p = packPresets(today).find((x) => x.key === key)!;
    return [p.from, p.to];
  };
  it('finds the last full quarter, also across a year end', () => {
    expect(range('2026-12-28', 'lastQuarter')).toEqual(['2026-07-01', '2026-09-30']);
    expect(range('2027-01-01', 'lastQuarter')).toEqual(['2026-10-01', '2026-12-31']);
    expect(range('2026-04-01', 'lastQuarter')).toEqual(['2026-01-01', '2026-03-31']);
  });
  it('covers calendar years and always fits one pack', () => {
    expect(range('2026-12-28', 'thisYear')).toEqual(['2026-01-01', '2026-12-28']);
    expect(range('2026-12-28', 'lastYear')).toEqual(['2025-01-01', '2025-12-31']);
    for (const today of ['2028-12-31', '2029-01-01', '2026-02-28']) {
      for (const p of packPresets(today)) {
        expect(parsePackPeriod(p.from, p.to, today).ok).toBe(true);
      }
    }
  });
});

describe('packSizeProblem', () => {
  it('flags too many deadlines before too many bytes', () => {
    expect(packSizeProblem(10, 1000)).toBeNull();
    expect(packSizeProblem(EVIDENCE_PACK_MAX_DEADLINES, EVIDENCE_PACK_MAX_BYTES)).toBeNull();
    expect(packSizeProblem(EVIDENCE_PACK_MAX_DEADLINES + 1, 0)).toBe('too_many_deadlines');
    expect(packSizeProblem(1, EVIDENCE_PACK_MAX_BYTES + 1)).toBe('too_large');
  });
});

describe('zipSafeName', () => {
  it('removes separators, reserved and control characters and leading dots', () => {
    expect(zipSafeName('../../etc/passwd')).toBe('etc-passwd');
    expect(zipSafeName('Laporan: Q1 <final>?.pdf')).toBe('Laporan- Q1 -final-.pdf');
    expect(zipSafeName('a\u0000b\tc.txt')).toBe('a-b-c.txt');
    expect(zipSafeName('...')).toBe('file');
    expect(zipSafeName('  ', 'letter')).toBe('letter');
  });

  it('shortens long names but keeps the extension', () => {
    const name = zipSafeName(`${'x'.repeat(300)}.xlsx`);
    expect(name).toHaveLength(120);
    expect(name.endsWith('.xlsx')).toBe(true);
  });
});

describe('ZipPaths', () => {
  it('numbers repeated names per folder, ignoring case', () => {
    const paths = new ZipPaths();
    expect(paths.take('a', 'report.pdf')).toBe('a/report.pdf');
    expect(paths.take('a', 'Report.pdf')).toBe('a/Report (2).pdf');
    expect(paths.take('a', 'report.pdf')).toBe('a/report (3).pdf');
    expect(paths.take('b', 'report.pdf')).toBe('b/report.pdf');
    expect(paths.take('', 'index.pdf')).toBe('index.pdf');
    expect(paths.take('a', 'README')).toBe('a/README');
    expect(paths.take('a', 'README')).toBe('a/README (2)');
  });
});

describe('deadlineFolder', () => {
  it('uses the due date, or the nominal date marked undated', () => {
    expect(deadlineFolder('OBL-0007', '2026-03-16', '2026-03-15')).toBe('OBL-0007_2026-03-16');
    expect(deadlineFolder('OBL-0007', null, '2026-03-15')).toBe('OBL-0007_2026-03-15-undated');
  });
});
