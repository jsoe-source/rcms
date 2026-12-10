/**
 * Source documents (M1, S2.1): upload with fingerprint, clauses, archive.
 * Callers check permissions first (requirePermission); everything here runs
 * inside withTenant() and audits its writes in the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import {
  contentMatchesType,
  extensionMatchesType,
  isSourceMimeType,
  MAX_SOURCE_FILE_BYTES,
  sha256Hex,
} from '@rcms/docs-pipeline';
import {
  addDays,
  isCivilDate,
  jakartaStartOfDay,
  jakartaToday,
  parseDocumentCode,
  type CivilDate,
} from '@rcms/core';
import { and, asc, desc, eq, gte, ilike, isNull, lt, max, or, sql, type SQL } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { LinkError, linkVersionInTx, unlinkVersionInTx, versionInfo } from './linkage';
import {
  RenewalError,
  renewalInput,
  retireRenewalInTx,
  syncRenewalInTx,
  type RenewalText,
} from './renewal';
import { attachmentFileInput, type CheckedAttachment, MAX_ATTACHMENTS } from './attachment-input';
import { addAttachmentsInTx, AttachmentError } from './attachments';
import type { ObjectStorage } from './storage';

const { clause, issuer, legalEntity, licenseType, obligation, sourceDocument } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type DocumentKind = (typeof schema.sourceDocumentKindEnum.enumValues)[number];
export const DOCUMENT_KINDS = schema.sourceDocumentKindEnum.enumValues;

/** Problems shown to the user; the UI maps each code to a translated message. */
export type UploadProblem =
  | 'type'
  | 'size'
  | 'extension'
  | 'content'
  | 'missing'
  | 'issuer'
  | 'dates' // expiry before the effective date
  | 'version' // the chosen previous version cannot take this document as its next version
  | 'renewal' // the renewal section is incomplete (see UploadError.details)
  | 'attachment' // an attachment could not be saved (details: its problem)
  | 'license_type'; // choose an active license type (S4.1)

export class UploadError extends Error {
  constructor(
    readonly problem: UploadProblem,
    /** For 'renewal': which renewal fields are missing or invalid. */
    readonly details: string[] = [],
  ) {
    super(`Upload rejected: ${problem}`);
    this.name = 'UploadError';
  }
}

const keyPrefix = (tenantId: string) => `tenants/${tenantId}/documents/`;

export const prepareUploadInput = z.object({
  fileName: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
  mimeType: z.string(),
});

/** Step 1: checks the file's claimed type and size and returns a one-time upload URL. */
export async function prepareUpload(
  storage: ObjectStorage,
  actor: Actor,
  input: z.input<typeof prepareUploadInput>,
) {
  const file = prepareUploadInput.parse(input);
  if (!isSourceMimeType(file.mimeType)) throw new UploadError('type');
  if (!extensionMatchesType(file.fileName, file.mimeType)) throw new UploadError('extension');
  if (file.size > MAX_SOURCE_FILE_BYTES) throw new UploadError('size');
  const key = `${keyPrefix(actor.tenantId)}${uuidv7()}`;
  return storage.createUploadUrl(key);
}

const optionalText = z
  .string()
  .trim()
  .max(500)
  .optional()
  .transform((v) => v || null);
const optionalDate = z
  .union([z.iso.date(), z.literal('')])
  .optional()
  .transform((v) => v || null);

export const completeUploadInput = z.object({
  key: z.string().min(1),
  fileName: z.string().trim().min(1).max(255),
  mimeType: z.string(),
  kind: z.enum(DOCUMENT_KINDS),
  title: z.string().trim().min(1).max(300),
  reference: optionalText,
  issuerId: z
    .union([z.uuid(), z.literal('')])
    .optional()
    .transform((v) => v || null),
  issuedOn: optionalDate,
  effectiveOn: optionalDate,
  expiresOn: optionalDate,
  legalEntityId: z
    .union([z.uuid(), z.literal('')])
    .optional()
    .transform((v) => v || null),
  /** Licenses only (S4.1); ignored for other document types. */
  licenseTypeId: z
    .union([z.uuid(), z.literal('')])
    .optional()
    .transform((v) => v || null),
  licenseScope: optionalText,
  /** Renewal decision (R8.2); required for contracts and licenses with an expiry date. */
  renewal: renewalInput.optional(),
  /** Files that belong to this document, saved in the same step (R8.3). */
  attachments: z.array(attachmentFileInput).max(MAX_ATTACHMENTS).optional(),
  /** Optional: the document this upload is the next version of (R8.1). */
  previousVersionId: z
    .union([z.uuid(), z.literal('')])
    .optional()
    .transform((v) => v || null),
});

/** An expiry date cannot come before the effective date. */
function assertDates(d: { effectiveOn: string | null; expiresOn: string | null }) {
  if (d.effectiveOn && d.expiresOn && d.expiresOn < d.effectiveOn) throw new UploadError('dates');
}

/** License fields belong to licenses only; other document types never keep them. */
function licenseFields<
  T extends { kind: string; licenseTypeId: string | null; licenseScope: string | null },
>(d: T): T {
  return d.kind === 'license' ? d : { ...d, licenseTypeId: null, licenseScope: null };
}

/** A license type can be chosen only while it is active in this company. */
async function assertActiveLicenseType(tx: Tx, id: string | null) {
  if (!id) return;
  const [row] = await tx
    .select({ id: licenseType.id })
    .from(licenseType)
    .where(and(eq(licenseType.id, id), isNull(licenseType.archivedAt)));
  if (!row) throw new UploadError('license_type');
}

/** An issuer can be chosen only while it is active in this company. */
async function assertActiveIssuer(tx: Tx, issuerId: string | null) {
  if (!issuerId) return;
  const [row] = await tx
    .select({ id: issuer.id })
    .from(issuer)
    .where(and(eq(issuer.id, issuerId), isNull(issuer.archivedAt)));
  if (!row) throw new UploadError('issuer');
}

export type CompleteUploadResult = { status: 'created' | 'duplicate'; id: string };

/**
 * Step 2, after the browser uploaded the file: reads it back, checks its real
 * type and size, fingerprints it and records it. If the same file is already
 * in this company's library, the new copy is discarded and the existing
 * document is returned instead.
 */
/**
 * Checks a file the browser uploaded straight to storage: a key issued for
 * this tenant and not used yet, an allowed type and extension, the size and
 * the magic bytes. A file refused for its size or content is discarded.
 */
export async function checkUploadedFile(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  file: { key: string; fileName: string; mimeType: string },
) {
  // Only keys issued for this tenant; the key is the only trusted link to the file.
  const prefix = keyPrefix(actor.tenantId);
  if (!file.key.startsWith(prefix) || file.key.slice(prefix.length).includes('/')) {
    throw new UploadError('missing');
  }
  if (!isSourceMimeType(file.mimeType)) throw new UploadError('type');
  if (!extensionMatchesType(file.fileName, file.mimeType)) throw new UploadError('extension');
  // A key that already belongs to any stored file (active or archived) is never read or discarded again.
  const [taken] = await withTenant(db, actor.tenantId, (tx) =>
    tx.execute<{ one: number }>(
      sql`select 1 as one from rcms.source_document where storage_key = ${file.key}
          union all select 1 from rcms.document_attachment where storage_key = ${file.key}
          union all select 1 from rcms.evidence where storage_key = ${file.key}
          union all select 1 from rcms.staff_license where storage_key = ${file.key}
          union all select 1 from rcms.event_file where storage_key = ${file.key} limit 1`,
    ),
  );
  if (taken) throw new UploadError('missing');

  const bytes = await storage.read(file.key);
  if (!bytes) throw new UploadError('missing');
  const reject = async (problem: UploadProblem) => {
    await storage.discard(file.key);
    throw new UploadError(problem);
  };
  if (bytes.byteLength > MAX_SOURCE_FILE_BYTES) return reject('size');
  if (!contentMatchesType(bytes, file.mimeType)) return reject('content');
  const sha256 = sha256Hex(bytes);
  return { bytes, sha256 };
}

/** Next per-company document number (DOC-0001). Holds a lock until the transaction ends. */
async function lockNextDocumentNumber(tx: Tx, tenantId: string): Promise<number> {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'rcms.source_document.number:' + tenantId}, 0))`,
  );
  const [last] = await tx.select({ n: max(sourceDocument.number) }).from(sourceDocument);
  return (last?.n ?? 0) + 1;
}

export async function completeUpload(
  db: Db,
  storage: ObjectStorage,
  actor: Actor,
  input: z.input<typeof completeUploadInput>,
  renewalText?: RenewalText,
): Promise<CompleteUploadResult> {
  const doc = licenseFields(completeUploadInput.parse(input));
  assertDates(doc);
  const { bytes, sha256 } = await checkUploadedFile(db, storage, actor, doc);
  // Attachments are checked the same way; a refused one stops the whole upload.
  const files: CheckedAttachment[] = [];
  const discardAll = async () => {
    await storage.discard(doc.key);
    for (const a of doc.attachments ?? []) await storage.discard(a.key);
  };
  for (const a of doc.attachments ?? []) {
    try {
      if (a.key === doc.key || files.some((f) => f.key === a.key)) throw new UploadError('missing');
      files.push({ ...a, ...(await checkUploadedFile(db, storage, actor, a)) });
    } catch (error) {
      if (!(error instanceof UploadError)) throw error;
      await discardAll();
      throw new UploadError('attachment', [error.problem]);
    }
  }

  const record = withTenant(db, actor.tenantId, async (tx) => {
    await assertActiveIssuer(tx, doc.issuerId);
    await assertActiveLicenseType(tx, doc.licenseTypeId);
    const [existing] = await tx
      .select({ id: sourceDocument.id, storageKey: sourceDocument.storageKey })
      .from(sourceDocument)
      .where(and(eq(sourceDocument.sha256, sha256), isNull(sourceDocument.archivedAt)))
      .limit(1);
    if (existing) {
      return {
        status: 'duplicate' as const,
        id: existing.id,
        keep: existing.storageKey === doc.key,
      };
    }

    const number = await lockNextDocumentNumber(tx, actor.tenantId);
    const [row] = await tx
      .insert(sourceDocument)
      .values({
        tenantId: actor.tenantId,
        number,
        legalEntityId: doc.legalEntityId,
        kind: doc.kind,
        title: doc.title,
        reference: doc.reference,
        issuerId: doc.issuerId,
        licenseTypeId: doc.licenseTypeId,
        licenseScope: doc.licenseScope,
        issuedOn: doc.issuedOn,
        effectiveOn: doc.effectiveOn,
        expiresOn: doc.expiresOn,
        storageKey: doc.key,
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        sizeBytes: bytes.byteLength,
        sha256,
        createdBy: actor.userId,
      })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.uploaded',
      entityType: 'source_document',
      entityId: row!.id,
      after: {
        number,
        kind: row!.kind,
        title: row!.title,
        reference: row!.reference,
        issuerId: row!.issuerId,
        ...(row!.kind === 'license'
          ? { licenseTypeId: row!.licenseTypeId, licenseScope: row!.licenseScope }
          : {}),
        fileName: row!.fileName,
        sizeBytes: row!.sizeBytes,
        sha256,
      },
    });
    if (files.length) await addAttachmentsInTx(tx, actor, row!.id, files);
    if (doc.previousVersionId) {
      await linkVersionInTx(tx, actor, doc.previousVersionId, row!.id).catch((error: unknown) => {
        throw error instanceof LinkError ? new UploadError('version') : error;
      });
    }
    // Always run, so a contract or license with an expiry date cannot skip the decision.
    await syncRenewalInTx(
      tx,
      actor,
      row!.id,
      doc.renewal ?? renewalInput.parse({}),
      renewalText,
    ).catch((error: unknown) => {
      throw error instanceof RenewalError ? new UploadError('renewal', error.problems) : error;
    });
    return { status: 'created' as const, id: row!.id, keep: true };
  });
  // A rejected link rolls the record back; the uploaded copy is then not needed either.
  const result = await record.catch(async (error: unknown) => {
    if (error instanceof AttachmentError) {
      await discardAll();
      throw new UploadError('attachment', [error.problem]);
    }
    if (error instanceof UploadError && ['version', 'renewal'].includes(error.problem)) {
      await discardAll();
    }
    throw error;
  });
  // The new copy of a file already in the library is not needed. (Never discard a
  // key that a document points to, e.g. when the same upload is completed twice.)
  if (!result.keep) await storage.discard(doc.key);
  // A duplicate saves nothing new, so its attachment copies are not needed either.
  if (result.status === 'duplicate') for (const f of files) await storage.discard(f.key);
  return { status: result.status, id: result.id };
}

export interface DocumentFilters {
  /** Words matched against title, reference, file name and issuer (name or short name). */
  q?: string;
  kind?: DocumentKind;
  issuerId?: string;
  issuerKind?: (typeof schema.issuerKindEnum.enumValues)[number];
  /** Upload date range, as Jakarta calendar days (inclusive). */
  uploadedFrom?: CivilDate;
  uploadedTo?: CivilDate;
  /** Hide versions that a later version has superseded (R8.1). */
  latestOnly?: boolean;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/** Turns raw search params into filters, dropping anything invalid. */
export function parseDocumentFilters(p: Record<string, string | undefined>): DocumentFilters {
  const f: DocumentFilters = {};
  const q = p.q?.trim().slice(0, 200);
  if (q) f.q = q;
  if ((DOCUMENT_KINDS as readonly string[]).includes(p.kind ?? '')) f.kind = p.kind as DocumentKind;
  if (p.issuer && z.uuid().safeParse(p.issuer).success) f.issuerId = p.issuer;
  if ((schema.issuerKindEnum.enumValues as readonly string[]).includes(p.issuerKind ?? '')) {
    f.issuerKind = p.issuerKind as DocumentFilters['issuerKind'];
  }
  if (p.from && isCivilDate(p.from)) f.uploadedFrom = p.from;
  if (p.to && isCivilDate(p.to)) f.uploadedTo = p.to;
  if (p.latest === '1') f.latestOnly = true;
  return f;
}

/** The company's active documents, newest first, with their issuer, version and status. */
export async function listDocuments(
  db: Db,
  tenantId: string,
  filters: DocumentFilters = {},
  now = new Date(),
) {
  const conditions: SQL[] = [isNull(sourceDocument.archivedAt)];
  // Every word must match somewhere, so "ojk 2023" finds an OJK document from 2023.
  // A typed reference such as "DOC-0012" finds that document (R8.4).
  const code = filters.q ? parseDocumentCode(filters.q) : null;
  for (const word of code === null ? (filters.q?.split(/\s+/).filter(Boolean) ?? []) : []) {
    const like = `%${escapeLike(word)}%`;
    const wordCode = parseDocumentCode(word);
    conditions.push(
      or(
        ...(wordCode === null ? [] : [eq(sourceDocument.number, wordCode)]),
        ilike(sourceDocument.title, like),
        ilike(sourceDocument.reference, like),
        ilike(sourceDocument.fileName, like),
        ilike(sourceDocument.issuer, like),
        ilike(issuer.name, like),
        ilike(issuer.shortName, like),
      )!,
    );
  }
  if (code !== null) conditions.push(eq(sourceDocument.number, code));
  if (filters.kind) conditions.push(eq(sourceDocument.kind, filters.kind));
  if (filters.issuerId) conditions.push(eq(sourceDocument.issuerId, filters.issuerId));
  if (filters.issuerKind) conditions.push(eq(issuer.kind, filters.issuerKind));
  if (filters.uploadedFrom) {
    conditions.push(gte(sourceDocument.createdAt, jakartaStartOfDay(filters.uploadedFrom)));
  }
  if (filters.uploadedTo) {
    conditions.push(
      lt(sourceDocument.createdAt, jakartaStartOfDay(addDays(filters.uploadedTo, 1))),
    );
  }
  return withTenant(db, tenantId, async (tx) => {
    const rows = await tx
      .select({
        id: sourceDocument.id,
        number: sourceDocument.number,
        title: sourceDocument.title,
        kind: sourceDocument.kind,
        reference: sourceDocument.reference,
        familyId: sourceDocument.familyId,
        versionNo: sourceDocument.versionNo,
        effectiveOn: sourceDocument.effectiveOn,
        expiresOn: sourceDocument.expiresOn,
        legacyIssuer: sourceDocument.issuer,
        issuerId: sourceDocument.issuerId,
        issuerName: issuer.name,
        issuerShortName: issuer.shortName,
        issuerKind: issuer.kind,
        createdAt: sourceDocument.createdAt,
        sizeBytes: sourceDocument.sizeBytes,
      })
      .from(sourceDocument)
      .leftJoin(issuer, eq(issuer.id, sourceDocument.issuerId))
      .where(and(...conditions))
      .orderBy(desc(sourceDocument.createdAt));
    const statuses = await versionInfo(tx, rows, jakartaToday(now));
    return rows
      .map((r) => ({ ...r, status: statuses.get(r.id)! }))
      .filter((r) => !filters.latestOnly || r.status !== 'superseded');
  });
}

/** Active issuers for pickers and filters. */
export async function listActiveIssuers(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: issuer.id, name: issuer.name, shortName: issuer.shortName, kind: issuer.kind })
      .from(issuer)
      .where(isNull(issuer.archivedAt))
      .orderBy(asc(issuer.name)),
  );
}

export const documentDetailsInput = completeUploadInput.pick({
  kind: true,
  title: true,
  reference: true,
  issuerId: true,
  issuedOn: true,
  effectiveOn: true,
  expiresOn: true,
  legalEntityId: true,
  licenseTypeId: true,
  licenseScope: true,
});

const DETAIL_FIELDS = [
  'kind',
  'title',
  'reference',
  'issuerId',
  'issuedOn',
  'effectiveOn',
  'expiresOn',
  'legalEntityId',
  'licenseTypeId',
  'licenseScope',
] as const;

/** Edits a document's details (not its file). Audits the fields that changed. */
export async function updateDocumentDetails(
  db: Db,
  actor: Actor,
  id: string,
  input: z.input<typeof documentDetailsInput>,
) {
  const data = licenseFields(documentDetailsInput.parse(input));
  assertDates(data);
  if (!z.uuid().safeParse(id).success) throw new UploadError('missing');
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select()
      .from(sourceDocument)
      .where(and(eq(sourceDocument.id, id), isNull(sourceDocument.archivedAt)))
      .for('update');
    if (!current) throw new UploadError('missing');
    // An archived issuer may stay on a document that already has it.
    if (data.issuerId !== current.issuerId) await assertActiveIssuer(tx, data.issuerId);
    // Likewise an archived license type.
    if (data.licenseTypeId !== current.licenseTypeId) {
      await assertActiveLicenseType(tx, data.licenseTypeId);
    }
    const changed = DETAIL_FIELDS.filter((k) => (current[k] ?? null) !== (data[k] ?? null));
    if (changed.length === 0) return current;
    const [row] = await tx
      .update(sourceDocument)
      .set(data)
      .where(eq(sourceDocument.id, id))
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.updated',
      entityType: 'source_document',
      entityId: id,
      before: Object.fromEntries(changed.map((k) => [k, current[k] ?? null])),
      after: Object.fromEntries(changed.map((k) => [k, data[k] ?? null])),
    });
    // A new expiry date moves the renewal deadline; no expiry date retires it.
    if (changed.includes('expiresOn')) {
      await syncRenewalInTx(tx, actor, id, null).catch((error: unknown) => {
        throw error instanceof RenewalError ? new UploadError('renewal', error.problems) : error;
      });
    }
    return row!;
  });
}

export async function getDocument(db: Db, tenantId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  return withTenant(db, tenantId, async (tx) => {
    const [doc] = await tx.select().from(sourceDocument).where(eq(sourceDocument.id, id));
    if (!doc) return null;
    const clauses = await tx
      .select()
      .from(clause)
      .where(and(eq(clause.documentId, id), isNull(clause.archivedAt)))
      .orderBy(asc(clause.position));
    // Obligations drawn from each clause, so the page shows which are covered.
    const clauseObligations = await tx
      .select({
        id: obligation.id,
        number: obligation.number,
        title: obligation.title,
        status: obligation.status,
        clauseId: obligation.sourceClauseId,
      })
      .from(obligation)
      .where(
        and(
          eq(obligation.sourceDocumentId, id),
          sql`${obligation.sourceClauseId} is not null`,
          isNull(obligation.archivedAt),
        ),
      )
      .orderBy(asc(obligation.number));
    const byClause = new Map<string, Omit<(typeof clauseObligations)[number], 'clauseId'>[]>();
    for (const { clauseId, ...o } of clauseObligations) {
      const list = byClause.get(clauseId!) ?? [];
      list.push(o);
      byClause.set(clauseId!, list);
    }
    const [issuerRow] = doc.issuerId
      ? await tx
          .select({ name: issuer.name, shortName: issuer.shortName, kind: issuer.kind })
          .from(issuer)
          .where(eq(issuer.id, doc.issuerId))
      : [];
    const [entity] = doc.legalEntityId
      ? await tx
          .select({ name: legalEntity.name })
          .from(legalEntity)
          .where(eq(legalEntity.id, doc.legalEntityId))
      : [];
    const [licenseTypeRow] = doc.licenseTypeId
      ? await tx
          .select({ name: licenseType.name })
          .from(licenseType)
          .where(eq(licenseType.id, doc.licenseTypeId))
      : [];
    return {
      ...doc,
      licenseTypeName: licenseTypeRow?.name ?? null,
      legalEntityName: entity?.name ?? null,
      issuerName: issuerRow?.name ?? null,
      issuerShortName: issuerRow?.shortName ?? null,
      issuerKind: issuerRow?.kind ?? null,
      clauses: clauses.map((c) => ({ ...c, obligations: byClause.get(c.id) ?? [] })),
    };
  });
}

export async function listLegalEntities(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({ id: legalEntity.id, name: legalEntity.name })
      .from(legalEntity)
      .where(isNull(legalEntity.archivedAt))
      .orderBy(asc(legalEntity.name)),
  );
}

export const addClauseInput = z.object({
  documentId: z.uuid(),
  reference: z.string().trim().min(1).max(100),
  heading: optionalText,
  text: z.string().trim().min(1).max(20_000),
});

/** Adds a clause at the end of the document. Returns null if the document is not found or archived. */
export async function addClause(db: Db, actor: Actor, input: z.input<typeof addClauseInput>) {
  const c = addClauseInput.parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const [doc] = await tx
      .select({ id: sourceDocument.id })
      .from(sourceDocument)
      .where(and(eq(sourceDocument.id, c.documentId), isNull(sourceDocument.archivedAt)))
      .for('update');
    if (!doc) return null;
    const [last] = await tx
      .select({ position: max(clause.position) })
      .from(clause)
      .where(eq(clause.documentId, c.documentId));
    const [row] = await tx
      .insert(clause)
      .values({
        tenantId: actor.tenantId,
        documentId: c.documentId,
        reference: c.reference,
        heading: c.heading,
        text: c.text,
        position: (last?.position ?? 0) + 1,
        createdBy: actor.userId,
      })
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'clause.created',
      entityType: 'clause',
      entityId: row!.id,
      after: {
        documentId: row!.documentId,
        reference: row!.reference,
        heading: row!.heading,
        position: row!.position,
      },
    });
    return row!;
  });
}

/**
 * Archives (never deletes) a document; the file and its clauses stay for the
 * audit trail. The newest version of a history leaves the history first; an
 * older version cannot be archived (LinkError 'hasLaterVersion').
 */
export async function archiveDocument(db: Db, actor: Actor, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) return false;
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select({ familyId: sourceDocument.familyId, archivedAt: sourceDocument.archivedAt })
      .from(sourceDocument)
      .where(eq(sourceDocument.id, documentId))
      .for('update');
    if (current?.familyId && !current.archivedAt) await unlinkVersionInTx(tx, actor, documentId);
    if (current && !current.archivedAt) await retireRenewalInTx(tx, actor, documentId);
    const [row] = await tx
      .update(sourceDocument)
      .set({ archivedAt: new Date() })
      .where(and(eq(sourceDocument.id, documentId), isNull(sourceDocument.archivedAt)))
      .returning({ id: sourceDocument.id, title: sourceDocument.title });
    if (!row) return false;
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.archived',
      entityType: 'source_document',
      entityId: row.id,
      before: { archived: false },
      after: { archived: true },
    });
    return true;
  });
}

/** A short-lived download link, only for a document in this tenant. */
export async function documentDownloadUrl(
  db: Db,
  storage: ObjectStorage,
  tenantId: string,
  documentId: string,
) {
  const doc = await getDocument(db, tenantId, documentId);
  if (!doc) return null;
  return storage.createDownloadUrl(doc.storageKey, doc.fileName, 60);
}

export const updateClauseInput = addClauseInput.omit({ documentId: true }).extend({ id: z.uuid() });

async function loadClause(tx: Tx, id: string) {
  const [c] = await tx
    .select({ clause, documentArchivedAt: sourceDocument.archivedAt })
    .from(clause)
    .innerJoin(sourceDocument, eq(sourceDocument.id, clause.documentId))
    .where(and(eq(clause.id, id), isNull(clause.archivedAt)))
    .for('update');
  return c && !c.documentArchivedAt ? c.clause : null;
}

/** Edits a clause's reference, heading or text. Returns null if not found. */
export async function updateClause(db: Db, actor: Actor, input: z.input<typeof updateClauseInput>) {
  const c = updateClauseInput.parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadClause(tx, c.id);
    if (!current) return null;
    const fields = ['reference', 'heading', 'text'] as const;
    const changed = fields.filter((k) => current[k] !== c[k]);
    if (changed.length === 0) return current;
    const [row] = await tx
      .update(clause)
      .set({ reference: c.reference, heading: c.heading, text: c.text })
      .where(eq(clause.id, c.id))
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'clause.updated',
      entityType: 'clause',
      entityId: c.id,
      before: Object.fromEntries(changed.map((k) => [k, current[k]])),
      after: Object.fromEntries(changed.map((k) => [k, c[k]])),
    });
    return row!;
  });
}

/** Swaps a clause with its neighbor above or below. */
export async function moveClause(db: Db, actor: Actor, id: string, direction: 'up' | 'down') {
  if (!z.uuid().safeParse(id).success) return false;
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadClause(tx, id);
    if (!current) return false;
    const siblings = await tx
      .select({ id: clause.id, position: clause.position })
      .from(clause)
      .where(and(eq(clause.documentId, current.documentId), isNull(clause.archivedAt)))
      .orderBy(asc(clause.position))
      .for('update');
    const i = siblings.findIndex((s) => s.id === id);
    const j = direction === 'up' ? i - 1 : i + 1;
    const other = siblings[j];
    if (!other) return false;
    await tx.update(clause).set({ position: other.position }).where(eq(clause.id, id));
    await tx.update(clause).set({ position: current.position }).where(eq(clause.id, other.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'clause.moved',
      entityType: 'clause',
      entityId: id,
      before: { position: current.position },
      after: { position: other.position },
    });
    return true;
  });
}

/** Archives a clause. Obligations that point to it keep the link for their history. */
export async function archiveClause(db: Db, actor: Actor, id: string) {
  if (!z.uuid().safeParse(id).success) return false;
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await loadClause(tx, id);
    if (!current) return false;
    await tx.update(clause).set({ archivedAt: new Date() }).where(eq(clause.id, id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'clause.archived',
      entityType: 'clause',
      entityId: id,
      before: { archived: false },
      after: { archived: true },
    });
    return true;
  });
}
