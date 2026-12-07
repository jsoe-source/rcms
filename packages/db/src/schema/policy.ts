import { sql } from 'drizzle-orm';
import { pgPolicy } from 'drizzle-orm/pg-core';
import { APP_ROLE } from './rcms';

/** The tenant chosen for the current transaction by withTenant(); NULL outside it. */
export const currentTenant = sql`nullif(current_setting('app.tenant_id', true), '')::uuid`;
export const sameTenant = sql`tenant_id = ${currentTenant}`;

/** Standard policy: rcms_app reads and writes only the current tenant's rows. */
export const tenantIsolation = (table: string) =>
  pgPolicy(`${table}_tenant_isolation`, {
    for: 'all',
    to: APP_ROLE,
    using: sameTenant,
    withCheck: sameTenant,
  });
