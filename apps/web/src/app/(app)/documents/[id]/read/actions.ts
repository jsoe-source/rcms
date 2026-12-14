'use server';

import { AiUnavailableError } from '@rcms/ai';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import {
  addSplitClauses,
  ClauseSplitError,
  decideAiClauses,
  proposeClausesWithAi,
  readDocumentText,
} from '@/lib/documents/clause-split';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';

const field = (f: FormData, name: string) => String(f.get(name) ?? '');
const readPage = (id: string, query = '') =>
  `/documents/${encodeURIComponent(id)}/read${query ? `?${query}` : ''}`;

/** Extracts the file's text (no AI). */
export async function readTextAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const id = field(formData, 'documentId');
  let problem: string | null = null;
  try {
    await readDocumentText(
      getDb(),
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      id,
    );
  } catch (error) {
    if (!(error instanceof ClauseSplitError)) throw error;
    problem = error.problem;
  }
  revalidatePath(readPage(id));
  redirect(readPage(id, problem ? `problem=${problem}` : ''));
}

/** Adds the rule-based clauses a person ticked. */
export async function addSplitClausesAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const id = field(formData, 'documentId');
  let added = 0;
  let problem: string | null = null;
  try {
    added = await addSplitClauses(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      {
        documentId: id,
        fingerprint: field(formData, 'fingerprint'),
        picks: formData.getAll('pick').map(Number),
      },
    );
  } catch (error) {
    if (!(error instanceof ClauseSplitError)) throw error;
    problem = error.problem;
  }
  revalidatePath(`/documents/${id}`);
  redirect(readPage(id, problem ? `problem=${problem}` : `added=${added}`));
}

/** Asks AI where clauses start; the answer is stored as pending suggestions. */
export async function proposeWithAiAction(formData: FormData) {
  const session = await requirePermission('ai.review');
  const id = field(formData, 'documentId');
  let query: string;
  try {
    const outcome = await proposeClausesWithAi(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      id,
    );
    query =
      outcome.status === 'ok'
        ? `ai=ok&proposed=${outcome.proposed}&missing=${outcome.missing}`
        : `ai=${outcome.status}`;
  } catch (error) {
    if (error instanceof AiUnavailableError) query = `ai=${error.reason}`;
    else if (error instanceof ClauseSplitError) query = `problem=${error.problem}`;
    else throw error;
  }
  revalidatePath(readPage(id));
  redirect(readPage(id, query));
}

/** Accepts ticked AI proposals as clauses and rejects the rest shown. */
export async function decideAiClausesAction(formData: FormData) {
  const session = await requirePermission('ai.review');
  const id = field(formData, 'documentId');
  let query: string;
  try {
    const r = await decideAiClauses(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      {
        documentId: id,
        shown: formData.getAll('shown').map(String),
        accept: formData.getAll('accept').map(String),
      },
    );
    query = `decided=1&accepted=${r.accepted}&rejected=${r.rejected}`;
  } catch (error) {
    if (!(error instanceof ClauseSplitError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(`/documents/${id}`);
  redirect(readPage(id, query));
}
