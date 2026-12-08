import { describe, expect, it } from 'vitest';
import { clauseMatches } from './clause-search';

const c = {
  reference: 'Pasal 12 ayat (3)',
  heading: 'Laporan Bulanan',
  text: 'Perusahaan wajib menyampaikan laporan…',
};

describe('clauseMatches', () => {
  it('matches reference, heading and text, ignoring case', () => {
    expect(clauseMatches(c, 'pasal 12')).toBe(true);
    expect(clauseMatches(c, 'BULANAN')).toBe(true);
    expect(clauseMatches(c, 'menyampaikan')).toBe(true);
  });

  it('needs every word, in any order', () => {
    expect(clauseMatches(c, 'laporan wajib')).toBe(true);
    expect(clauseMatches(c, 'laporan tahunan')).toBe(false);
  });

  it('treats an empty query as a match and copes with no heading', () => {
    expect(clauseMatches(c, '   ')).toBe(true);
    expect(clauseMatches({ ...c, heading: null }, 'bulanan')).toBe(false);
  });

  it('ignores accents', () => {
    expect(clauseMatches({ ...c, text: 'Résumé' }, 'resume')).toBe(true);
  });
});
