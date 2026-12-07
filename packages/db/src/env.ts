import { z } from 'zod';

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\//, 'must be a postgres:// or postgresql:// connection string');

const schema = z.object({
  /** Runtime connection. On Supabase: the transaction pooler (port 6543). */
  DATABASE_URL: postgresUrl,
  /** Migrations and pg-boss. On Supabase: session pooler or direct connection (port 5432). */
  DATABASE_URL_DIRECT: postgresUrl.optional(),
});

export type DbEnv = z.infer<typeof schema>;

/** Parses database settings and fails with a readable message instead of a driver error. */
export function readDbEnv(source: Record<string, string | undefined> = process.env): DbEnv {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid database environment (${problems}). See .env.example.`);
  }
  return result.data;
}

/** True when the URL points at Supabase's transaction pooler, which does not support prepared statements. */
export function isTransactionPooler(url: string): boolean {
  const { hostname, port } = new URL(url);
  return hostname.endsWith('.pooler.supabase.com') && port === '6543';
}
