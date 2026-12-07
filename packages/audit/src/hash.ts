import { createHash } from 'node:crypto';

/** prev_hash of the first event in a tenant's chain. */
export const GENESIS_HASH = '0'.repeat(64);

/** Bump only with a migration plan: every stored hash was computed with this version. */
export const HASH_VERSION = 1;

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** The fields that a hash covers, exactly as stored. */
export interface HashedFields {
  tenantId: string;
  seq: number;
  occurredAt: Date;
  actorUserId: string | null;
  action: string;
  entityType: string;
  entityId: string;
  before: Json;
  after: Json;
  prevHash: string;
}

/**
 * JSON with object keys sorted at every level, so the same value always gives
 * the same text. Postgres jsonb does not keep key order, so hashing plain
 * JSON.stringify output would not survive a round trip.
 */
export function canonicalJson(value: Json): string {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
      throw new TypeError('canonicalJson: numbers must be finite');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k]!)}`).join(',')}}`;
}

/**
 * Turns any value into plain JSON the way the database will store it
 * (Dates become ISO strings, undefined object fields disappear). The writer
 * stores and hashes this normalized value, so verification sees the same data.
 */
export function toJson(value: unknown): Json {
  if (value === undefined) return null;
  const text = JSON.stringify(value);
  return text === undefined ? null : (JSON.parse(text) as Json);
}

/** SHA-256 (hex) over the canonical form of an event and the previous hash. */
export function hashAuditEvent(fields: HashedFields): string {
  const payload = canonicalJson({
    v: HASH_VERSION,
    tenantId: fields.tenantId,
    seq: fields.seq,
    occurredAt: fields.occurredAt.toISOString(),
    actorUserId: fields.actorUserId,
    action: fields.action,
    entityType: fields.entityType,
    entityId: fields.entityId,
    before: fields.before,
    after: fields.after,
    prevHash: fields.prevHash,
  });
  return createHash('sha256').update(payload).digest('hex');
}
