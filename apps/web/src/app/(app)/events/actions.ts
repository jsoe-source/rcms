'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  archiveEvent,
  createEvent,
  EventError,
  setEventStatus,
  updateEvent,
} from '@/lib/events/service';
import type { EventResponseText } from '@/lib/events/response';
import { ObligationError } from '@/lib/obligations/service';

export interface EventFormState {
  problems: string[];
  done?: boolean;
}

const str = (f: FormData, k: string) => String(f.get(k) ?? '');

const eventFields = (f: FormData) => ({
  kind: str(f, 'kind'),
  issuerId: str(f, 'issuerId'),
  title: str(f, 'title'),
  referenceNo: str(f, 'referenceNo'),
  occurredOn: str(f, 'occurredOn'),
  legalEntityId: str(f, 'legalEntityId'),
  internalPicUserId: str(f, 'internalPicUserId'),
  regulatorContact: str(f, 'regulatorContact'),
  description: str(f, 'description'),
  parentId: str(f, 'parentId'),
  respondByOn: str(f, 'respondByOn'),
  responseRisk: str(f, 'responseRisk'),
});

/** Words for a new response obligation, in the saver's language (S5.2). */
async function responseText(): Promise<EventResponseText> {
  const t = await getTranslations('events.response');
  return {
    title: (code, title) => t('obligationTitle', { code, title }),
    evidence: t('evidence'),
  };
}

/** Runs one change with write rights; known problems come back to the form. */
async function run(
  paths: string[],
  fn: (actor: { tenantId: string; userId: string }) => Promise<unknown>,
): Promise<EventFormState> {
  const session = await requirePermission('obligation.write');
  try {
    await fn({ tenantId: session.tenantId, userId: session.user.id });
  } catch (error) {
    if (error instanceof EventError) return { problems: [error.problem] };
    if (error instanceof ObligationError) return { problems: ['obligation'] };
    throw error;
  }
  for (const p of paths) revalidatePath(p);
  return { problems: [], done: true };
}

/**
 * Logs an event and returns its id instead of redirecting, so the browser can
 * upload the files chosen on the same form before opening the event (S5.3).
 */
export async function createEventForFilesAction(
  f: FormData,
): Promise<EventFormState & { id?: string }> {
  let id = '';
  const state = await run(['/events'], async (a) => {
    id = (await createEvent(getDb(), a, eventFields(f), await responseText())).id;
  });
  return state.problems.length ? state : { ...state, id };
}

export async function updateEventAction(_: EventFormState, f: FormData) {
  const id = str(f, 'id');
  const text = await responseText();
  return run(['/events', `/events/${id}`, '/obligations', '/deadlines'], (a) =>
    updateEvent(getDb(), a, id, eventFields(f), text),
  );
}

export async function setEventStatusAction(_: EventFormState, f: FormData) {
  const id = str(f, 'id');
  const text = await responseText();
  return run(['/events', `/events/${id}`, '/obligations', '/deadlines'], (a) =>
    setEventStatus(
      getDb(),
      a,
      id,
      { status: str(f, 'status'), closedOn: str(f, 'closedOn') },
      text,
    ),
  );
}

export async function archiveEventAction(f: FormData) {
  const session = await requirePermission('obligation.write');
  await archiveEvent(
    getDb(),
    { tenantId: session.tenantId, userId: session.user.id },
    str(f, 'id'),
  );
  revalidatePath('/events');
  redirect('/events');
}
