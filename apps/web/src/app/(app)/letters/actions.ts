'use server';

import { AiUnavailableError } from '@rcms/ai';
import { can } from '@rcms/core';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import {
  archiveLetter,
  createResponseLetter,
  discardAiBody,
  draftBodyWithAi,
  finalizeLetter,
  insertAiBody,
  OutgoingLetterError,
  updateLetter,
} from '@/lib/letters/outgoing';

const field = (f: FormData, name: string) => String(f.get(name) ?? '');
const page = (id: string, query = '') =>
  `/letters/${encodeURIComponent(id)}${query ? `?${query}` : ''}`;

async function writer() {
  const session = await requirePermission('obligation.write');
  return { tenantId: session.tenantId, userId: session.user.id };
}

/** AI drafting needs both AI review and the right to change events. */
async function reviewer() {
  const session = await requirePermission('ai.review');
  if (!can(session.role, 'obligation.write')) await requirePermission('obligation.write');
  return { tenantId: session.tenantId, userId: session.user.id };
}

/** Starts a response letter for an event, then opens it. */
export async function createLetterAction(formData: FormData) {
  const actor = await writer();
  const eventId = field(formData, 'eventId');
  let target: string;
  try {
    const row = await createResponseLetter(getDb(), actor, eventId, field(formData, 'language'));
    revalidatePath(`/events/${eventId}`);
    target = page(row.id);
  } catch (error) {
    if (!(error instanceof OutgoingLetterError)) throw error;
    target = `/events/${encodeURIComponent(eventId)}?letterProblem=${error.problem}#letters`;
  }
  redirect(target);
}

/** Saves the person's edits to a draft letter. */
export async function saveLetterAction(formData: FormData) {
  const actor = await writer();
  const id = field(formData, 'letterId');
  let query = 'saved=1';
  try {
    await updateLetter(getDb(), actor, id, {
      subject: field(formData, 'subject'),
      addressee: field(formData, 'addressee'),
      attachment: field(formData, 'attachment'),
      body: field(formData, 'body'),
      cc: field(formData, 'cc'),
      signatoryName: field(formData, 'signatoryName'),
      signatoryTitle: field(formData, 'signatoryTitle'),
    });
  } catch (error) {
    if (!(error instanceof OutgoingLetterError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}

/** Asks AI to draft the body; the draft waits for the person. */
export async function draftBodyAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'letterId');
  let query: string;
  try {
    const r = await draftBodyWithAi(getDb(), createSupabaseStorage(), actor, id, {
      fileId: field(formData, 'fileId') || null,
      points: field(formData, 'points'),
    });
    query = `outcome=${r.status}`;
  } catch (error) {
    if (error instanceof AiUnavailableError) query = `outcome=${error.reason}`;
    else if (error instanceof OutgoingLetterError) query = `problem=${error.problem}`;
    else throw error;
  }
  revalidatePath(page(id));
  redirect(page(id, `${query}#ai`));
}

/** Puts the AI body draft into the letter for the person to edit. */
export async function insertBodyAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'letterId');
  let query = 'inserted=1';
  try {
    await insertAiBody(getDb(), actor, id, field(formData, 'suggestionId'));
  } catch (error) {
    if (!(error instanceof OutgoingLetterError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}

export async function discardBodyAction(formData: FormData) {
  const actor = await reviewer();
  const id = field(formData, 'letterId');
  let query = 'discarded=1';
  try {
    await discardAiBody(
      getDb(),
      actor,
      id,
      field(formData, 'suggestionId'),
      field(formData, 'note') || null,
    );
  } catch (error) {
    if (!(error instanceof OutgoingLetterError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}

/** Numbers and locks the letter. */
export async function finalizeLetterAction(formData: FormData) {
  const actor = await writer();
  const id = field(formData, 'letterId');
  let query = 'finalized=1';
  try {
    const row = await finalizeLetter(getDb(), actor, id);
    revalidatePath(`/events/${row.regulatoryEventId}`);
  } catch (error) {
    if (!(error instanceof OutgoingLetterError)) throw error;
    query = `problem=${error.problem}`;
  }
  revalidatePath(page(id));
  redirect(page(id, query));
}

/** Archives a draft that will not be sent, and goes back to the event. */
export async function archiveLetterAction(formData: FormData) {
  const actor = await writer();
  const id = field(formData, 'letterId');
  let target: string;
  try {
    const eventId = await archiveLetter(getDb(), actor, id);
    revalidatePath(`/events/${eventId}`);
    target = `/events/${eventId}#letters`;
  } catch (error) {
    if (!(error instanceof OutgoingLetterError)) throw error;
    target = page(id, `problem=${error.problem}`);
  }
  redirect(target);
}
