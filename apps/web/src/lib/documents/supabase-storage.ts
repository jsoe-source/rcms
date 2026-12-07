import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { type ObjectStorage, SOURCE_DOCUMENTS_BUCKET } from './storage';

const env = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  SUPABASE_SECRET_KEY: z.string().min(1),
});

/**
 * Supabase Storage with the secret key. Server-only: the key bypasses Storage
 * policies, so every call is made after requirePermission() and a tenant check.
 */
export function createSupabaseStorage(): ObjectStorage {
  const parsed = env.safeParse(process.env);
  if (!parsed.success) {
    throw new Error('SUPABASE_SECRET_KEY must be set for document storage (see .env.example)');
  }
  const bucket = createClient(
    parsed.data.NEXT_PUBLIC_SUPABASE_URL,
    parsed.data.SUPABASE_SECRET_KEY,
    {
      auth: { persistSession: false, autoRefreshToken: false },
    },
  ).storage.from(SOURCE_DOCUMENTS_BUCKET);

  return {
    async createUploadUrl(key) {
      const { data, error } = await bucket.createSignedUploadUrl(key);
      if (error) throw new Error(`Storage: could not create upload URL (${error.message})`);
      return { token: data.token, path: data.path };
    },
    async read(key) {
      const { data, error } = await bucket.download(key);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
    async createDownloadUrl(key, fileName, expiresInSeconds) {
      const { data, error } = await bucket.createSignedUrl(key, expiresInSeconds, {
        download: fileName,
      });
      if (error) throw new Error(`Storage: could not create download URL (${error.message})`);
      return data.signedUrl;
    },
    async discard(key) {
      await bucket.remove([key]);
    },
  };
}
