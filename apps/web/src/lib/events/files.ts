/**
 * Files of a regulatory event (S5.3, docs/modules/regulatory-events.md,
 * ADR 0029): letters, questions, emails and replies, any number per event.
 * The browser uploads straight to the private bucket; the server re-reads the
 * file, checks its type and fingerprints it, as for document files (ADR 0006).
 * Files are archived, never deleted; every write is audited in the same
 * transaction. File contents are never logged or sent to a model here.
 */
import { recordAudit } from '@rcms/audit';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { checkUploadedFile } from '../documents/service';
import type { ObjectStorage } from '../documents/storage';

const { appUser, eventFile, regulatoryEvent } = schema;

interface Actor {
  tenantId: string;
  userId: string;
}

export type EventFileProblem =
  | 'invalid' // missing or malformed fields
  | 'not_found'; // the event or file is not in this company, or archived

export class EventFileError extends Error {
  constructor(readonly problem: EventFileProblem) {
    super(`Event file rejected: ${problem}`);
    this.name = 'EventFileError';
  }
}

export const eventFileInput = z.object({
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

async function lockEvent(tx: Tx, eventId: string) {
  const [row] = await tx
    .select({ id: regulatoryEvent.id })
    .from(regulatoryEvent)
    .where(and(eq(regulatoryEvent.id, eventId), isNull(regulatoryEvent.archivedAt)))
    .for('update');
  if (!row) throw new EventFileError('not_found');
}

/** Records a file the browser uploaded for an event. Closed events still take files. */
export async function addEventFile(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  eventId: string,
  input: unknown,
) {
  const parsed = eventFileInput.safeParse(input);
  if (!parsed.success || !z.uuid().safeParse(eventId).success) {
    throw new EventFileError('invalid');
  }
  const file = parsed.data;
  // Check the event before reading the file, so a wrong one costs nothing.
  await withTenant(db, actor.tenantId, (tx) => lockEvent(tx, eventId));
  const checked = await checkUploadedFile(db, storage, actor, file);
  try {
    return await withTenant(db, actor.tenantId, async (tx) => {
      await lockEvent(tx, eventId);
      const [row] = await tx
        .insert(eventFile)
        .values({
          tenantId: actor.tenantId,
          eventId,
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
        action: 'event_file.added',
        entityType: 'event_file',
        entityId: row!.id,
        after: {
          eventId,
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

/** Archives a file added by mistake. It stays in the audit trail and can still be downloaded. */
export async function archiveEventFile(db: Db, actor: Actor, fileId: string) {
  if (!z.uuid().safeParse(fileId).success) throw new EventFileError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .update(eventFile)
      .set({ archivedAt: new Date(), archivedBy: actor.userId })
      .where(and(eq(eventFile.id, fileId), isNull(eventFile.archivedAt)))
      .returning();
    if (!row) throw new EventFileError('not_found');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'event_file.archived',
      entityType: 'event_file',
      entityId: row.id,
      before: { eventId: row.eventId, fileName: row.fileName, sha256: row.sha256 },
    });
    return row;
  });
}

/** Active files of an event, oldest first. */
export async function listEventFiles(db: Db, tenantId: string, eventId: string) {
  if (!z.uuid().safeParse(eventId).success) return [];
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: eventFile.id,
        description: eventFile.description,
        fileName: eventFile.fileName,
        sizeBytes: eventFile.sizeBytes,
        createdAt: eventFile.createdAt,
        createdByName: appUser.fullName,
      })
      .from(eventFile)
      .leftJoin(appUser, eq(appUser.id, eventFile.createdBy))
      .where(and(eq(eventFile.eventId, eventId), isNull(eventFile.archivedAt)))
      .orderBy(asc(eventFile.createdAt), asc(eventFile.id)),
  );
}

/** A 60-second download link for a file of this company (archived ones too). */
export async function eventFileDownloadUrl(
  db: Db,
  storage: ObjectStorage,
  tenantId: string,
  fileId: string,
) {
  if (!z.uuid().safeParse(fileId).success) return null;
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ key: eventFile.storageKey, fileName: eventFile.fileName })
      .from(eventFile)
      .where(eq(eventFile.id, fileId)),
  );
  return row ? storage.createDownloadUrl(row.key, row.fileName, 60) : null;
}
