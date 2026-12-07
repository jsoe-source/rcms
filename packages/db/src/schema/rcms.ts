import { pgSchema } from 'drizzle-orm/pg-core';

/**
 * All RCMS tables live in the `rcms` schema, not `public`, so Supabase's
 * auto-generated Data API (exposed to the anon and authenticated roles) never
 * reaches them. The app reads and writes through Drizzle only.
 */
export const rcms = pgSchema('rcms');

/** Postgres role that every tenant-scoped query runs as (`SET LOCAL ROLE`). RLS applies to it. */
export const APP_ROLE = 'rcms_app';
