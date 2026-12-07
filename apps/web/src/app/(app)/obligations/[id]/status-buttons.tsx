'use client';

import type { ObligationStatus } from '@rcms/core';
import { useTranslations } from 'next-intl';
import { useActionState } from 'react';
import { changeStatusAction } from '../actions';

/** Activate / Retire, with any blocking problems shown inline. */
export function StatusButtons({ id, status }: { id: string; status: ObligationStatus }) {
  const t = useTranslations('obligations');
  const [state, action, pending] = useActionState(changeStatusAction, { problems: [] });
  return (
    <div className="space-y-3">
      {state.problems.length ? (
        <ul role="alert" className="list-disc rounded-md bg-red-50 p-3 pl-8 text-sm text-red-900">
          {state.problems.map((p) => (
            <li key={p}>{t(`problems.${p}`)}</li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-6">
        {status === 'draft' ? (
          <form action={action}>
            <input type="hidden" name="id" value={id} />
            <input type="hidden" name="to" value="active" />
            <button
              type="submit"
              disabled={pending}
              className="rounded-md bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
            >
              {t('detail.activate')}
            </button>
            <p className="mt-1 text-xs text-slate-500">{t('detail.activateHint')}</p>
          </form>
        ) : null}
        <form action={action}>
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="to" value="retired" />
          <button
            type="submit"
            disabled={pending}
            className="rounded-md border border-red-300 bg-white px-4 py-2 text-sm text-red-700 hover:bg-red-50 disabled:opacity-60"
          >
            {t('detail.retire')}
          </button>
          <p className="mt-1 text-xs text-slate-500">{t('detail.retireHint')}</p>
        </form>
      </div>
    </div>
  );
}
