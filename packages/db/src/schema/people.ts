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
import { issuer } from './documents';
import { tenantIsolation } from './policy';
import { rcms } from './rcms';
import { appUser, department, legalEntity, tenant } from './tenancy';

/**
 * A member of staff whose licenses and training are tracked (M7, S4.2,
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
      /** Training hours a holder must log per calendar year, if the company sets one. */
      cpdHoursPerYear: integer('cpd_hours_per_year'),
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
        'certification_type_cpd_hours_check',
        sql`cpd_hours_per_year is null or cpd_hours_per_year between 1 and 1000`,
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
      unique('staff_license_storage_key_key').on(t.storageKey),
      index('staff_license_person_idx').on(t.tenantId, t.personId),
      tenantIsolation('staff_license'),
    ],
  )
  .enableRLS();

/** A training course or CPD activity one person completed (S4.2). */
export const trainingRecord = rcms
  .table(
    'training_record',
    {
      id: id(),
      tenantId: uuid('tenant_id')
        .notNull()
        .references(() => tenant.id),
      personId: uuid('person_id').notNull(),
      title: text('title').notNull(),
      provider: text('provider'),
      completedOn: date('completed_on').notNull(),
      /** CPD hours in tenths (15 = 1.5 hours), so sums stay exact. */
      hoursTenths: integer('hours_tenths').notNull().default(0),
      /** The certification these hours count toward, if any. */
      certificationTypeId: uuid('certification_type_id'),
      createdAt: createdAt(),
      createdBy: uuid('created_by').references(() => appUser.id),
      archivedAt: archivedAt(),
    },
    (t) => [
      foreignKey({
        name: 'training_record_person_same_tenant_fk',
        columns: [t.tenantId, t.personId],
        foreignColumns: [person.tenantId, person.id],
      }),
      foreignKey({
        name: 'training_record_type_same_tenant_fk',
        columns: [t.tenantId, t.certificationTypeId],
        foreignColumns: [certificationType.tenantId, certificationType.id],
      }),
      check('training_record_hours_check', sql`hours_tenths between 0 and 10000`),
      index('training_record_person_idx').on(t.tenantId, t.personId),
      tenantIsolation('training_record'),
    ],
  )
  .enableRLS();
