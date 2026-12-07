import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import id from '../messages/id.json';

function keys(obj: object, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) =>
    typeof v === 'object' && v !== null ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`],
  );
}

describe('message catalogs', () => {
  it('have the same keys in English and Bahasa Indonesia', () => {
    expect(keys(id).sort()).toEqual(keys(en).sort());
  });
});
