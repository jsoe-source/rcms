/**
 * Evidence files for a deadline (S3.4, docs/adr/0022). The PIC (or anyone
 * with submit rights) adds files while the deadline is open or in progress.
 * Once submitted the set is fixed; a return reopens it, an approval locks it
 * for good. Files are archived, never deleted. Every write is audited in the
 * same transaction.
 */
import { recordAudit } from '@rcms/audit';
import { canChangeEvidence, type Role } from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { checkUploadedFile } from '../documents/service';
import type { ObjectStorage } from '../documents/storage';

const { appUser, evidence, obligation, occurrence } = schema;

export interface EvidenceActor {
  tenantId: string;
  userId: string;
  role: Role;
}

export type EvidenceProblem =
  | 'invalid' // missing or malformed fields
  | 'not_found' // the deadline or file is not in this company
  | 'locked' // the deadline is submitted, approved or waived
  | 'not_assigned'; // a PIC-role user acting on someone else's obligation

export class EvidenceError extends Error {
  constructor(readonly problem: EvidenceProblem) {
    super(`Evidence rejected: ${problem}`);
    this.name = 'EvidenceError';
  }
}

export const evidenceFileInput = z.object({
  key: z.string().min(1),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string(),
  description: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => v || null),
});

/** Locks the deadline and checks the actor may change its evidence now. */
async function lockForChange(tx: Tx, actor: EvidenceActor, occurrenceId: string) {
  const [row] = await tx
    .select({
      status: occurrence.status,
      obligationId: occurrence.obligationId,
      picUserId: obligation.picUserId,
      backupPicUserId: obligation.backupPicUserId,
    })
    .from(occurrence)
    .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
    .where(eq(occurrence.id, occurrenceId))
    .for('update');
  if (!row) throw new EvidenceError('not_found');
  if (
    actor.role === 'pic' &&
    actor.userId !== row.picUserId &&
    actor.userId !== row.backupPicUserId
  ) {
    throw new EvidenceError('not_assigned');
  }
  if (!canChangeEvidence(row.status)) throw new EvidenceError('locked');
  return row;
}

/** Records a file the browser uploaded as evidence for a deadline. */
export async function addEvidence(
  db: Db,
  storage: ObjectStorage,
  actor: EvidenceActor,
  occurrenceId: string,
  input: unknown,
) {
  const parsed = evidenceFileInput.safeParse(input);
  if (!parsed.success || !z.uuid().safeParse(occurrenceId).success) {
    throw new EvidenceError('invalid');
  }
  const file = parsed.data;
  // Check the deadline before reading the file, so a locked one costs nothing.
  // Not discarded on failure here: the key is not yet checked as unused.
  await withTenant(db, actor.tenantId, (tx) => lockForChange(tx, actor, occurrenceId));
  const checked = await checkUploadedFile(db, storage, actor, file);
  try {
    return await withTenant(db, actor.tenantId, async (tx) => {
      const target = await lockForChange(tx, actor, occurrenceId);
      const [row] = await tx
        .insert(evidence)
        .values({
          tenantId: actor.tenantId,
          occurrenceId,
          description: file.description,
          storageKey: file.key,
          fileName: file.fileName,
          mimeType: file.mimeType,
          sizeBytes: checked.bytes.byteLength,
          sha256: checked.sha256,
          createdBy: actor.userId,
        })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'evidence.added',
        entityType: 'evidence',
        entityId: row!.id,
        after: {
          occurrenceId,
          obligationId: target.obligationId,
          fileName: file.fileName,
          description: file.description,
          sizeBytes: checked.bytes.byteLength,
          sha256: checked.sha256,
        },
      });
      return row!;
    });
  } catch (error) {
    // Nothing points to the file, so it is not needed.
    await storage.discard(file.key);
    throw error;
  }
}

/** Archives an evidence file while the deadline is still being worked on. */
export async function archiveEvidence(db: Db, actor: EvidenceActor, evidenceId: string) {
  if (!z.uuid().safeParse(evidenceId).success) throw new EvidenceError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select({ occurrenceId: evidence.occurrenceId })
      .from(evidence)
      .where(and(eq(evidence.id, evidenceId), isNull(evidence.archivedAt)));
    if (!current) throw new EvidenceError('not_found');
    await lockForChange(tx, actor, current.occurrenceId);
    const [row] = await tx
      .update(evidence)
      .set({ archivedAt: new Date(), archivedBy: actor.userId })
      .where(and(eq(evidence.id, evidenceId), isNull(evidence.archivedAt)))
      .returning();
    if (!row) throw new EvidenceError('not_found');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'evidence.archived',
      entityType: 'evidence',
      entityId: row.id,
      before: { occurrenceId: row.occurrenceId, fileName: row.fileName, sha256: row.sha256 },
    });
    return row;
  });
}

/** Active evidence of the given deadlines, oldest first, grouped by deadline. */
export async function listEvidence(db: Db, tenantId: string, occurrenceIds: string[]) {
  const byOccurrence = new Map<string, EvidenceRow[]>();
  if (occurrenceIds.length === 0) return byOccurrence;
  const rows = await withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: evidence.id,
        occurrenceId: evidence.occurrenceId,
        description: evidence.description,
        fileName: evidence.fileName,
        sizeBytes: evidence.sizeBytes,
        createdAt: evidence.createdAt,
        createdByName: appUser.fullName,
      })
      .from(evidence)
      .leftJoin(appUser, eq(appUser.id, evidence.createdBy))
      .where(and(inArray(evidence.occurrenceId, occurrenceIds), isNull(evidence.archivedAt)))
      .orderBy(asc(evidence.createdAt), asc(evidence.id)),
  );
  for (const r of rows) {
    const list = byOccurrence.get(r.occurrenceId) ?? [];
    list.push(r);
    byOccurrence.set(r.occurrenceId, list);
  }
  return byOccurrence;
}

export interface EvidenceRow {
  id: string;
  occurrenceId: string;
  description: string | null;
  fileName: string;
  sizeBytes: number;
  createdAt: Date;
  createdByName: string | null;
}

/** A 60-second download link for an evidence file in this company (archived ones too). */
export async function evidenceDownloadUrl(
  db: Db,
  storage: ObjectStorage,
  tenantId: string,
  evidenceId: string,
) {
  if (!z.uuid().safeParse(evidenceId).success) return null;
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ key: evidence.storageKey, fileName: evidence.fileName })
      .from(evidence)
      .where(eq(evidence.id, evidenceId)),
  );
  return row ? storage.createDownloadUrl(row.key, row.fileName, 60) : null;
}
