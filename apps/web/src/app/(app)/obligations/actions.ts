'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import { isOccurrenceAction, OCCURRENCE_ACTIONS } from '@rcms/core';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  changeObligationStatus,
  createObligation,
  ObligationError,
  type ObligationInput,
  type ObligationProblem,
  updateObligation,
} from '@/lib/obligations/service';
import {
  OccurrenceError,
  type OccurrenceProblem,
  transitionOccurrence,
} from '@/lib/occurrences/service';

export type FormProblem = ObligationProblem | 'invalid' | 'conflict' | 'reminder_days';
export interface FormState {
  problems: FormProblem[];
  /** What the user submitted, so the form can show it again after an error. */
  values?: Record<string, string>;
  /** Increases with each rejected submit, so the form re-renders with `values`. */
  attempt?: number;
}

const FIELDS = [
  'title',
  'description',
  'legalEntityId',
  'sourceDocumentId',
  'sourceClauseId',
  'sourceAttachmentId',
  'departmentId',
  'picUserId',
  'backupPicUserId',
  'frequency',
  'firstDueOn',
  'businessDayRule',
  'riskRating',
  'evidenceRequired',
  'reminderMode',
  'reminderDays',
] as const;

const fromForm = (formData: FormData) =>
  Object.fromEntries(
    FIELDS.map((f) => [f, String(formData.get(f) ?? '')]),
  ) as unknown as ObligationInput;

function toProblems(error: unknown): FormProblem[] {
  if (error instanceof ObligationError) return error.problems;
  if (error instanceof ZodError) {
    return error.issues.some((i) => i.path[0] === 'reminderDays') ? ['reminder_days'] : ['invalid'];
  }
  // Same-tenant foreign keys reject another company's department, document or clause.
  const cause = (error as { cause?: { code?: string } }).cause;
  if (cause?.code === '23503') return ['conflict'];
  throw error;
}

const rejected = (prev: FormState, formData: FormData, error: unknown): FormState => ({
  problems: toProblems(error),
  values: Object.fromEntries(FIELDS.map((f) => [f, String(formData.get(f) ?? '')])),
  attempt: (prev.attempt ?? 0) + 1,
});

export async function createObligationAction(
  prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requirePermission('obligation.write');
  let id: string;
  try {
    id = (
      await createObligation(
        getDb(),
        { tenantId: session.tenantId, userId: session.user.id },
        fromForm(formData),
      )
    ).id;
  } catch (error) {
    return rejected(prev, formData, error);
  }
  revalidatePath('/obligations');
  redirect(`/obligations/${id}`);
}

export async function updateObligationAction(
  prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requirePermission('obligation.write');
  const id = String(formData.get('id') ?? '');
  try {
    await updateObligation(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      id,
      fromForm(formData),
    );
  } catch (error) {
    return rejected(prev, formData, error);
  }
  revalidatePath('/obligations');
  redirect(`/obligations/${id}`);
}

export async function changeStatusAction(_: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePermission('obligation.write');
  const id = String(formData.get('id') ?? '');
  const to = formData.get('to') === 'active' ? 'active' : 'retired';
  try {
    await changeObligationStatus(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      id,
      to,
    );
  } catch (error) {
    return { problems: toProblems(error) };
  }
  revalidatePath('/obligations');
  revalidatePath(`/obligations/${id}`);
  return { problems: [] };
}

export type OccurrenceFormProblem = OccurrenceProblem | 'invalid';
export interface OccurrenceFormState {
  problems: OccurrenceFormProblem[];
}

export async function occurrenceAction(
  _: OccurrenceFormState,
  formData: FormData,
): Promise<OccurrenceFormState> {
  const action = formData.get('action');
  if (!isOccurrenceAction(action)) return { problems: ['invalid'] };
  const session = await requirePermission(OCCURRENCE_ACTIONS[action].permission);
  const obligationId = String(formData.get('obligationId') ?? '');
  try {
    await transitionOccurrence(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id, role: session.role },
      String(formData.get('id') ?? ''),
      action,
      String(formData.get('note') ?? ''),
    );
  } catch (error) {
    if (error instanceof OccurrenceError) return { problems: error.problems };
    throw error;
  }
  revalidatePath(`/obligations/${obligationId}`);
  return { problems: [] };
}
