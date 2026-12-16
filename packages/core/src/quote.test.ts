import { describe, expect, it } from 'vitest';
import { findQuote, highlightParts } from './quote';

describe('findQuote', () => {
  const text = 'Perusahaan  wajib\nmenyampaikan laporan bulanan paling lambat tanggal 15.';

  it('finds a passage despite spacing and case', () => {
    const r = findQuote(text, 'wajib menyampaikan LAPORAN bulanan');
    expect(r).not.toBeNull();
    expect(text.slice(r!.start, r!.end)).toBe('wajib\nmenyampaikan laporan bulanan');
  });

  it('returns null for words that are not in the text', () => {
    expect(findQuote(text, 'wajib menyampaikan laporan tahunan')).toBeNull();
    expect(findQuote(text, '   ')).toBeNull();
  });
});

describe('highlightParts', () => {
  it('splits around ranges, merging overlaps', () => {
    expect(
      highlightParts('abcdefgh', [
        { start: 5, end: 7 },
        { start: 1, end: 3 },
        { start: 2, end: 4 },
      ]),
    ).toEqual([
      { text: 'a', marked: false },
      { text: 'bc', marked: true },
      { text: 'd', marked: true },
      { text: 'e', marked: false },
      { text: 'fg', marked: true },
      { text: 'h', marked: false },
    ]);
    expect(highlightParts('abc', [])).toEqual([{ text: 'abc', marked: false }]);
  });
});
