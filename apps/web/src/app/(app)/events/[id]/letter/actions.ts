'use server';

import { AiUnavailableError } from '@rcms/ai';
import { can } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import {
  applyLetterSummary,
  LetterError,
  readLetterWithAi,
  rejectLetterSummary,
} from '@/lib/events/letter-reader';
import { EventError } from '@/lib/events/service';
import { ObligationError } from '@/lib/obligations/service';

const field = (f: FormData, name: string) => String(f.get(name) ?? '');
const page = (id: string, query = '') =>
  `/events/${encodeURIComponent(id)}/letter${query ? `?${query}` : ''}`;

/** Reading and applying need both AI review and the right to change events. */
async function reviewer() {
  const session = await requirePermission('ai.review');
  if (!can(session.role, 'obligation.write')) await requirePermission('obligation.write');
  return { tenantId: session.tenantId, userId: session.user.id };
}

/** Asks AI to read the chosen file; the draft waits for review. */
export async function readLetterAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'eventId');
  let query: string;
  try {
    const r = await readLetterWithAi(
      getDb(),
      createSupabaseStorage(),
      actor,
      id,
      field(formData, 'fileId'),
    );
    query = `outcome=${r.status}`;
  } catch (error) {
    if (error instanceof AiUnavailableError) query = `outcome=${error.reason}`;
    else if (error instanceof LetterError) query = `problem=${error.problem}`;
    else throw error;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}

/** Applies the reviewed draft to the event. */
export async function applyLetterAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'eventId');
  const t = await getTranslations('events.response');
  let query: string;
  try {
    await applyLetterSummary(
      getDb(),
      actor,
      {
        suggestionId: field(formData, 'suggestionId'),
        description: field(formData, 'description'),
        referenceNo: field(formData, 'referenceNo'),
        respondByOn: field(formData, 'respondByOn'),
        responseRisk: field(formData, 'responseRisk'),
      },
      {
        title: (code, title) => t('obligationTitle', { code, title }),
        evidence: t('evidence'),
      },
    );
    for (const p of [`/events/${id}`, '/events', '/obligations', '/deadlines']) revalidatePath(p);
    query = 'applied=1';
  } catch (error) {
    if (error instanceof LetterError) query = `problem=${error.problem}`;
    else if (error instanceof EventError) query = `eventProblem=${error.problem}`;
    else if (error instanceof ObligationError) query = 'eventProblem=obligation';
    else throw error;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}

/** Discards a draft, with an optional reason. */
export async function rejectLetterAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'eventId');
  let query = 'discarded=1';
  try {
    await rejectLetterSummary(
      getDb(),
      actor,
      field(formData, 'suggestionId'),
      field(formData, 'reason'),
    );
  } catch (error) {
    if (!(error instanceof LetterError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}
