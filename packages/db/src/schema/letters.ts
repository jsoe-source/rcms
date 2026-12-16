import { sql } from 'drizzle-orm';
import { check, foreignKey, text, timestamp, unique, uuid } from 'drizzle-orm/pg-core';
import { createdAt, id } from './columns';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, legalEntity, tenant } from './tenancy';

// Values mirror @rcms/core/letters (a test keeps them in sync).
export const letterLanguageEnum = rcms.enum('letter_language', ['id', 'en']);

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
      tenantIsolation('letter_template'),
    ],
  )
  .enableRLS();
