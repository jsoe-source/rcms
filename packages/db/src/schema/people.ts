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
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, id } from './columns';
import { issuer, renewalPlanEnum } from './documents';
import { businessDayRuleEnum } from './enums';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, department, legalEntity, tenant } from './tenancy';

/**
 * A member of staff whose licenses and certificates are tracked (M7, S4.2,
 * ADR 0024). Not necessarily an app user: directors, agents and branch staff
 * are recorded without a login, and linked to an app user when they have one.
 */
export const person = rcms
  .table(
    'person',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      fullName: text('full_name').notNull(),
      /** The company's own staff number. */
      employeeNo: text('employee_no'),
      /** Job title, as the company writes it. */
      position: text('position'),
      legalEntityId: uuid('legal_entity_id'),
      departmentId: uuid('department_id'),
      /** Set when the person also signs in to RCMS. */
      userId: uuid('user_id').references(() => appUser.id),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'person_legal_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      foreignKey({
        name: 'person_department_same_tenant_fk',
        columns: [t.tenantId, t.departmentId],
        foreignColumns: [department.tenantId, department.id],
      }),
      unique('person_tenant_id_id_key').on(t.tenantId, t.id),
      // One active staff record per app user and per staff number.
      uniqueIndex('person_tenant_user_active_key')
        .on(t.tenantId, t.userId)
        .where(sql`archived_at is null and user_id is not null`),
      uniqueIndex('person_tenant_employee_no_active_key')
        .on(t.tenantId, sql`lower(${t.employeeNo})`)
        .where(sql`archived_at is null and employee_no is not null`),
      tenantIsolation('person'),
    ],
  )
  .enableRLS();

/**
 * Kinds of staff license or certification, kept per company in Settings
 * (S4.2), for example a broker-dealer representative license or a
 * risk-management certificate. No built-in list.
 */
export const certificationType = rcms
  .table(
    'certification_type',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      name: text('name').notNull(),
      /** Who issues it (regulator or association), from Settings → Issuers. */
      issuerId: uuid('issuer_id'),
      /** Company default: renewal due this many days before a license expires. */
      renewalLeadDays: integer('renewal_lead_days'),
      /** Company default weekend/holiday rule for renewal deadlines. */
      renewalBusinessDayRule: businessDayRuleEnum('renewal_business_day_rule'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'certification_type_issuer_same_tenant_fk',
        columns: [t.tenantId, t.issuerId],
        foreignColumns: [issuer.tenantId, issuer.id],
      }),
      check(
        'certification_type_renewal_lead_days_check',
        sql`renewal_lead_days is null or renewal_lead_days between 0 and 3650`,
      ),
      unique('certification_type_tenant_id_id_key').on(t.tenantId, t.id),
      uniqueIndex('certification_type_tenant_name_active_key')
        .on(t.tenantId, sql`lower(${t.name})`)
        .where(sql`archived_at is null`),
      tenantIsolation('certification_type'),
    ],
  )
  .enableRLS();

/** A license or certificate one person holds (S4.2), with an optional copy of it. */
export const staffLicense = rcms
  .table(
    'staff_license',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      personId: uuid('person_id').notNull(),
      certificationTypeId: uuid('certification_type_id').notNull(),
      licenseNumber: text('license_number'),
      issuedOn: date('issued_on'),
      /** Null when it does not expire. */
      expiresOn: date('expires_on'),
      storageKey: text('storage_key'),
      fileName: text('file_name'),
      mimeType: text('mime_type'),
      sizeBytes: bigint('size_bytes', { mode: 'number' }),
      sha256: text('sha256'),
      /** Renewal decision, required once there is an expiry date (S4.2, like R8.2). */
      renewalPlan: renewalPlanEnum('renewal_plan'),
      renewalLeadDays: integer('renewal_lead_days'),
      noRenewalReason: text('no_renewal_reason'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'staff_license_person_same_tenant_fk',
        columns: [t.tenantId, t.personId],
        foreignColumns: [person.tenantId, person.id],
      }),
      foreignKey({
        name: 'staff_license_type_same_tenant_fk',
        columns: [t.tenantId, t.certificationTypeId],
        foreignColumns: [certificationType.tenantId, certificationType.id],
      }),
      check(
        'staff_license_dates_check',
        sql`issued_on is null or expires_on is null or expires_on >= issued_on`,
      ),
      check(
        'staff_license_file_check',
        sql`(storage_key is null) = (file_name is null) and (storage_key is null) = (sha256 is null)`,
      ),
      check(
        'staff_license_renewal_check',
        sql`(renewal_plan is distinct from 'not_renewed' or no_renewal_reason is not null) and (renewal_lead_days is null or renewal_lead_days between 0 and 3650)`,
      ),
      unique('staff_license_storage_key_key').on(t.storageKey),
      unique('staff_license_tenant_id_id_key').on(t.tenantId, t.id),
      index('staff_license_person_idx').on(t.tenantId, t.personId),
      tenantIsolation('staff_license'),
    ],
  )
  .enableRLS();

/**
 * A role that only a licensed person may hold (S4.3, ADR 0026), for example a
 * compliance director or a branch representative. Kept per company in
 * Settings, optionally for one legal entity. No built-in list.
 */
export const licensedRole = rcms
  .table(
    'licensed_role',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      name: text('name').notNull(),
      /** Null when the role exists in every legal entity of the company. */
      legalEntityId: uuid('legal_entity_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'licensed_role_legal_entity_same_tenant_fk',
        columns: [t.tenantId, t.legalEntityId],
        foreignColumns: [legalEntity.tenantId, legalEntity.id],
      }),
      unique('licensed_role_tenant_id_id_key').on(t.tenantId, t.id),
      uniqueIndex('licensed_role_tenant_name_active_key')
        .on(t.tenantId, sql`lower(${t.name})`)
        .where(sql`archived_at is null`),
      tenantIsolation('licensed_role'),
    ],
  )
  .enableRLS();

/** A certification type a holder of the role must have, valid (S4.3). All listed types are required. */
export const licensedRoleRequirement = rcms
  .table(
    'licensed_role_requirement',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      roleId: uuid('role_id').notNull(),
      certificationTypeId: uuid('certification_type_id').notNull(),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'licensed_role_requirement_role_same_tenant_fk',
        columns: [t.tenantId, t.roleId],
        foreignColumns: [licensedRole.tenantId, licensedRole.id],
      }),
      foreignKey({
        name: 'licensed_role_requirement_type_same_tenant_fk',
        columns: [t.tenantId, t.certificationTypeId],
        foreignColumns: [certificationType.tenantId, certificationType.id],
      }),
      uniqueIndex('licensed_role_requirement_active_key')
        .on(t.roleId, t.certificationTypeId)
        .where(sql`archived_at is null`),
      tenantIsolation('licensed_role_requirement'),
    ],
  )
  .enableRLS();

/**
 * A person holding a licensed role from a date, until `ends_on` (S4.3). An
 * assignment made while the person lacked a required valid license keeps the
 * confirmed reason; it is never blocked (Julius's choice, ADR 0026).
 */
export const roleAssignment = rcms
  .table(
    'role_assignment',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      personId: uuid('person_id').notNull(),
      roleId: uuid('role_id').notNull(),
      startsOn: date('starts_on').notNull(),
      /** Null while current. */
      endsOn: date('ends_on'),
      /** Why the person was assigned without every required valid license. */
      unlicensedReason: text('unlicensed_reason'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'role_assignment_person_same_tenant_fk',
        columns: [t.tenantId, t.personId],
        foreignColumns: [person.tenantId, person.id],
      }),
      foreignKey({
        name: 'role_assignment_role_same_tenant_fk',
        columns: [t.tenantId, t.roleId],
        foreignColumns: [licensedRole.tenantId, licensedRole.id],
      }),
      check('role_assignment_dates_check', sql`ends_on is null or ends_on >= starts_on`),
      // One open assignment per person and role.
      uniqueIndex('role_assignment_open_key')
        .on(t.personId, t.roleId)
        .where(sql`ends_on is null and archived_at is null`),
      index('role_assignment_role_idx').on(t.tenantId, t.roleId),
      tenantIsolation('role_assignment'),
    ],
  )
  .enableRLS();
