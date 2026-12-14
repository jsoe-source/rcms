import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  check,
  pgPolicy,
  text,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, id } from './columns';
import { APP_ROLE, rcms } from './rcms';

/** The tenant chosen for the current transaction by withTenant(); NULL outside it. */
const currentTenant = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;
const sameTenant = sql`tenant_id = ${currentTenant}`;

export const sectorEnum = rcms.enum('sector', [
  'multifinance',
  'insurance',
  'securities',
  'bank',
  'listed_company',
  'other',
]);

// Values mirror @rcms/core COLLECTIVE_LEAVE_POLICIES (a test keeps them in sync).
export const collectiveLeavePolicyEnum = rcms.enum('collective_leave_policy', [
  'non_business_day',
  'business_day',
]);

// Values mirror @rcms/core AI_PROVIDERS (S7.1, ADR 0032).
export const aiProviderEnum = rcms.enum('ai_provider', ['anthropic', 'openai_compatible']);
// Values mirror @rcms/core AI_FEATURES: each AI feature has its own switch.
export const aiFeatureEnum = rcms.enum('ai_feature', [
  'clause_splitting',
  'obligation_extraction',
  'letter_summary',
  'letter_drafting',
  'submission_pack',
]);

export const memberRoleEnum = rcms.enum('member_role', [
  'admin',
  'compliance',
  'pic',
  'viewer',
  'auditor',
]);

/**
 * A person who can sign in. Global (one row per person, not per tenant) so the
 * same person can belong to several tenants; visibility is limited through
 * membership. Personal data under UU PDP: never send to a model unmasked.
 */
export const appUser = rcms
  .table(
    'app_user',
    {
      id: id(),
      /** auth.users.id from Supabase Auth, linked at first sign-in (S1.2). */
      authUserId: uuid('auth_user_id').unique(),
      email: text('email').notNull(),
      fullName: text('full_name').notNull(),
      createdAt: createdAt(),
      archivedAt: archivedAt(),
    },
    (t) => [
      uniqueIndex('app_user_email_lower_key').on(sql`lower(${t.email})`),
      pgPolicy('app_user_visible_to_tenant_members', {
        for: 'select',
        to: APP_ROLE,
        using: sql`exists (select 1 from rcms.membership m where m.user_id = ${t.id})`,
      }),
      pgPolicy('app_user_insert', { for: 'insert', to: APP_ROLE, withCheck: sql`true` }),
      pgPolicy('app_user_update_by_tenant_members', {
        for: 'update',
        to: APP_ROLE,
        using: sql`exists (select 1 from rcms.membership m where m.user_id = ${t.id})`,
        withCheck: sql`exists (select 1 from rcms.membership m where m.user_id = ${t.id})`,
      }),
    ],
  )
  .enableRLS();

/** One customer organization. */
export const tenant = rcms
  .table(
    'tenant',
    {
      id: id(),
      name: text('name').notNull(),
      slug: text('slug').notNull().unique(),
      plan: text('plan').notNull().default('prototype'),
      /** Where this tenant's data is hosted (ADR 0001). */
      dataRegion: text('data_region').notNull().default('ap-southeast-1'),
      /**
       * Whether cuti bersama counts as a working day for business-day rules.
       * No default: an admin must choose (ADR 0007).
       */
      collectiveLeavePolicy: collectiveLeavePolicyEnum('collective_leave_policy'),
      /**
       * Overdue escalation (S3.2, ADR 0020): days overdue before the
       * department head, then the compliance team, are told. Null = step off;
       * no built-in values.
       */
      escalateHeadAfterDays: integer('escalate_head_after_days'),
      escalateComplianceAfterDays: integer('escalate_compliance_after_days'),
      /** Also send reminders and escalations by email (S3.3). Off until an admin turns it on. */
      emailNotifications: boolean('email_notifications').notNull().default(false),
      /**
       * AI settings (S7.1, ADR 0032). Off until an admin turns it on and picks
       * a provider, a model and a monthly cap; no built-in values. Provider
       * credentials live in server environment variables, never here.
       */
      aiEnabled: boolean('ai_enabled').notNull().default(false),
      aiProvider: aiProviderEnum('ai_provider'),
      aiModel: text('ai_model'),
      /** AI features switched on. A feature runs only if AI is on and it is listed here. */
      aiFeatures: aiFeatureEnum('ai_features')
        .array()
        .notNull()
        .default(sql`'{}'::rcms.ai_feature[]`),
      /** Monthly AI spending cap in millionths of a US dollar. */
      aiMonthlyCapMicroUsd: bigint('ai_monthly_cap_micro_usd', { mode: 'number' }),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references((): AnyPgColumn => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      check(
        'tenant_escalation_days',
        sql`(${t.escalateHeadAfterDays} is null or ${t.escalateHeadAfterDays} between 1 and 365) and (${t.escalateComplianceAfterDays} is null or ${t.escalateComplianceAfterDays} between 1 and 365)`,
      ),
      // AI can only be on with a provider, a model and a cap chosen.
      check(
        'tenant_ai_settings',
        sql`(not ${t.aiEnabled} or (${t.aiProvider} is not null and ${t.aiModel} is not null and ${t.aiMonthlyCapMicroUsd} is not null)) and (${t.aiMonthlyCapMicroUsd} is null or ${t.aiMonthlyCapMicroUsd} >= 0)`,
      ),
      pgPolicy('tenant_select_own', {
        for: 'select',
        to: APP_ROLE,
        using: sql`${t.id} = ${currentTenant}`,
      }),
      pgPolicy('tenant_update_own', {
        for: 'update',
        to: APP_ROLE,
        using: sql`${t.id} = ${currentTenant}`,
        withCheck: sql`${t.id} = ${currentTenant}`,
      }),
      // No insert or delete policy: tenants are provisioned through withSystem() only.
    ],
  )
  .enableRLS();

/** A licensed legal entity inside a tenant (a group can hold several). */
export const legalEntity = rcms
  .table(
    'legal_entity',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      name: text('name').notNull(),
      sector: sectorEnum('sector').notNull(),
      /** Regulators supervising this entity, for example OJK or BI. */
      regulators: text('regulators')
        .array()
        .notNull()
        .default(sql`'{}'::text[]`),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      unique('legal_entity_tenant_id_id_key').on(t.tenantId, t.id),
      index('legal_entity_tenant_idx').on(t.tenantId),
      pgPolicy('legal_entity_tenant_isolation', {
        for: 'all',
        to: APP_ROLE,
        using: sameTenant,
        withCheck: sameTenant,
      }),
    ],
  )
  .enableRLS();

/** Legal, Compliance, CorSec, HR, Finance, Procurement, Sales, IT ... per legal entity. */
export const department = rcms
  .table(
    'department',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      legalEntityId: uuid('legal_entity_id').notNull(),
      name: text('name').notNull(),
      headUserId: uuid('head_user_id').references(() => appUser.id),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      // The department's legal entity must belong to the same tenant.
      foreignKey({
        name: 'department_legal_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      unique('department_tenant_id_id_key').on(t.tenantId, t.id),
      unique('department_entity_name_key').on(t.legalEntityId, t.name),
      index('department_tenant_idx').on(t.tenantId),
      pgPolicy('department_tenant_isolation', {
        for: 'all',
        to: APP_ROLE,
        using: sameTenant,
        withCheck: sameTenant,
      }),
    ],
  )
  .enableRLS();

/** A user's role in one tenant. Roles drive permissions in @rcms/core (S1.2). */
export const membership = rcms
  .table(
    'membership',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      userId: uuid('user_id')
        .notNull()
        .references(() => appUser.id),
      role: memberRoleEnum('role').notNull(),
      departmentId: uuid('department_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'membership_department_same_tenant_fk',
        columns: [t.tenantId, t.departmentId],
        foreignColumns: [department.tenantId, department.id],
      }),
      unique('membership_tenant_user_key').on(t.tenantId, t.userId),
      index('membership_user_idx').on(t.userId),
      pgPolicy('membership_tenant_isolation', {
        for: 'all',
        to: APP_ROLE,
        using: sameTenant,
        withCheck: sameTenant,
      }),
    ],
  )
  .enableRLS();
