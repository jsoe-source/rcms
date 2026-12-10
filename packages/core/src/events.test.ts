import { describe, expect, it } from 'vitest';
import { canLinkParent, eventCode, parseEventCode } from './events';

describe('regulatory events (S5.1)', () => {
  it('formats and parses event codes', () => {
    expect(eventCode(7)).toBe('EVT-0007');
    expect(eventCode(12345)).toBe('EVT-12345');
    expect(parseEventCode('EVT-0012')).toBe(12);
    expect(parseEventCode('evt 12')).toBe(12);
    expect(parseEventCode('DOC-0012')).toBeNull();
  });

  it('refuses a parent that would make a loop', () => {
    const parents: Record<string, string | null> = { a: null, b: 'a', c: 'b' };
    const of = (id: string) => parents[id];
    expect(canLinkParent('c', 'a', of)).toBe(true);
    expect(canLinkParent('a', 'c', of)).toBe(false); // c descends from a
    expect(canLinkParent('a', 'a', of)).toBe(false);
  });
});
