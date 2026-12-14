import { describe, expect, it } from 'vitest';
import { pageHref } from './page-href';

describe('pageHref', () => {
  it('keeps filters, replaces page and size, and drops page 1', () => {
    const params = { q: 'ojk', status: 'open', page: '3', size: '50' };
    expect(pageHref('/events', params, { page: 4 })).toBe(
      '/events?q=ojk&status=open&size=50&page=4',
    );
    expect(pageHref('/events', params, { page: 1 })).toBe('/events?q=ojk&status=open&size=50');
    expect(pageHref('/events', params, { size: 10 })).toBe('/events?q=ojk&status=open&size=10');
    expect(pageHref('/documents/x', { size: '7' }, { page: 2 }, '#clauses')).toBe(
      '/documents/x?page=2#clauses',
    );
  });
});
