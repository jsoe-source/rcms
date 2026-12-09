/**
 * Document attachments and attachment types (R8.3,
 * docs/modules/document-repository.md, ADR 0017). An attachment is a file that
 * belongs to one document and shares its life: a regulation's lampiran, a
 * contract's schedule, a deed's AHU legalization. Every write is audited in
 * the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import { missingAttachmentTypes } from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { checkUploadedFile } from './service';
import { attachmentFileInput, type CheckedAttachment } from './attachment-input';
import type { ObjectStorage } from './storage';

export { attachmentFileInput, type CheckedAttachment, MAX_ATTACHMENTS } from './attachment-input';

const { attachmentType, documentAttachment, sourceDocument } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

const DOCUMENT_KINDS = schema.sourceDocumentKindEnum.enumValues;

export type AttachmentProblem =
  | 'invalid' // missing or malformed fields
  | 'duplicate' // an active attachment type already has that name
  | 'not_found' // the document, attachment or type is not in this company or is archived
  | 'attachment_type'; // choose an active attachment type

export class AttachmentError extends Error {
  constructor(readonly problem: AttachmentProblem) {
    super(`Attachment rejected: ${problem}`);
    this.name = 'AttachmentError';
  }
}

const pgCode = (e: unknown) =>
  (e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code;

/** Saves checked attachment files on a document inside an open transaction. */
export async function addAttachmentsInTx(
  tx: Tx,
  actor: Actor,
  documentId: string,
  files: CheckedAttachment[],
) {
  const typeIds = [...new Set(files.map((f) => f.attachmentTypeId))];
  const types = await tx
    .select({ id: attachmentType.id })
    .from(attachmentType)
    .where(and(inArray(attachmentType.id, typeIds), isNull(attachmentType.archivedAt)));
  if (types.length !== typeIds.length) throw new AttachmentError('attachment_type');
  const rows = [];
  for (const f of files) {
    const [row] = await tx
      .insert(documentAttachment)
      .values({
        tenantId: actor.tenantId,
        documentId,
        attachmentTypeId: f.attachmentTypeId,
        title: f.title,
        reference: f.reference,
        issuedOn: f.issuedOn,
        storageKey: f.key,
        fileName: f.fileName,
        mimeType: f.mimeType,
        sizeBytes: f.bytes.byteLength,
        sha256: f.sha256,
        createdBy: actor.userId,
      })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'document_attachment.added',
      entityType: 'document_attachment',
      entityId: row!.id,
      after: {
        documentId,
        attachmentTypeId: f.attachmentTypeId,
        title: f.title,
        reference: f.reference,
        issuedOn: f.issuedOn,
        fileName: f.fileName,
        sizeBytes: f.bytes.byteLength,
        sha256: f.sha256,
      },
    });
    rows.push(row!);
  }
  return rows;
}

/**
 * Adds one attachment to an existing document (the document page). Problems
 * with the file come back as UploadError, like a document upload.
 */
export async function addAttachment(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  documentId: string,
  input: unknown,
) {
  const parsed = attachmentFileInput.safeParse(input);
  if (!parsed.success || !z.uuid().safeParse(documentId).success) {
    throw new AttachmentError('invalid');
  }
  const file = parsed.data;
  const checked = await checkUploadedFile(db, storage, actor, file);
  try {
    return await withTenant(db, actor.tenantId, async (tx) => {
      const [doc] = await tx
        .select({ archivedAt: sourceDocument.archivedAt })
        .from(sourceDocument)
        .where(eq(sourceDocument.id, documentId))
        .for('update');
      if (!doc || doc.archivedAt) throw new AttachmentError('not_found');
      const [row] = await addAttachmentsInTx(tx, actor, documentId, [{ ...file, ...checked }]);
      return row!;
    });
  } catch (error) {
    // Nothing points to the file, so it is not needed.
    await storage.discard(file.key);
    throw error;
  }
}

/** Archives an attachment (never deleted; obligations that point to it keep the link). */
export async function archiveAttachment(db: Db, actor: Actor, attachmentId: string) {
  if (!z.uuid().safeParse(attachmentId).success) throw new AttachmentError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .update(documentAttachment)
      .set({ archivedAt: new Date() })
      .where(and(eq(documentAttachment.id, attachmentId), isNull(documentAttachment.archivedAt)))
      .returning();
    if (!row) throw new AttachmentError('not_found');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'document_attachment.archived',
      entityType: 'document_attachment',
      entityId: row.id,
      before: { documentId: row.documentId, attachmentTypeId: row.attachmentTypeId },
    });
    return row;
  });
}

/** A document's active attachments, with their type, for its page. */
export async function listAttachments(db: Db, tenantId: string, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) return [];
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: documentAttachment.id,
        attachmentTypeId: documentAttachment.attachmentTypeId,
        typeName: attachmentType.name,
        title: documentAttachment.title,
        reference: documentAttachment.reference,
        issuedOn: documentAttachment.issuedOn,
        fileName: documentAttachment.fileName,
        sizeBytes: documentAttachment.sizeBytes,
        createdAt: documentAttachment.createdAt,
        obligationCount: sql<number>`(select count(*)::int from rcms.obligation o where o.source_attachment_id = ${documentAttachment.id} and o.archived_at is null and o.status <> 'retired')`,
      })
      .from(documentAttachment)
      .innerJoin(attachmentType, eq(attachmentType.id, documentAttachment.attachmentTypeId))
      .where(
        and(eq(documentAttachment.documentId, documentId), isNull(documentAttachment.archivedAt)),
      )
      .orderBy(asc(documentAttachment.createdAt)),
  );
}

/** The expected attachment types a document is missing (R8.3). */
export async function missingForDocument(
  db: Db,
  tenantId: string,
  doc: { id: string; kind: string },
) {
  const [types, present] = await Promise.all([
    listAttachmentTypes(db, tenantId),
    listAttachments(db, tenantId, doc.id),
  ]);
  return missingAttachmentTypes(
    doc.kind,
    types,
    present.map((a) => a.attachmentTypeId),
  );
}

/** A 60-second download link for an attachment of a document in this company. */
export async function attachmentDownloadUrl(
  db: Db,
  storage: ObjectStorage,
  tenantId: string,
  documentId: string,
  attachmentId: string,
) {
  if (!z.uuid().safeParse(attachmentId).success || !z.uuid().safeParse(documentId).success) {
    return null;
  }
  const [row] = await withTenant(db, tenantId, (tx) =>
    tx
      .select({ key: documentAttachment.storageKey, fileName: documentAttachment.fileName })
      .from(documentAttachment)
      .where(
        and(eq(documentAttachment.id, attachmentId), eq(documentAttachment.documentId, documentId)),
      ),
  );
  return row ? storage.createDownloadUrl(row.key, row.fileName, 60) : null;
}

/**
 * Newest active versions that are missing an expected attachment, for the
 * dashboard: one row per document and missing type.
 */
export async function listMissingAttachments(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: sourceDocument.id,
        title: sourceDocument.title,
        kind: sourceDocument.kind,
        typeName: attachmentType.name,
      })
      .from(sourceDocument)
      .innerJoin(
        attachmentType,
        and(
          isNull(attachmentType.archivedAt),
          sql`${sourceDocument.kind} = any(${attachmentType.expectedFor})`,
        ),
      )
      .where(
        and(
          isNull(sourceDocument.archivedAt),
          sql`not exists (select 1 from rcms.source_document s where s.supersedes_id = ${sourceDocument.id})`,
          sql`not exists (select 1 from rcms.document_attachment a where a.document_id = ${sourceDocument.id} and a.attachment_type_id = ${attachmentType.id} and a.archived_at is null)`,
        ),
      )
      .orderBy(asc(sourceDocument.createdAt), asc(attachmentType.name)),
  );
}

// ---- Attachment types (Settings, admin) ----

export const attachmentTypeInput = z.object({
  name: z.string().trim().min(1).max(100),
  expectedFor: z.array(z.enum(DOCUMENT_KINDS)).max(DOCUMENT_KINDS.length).default([]),
});

/** Active attachment types with how many active attachments use each. */
export async function listAttachmentTypes(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: attachmentType.id,
        name: attachmentType.name,
        expectedFor: attachmentType.expectedFor,
        attachmentCount: sql<number>`(select count(*)::int from rcms.document_attachment a where a.attachment_type_id = ${attachmentType.id} and a.archived_at is null)`,
      })
      .from(attachmentType)
      .where(isNull(attachmentType.archivedAt))
      .orderBy(asc(attachmentType.name)),
  );
}

function parseType(input: unknown) {
  const parsed = attachmentTypeInput.safeParse(input);
  if (!parsed.success) throw new AttachmentError('invalid');
  return { ...parsed.data, expectedFor: [...new Set(parsed.data.expectedFor)] };
}

export async function createAttachmentType(db: Db, actor: Actor, input: unknown) {
  const data = parseType(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    try {
      const [row] = await tx
        .insert(attachmentType)
        .values({ tenantId: actor.tenantId, ...data, createdBy: actor.userId })
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'attachment_type.created',
        entityType: 'attachment_type',
        entityId: row!.id,
        after: data,
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new AttachmentError('duplicate');
      throw e;
    }
  });
}

export async function updateAttachmentType(db: Db, actor: Actor, id: string, input: unknown) {
  const data = parseType(input);
  if (!z.uuid().safeParse(id).success) throw new AttachmentError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select()
      .from(attachmentType)
      .where(and(eq(attachmentType.id, id), isNull(attachmentType.archivedAt)))
      .for('update');
    if (!current) throw new AttachmentError('not_found');
    const before = { name: current.name, expectedFor: current.expectedFor };
    if (JSON.stringify(before) === JSON.stringify(data)) return current;
    try {
      const [row] = await tx
        .update(attachmentType)
        .set(data)
        .where(eq(attachmentType.id, id))
        .returning();
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'attachment_type.updated',
        entityType: 'attachment_type',
        entityId: id,
        before,
        after: data,
      });
      return row!;
    } catch (e) {
      if (pgCode(e) === '23505') throw new AttachmentError('duplicate');
      throw e;
    }
  });
}

/** Archives a type. Existing attachments keep it; it can no longer be chosen. */
export async function archiveAttachmentType(db: Db, actor: Actor, id: string) {
  if (!z.uuid().safeParse(id).success) throw new AttachmentError('not_found');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [row] = await tx
      .update(attachmentType)
      .set({ archivedAt: new Date() })
      .where(and(eq(attachmentType.id, id), isNull(attachmentType.archivedAt)))
      .returning();
    if (!row) throw new AttachmentError('not_found');
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'attachment_type.archived',
      entityType: 'attachment_type',
      entityId: id,
      before: { name: row.name, expectedFor: row.expectedFor },
    });
    return row;
  });
}

/**
 * Adds a starter set of types in one click (names in the admin's language);
 * names already in use are skipped.
 */
export async function addStarterAttachmentTypes(
  db: Db,
  actor: Actor,
  starters: { name: string; expectedFor: string[] }[],
) {
  const existing = new Set(
    (await listAttachmentTypes(db, actor.tenantId)).map((t) => t.name.toLowerCase()),
  );
  for (const s of starters) {
    if (!existing.has(s.name.toLowerCase())) await createAttachmentType(db, actor, s);
  }
}

/** Attachments that obligation forms can point to, grouped by document. */
export async function listAttachmentChoices(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: documentAttachment.id,
        documentId: documentAttachment.documentId,
        typeName: attachmentType.name,
        title: documentAttachment.title,
        fileName: documentAttachment.fileName,
      })
      .from(documentAttachment)
      .innerJoin(attachmentType, eq(attachmentType.id, documentAttachment.attachmentTypeId))
      .where(isNull(documentAttachment.archivedAt))
      .orderBy(asc(documentAttachment.createdAt)),
  );
}

/** For obligation validation: the attachment must be active and belong to the document. */
export async function attachmentBelongsTo(tx: Tx, attachmentId: string, documentId: string | null) {
  if (!documentId) return false;
  const [row] = await tx
    .select({ id: documentAttachment.id })
    .from(documentAttachment)
    .where(
      and(
        eq(documentAttachment.id, attachmentId),
        eq(documentAttachment.documentId, documentId),
        isNull(documentAttachment.archivedAt),
      ),
    );
  return Boolean(row);
}
