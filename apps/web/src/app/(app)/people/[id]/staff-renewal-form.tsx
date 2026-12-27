'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import {
  RenewalFields,
  type RenewalOptions,
  type RenewalValues,
} from '../../documents/renewal-fields';
import { type PeopleFormState, saveStaffRenewalAction } from '../actions';

/** Changes the renewal decision of one staff license; keeps what was typed after an error. */
export function StaffRenewalForm({
  personId,
  licenseId,
  options,
  initial,
  fallback,
}: {
  personId: string;
  licenseId: string;
  options: RenewalOptions;
  initial: Partial<RenewalValues>;
  fallback: { leadDays: number | null; businessDayRule: string | null } | null;
}) {
  const t = useTranslations('documents.renewal');
  const tPeople = useTranslations('people');
  const [state, setState] = useState<PeopleFormState>({ problems: [] });
  const [pending, startTransition] = useTransition();
  return (
    <form
      className="mt-3"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(async () => setState(await saveStaffRenewalAction(state, formData)));
      }}
    >
      <input type="hidden" name="personId" value={personId} />
      <input type="hidden" name="licenseId" value={licenseId} />
      <fieldset disabled={pending} className="contents">
        <RenewalFields
          kind="license"
          options={options}
          initial={initial}
          fallback={fallback}
          problems={state.renewalProblems ?? []}
        />
        {state.problems.length ? (
          <p role="alert" className="mt-2 text-sm text-red-800">
            {tPeople.has(`problems.${state.problems[0] as 'invalid'}`)
              ? tPeople(`problems.${state.problems[0] as 'invalid'}`)
              : tPeople('problems.failed')}
          </p>
        ) : null}
        <div className="mt-4 flex items-center gap-3">
          <button
            type="submit"
            className="rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
          >
            {t('save')}
          </button>
          {state.done ? (
            <span role="status" className="text-sm text-emerald-800">
              {t('saved')}
            </span>
          ) : null}
        </div>
      </fieldset>
    </form>
  );
}
