import { timestamp, uuid } from 'drizzle-orm/pg-core';
import { uuidv7 } from 'uuidv7';

/** UUID v7 primary key generated in the app (Postgres 17 has no built-in uuidv7()). */
export const id = () =>
  uuid('id')
    .primaryKey()
    .$defaultFn(() => uuidv7());

export const createdAt = () =>
  timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/** Records are archived, never hard-deleted (CLAUDE.md rule 4). */
export const archivedAt = () => timestamp('archived_at', { withTimezone: true });
