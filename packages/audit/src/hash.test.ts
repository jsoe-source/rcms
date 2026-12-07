import { describe, expect, it } from 'vitest';
import { canonicalJson, GENESIS_HASH, hashAuditEvent, toJson, type HashedFields } from './hash';
import { verifyChain, type ChainRow } from './verify';

const base: HashedFields = {
  tenantId: '01970000-0000-7000-8000-00000000000a',
  seq: 1,
  occurredAt: new Date('2026-12-07T05:00:00.123Z'),
  actorUserId: null,
  action: 'tenant.provisioned',
  entityType: 'tenant',
  entityId: '01970000-0000-7000-8000-00000000000a',
  before: null,
  after: { name: 'PT Contoh', slug: 'contoh' },
  prevHash: GENESIS_HASH,
};

function chain(n: number): ChainRow[] {
  const rows: ChainRow[] = [];
  let prevHash = GENESIS_HASH;
  for (let seq = 1; seq <= n; seq++) {
    const fields = { ...base, seq, prevHash, after: { step: seq } };
    const hash = hashAuditEvent(fields);
    rows.push({ ...fields, hash });
    prevHash = hash;
  }
  return rows;
}

describe('canonicalJson', () => {
  it('sorts keys at every level and keeps array order', () => {
    expect(canonicalJson({ b: 1, a: { d: [3, 1], c: null } })).toBe(
      '{"a":{"c":null,"d":[3,1]},"b":1}',
    );
  });
  it('rejects non-finite numbers', () => {
    expect(() => canonicalJson(Number.NaN)).toThrow(TypeError);
  });
});

describe('toJson', () => {
  it('normalizes values the way jsonb stores them', () => {
    expect(toJson({ at: new Date('2026-01-01T00:00:00Z'), gone: undefined, n: 1 })).toEqual({
      at: '2026-01-01T00:00:00.000Z',
      n: 1,
    });
    expect(toJson(undefined)).toBeNull();
  });
});

describe('hashAuditEvent', () => {
  it('is stable and ignores key order', () => {
    const h = hashAuditEvent(base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(hashAuditEvent({ ...base, after: { slug: 'contoh', name: 'PT Contoh' } })).toBe(h);
  });
  it('changes when any covered field changes', () => {
    const h = hashAuditEvent(base);
    const variants: Partial<HashedFields>[] = [
      { seq: 2 },
      { occurredAt: new Date('2026-12-07T05:00:00.124Z') },
      { actorUserId: '01970000-0000-7000-8000-0000000000aa' },
      { action: 'tenant.updated' },
      { entityType: 'legal_entity' },
      { entityId: '01970000-0000-7000-8000-0000000000ab' },
      { before: {} },
      { after: { name: 'PT Contoh', slug: 'other' } },
      { prevHash: 'f'.repeat(64) },
      { tenantId: '01970000-0000-7000-8000-00000000000b' },
    ];
    for (const v of variants) expect(hashAuditEvent({ ...base, ...v })).not.toBe(h);
  });
});

describe('verifyChain', () => {
  it('accepts an intact chain and an empty one', () => {
    const rows = chain(5);
    expect(verifyChain(rows)).toEqual({ ok: true, checked: 5, headHash: rows[4]!.hash });
    expect(verifyChain([])).toEqual({ ok: true, checked: 0, headHash: GENESIS_HASH });
  });
  it('detects an edited row', () => {
    const rows = chain(4);
    rows[2] = { ...rows[2]!, after: { step: 99 } };
    expect(verifyChain(rows)).toEqual({ ok: false, checked: 2, seq: 3, reason: 'hash_mismatch' });
  });
  it('detects a removed row', () => {
    const rows = chain(4);
    rows.splice(1, 1);
    expect(verifyChain(rows)).toMatchObject({ ok: false, seq: 3, reason: 'seq_gap' });
  });
  it('detects a row re-hashed to hide an edit', () => {
    const rows = chain(4);
    const edited = { ...rows[1]!, after: { step: 99 } };
    rows[1] = { ...edited, hash: hashAuditEvent(edited) };
    expect(verifyChain(rows)).toMatchObject({ ok: false, seq: 3, reason: 'prev_hash_mismatch' });
  });
});
