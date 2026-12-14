import { describe, expect, it } from 'vitest';
import { DEFAULT_PAGE_SIZE, pageLinks, pageOf, paginate, parsePageSize } from './pagination';

describe('pagination', () => {
  it('accepts only the offered page sizes', () => {
    expect(parsePageSize('50')).toBe(50);
    expect(parsePageSize('7')).toBe(DEFAULT_PAGE_SIZE);
    expect(parsePageSize(undefined)).toBe(DEFAULT_PAGE_SIZE);
  });

  it('works out the slice and clamps the page', () => {
    expect(paginate(120, '2', '25')).toMatchObject({
      page: 2,
      pages: 5,
      offset: 25,
      from: 26,
      to: 50,
    });
    expect(paginate(120, '9', '25')).toMatchObject({ page: 5, from: 101, to: 120 });
    expect(paginate(120, 'x', '10')).toMatchObject({ page: 1, pages: 12 });
    expect(paginate(0, '3', '25')).toMatchObject({ page: 1, pages: 1, from: 0, to: 0 });
    const rows = Array.from({ length: 12 }, (_, i) => i);
    expect(pageOf(rows, paginate(12, '2', '10'))).toEqual([10, 11]);
  });

  it('offers nearby page links with gaps', () => {
    expect(pageLinks({ page: 1, pages: 3 })).toEqual([1, 2, 3]);
    expect(pageLinks({ page: 6, pages: 12 })).toEqual([1, null, 4, 5, 6, 7, 8, null, 12]);
    expect(pageLinks({ page: 1, pages: 1 })).toEqual([1]);
  });
});
