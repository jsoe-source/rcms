'use server';

import { AiUnavailableError } from '@rcms/ai';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  proposeObligationsWithAi,
  rejectObligationSuggestion,
  SuggestionError,
} from '@/lib/obligations/ai-suggestions';

const field = (f: FormData, name: string) => String(f.get(name) ?? '');
const page = (id: string, query = '') =>
  `/documents/${encodeURIComponent(id)}/highlight${query ? `?${query}` : ''}`;

/** Asks AI which clauses create obligations; proposals wait for review. */
export async function highlightObligationsAction(formData: FormData) {
  const session = await requirePermission('ai.review');
  const id = field(formData, 'documentId');
  let query: string;
  try {
    const r = await proposeObligationsWithAi(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      id,
    );
    query =
      r.status === 'ok'
        ? `outcome=ok&proposed=${r.proposed}&clauses=${r.clauses}&failed=${r.failedBatches}`
        : r.status === 'none_found'
          ? `outcome=none_found&failed=${r.failedBatches}`
          : `outcome=${r.status}`;
  } catch (error) {
    if (error instanceof AiUnavailableError) query = `outcome=${error.reason}`;
    else if (error instanceof SuggestionError && error.problem === 'no_clauses') {
      query = 'outcome=no_clauses';
    } else if (error instanceof SuggestionError) query = `problem=${error.problem}`;
    else throw error;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}

/** Rejects one proposal, with an optional reason. */
export async function rejectSuggestionAction(formData: FormData) {
  const session = await requirePermission('ai.review');
  const id = field(formData, 'documentId');
  let query = 'rejected=1';
  try {
    await rejectObligationSuggestion(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      field(formData, 'suggestionId'),
      field(formData, 'reason'),
    );
  } catch (error) {
    if (!(error instanceof SuggestionError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}
