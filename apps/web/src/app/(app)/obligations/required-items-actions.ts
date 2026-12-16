'use server';

import { AiUnavailableError } from '@rcms/ai';
import { can } from '@rcms/core';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  acceptRequiredItems,
  addRequiredItem,
  archiveRequiredItem,
  rejectRequiredItems,
  SubmissionError,
  suggestRequiredItems,
} from '@/lib/submissions/service';

const field = (f: FormData, name: string) => String(f.get(name) ?? '');
const page = (id: string, query = '') =>
  `/obligations/${encodeURIComponent(id)}${query ? `?${query}` : ''}#required-items`;

async function writer() {
  const session = await requirePermission('obligation.write');
  return { tenantId: session.tenantId, userId: session.user.id };
}

/** AI suggestions need both AI review and the right to change obligations. */
async function reviewer() {
  const session = await requirePermission('ai.review');
  if (!can(session.role, 'obligation.write')) await requirePermission('obligation.write');
  return { tenantId: session.tenantId, userId: session.user.id };
}

async function run(obligationId: string, fn: () => Promise<string | void>) {
  let query = '';
  try {
    query = (await fn()) ?? '';
  } catch (error) {
    if (error instanceof SubmissionError) query = `itemProblem=${error.problem}`;
    else if (error instanceof AiUnavailableError) query = `itemOutcome=${error.reason}`;
    else throw error;
  }
  revalidatePath(`/obligations/${obligationId}`);
  redirect(page(obligationId, query));
}

/** Adds one required item typed by a person. */
export async function addRequiredItemAction(formData: FormData) {
  const actor = await writer();
  const id = field(formData, 'obligationId');
  await run(id, async () => {
    await addRequiredItem(getDb(), actor, id, field(formData, 'label'));
  });
}

/** Removes a required item from the checklist (archived, history kept). */
export async function archiveRequiredItemAction(formData: FormData) {
  const actor = await writer();
  const id = field(formData, 'obligationId');
  await run(id, async () => {
    await archiveRequiredItem(getDb(), actor, field(formData, 'itemId'));
  });
}

/** Asks AI to suggest required items from the source clause. */
export async function suggestRequiredItemsAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'obligationId');
  await run(id, async () => {
    const r = await suggestRequiredItems(getDb(), actor, id);
    return `itemOutcome=${r.status}`;
  });
}

/** Adds the suggested items the person ticked, with their wording. */
export async function acceptRequiredItemsAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'obligationId');
  const picked = formData
    .getAll('pick')
    .map((v) => Number(v))
    .map((index) => ({ index, label: field(formData, `label-${index}`) }));
  await run(id, async () => {
    await acceptRequiredItems(getDb(), actor, field(formData, 'suggestionId'), picked);
    return 'itemOutcome=accepted';
  });
}

/** Discards an AI suggestion; nothing is added. */
export async function rejectRequiredItemsAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'obligationId');
  await run(id, async () => {
    await rejectRequiredItems(getDb(), actor, field(formData, 'suggestionId'));
    return 'itemOutcome=rejected';
  });
}
