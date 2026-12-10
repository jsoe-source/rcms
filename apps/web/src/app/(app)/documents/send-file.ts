'use client';

import { SOURCE_DOCUMENTS_BUCKET } from '@/lib/documents/storage';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { prepareUploadAction } from './actions';

/** Some systems report no type for Office files; fall back to the extension. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  txt: 'text/plain',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
};
export const typeOf = (file: File) =>
  file.type || TYPE_BY_EXTENSION[file.name.toLowerCase().split('.').pop() ?? ''] || '';

export const ACCEPTED_FILES = '.pdf,.docx,.doc,.xlsx,.xls,.png,.jpg,.jpeg,.txt,.eml,.msg';

/**
 * Uploads a file straight from the browser to storage through a one-time URL
 * (so large PDFs never pass through our server's request limit). Returns the
 * storage key for the server to check, or the problem code.
 */
export async function sendFile(
  file: File,
  prepare: (file: {
    fileName: string;
    size: number;
    mimeType: string;
  }) => Promise<
    { ok: true; token: string; path: string } | { ok: false; problem: string }
  > = prepareUploadAction,
): Promise<
  { ok: true; key: string; fileName: string; mimeType: string } | { ok: false; problem: string }
> {
  const mimeType = typeOf(file);
  const prepared = await prepare({ fileName: file.name, size: file.size, mimeType });
  if (!prepared.ok) return { ok: false, problem: prepared.problem };
  const { error } = await createSupabaseBrowserClient()
    .storage.from(SOURCE_DOCUMENTS_BUCKET)
    .uploadToSignedUrl(prepared.path, prepared.token, file, { contentType: mimeType });
  if (error) return { ok: false, problem: 'failed' };
  return { ok: true, key: prepared.path, fileName: file.name, mimeType };
}
