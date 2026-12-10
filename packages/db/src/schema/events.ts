import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  integer,
  text,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, id } from './columns';
import { issuer } from './documents';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, legalEntity, tenant } from './tenancy';

// Values mirror @rcms/core/events.
export const regulatoryEventKindEnum = rcms.enum('regulatory_event_kind', [
  'query',
  'examination',
  'letter_in',
  'letter_out',
  'meeting',
]);
export const regulatoryEventStatusEnum = rcms.enum('regulatory_event_status', [
  'open',
  'waiting_regulator',
  'closed',
]);

/**
 * One interaction with a regulator (M9, S5.1, ADR 0027): a query, an
 * examination or audit, an incoming or outgoing letter, or a meeting. Events
 * chain through `parent_id`, for example a reply letter under the query it
 * answers.
 */
export const regulatoryEvent = rcms
  .table(
    'regulatory_event',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      /** Per-company running number, shown as EVT-0001. */
      number: integer('number').notNull(),
      legalEntityId: uuid('legal_entity_id').notNull(),
      kind: regulatoryEventKindEnum('kind').notNull(),
      /** The regulator, from Settings → Issuers. */
      issuerId: uuid('issuer_id').notNull(),
      title: text('title').notNull(),
      /** The regulator's or the company's letter number, as written. */
      referenceNo: text('reference_no'),
      /** Received, sent, or held on (Jakarta date). */
      occurredOn: date('occurred_on').notNull(),
      internalPicUserId: uuid('internal_pic_user_id').references(() => appUser.id),
      /** Name and role of the person at the regulator (personal data). */
      regulatorContact: text('regulator_contact'),
      description: text('description'),
      status: regulatoryEventStatusEnum('status').notNull().default('open'),
      closedOn: date('closed_on'),
      /**
       * The response deadline, typed from the letter (S5.2). Setting it creates
       * a one-off obligation linked through obligation.regulatory_event_id.
       */
      respondByOn: date('respond_by_on'),
      parentId: uuid('parent_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('regulatory_event_tenant_id_id_key').on(t.tenantId, t.id),
      unique('regulatory_event_tenant_number_key').on(t.tenantId, t.number),
      foreignKey({
        name: 'regulatory_event_legal_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      foreignKey({
        name: 'regulatory_event_issuer_same_tenant_fk',
        columns: [t.tenantId, t.issuerId],
        foreignColumns: [issuer.tenantId, issuer.id],
      }),
      foreignKey({
        name: 'regulatory_event_parent_same_tenant_fk',
        columns: [t.tenantId, t.parentId],
        foreignColumns: [t.tenantId, t.id],
      }),
      check('regulatory_event_not_own_parent', sql`parent_id is null or parent_id <> id`),
      check(
        'regulatory_event_respond_by_check',
        sql`respond_by_on is null or respond_by_on >= occurred_on`,
      ),
      check('regulatory_event_closed_check', sql`(status = 'closed') = (closed_on is not null)`),
      index('regulatory_event_tenant_occurred_idx').on(t.tenantId, t.occurredOn),
      index('regulatory_event_parent_idx').on(t.parentId),
      tenantIsolation('regulatory_event'),
    ],
  )
  .enableRLS();

/**
 * Company defaults per event type (S5.2): how many days after the event date
 * a response is usually due. They only prefill the event form; the deadline
 * in the regulator's letter always wins. No built-in values.
 */
export const eventResponseDefault = rcms
  .table(
    'event_response_default',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      kind: regulatoryEventKindEnum('kind').notNull(),
      days: integer('days').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
    },
    (t) => [
      unique('event_response_default_tenant_kind_key').on(t.tenantId, t.kind),
      check('event_response_default_days_check', sql`days between 0 and 365`),
      tenantIsolation('event_response_default'),
    ],
  )
  .enableRLS();

/**
 * Files of a regulatory event (S5.3): the regulator's letter, the question,
 * an email, the reply sent. Any number per event. Uploaded straight to the
 * private bucket and checked like document files; archived, never deleted.
 */
export const eventFile = rcms
  .table(
    'event_file',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      eventId: uuid('event_id').notNull(),
      /** Optional short description, for example "Letter from the regulator". */
      description: text('description'),
      storageKey: text('storage_key').notNull(),
      fileName: text('file_name').notNull(),
      mimeType: text('mime_type').notNull(),
      sizeBytes: bigint('size_bytes', { mode: 'number' }).notNull(),
      sha256: text('sha256').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
      archivedBy: uuid('archived_by').references(() => appUser.id),
    },
    (t) => [
      foreignKey({
        name: 'event_file_event_same_tenant_fk',
        columns: [t.tenantId, t.eventId],
        foreignColumns: [regulatoryEvent.tenantId, regulatoryEvent.id],
      }),
      unique('event_file_storage_key_key').on(t.storageKey),
      index('event_file_event_idx').on(t.tenantId, t.eventId),
      tenantIsolation('event_file'),
    ],
  )
  .enableRLS();
