import { schema, type Tx } from '@rcms/db';
import { and, asc, eq, gt } from 'drizzle-orm';
import { GENESIS_HASH, hashAuditEvent, type HashedFields } from './hash';

export type ChainRow = HashedFields & { hash: string };

export type ChainBreak = 'seq_gap' | 'prev_hash_mismatch' | 'hash_mismatch';

export type ChainResult =
  | { ok: true; checked: number; headHash: string }
  | { ok: false; checked: number; seq: number; reason: ChainBreak };

/** Incremental verifier, so long chains can be checked page by page. */
export class ChainVerifier {
  private expectedSeq = 1;
  private prevHash = GENESIS_HASH;
  private checked = 0;
  private failure: Extract<ChainResult, { ok: false }> | null = null;

  /** Feeds rows in seq order. Returns false once the chain is broken. */
  push(rows: ChainRow[]): boolean {
    for (const row of rows) {
      if (this.failure) return false;
      const reason: ChainBreak | null =
        row.seq !== this.expectedSeq
          ? 'seq_gap'
          : row.prevHash !== this.prevHash
            ? 'prev_hash_mismatch'
            : hashAuditEvent(row) !== row.hash
              ? 'hash_mismatch'
              : null;
      if (reason) {
        this.failure = { ok: false, checked: this.checked, seq: row.seq, reason };
        return false;
      }
      this.checked += 1;
      this.expectedSeq += 1;
      this.prevHash = row.hash;
    }
    return !this.failure;
  }

  result(): ChainResult {
    return this.failure ?? { ok: true, checked: this.checked, headHash: this.prevHash };
  }
}

/** Checks a whole chain held in memory. */
export function verifyChain(rows: ChainRow[]): ChainResult {
  const v = new ChainVerifier();
  v.push(rows);
  return v.result();
}

const { auditEvent } = schema;

/**
 * Re-computes every hash in one tenant's audit chain. Run inside withTenant()
 * for that tenant (or withSystem() in scripts). A break means a row was
 * altered, removed or inserted out of band.
 */
export async function verifyAuditChain(
  tx: Tx,
  tenantId: string,
  pageSize = 1000,
): Promise<ChainResult> {
  const verifier = new ChainVerifier();
  let afterSeq = 0;
  for (;;) {
    const page = await tx
      .select()
      .from(auditEvent)
      .where(and(eq(auditEvent.tenantId, tenantId), gt(auditEvent.seq, afterSeq)))
      .orderBy(asc(auditEvent.seq))
      .limit(pageSize);
    const rows: ChainRow[] = page.map((r) => ({
      ...r,
      before: (r.before ?? null) as HashedFields['before'],
      after: (r.after ?? null) as HashedFields['after'],
    }));
    if (!verifier.push(rows) || page.length < pageSize) break;
    afterSeq = page[page.length - 1]!.seq;
  }
  return verifier.result();
}
