import { describe, expect, it } from 'vitest';
import {
  csvCell,
  daysUntil,
  groupByDepartment,
  parseUpcomingWindow,
  reportRange,
  toCsv,
} from './reports';

describe('reportRange', () => {
  it('covers everything before today for overdue, today plus the window for upcoming', () => {
    expect(reportRange('overdue', '2026-12-19', 30)).toEqual({ from: null, to: '2026-12-18' });
    expect(reportRange('upcoming', '2026-12-19', 30)).toEqual({
      from: '2026-12-19',
      to: '2027-01-18',
    });
    expect(parseUpcomingWindow('90')).toBe(90);
    expect(parseUpcomingWindow('45')).toBe(30);
    expect(parseUpcomingWindow(undefined)).toBe(30);
  });
});

describe('daysUntil', () => {
  it('counts calendar days across months and years', () => {
    expect(daysUntil('2026-12-19', '2026-12-19')).toBe(0);
    expect(daysUntil('2026-12-01', '2026-12-19')).toBe(-18);
    expect(daysUntil('2027-01-02', '2026-12-30')).toBe(3);
    expect(daysUntil('2028-03-01', '2028-02-28')).toBe(2);
  });
});

describe('groupByDepartment', () => {
  it('counts per department, largest first, no department last', () => {
    const groups = groupByDepartment([
      { departmentId: null, departmentName: null, riskRating: 'high' },
      { departmentId: 'a', departmentName: 'Finance', riskRating: 'low' },
      { departmentId: 'b', departmentName: 'Legal', riskRating: 'critical' },
      { departmentId: 'b', departmentName: 'Legal', riskRating: 'medium' },
      { departmentId: null, departmentName: null, riskRating: 'low' },
      { departmentId: null, departmentName: null, riskRating: 'low' },
    ]);
    expect(groups).toEqual([
      { departmentId: 'b', departmentName: 'Legal', count: 2, highRisk: 1 },
      { departmentId: 'a', departmentName: 'Finance', count: 1, highRisk: 0 },
      { departmentId: null, departmentName: null, count: 3, highRisk: 1 },
    ]);
  });
});

describe('CSV', () => {
  it('quotes, escapes and neutralizes formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('two\nlines')).toBe('"two\nlines"');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell(null)).toBe('');
  });

  it('writes a UTF-8 BOM and CRLF rows', () => {
    expect(
      toCsv([
        ['No.', 'Judul'],
        ['OBL-1', 'Laporan bulanan'],
      ]),
    ).toBe('\uFEFFNo.,Judul\r\nOBL-1,Laporan bulanan\r\n');
  });
});
