import { describe, expect, it } from 'vitest';
import { resolveLocale } from './locale';

describe('resolveLocale', () => {
  it('prefers the saved choice', () => {
    expect(resolveLocale('id', 'en-US,en;q=0.9')).toBe('id');
    expect(resolveLocale('en', 'id-ID')).toBe('en');
  });
  it('falls back to the browser language order', () => {
    expect(resolveLocale(undefined, 'id-ID,id;q=0.9,en;q=0.8')).toBe('id');
    expect(resolveLocale(undefined, 'fr-FR,en;q=0.5,id;q=0.9')).toBe('id');
    expect(resolveLocale(undefined, 'en-GB')).toBe('en');
  });
  it('ignores unknown or junk values and defaults to English', () => {
    expect(resolveLocale('xx', 'fr-FR,de;q=0.8')).toBe('en');
    expect(resolveLocale(undefined, 'id;q=0,;;q=abc')).toBe('en');
    expect(resolveLocale(undefined, null)).toBe('en');
  });
});
