'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { prepareUpload, UploadError } from '@/lib/documents/service';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import { addEvidence, archiveEvidence, EvidenceError } from '@/lib/occurrences/evidence';

type Result<T = object> = ({ ok: true } & T) | { ok: false; problem: string };

function failed(error: unknown): { ok: false; problem: string } {
  if (error instanceof UploadError || error instanceof EvidenceError) {
    return { ok: false, problem: error.problem };
  }
  console.error('[evidence] failed', error instanceof Error ? error.name : 'unknown');
  return { ok: false, problem: 'failed' };
}

/** Step 1 of an evidence upload: a one-time upload URL (submit rights, not edit rights). */
export async function prepareEvidenceUploadAction(file: {
  fileName: string;
  size: number;
  mimeType: string;
}): Promise<Result<{ token: string; path: string }>> {
  const session = await requirePermission('obligation.submit');
  try {
    const r = await prepareUpload(
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      file,
    );
    return { ok: true, ...r };
  } catch (error) {
    return failed(error);
  }
}

/** Step 2: the browser has uploaded the file; check, fingerprint and record it. */
export async function addEvidenceAction(
  obligationId: string,
  occurrenceId: string,
  input: Record<string, string>,
): Promise<Result> {
  const session = await requirePermission('obligation.submit');
  try {
    await addEvidence(
      getDb(),
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id, role: session.role },
      occurrenceId,
      input,
    );
  } catch (error) {
    return failed(error);
  }
  revalidatePath(`/obligations/${obligationId}`);
  return { ok: true };
}

export async function archiveEvidenceAction(formData: FormData) {
  const session = await requirePermission('obligation.submit');
  try {
    await archiveEvidence(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id, role: session.role },
      String(formData.get('evidenceId') ?? ''),
    );
  } catch (error) {
    if (!(error instanceof EvidenceError)) throw error;
  }
  revalidatePath(`/obligations/${String(formData.get('obligationId') ?? '')}`);
}
