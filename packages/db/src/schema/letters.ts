import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  date,
  foreignKey,
  index,
  integer,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { aiSuggestion } from './ai';
import { archivedAt, createdAt, id } from './columns';
import { regulatoryEvent } from './events';
import { occurrence } from './obligations';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, legalEntity, tenant } from './tenancy';

// Values mirror @rcms/core/letters (a test keeps them in sync).
export const letterLanguageEnum = rcms.enum('letter_language', ['id', 'en']);
export const letterStatusEnum = rcms.enum('letter_status', ['draft', 'final']);

/** Raw bytes (Postgres bytea), for small images such as a letterhead logo. */
const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (v) => Buffer.from(v),
  fromDriver: (v) => new Uint8Array(v),
});

/**
 * How a legal entity's outgoing letters look (S8.1, ADR 0037): letterhead,
 * place, number format and default signatory, one per language. Code fills
 * these in; AI only drafts a letter's body (S8.2).
 */
export const letterTemplate = rcms
  .table(
    'letter_template',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      legalEntityId: uuid('legal_entity_id').notNull(),
      language: letterLanguageEnum('language').notNull(),
      letterheadName: text('letterhead_name').notNull(),
      /** Address and contact lines under the name, one per line. */
      letterheadLines: text('letterhead_lines'),
      /** Where letters are signed, such as Jakarta. */
      place: text('place').notNull(),
      /** Such as `{seq:3}/COMP/{month_roman}/{year}`; checked by @rcms/core numberFormatProblem. */
      numberFormat: text('number_format').notNull(),
      signatoryName: text('signatory_name'),
      signatoryTitle: text('signatory_title'),
      /** Closing words; the language's usual closing when null. */
      closing: text('closing'),
      /** Letterhead logo (S8.2): a small PNG or JPEG kept in the row, at most 300 KB. */
      logo: bytea('logo'),
      logoMimeType: text('logo_mime_type'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
      updatedBy: uuid('updated_by').references(() => appUser.id),
    },
    (t) => [
      unique('letter_template_tenant_id_id_key').on(t.tenantId, t.id),
      unique('letter_template_entity_language_key').on(t.tenantId, t.legalEntityId, t.language),
      foreignKey({
        name: 'letter_template_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      check(
        'letter_template_lengths',
        sql`length(${t.letterheadName}) between 1 and 200 and length(${t.place}) between 1 and 100 and length(${t.numberFormat}) between 1 and 100`,
      ),
      check(
        'letter_template_logo_check',
        sql`(${t.logo} is null) = (${t.logoMimeType} is null) and (${t.logo} is null or octet_length(${t.logo}) <= 307200)`,
      ),
      tenantIsolation('letter_template'),
    ],
  )
  .enableRLS();

/**
 * An outgoing letter (S8.2, ADR 0038), usually the response to a regulatory
 * event. A person writes or edits every part of it; AI may only propose the
 * body, through an `ai_suggestion` of kind `letter_body`. Marking it final
 * gives it the next number and locks it. RCMS never sends it: a person sends
 * the signed letter and logs it as a child event.
 */
export const outgoingLetter = rcms
  .table(
    'outgoing_letter',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      /** The event this letter answers (S8.2), or… */
      regulatoryEventId: uuid('regulatory_event_id'),
      /** …the deadline this cover note goes with (S8.3). Exactly one is set. */
      occurrenceId: uuid('occurrence_id'),
      legalEntityId: uuid('legal_entity_id').notNull(),
      language: letterLanguageEnum('language').notNull(),
      status: letterStatusEnum('status').notNull().default('draft'),
      subject: text('subject').notNull(),
      /** Recipient lines, one per line. */
      addressee: text('addressee').notNull(),
      attachment: text('attachment'),
      /** Body paragraphs separated by a blank line. */
      body: text('body').notNull().default(''),
      /** Copy recipients, one per line. */
      cc: text('cc'),
      /** Override the template's default signatory for this letter. */
      signatoryName: text('signatory_name'),
      signatoryTitle: text('signatory_title'),
      /** Set when final. */
      letterNumber: text('letter_number'),
      letterDate: date('letter_date'),
      numberSeq: integer('number_seq'),
      finalizedAt: timestamp('finalized_at', { withTimezone: true }),
      finalizedBy: uuid('finalized_by').references(() => appUser.id),
      /** The AI body draft last inserted, if any. */
      aiSuggestionId: uuid('ai_suggestion_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
      updatedBy: uuid('updated_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('outgoing_letter_tenant_id_id_key').on(t.tenantId, t.id),
      foreignKey({
        name: 'outgoing_letter_event_same_tenant_fk',
        columns: [t.tenantId, t.regulatoryEventId],
        foreignColumns: [regulatoryEvent.tenantId, regulatoryEvent.id],
      }),
      foreignKey({
        name: 'outgoing_letter_occurrence_same_tenant_fk',
        columns: [t.tenantId, t.occurrenceId],
        foreignColumns: [occurrence.tenantId, occurrence.id],
      }),
      check(
        'outgoing_letter_subject_check',
        sql`(${t.regulatoryEventId} is null) <> (${t.occurrenceId} is null)`,
      ),
      index('outgoing_letter_occurrence_idx').on(t.tenantId, t.occurrenceId),
      foreignKey({
        name: 'outgoing_letter_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      foreignKey({
        name: 'outgoing_letter_suggestion_same_tenant_fk',
        columns: [t.tenantId, t.aiSuggestionId],
        foreignColumns: [aiSuggestion.tenantId, aiSuggestion.id],
      }),
      check(
        'outgoing_letter_final_check',
        sql`(${t.status} = 'final') = (${t.letterNumber} is not null and ${t.letterDate} is not null and ${t.finalizedAt} is not null)`,
      ),
      check(
        'outgoing_letter_lengths',
        sql`length(${t.subject}) between 1 and 500 and length(${t.addressee}) between 1 and 1000 and length(${t.body}) <= 30000`,
      ),
      unique('outgoing_letter_number_key').on(t.tenantId, t.legalEntityId, t.letterNumber),
      index('outgoing_letter_event_idx').on(t.tenantId, t.regulatoryEventId),
      tenantIsolation('outgoing_letter'),
    ],
  )
  .enableRLS();

/**
 * The last letter number used, per legal entity and calendar year (S8.2).
 * Taken under a row lock when a letter is marked final, so numbers never
 * repeat; drafts are never numbered.
 */
export const letterNumberCounter = rcms
  .table(
    'letter_number_counter',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      legalEntityId: uuid('legal_entity_id').notNull(),
      year: integer('year').notNull(),
      lastSeq: integer('last_seq').notNull(),
      updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    },
    (t) => [
      unique('letter_number_counter_key').on(t.tenantId, t.legalEntityId, t.year),
      foreignKey({
        name: 'letter_number_counter_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      check('letter_number_counter_seq_check', sql`${t.lastSeq} >= 1`),
      tenantIsolation('letter_number_counter'),
    ],
  )
  .enableRLS();
