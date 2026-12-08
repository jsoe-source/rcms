import { sql } from 'drizzle-orm';
import {
  bigint,
  date,
  foreignKey,
  index,
  integer,
  text,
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
  'license',
  'regulator_letter',
  'internal_policy',
  'other',
]);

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
      kind: sourceDocumentKindEnum('kind').notNull(),
      title: text('title').notNull(),
      /** The document's own number or reference, as written on it. */
      reference: text('reference'),
      /** Free-text issuer from before issuers were kept in Settings (ADR 0012); read-only now. */
      issuer: text('issuer'),
      issuerId: uuid('issuer_id'),
      issuedOn: date('issued_on'),
      effectiveOn: date('effective_on'),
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
      unique('source_document_tenant_id_id_key').on(t.tenantId, t.id),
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
      unique('clause_tenant_id_id_key').on(t.tenantId, t.id),
      // Lets an obligation's clause be checked against its document.
      unique('clause_document_id_id_key').on(t.documentId, t.id),
      index('clause_document_position_idx').on(t.documentId, t.position),
      tenantIsolation('clause'),
    ],
  )
  .enableRLS();
