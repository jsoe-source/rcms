import { describe, expect, it } from 'vitest';
import { isPublicPath } from './proxy';

describe('isPublicPath', () => {
  it('lets login, auth callbacks, health and cron through without a session', () => {
    for (const p of [
      '/login',
      '/auth/callback',
      '/auth/sign-out',
      '/api/health',
      '/api/jobs/tick',
    ]) {
      expect(isPublicPath(p)).toBe(true);
    }
  });
  it('protects everything else', () => {
    for (const p of ['/', '/select-tenant', '/no-access', '/loginx', '/api/other', '/authx']) {
      expect(isPublicPath(p)).toBe(false);
    }
  });
});
