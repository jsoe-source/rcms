import { describe, expect, it } from 'vitest';
import { mask, unmask, unmaskDeep } from './mask';

describe('mask', () => {
  it('replaces Indonesian identifiers and contact details', () => {
    const input = [
      'NIK 3174012345678901, NPWP 01.234.567.8-901.000.',
      'Email budi.santoso@example.co.id, HP 0812-3456-7890 atau +62 812 3456 7890.',
      'Kantor (021) 2960 0000. Rekening 1234567890 / 123-456-7890.',
    ].join('\n');
    const { text, count } = mask(input);
    for (const secret of [
      '3174012345678901',
      '01.234.567.8-901.000',
      'budi.santoso@example.co.id',
      '0812-3456-7890',
      '812 3456 7890',
      '2960 0000',
      '1234567890',
      '123-456-7890',
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).toContain('[NIK_1]');
    expect(text).toContain('[NPWP_1]');
    expect(text).toContain('[EMAIL_1]');
    expect(text).toContain('[PHONE_1]');
    expect(text).toContain('[ACCOUNT_1]');
    expect(count).toBeGreaterThanOrEqual(8);
  });

  it('keeps regulation references, dates and amounts readable', () => {
    const input =
      'Sesuai Peraturan OJK Nomor [placeholder]/POJK.05/2026 Pasal 12 ayat (3), paling lambat 2026-12-31 atau 15 hari kerja, denda Rp 25.000.000.';
    expect(mask(input).text).toBe(input);
  });

  it('replaces known names, longest first, whatever the case', () => {
    const { text, replacements } = mask('Budi Santoso dan BUDI hadir; Budiman tidak.', {
      names: ['Budi', 'Budi Santoso'],
    });
    expect(text).toBe('[NAME_1] dan [NAME_2] hadir; Budiman tidak.');
    expect(replacements.get('[NAME_1]')).toBe('Budi Santoso');
  });

  it('masks numbers at the end of a sentence but not inside longer numbers', () => {
    expect(mask('NIK 3174012345678901.').text).toBe('NIK [NIK_1].');
    expect(mask('Total 1.234567890123').text).toBe('Total 1.234567890123');
  });

  it('gives the same value the same token', () => {
    const { text } = mask('a@b.co wrote to x@y.co, then A@B.co again');
    expect(text).toBe('[EMAIL_1] wrote to [EMAIL_2], then [EMAIL_1] again');
  });
});

describe('unmask', () => {
  it('restores values in text and in parsed answers', () => {
    const { text, replacements } = mask('Hubungi budi@example.com', {});
    expect(unmask(text, replacements)).toBe('Hubungi budi@example.com');
    expect(unmaskDeep({ who: ['[EMAIL_1]'], n: 1, note: '[NAME_9] stays' }, replacements)).toEqual({
      who: ['budi@example.com'],
      n: 1,
      note: '[NAME_9] stays',
    });
  });
});
