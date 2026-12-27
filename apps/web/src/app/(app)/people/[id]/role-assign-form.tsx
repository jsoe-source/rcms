'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState, useTransition } from 'react';
import { assignRoleAction, type PeopleFormState } from '../actions';

const input = 'mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm';

/**
 * Assigns a licensed role (S4.3). When the person lacks a required valid
 * license the server answers with a warning; assigning anyway needs an
 * explicit tick and a reason, which are stored and audited.
 */
export function RoleAssignForm({
  personId,
  roles,
  today,
}: {
  personId: string;
  roles: { id: string; name: string }[];
  today: string;
}) {
  const t = useTranslations('people.roles');
  const tProblems = useTranslations('people.problems');
  const [state, setState] = useState<PeopleFormState>({ problems: [] });
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  const warned = state.problems[0] === 'unlicensed' || state.problems[0] === 'reason';
  const other = state.problems.filter((p) => p !== 'unlicensed');
  return (
    <form
      ref={ref}
      aria-busy={pending}
      className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(async () => {
          const next = await assignRoleAction(state, formData);
          setState(next);
          if (next.done) ref.current?.reset();
        });
      }}
    >
      <input type="hidden" name="personId" value={personId} />
      <fieldset disabled={pending} className="contents">
        <label className="block text-sm">
          <span className="font-medium">{t('role')}</span>
          <select
            name="roleId"
            required
            defaultValue=""
            className={input}
            onChange={() => setState({ problems: [] })}
          >
            <option value="" disabled>
              {t('chooseRole')}
            </option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium">{t('startsOn')}</span>
          <input name="startsOn" type="date" required defaultValue={today} className={input} />
        </label>
        {warned ? (
          <div
            role="alert"
            className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 sm:col-span-2"
          >
            <p className="font-medium">
              {t('unlicensedWarning', { types: (state.missing ?? []).join(', ') })}
            </p>
            <label className="flex items-start gap-2">
              <input type="checkbox" name="confirmUnlicensed" required className="mt-1" />
              <span>{t('confirm')}</span>
            </label>
            <label className="block">
              <span className="font-medium">{t('reason')}</span>
              <input name="reason" required maxLength={500} className={input} />
            </label>
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <button
            type="submit"
            className="rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
          >
            {warned ? t('assignAnyway') : t('assign')}
          </button>
        </div>
      </fieldset>
      {other.length && !warned ? (
        <p role="alert" className="text-sm text-red-800 sm:col-span-2">
          {tProblems.has(`${other[0]}` as 'invalid')
            ? tProblems(other[0] as 'invalid')
            : tProblems('failed')}
        </p>
      ) : null}
      {state.done ? (
        <p role="status" className="text-sm text-emerald-800 sm:col-span-2">
          {t('assigned')}
        </p>
      ) : null}
    </form>
  );
}
