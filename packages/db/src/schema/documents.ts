import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, id } from './columns';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, legalEntity, tenant } from './tenancy';

export const sourceDocumentKindEnum = rcms.enum('source_document_kind', [
  'regulation',
  'contract',
  'deed',
  'license',
  'regulator_letter',
  'internal_policy',
  'other',
]);

export const renewalPlanEnum = rcms.enum('renewal_plan', ['renew', 'not_renewed']);

export const issuerKindEnum = rcms.enum('issuer_kind', [
  'regulator',
  'government',
  'counterparty',
  'vendor',
  'other',
]);

/**
 * Who issues documents: a regulator (for example OJK), a ministry, a contract
 * counterparty, a vendor or another party. Kept per company in Settings so
 * documents group by issuer instead of free text.
 */
export const issuer = rcms
  .table(
    'issuer',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      name: text('name').notNull(),
      /** Short name or abbreviation people search by, for example OJK. */
      shortName: text('short_name'),
      kind: issuerKindEnum('kind').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('issuer_tenant_id_id_key').on(t.tenantId, t.id),
      // Names are unique per company while active, ignoring case.
      uniqueIndex('issuer_tenant_name_active_key')
        .on(t.tenantId, sql`lower(${t.name})`)
        .where(sql`archived_at is null`),
      tenantIsolation('issuer'),
    ],
  )
  .enableRLS();

/**
 * Kinds of company license, kept per company in Settings (S4.1, ADR 0023),
 * for example "Business license" or "Branch office permit". No built-in list:
 * license types depend on the sector and regulator.
 */
export const licenseType = rcms
  .table(
    'license_type',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      name: text('name').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('license_type_tenant_id_id_key').on(t.tenantId, t.id),
      uniqueIndex('license_type_tenant_name_active_key')
        .on(t.tenantId, sql`lower(${t.name})`)
        .where(sql`archived_at is null`),
      tenantIsolation('license_type'),
    ],
  )
  .enableRLS();

/**
 * The version history of a document that is renewed or replaced over time,
 * for example "Supplier X Service Agreement" (R8.1, docs/modules/document-repository.md).
 * Standalone documents have no family.
 */
export const documentFamily = rcms
  .table(
    'document_family',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      title: text('title').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('document_family_tenant_id_id_key').on(t.tenantId, t.id),
      tenantIsolation('document_family'),
    ],
  )
  .enableRLS();

/**
 * A document that obligations come from (M1): a regulation, contract, license,
 * regulator letter or policy. The file lives in object storage under
 * `storage_key`; `sha256` fingerprints its exact bytes (docs/adr/0006).
 */
export const sourceDocument = rcms
  .table(
    'source_document',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      /** Optional: the legal entity the document applies to. */
      legalEntityId: uuid('legal_entity_id'),
      /** Per-company running number, shown as DOC-0001; referenced from other systems. */
      number: integer('number').notNull(),
      kind: sourceDocumentKindEnum('kind').notNull(),
      title: text('title').notNull(),
      /** The document's own number or reference, as written on it. */
      reference: text('reference'),
      /** Free-text issuer from before issuers were kept in Settings (ADR 0012); read-only now. */
      issuer: text('issuer'),
      issuerId: uuid('issuer_id'),
      /** Licenses only (S4.1): the company's license type and what the license covers. */
      licenseTypeId: uuid('license_type_id'),
      licenseScope: text('license_scope'),
      issuedOn: date('issued_on'),
      effectiveOn: date('effective_on'),
      /** Optional end of validity (contracts, licenses); drives renewal dates (R8.1.4). */
      expiresOn: date('expires_on'),
      /**
       * Renewal decision for a document with an expiry date (R8.2): renew (a
       * renewal obligation tracks it) or not_renewed (with a reason). Null = not decided.
       */
      renewalPlan: renewalPlanEnum('renewal_plan'),
      /** Days before expiry that the renewal must be done. */
      renewalLeadDays: integer('renewal_lead_days'),
      noRenewalReason: text('no_renewal_reason'),
      /** Version history this document belongs to; null for a standalone document. */
      familyId: uuid('family_id'),
      /** 1, 2, 3, … within the family; set exactly when family_id is set. */
      versionNo: integer('version_no'),
      /** The previous version this one replaces. */
      supersedesId: uuid('supersedes_id'),
      storageKey: text('storage_key').notNull(),
      fileName: text('file_name').notNull(),
      mimeType: text('mime_type').notNull(),
      sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
      sha256: text('sha256').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'source_document_legal_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      foreignKey({
        name: 'source_document_issuer_same_tenant_fk',
        columns: [t.tenantId, t.issuerId],
        foreignColumns: [issuer.tenantId, issuer.id],
      }),
      foreignKey({
        name: 'source_document_license_type_same_tenant_fk',
        columns: [t.tenantId, t.licenseTypeId],
        foreignColumns: [licenseType.tenantId, licenseType.id],
      }),
      check(
        'source_document_license_fields_check',
        sql`kind = 'license' or (license_type_id is null and license_scope is null)`,
      ),
      foreignKey({
        name: 'source_document_family_same_tenant_fk',
        columns: [t.tenantId, t.familyId],
        foreignColumns: [documentFamily.tenantId, documentFamily.id],
      }),
      foreignKey({
        name: 'source_document_supersedes_same_tenant_fk',
        columns: [t.tenantId, t.supersedesId],
        foreignColumns: [t.tenantId, t.id],
      }),
      // A family has one version per number, and each version at most one successor.
      unique('source_document_family_version_key').on(t.familyId, t.versionNo),
      unique('source_document_supersedes_key').on(t.supersedesId),
      check(
        'source_document_version_shape',
        sql`(${t.familyId} is null) = (${t.versionNo} is null) and (${t.supersedesId} is null or ${t.familyId} is not null) and (${t.versionNo} is null or ${t.versionNo} >= 1) and (${t.supersedesId} is null or ${t.supersedesId} <> ${t.id})`,
      ),
      check(
        'source_document_renewal_shape',
        sql`(${t.renewalPlan} is distinct from 'not_renewed' or ${t.noRenewalReason} is not null) and (${t.renewalLeadDays} is null or ${t.renewalLeadDays} between 0 and 3650)`,
      ),
      check(
        'source_document_expiry_after_effective',
        sql`${t.expiresOn} is null or ${t.effectiveOn} is null or ${t.expiresOn} >= ${t.effectiveOn}`,
      ),
      unique('source_document_tenant_id_id_key').on(t.tenantId, t.id),
      unique('source_document_tenant_number_key').on(t.tenantId, t.number),
      index('source_document_family_idx').on(t.familyId),
      index('source_document_issuer_idx').on(t.issuerId),
      unique('source_document_storage_key_key').on(t.storageKey),
      // The same file is stored once per tenant while it is active.
      uniqueIndex('source_document_tenant_sha256_active_key')
        .on(t.tenantId, t.sha256)
        .where(sql`archived_at is null`),
      index('source_document_tenant_created_idx').on(t.tenantId, t.createdAt),
      tenantIsolation('source_document'),
    ],
  )
  .enableRLS();

/**
 * A clause inside a source document (an article, section or paragraph) that an
 * obligation can point to. Entered by hand now; extracted from text in S7.2.
 */
export const clause = rcms
  .table(
    'clause',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      documentId: uuid('document_id').notNull(),
      /** Where it sits in the document, for example "Article 5(2)" or "Pasal 5 ayat (2)". */
      reference: text('reference').notNull(),
      heading: text('heading'),
      text: text('text').notNull(),
      /** Display order within the document. */
      position: integer('position').notNull(),
      /** The clause of an earlier version this one was copied from (R8.1.6); null if written here. */
      carriedFromClauseId: uuid('carried_from_clause_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'clause_document_same_tenant_fk',
        columns: [t.tenantId, t.documentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      foreignKey({
        name: 'clause_carried_from_same_tenant_fk',
        columns: [t.tenantId, t.carriedFromClauseId],
        foreignColumns: [t.tenantId, t.id],
      }),
      // A source clause is carried into a document at most once while the copy is active.
      uniqueIndex('clause_document_carried_from_active_key')
        .on(t.documentId, t.carriedFromClauseId)
        .where(sql`archived_at is null and carried_from_clause_id is not null`),
      unique('clause_tenant_id_id_key').on(t.tenantId, t.id),
      // Lets an obligation's clause be checked against its document.
      unique('clause_document_id_id_key').on(t.documentId, t.id),
      index('clause_document_position_idx').on(t.documentId, t.position),
      tenantIsolation('clause'),
    ],
  )
  .enableRLS();

export const textExtractionMethodEnum = rcms.enum('text_extraction_method', [
  'pdf_text',
  'docx',
  'plain_text',
]);

export const textExtractionStatusEnum = rcms.enum('text_extraction_status', [
  'ok',
  'partial_scan',
  'needs_ocr',
  'empty',
  'failed',
]);

/**
 * The text read from a document's file (S7.2, ADR 0033), one entry per page,
 * kept so it is extracted once and not again for each use. A file's bytes
 * never change, so neither does its text. Only a failed read is tried again,
 * which overwrites its row (audited like the first read).
 */
export const documentText = rcms
  .table(
    'document_text',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      documentId: uuid('document_id').notNull(),
      method: textExtractionMethodEnum('method'),
      status: textExtractionStatusEnum('status').notNull(),
      /** One string per page; a Word or text file is one page. */
      pages: text('pages')
        .array()
        .notNull()
        .default(sql`'{}'`),
      /** 1-based numbers of pages that look scanned and have no text yet. */
      scannedPages: integer('scanned_pages')
        .array()
        .notNull()
        .default(sql`'{}'`),
      /** Short machine code when status is failed, such as `encrypted`. */
      errorCode: text('error_code'),
      extractedAt: timestamp('extracted_at', { withTimezone: true }).notNull().defaultNow(),
      extractedBy: uuid('extracted_by').references(() => appUser.id),
    },
    (t) => [
      foreignKey({
        name: 'document_text_document_same_tenant_fk',
        columns: [t.tenantId, t.documentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      unique('document_text_document_key').on(t.documentId),
      check(
        'document_text_shape',
        sql`(${t.status} = 'failed') = (${t.errorCode} is not null) and (${t.status} = 'failed' or ${t.method} is not null)`,
      ),
      tenantIsolation('document_text'),
    ],
  )
  .enableRLS();

export const documentRelationKindEnum = rcms.enum('document_relation_kind', [
  'amends',
  'supplements',
  'relates_to',
]);

/**
 * An optional typed link between two documents of the same company (R8.1.5):
 * `document_id` amends, supplements or relates to `related_document_id`.
 */
export const documentRelation = rcms
  .table(
    'document_relation',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      documentId: uuid('document_id').notNull(),
      relatedDocumentId: uuid('related_document_id').notNull(),
      kind: documentRelationKindEnum('kind').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'document_relation_document_same_tenant_fk',
        columns: [t.tenantId, t.documentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      foreignKey({
        name: 'document_relation_related_same_tenant_fk',
        columns: [t.tenantId, t.relatedDocumentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      check('document_relation_not_self', sql`${t.documentId} <> ${t.relatedDocumentId}`),
      uniqueIndex('document_relation_active_key')
        .on(t.documentId, t.relatedDocumentId, t.kind)
        .where(sql`archived_at is null`),
      index('document_relation_related_idx').on(t.relatedDocumentId),
      tenantIsolation('document_relation'),
    ],
  )
  .enableRLS();

/**
 * Kinds of attachment a company files with its documents, kept in Settings
 * (R8.3), for example "Lampiran", "Report template" or "Legalization (AHU)".
 * `expectedFor` lists the document types that should have one; a document of
 * such a type without it is flagged.
 */
export const attachmentType = rcms
  .table(
    'attachment_type',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      name: text('name').notNull(),
      expectedFor: sourceDocumentKindEnum('expected_for')
        .array()
        .notNull()
        .default(sql`'{}'`),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('attachment_type_tenant_id_id_key').on(t.tenantId, t.id),
      uniqueIndex('attachment_type_tenant_name_active_key')
        .on(t.tenantId, sql`lower(${t.name})`)
        .where(sql`archived_at is null`),
      tenantIsolation('attachment_type'),
    ],
  )
  .enableRLS();

/**
 * A file that belongs to a document and shares its life, such as a
 * regulation's lampiran, a contract's schedule or a deed's AHU legalization
 * (R8.3). A new version of the document has its own attachments.
 */
export const documentAttachment = rcms
  .table(
    'document_attachment',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      documentId: uuid('document_id').notNull(),
      attachmentTypeId: uuid('attachment_type_id').notNull(),
      /** Optional label, for example "Lampiran II: report format". */
      title: text('title'),
      /** The attachment's own number, for example the AHU decree number. */
      reference: text('reference'),
      issuedOn: date('issued_on'),
      storageKey: text('storage_key').notNull(),
      fileName: text('file_name').notNull(),
      mimeType: text('mime_type').notNull(),
      sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
      sha256: text('sha256').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'document_attachment_document_same_tenant_fk',
        columns: [t.tenantId, t.documentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      foreignKey({
        name: 'document_attachment_type_same_tenant_fk',
        columns: [t.tenantId, t.attachmentTypeId],
        foreignColumns: [attachmentType.tenantId, attachmentType.id],
      }),
      unique('document_attachment_tenant_id_id_key').on(t.tenantId, t.id),
      unique('document_attachment_document_id_id_key').on(t.documentId, t.id),
      unique('document_attachment_storage_key_key').on(t.storageKey),
      index('document_attachment_document_idx').on(t.documentId),
      tenantIsolation('document_attachment'),
    ],
  )
  .enableRLS();
