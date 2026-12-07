'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { getDb } from '@/lib/db';
import { isProvisionedEmail } from '@/lib/identity';
import { createSupabaseServerClient } from '@/lib/supabase/server';

const emailSchema = z.email().max(254);

/**
 * Sends a magic link only to provisioned RCMS users, but answers the same way
 * for every valid address so the form does not reveal who has an account.
 */
export async function sendMagicLink(formData: FormData) {
  const parsed = emailSchema.safeParse(
    String(formData.get('email') ?? '')
      .trim()
      .toLowerCase(),
  );
  if (!parsed.success) redirect('/login?error=email');

  if (await isProvisionedEmail(getDb(), parsed.data)) {
    const h = await headers();
    const host = h.get('x-forwarded-host') ?? h.get('host');
    const proto = h.get('x-forwarded-proto') ?? 'https';
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signInWithOtp({
      email: parsed.data,
      // Supabase only redirects to URLs on its allow list (Authentication > URL Configuration).
      options: { emailRedirectTo: `${proto}://${host}/auth/callback`, shouldCreateUser: true },
    });
    if (error?.status === 429) redirect('/login?error=rate');
    if (error) console.error('[login] signInWithOtp failed', error.status, error.code);
  }
  redirect('/login?sent=1');
}
