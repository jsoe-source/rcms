'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { createCoverNote, OutgoingLetterError } from '@/lib/letters/outgoing';
import { setItemCheck, SubmissionError } from '@/lib/submissions/service';

const field = (f: FormData, name: string) => String(f.get(name) ?? '');
const page = (id: string, query = '', hash = '') =>
  `/deadlines/${encodeURIComponent(id)}/pack${query ? `?${query}` : ''}${hash}`;

/** Ticks, updates or unticks one required item for this deadline (PIC work, like evidence). */
export async function setItemCheckAction(formData: FormData) {
  const session = await requirePermission('obligation.submit');
  const id = field(formData, 'occurrenceId');
  let query = 'saved=1';
  try {
    await setItemCheck(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id, role: session.role },
      id,
      field(formData, 'itemId'),
      {
        checked: field(formData, 'checked') === '1',
        evidenceId: field(formData, 'evidenceId') || null,
        note: field(formData, 'note') || null,
      },
    );
  } catch (error) {
    if (!(error instanceof SubmissionError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(page(id));
  redirect(page(id, query, '#items'));
}

/** Starts a cover note for this deadline, then opens it. */
export async function createCoverNoteAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const id = field(formData, 'occurrenceId');
  let target: string;
  try {
    const row = await createCoverNote(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      id,
      field(formData, 'language'),
    );
    revalidatePath(page(id));
    target = `/letters/${row.id}`;
  } catch (error) {
    if (!(error instanceof OutgoingLetterError)) throw error;
    target = page(id, `letterProblem=${error.problem}`, '#cover');
  }
  redirect(target);
}
