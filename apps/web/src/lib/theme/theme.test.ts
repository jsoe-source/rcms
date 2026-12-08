import { describe, expect, it } from 'vitest';
import { isTheme, themeClass } from './theme';

describe('theme', () => {
  it('accepts only known themes', () => {
    expect(isTheme('dark')).toBe(true);
    expect(isTheme('system')).toBe(true);
    expect(isTheme('blue')).toBe(false);
    expect(isTheme(undefined)).toBe(false);
  });
  it('forces a class for light and dark, and none for the device setting', () => {
    expect(themeClass('light')).toBe('light');
    expect(themeClass('dark')).toBe('dark');
    expect(themeClass('system')).toBeUndefined();
    expect(themeClass('<script>')).toBeUndefined();
  });
});
