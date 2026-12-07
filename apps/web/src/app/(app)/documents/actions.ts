'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getDb } from '@/lib/db';
import { requirePermission } from '@/lib/authorize';
import {
  addClause,
  archiveDocument,
  completeUpload,
  prepareUpload,
  UploadError,
  type UploadProblem,
} from '@/lib/documents/service';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';

export type ActionResult<T> = ({ ok: true } & T) | { ok: false; problem: UploadProblem | 'failed' };

async function guard<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (error) {
    if (error instanceof UploadError) return { ok: false, problem: error.problem };
    console.error('[documents] upload failed', error instanceof Error ? error.name : 'unknown');
    return { ok: false, problem: 'failed' };
  }
}

/** Step 1 of an upload: validates the file details and returns a one-time upload URL. */
export async function prepareUploadAction(file: {
  fileName: string;
  size: number;
  mimeType: string;
}) {
  const session = await requirePermission('obligation.write');
  return guard(() =>
    prepareUpload(
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      file,
    ),
  );
}

/** Step 2: the browser has uploaded the file; check, fingerprint and record it. */
export async function completeUploadAction(input: Record<string, string>) {
  const session = await requirePermission('obligation.write');
  const result = await guard(() =>
    completeUpload(
      getDb(),
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      input as unknown as Parameters<typeof completeUpload>[3],
    ),
  );
  if (result.ok) revalidatePath('/documents');
  return result;
}

export async function addClauseAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const documentId = String(formData.get('documentId') ?? '');
  await addClause(
    getDb(),
    { tenantId: session.tenantId, userId: session.user.id },
    {
      documentId,
      reference: String(formData.get('reference') ?? ''),
      heading: String(formData.get('heading') ?? ''),
      text: String(formData.get('text') ?? ''),
    },
  );
  revalidatePath(`/documents/${documentId}`);
  redirect(`/documents/${documentId}#clauses`);
}

export async function archiveDocumentAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  await archiveDocument(
    getDb(),
    { tenantId: session.tenantId, userId: session.user.id },
    String(formData.get('documentId') ?? ''),
  );
  revalidatePath('/documents');
  redirect('/documents');
}
