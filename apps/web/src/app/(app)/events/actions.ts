'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  archiveEvent,
  createEvent,
  EventError,
  setEventStatus,
  updateEvent,
} from '@/lib/events/service';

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
});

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
    throw error;
  }
  for (const p of paths) revalidatePath(p);
  return { problems: [], done: true };
}

export async function createEventAction(_: EventFormState, f: FormData) {
  let id = '';
  const state = await run(['/events'], async (a) => {
    id = (await createEvent(getDb(), a, eventFields(f))).id;
  });
  if (state.problems.length) return state;
  redirect(`/events/${id}`);
}

export async function updateEventAction(_: EventFormState, f: FormData) {
  const id = str(f, 'id');
  return run(['/events', `/events/${id}`], (a) => updateEvent(getDb(), a, id, eventFields(f)));
}

export async function setEventStatusAction(_: EventFormState, f: FormData) {
  const id = str(f, 'id');
  return run(['/events', `/events/${id}`], (a) =>
    setEventStatus(getDb(), a, id, { status: str(f, 'status'), closedOn: str(f, 'closedOn') }),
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
