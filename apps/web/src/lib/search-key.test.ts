import { describe, expect, it } from 'vitest';
import { searchKey } from './search-key';

describe('searchKey', () => {
  it('changes when the filters change and ignores order and empty values', () => {
    expect(searchKey({})).toBe('none');
    expect(searchKey({ q: '', kind: undefined })).toBe('none');
    expect(searchKey({ kind: 'contract', q: 'ojk' })).toBe(
      searchKey({ q: 'ojk', kind: 'contract' }),
    );
    expect(searchKey({ q: 'ojk' })).not.toBe(searchKey({ q: 'ojk', issuer: 'x' }));
    expect(searchKey({ tag: ['a', 'b'] })).toBe('tag=a&tag=b');
  });
});
