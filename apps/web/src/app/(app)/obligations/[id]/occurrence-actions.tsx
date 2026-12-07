'use client';

import { OCCURRENCE_ACTIONS, type OccurrenceAction } from '@rcms/core';
import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { occurrenceAction } from '../actions';

/** The buttons a user may press for one deadline, with a reason box when one is needed. */
export function OccurrenceActions({
  id,
  obligationId,
  actions,
}: {
  id: string;
  obligationId: string;
  actions: OccurrenceAction[];
}) {
  const t = useTranslations('obligations.occurrences');
  const [state, formAction, pending] = useActionState(occurrenceAction, { problems: [] });
  const needsNote = actions.some((a) => OCCURRENCE_ACTIONS[a].noteRequired);
  return (
    <form action={formAction} className="space-y-1">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="obligationId" value={obligationId} />
      {needsNote ? (
        <input
          name="note"
          maxLength={2000}
          placeholder={t('notePlaceholder')}
          aria-label={t('note')}
          className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
        />
      ) : null}
      <div className="flex flex-wrap gap-2">
        {actions.map((a) => (
          <button
            key={a}
            type="submit"
            name="action"
            value={a}
            disabled={pending}
            className={
              a === 'approve' || a === 'submit'
                ? 'rounded-md bg-emerald-700 px-3 py-1 text-xs font-medium text-white disabled:opacity-60'
                : 'rounded-md border border-slate-300 bg-white px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-60'
            }
          >
            {t(`actions.${a}`)}
          </button>
        ))}
      </div>
      {state.problems.length ? (
        <p role="alert" className="text-xs text-red-800">
          {state.problems.map((p) => t(`problems.${p}`)).join(' ')}
        </p>
      ) : null}
    </form>
  );
}
