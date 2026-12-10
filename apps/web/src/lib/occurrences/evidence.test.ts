/** Integration tests for evidence and maker-checker approval (S3.4, ADR 0022). */
import { verifyAuditChain } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { prepareUpload, UploadError } from '../documents/service';
import { MemoryStorage } from '../documents/storage';
import { changeObligationStatus, createObligation } from '../obligations/service';
import {
  addEvidence,
  archiveEvidence,
  EvidenceError,
  type EvidenceActor,
  evidenceDownloadUrl,
  listEvidence,
} from './evidence';
import { OccurrenceError, transitionOccurrence } from './service';

const { appUser, auditEvent, legalEntity, membership, occurrence, tenant } = schema;
const PDF = 'application/pdf';

describe.skipIf(!testDatabaseUrl)('evidence and approval', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const storage = new MemoryStorage();
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e40a',
    tB: '01970000-0000-7000-8000-00000000e40b',
    admin: '01970000-0000-7000-8000-00000000e4a1',
    pic: '01970000-0000-7000-8000-00000000e4a2',
    otherPic: '01970000-0000-7000-8000-00000000e4a3',
    compliance: '01970000-0000-7000-8000-00000000e4a4',
    outsider: '01970000-0000-7000-8000-00000000e4b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin, role: 'admin' as const };
  const pic = { tenantId: ids.tA, userId: ids.pic, role: 'pic' as const };
  const otherPic = { tenantId: ids.tA, userId: ids.otherPic, role: 'pic' as const };
  const compliance = { tenantId: ids.tA, userId: ids.compliance, role: 'compliance' as const };
  const outsider = { tenantId: ids.tB, userId: ids.outsider, role: 'admin' as const };
  let first: string;
  let second: string;

  const stage = async (actor: { tenantId: string; userId: string }, name: string) => {
    const { path } = await prepareUpload(storage, actor, {
      fileName: `${name}.pdf`,
      size: 20,
      mimeType: PDF,
    });
    storage.objects.set(path, new TextEncoder().encode(`%PDF-1.7\n${name}`));
    return path;
  };
  const add = async (actor: EvidenceActor, occurrenceId: string, name: string, key?: string) =>
    addEvidence(db, storage, actor, occurrenceId, {
      key: key ?? (await stage(actor, name)),
      fileName: `${name}.pdf`,
      mimeType: PDF,
      description: `About ${name}`,
    });
  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (error) {
      if (error instanceof EvidenceError) return error.problem;
      if (error instanceof OccurrenceError) return error.problems;
      if (error instanceof UploadError) return error.problem;
      throw error;
    }
    return 'ok';
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Ev A', slug: 'ev-a' },
        { id: ids.tB, name: 'Ev B', slug: 'ev-b' },
      ]);
      await tx.insert(appUser).values(
        (['admin', 'pic', 'otherPic', 'compliance', 'outsider'] as const).map((k) => ({
          id: ids[k],
          email: `ev-${k}@example.test`,
          fullName: `Ev ${k}`,
        })),
      );
      await tx
        .insert(legalEntity)
        .values({ tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tA, userId: ids.otherPic, role: 'pic' },
        { tenantId: ids.tA, userId: ids.compliance, role: 'compliance' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });
    const o = await createObligation(db, admin, {
      title: 'Monthly report (placeholder)',
      frequency: 'monthly',
      riskRating: 'high',
      picUserId: ids.pic,
      firstDueOn: '2027-01-31',
      businessDayRule: 'keep',
      reminderMode: 'none',
    });
    await changeObligationStatus(db, admin, o.id, 'active', { today: '2027-01-01' });
    const occ = await withTenant(db, ids.tA, (tx) =>
      tx
        .select({ id: occurrence.id })
        .from(occurrence)
        .where(eq(occurrence.obligationId, o.id))
        .orderBy(occurrence.nominalOn),
    );
    first = occ[0]!.id;
    second = occ[1]!.id;
  });

  afterAll(async () => {
    await client.end();
  });

  it('needs evidence to submit, and only the assigned PIC may add it', async () => {
    expect(await problem(transitionOccurrence(db, pic, first, 'submit', null))).toEqual([
      'evidence_required',
    ]);
    expect(await problem(add(otherPic, first, 'not-mine'))).toBe('not_assigned');
    const row = await add(pic, first, 'receipt');
    expect(row).toMatchObject({ fileName: 'receipt.pdf', description: 'About receipt' });
    expect(row.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Re-using a stored file's key is refused, and the stored file stays.
    expect(await problem(add(pic, first, 'again', row.storageKey))).toBe('missing');
    expect(storage.objects.has(row.storageKey)).toBe(true);
    // Archiving the only file blocks submitting again.
    await archiveEvidence(db, pic, row.id);
    expect(await problem(transitionOccurrence(db, pic, first, 'submit', null))).toEqual([
      'evidence_required',
    ]);
    await add(pic, first, 'report');
    await transitionOccurrence(db, pic, first, 'submit', null);
    const files = (await listEvidence(db, ids.tA, [first])).get(first)!;
    expect(files.map((f) => f.fileName)).toEqual(['report.pdf']);
  });

  it('fixes evidence while under review; a return reopens it', async () => {
    expect(await problem(add(pic, first, 'late'))).toBe('locked');
    const [file] = (await listEvidence(db, ids.tA, [first])).get(first)!;
    expect(await problem(archiveEvidence(db, pic, file!.id))).toBe('locked');
    await transitionOccurrence(db, compliance, first, 'return', 'Wrong period');
    await add(pic, first, 'corrected');
    await transitionOccurrence(db, pic, first, 'submit', null);
  });

  it('does not let the submitter approve their own submission', async () => {
    // An admin can do PIC work and approve, but not both on one deadline.
    await add(admin, second, 'admin-made');
    await transitionOccurrence(db, admin, second, 'submit', null);
    expect(await problem(transitionOccurrence(db, admin, second, 'approve', null))).toEqual([
      'self_approval',
    ]);
    await transitionOccurrence(db, compliance, second, 'approve', null);
  });

  it('locks evidence after approval and records what was approved', async () => {
    await transitionOccurrence(db, compliance, first, 'approve', null);
    expect(await problem(add(pic, first, 'after'))).toBe('locked');
    const [file] = (await listEvidence(db, ids.tA, [first])).get(first)!;
    expect(await problem(archiveEvidence(db, admin, file!.id))).toBe('locked');
    const [approved] = await withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(and(eq(auditEvent.action, 'occurrence.approved'), eq(auditEvent.entityId, first))),
    );
    const after = approved!.after as { evidence: { fileName: string; sha256: string }[] };
    expect(after.evidence.map((e) => e.fileName)).toEqual(['report.pdf', 'corrected.pdf']);
  });

  it('keeps companies apart', async () => {
    const [file] = (await listEvidence(db, ids.tA, [first])).get(first)!;
    expect(await listEvidence(db, ids.tB, [first])).toEqual(new Map());
    expect(await evidenceDownloadUrl(db, storage, ids.tB, file!.id)).toBeNull();
    expect(await evidenceDownloadUrl(db, storage, ids.tA, file!.id)).toMatch(/^memory:\/\//);
    expect(await problem(add(outsider, second, 'outsider'))).toBe('not_found');
    expect(await problem(archiveEvidence(db, outsider, file!.id))).toBe('not_found');
  });

  it('keeps the audit chain intact', async () => {
    const result = await withSystem(db, (tx) => verifyAuditChain(tx, ids.tA));
    expect(result.ok).toBe(true);
  });
});
