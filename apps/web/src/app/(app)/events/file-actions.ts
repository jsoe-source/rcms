'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { prepareUpload, UploadError } from '@/lib/documents/service';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import { addEventFile, archiveEventFile, EventFileError } from '@/lib/events/files';

type Result<T = object> = ({ ok: true } & T) | { ok: false; problem: string };

function failed(error: unknown): { ok: false; problem: string } {
  if (error instanceof UploadError || error instanceof EventFileError) {
    return { ok: false, problem: error.problem };
  }
  console.error('[event-file] failed', error instanceof Error ? error.name : 'unknown');
  return { ok: false, problem: 'failed' };
}

/** Step 1 of an event file upload: a one-time upload URL (S5.3). */
export async function prepareEventFileUploadAction(file: {
  fileName: string;
  size: number;
  mimeType: string;
}): Promise<Result<{ token: string; path: string }>> {
  const session = await requirePermission('obligation.write');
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
export async function addEventFileAction(
  eventId: string,
  input: Record<string, string>,
): Promise<Result> {
  const session = await requirePermission('obligation.write');
  try {
    await addEventFile(
      getDb(),
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      eventId,
      input,
    );
  } catch (error) {
    return failed(error);
  }
  revalidatePath(`/events/${eventId}`);
  return { ok: true };
}

export async function archiveEventFileAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  try {
    await archiveEventFile(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      String(formData.get('fileId') ?? ''),
    );
  } catch (error) {
    if (!(error instanceof EventFileError)) throw error;
  }
  revalidatePath(`/events/${String(formData.get('eventId') ?? '')}`);
}
