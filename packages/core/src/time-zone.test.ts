import { describe, expect, it } from 'vitest';
import { APP_TIME_ZONE } from './index';

describe('APP_TIME_ZONE', () => {
  it('is a valid IANA zone at UTC+7 (WIB)', () => {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: APP_TIME_ZONE,
      timeZoneName: 'longOffset',
    }).formatToParts(new Date('2026-01-01T00:00:00Z'));
    expect(parts.find((p) => p.type === 'timeZoneName')?.value).toBe('GMT+07:00');
  });
});
