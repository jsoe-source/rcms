'use client';

import { COLLECTIVE_LEAVE_POLICIES, type CollectiveLeavePolicy } from '@rcms/core';
import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { saveCollectiveLeaveAction } from './actions';

export function CollectiveLeaveForm({ current }: { current: CollectiveLeavePolicy | null }) {
  const t = useTranslations('settings');
  const [state, action, pending] = useActionState(saveCollectiveLeaveAction, { status: 'idle' });
  return (
    <form action={action} className="mt-4 space-y-3">
      {current === null ? (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{t('notSet')}</p>
      ) : null}
      <fieldset className="space-y-2">
        {COLLECTIVE_LEAVE_POLICIES.map((p) => (
          <label key={p} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="collectiveLeavePolicy"
              value={p}
              defaultChecked={current === p}
              required
              className="mt-1"
            />
            <span>{t(p)}</span>
          </label>
        ))}
      </fieldset>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
      >
        {t('save')}
      </button>
      {state.status === 'saved' ? (
        <p role="status" className="text-sm text-emerald-800">
          {t('saved', { count: state.rescheduled ?? 0 })}
        </p>
      ) : null}
      {state.status === 'invalid' ? (
        <p role="alert" className="text-sm text-red-800">
          {t('invalid')}
        </p>
      ) : null}
    </form>
  );
}
