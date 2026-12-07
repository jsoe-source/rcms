import { describe, expect, it } from 'vitest';
import { isTransactionPooler, readDbEnv } from './env';

describe('readDbEnv', () => {
  it('accepts a postgres URL', () => {
    expect(readDbEnv({ DATABASE_URL: 'postgresql://u:p@localhost:5432/rcms' }).DATABASE_URL).toBe(
      'postgresql://u:p@localhost:5432/rcms',
    );
  });

  it('explains what is missing without echoing values', () => {
    expect(() => readDbEnv({ DATABASE_URL: 'mysql://secret@host/db' })).toThrow(
      /DATABASE_URL: must be a postgres/,
    );
    expect(() => readDbEnv({ DATABASE_URL: 'mysql://secret@host/db' })).not.toThrow(/secret/);
    expect(() => readDbEnv({})).toThrow(/DATABASE_URL/);
  });
});

describe('isTransactionPooler', () => {
  it('detects the Supabase transaction pooler only', () => {
    expect(
      isTransactionPooler(
        'postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:6543/postgres',
      ),
    ).toBe(true);
    expect(
      isTransactionPooler(
        'postgresql://u:p@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres',
      ),
    ).toBe(false);
    expect(isTransactionPooler('postgresql://u:p@localhost:5432/rcms')).toBe(false);
  });
});
