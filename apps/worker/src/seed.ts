/**
 * `pnpm db:seed`: creates the fictional demo company (setup/demo.ts).
 * Optionally adds a real person as its admin so they can sign in to it:
 *
 *   pnpm db:seed --admin-email you@example.com --admin-name "Your Name"
 */
import { parseArgs } from 'node:util';
import { createDb, readDbEnv } from '@rcms/db';
import { z } from 'zod';
import { seedDemo } from './setup/demo';

const { values } = parseArgs({
  options: { 'admin-email': { type: 'string' }, 'admin-name': { type: 'string' } },
});

const adminEmail = values['admin-email']?.trim();
let admin: { email: string; fullName: string } | undefined;
if (adminEmail) {
  if (!z.email().safeParse(adminEmail).success) {
    console.error('--admin-email is not a valid email address');
    process.exit(1);
  }
  admin = { email: adminEmail, fullName: values['admin-name']?.trim() || adminEmail };
}

const env = readDbEnv();
const { db, sql } = createDb(env.DATABASE_URL_DIRECT ?? env.DATABASE_URL);
try {
  const result = await seedDemo(db, { admin });
  console.log(`Demo company "${result.slug}" ready (${result.users} members checked).`);
} finally {
  await sql.end();
}
