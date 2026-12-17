import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, id } from './columns';
import { clause, sourceDocument } from './documents';
import { regulatoryEvent } from './events';
import { obligation } from './obligations';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { aiProviderEnum, appUser, tenant } from './tenancy';

// Values mirror @rcms/core/ai (a test keeps them in sync).
export const aiCallStatusEnum = rcms.enum('ai_call_status', [
  'ok',
  /** The model declined the request. */
  'refused',
  /** The answer did not pass the purpose's Zod schema, so it was thrown away. */
  'invalid_output',
  /** The provider returned an error or could not be reached. */
  'error',
  /** Not sent: the company's monthly AI spending cap is reached. */
  'over_cap',
]);

export const aiSuggestionKindEnum = rcms.enum('ai_suggestion_kind', [
  'clause_boundary',
  'obligation',
  'letter_summary',
  'letter_body',
  'required_items',
]);

export const aiSuggestionStatusEnum = rcms.enum('ai_suggestion_status', [
  'pending',
  'accepted',
  'rejected',
]);

/**
 * One request to a model through @rcms/ai (S7.1, ADR 0032). It records what
 * was asked for and what it cost, never the text sent or received (CLAUDE.md
 * rule 5). Written by the gateway only; never updated.
 */
export const aiCall = rcms
  .table(
    'ai_call',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      /** Prompt template id, such as `connection_test` or `obligation_extraction`. */
      purpose: text('purpose').notNull(),
      promptVersion: integer('prompt_version').notNull(),
      provider: aiProviderEnum('provider').notNull(),
      /** The model that answered (a fallback model when the first one declined). */
      model: text('model').notNull(),
      status: aiCallStatusEnum('status').notNull(),
      /** Short machine code for errors, such as `rate_limited`; no document text. */
      errorCode: text('error_code'),
      inputTokens: integer('input_tokens').notNull().default(0),
      outputTokens: integer('output_tokens').notNull().default(0),
      /** Cost in millionths of a US dollar, the currency providers bill in. */
      costMicroUsd: bigint('cost_micro_usd', { mode: 'number' }).notNull().default(0),
      /** How many personal-data items mask() replaced before sending. */
      maskedItems: integer('masked_items').notNull().default(0),
      durationMs: integer('duration_ms').notNull().default(0),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
    },
    (t) => [
      unique('ai_call_tenant_id_id_key').on(t.tenantId, t.id),
      index('ai_call_tenant_created_idx').on(t.tenantId, t.createdAt),
      check(
        'ai_call_counts_not_negative',
        sql`${t.inputTokens} >= 0 and ${t.outputTokens} >= 0 and ${t.costMicroUsd} >= 0 and ${t.maskedItems} >= 0 and ${t.durationMs} >= 0`,
      ),
      tenantIsolation('ai_call'),
    ],
  )
  .enableRLS();

/**
 * A draft produced by a model (CLAUDE.md rule 1). It changes nothing until a
 * person with `ai.review` accepts or rejects it; acceptance is what creates or
 * changes a business record, in the same transaction, with an audit event.
 */
export const aiSuggestion = rcms
  .table(
    'ai_suggestion',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      kind: aiSuggestionKindEnum('kind').notNull(),
      /** The call that produced it. */
      aiCallId: uuid('ai_call_id').notNull(),
      /** What it is about: a document, one of its clauses, or a regulatory event. */
      sourceDocumentId: uuid('source_document_id'),
      clauseId: uuid('clause_id'),
      regulatoryEventId: uuid('regulatory_event_id'),
      /** An obligation, for its required items or a cover note (S8.3). */
      obligationId: uuid('obligation_id'),
      /** The model's answer after Zod validation; the shape depends on `kind`. */
      payload: jsonb('payload').notNull(),
      status: aiSuggestionStatusEnum('status').notNull().default('pending'),
      decidedBy: uuid('decided_by').references(() => appUser.id),
      decidedAt: timestamp('decided_at', { withTimezone: true }),
      /** Why it was rejected, or what was changed before accepting. */
      decisionNote: text('decision_note'),
      /** The record that acceptance created or changed, such as an obligation. */
      resultEntityType: text('result_entity_type'),
      resultEntityId: uuid('result_entity_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('ai_suggestion_tenant_id_id_key').on(t.tenantId, t.id),
      foreignKey({
        name: 'ai_suggestion_call_same_tenant_fk',
        columns: [t.tenantId, t.aiCallId],
        foreignColumns: [aiCall.tenantId, aiCall.id],
      }),
      foreignKey({
        name: 'ai_suggestion_document_same_tenant_fk',
        columns: [t.tenantId, t.sourceDocumentId],
        foreignColumns: [sourceDocument.tenantId, sourceDocument.id],
      }),
      foreignKey({
        name: 'ai_suggestion_clause_same_tenant_fk',
        columns: [t.tenantId, t.clauseId],
        foreignColumns: [clause.tenantId, clause.id],
      }),
      foreignKey({
        name: 'ai_suggestion_event_same_tenant_fk',
        columns: [t.tenantId, t.regulatoryEventId],
        foreignColumns: [regulatoryEvent.tenantId, regulatoryEvent.id],
      }),
      index('ai_suggestion_tenant_status_idx').on(t.tenantId, t.status),
      index('ai_suggestion_document_idx').on(t.sourceDocumentId),
      foreignKey({
        name: 'ai_suggestion_obligation_same_tenant_fk',
        columns: [t.tenantId, t.obligationId],
        foreignColumns: [obligation.tenantId, obligation.id],
      }),
      index('ai_suggestion_event_idx').on(t.regulatoryEventId),
      index('ai_suggestion_obligation_idx').on(t.obligationId),
      check(
        'ai_suggestion_has_subject',
        sql`${t.sourceDocumentId} is not null or ${t.regulatoryEventId} is not null or ${t.obligationId} is not null`,
      ),
      check(
        'ai_suggestion_decision_check',
        sql`(${t.status} = 'pending') = (${t.decidedAt} is null and ${t.decidedBy} is null)`,
      ),
      tenantIsolation('ai_suggestion'),
    ],
  )
  .enableRLS();
