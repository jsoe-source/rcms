'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { type RenewalFormState, saveRenewalAction } from '../actions';
import { RenewalFields, type RenewalOptions, type RenewalValues } from '../renewal-fields';

/** The renewal form on a document page; keeps what was typed after an error. */
export function RenewalForm({
  documentId,
  kind,
  options,
  initial,
}: {
  documentId: string;
  kind: string;
  options: RenewalOptions;
  initial: Partial<RenewalValues>;
}) {
  const t = useTranslations('documents.renewal');
  const [state, setState] = useState<RenewalFormState>({ problems: [] });
  const [pending, startTransition] = useTransition();
  return (
    <form
      className="mt-4 rounded-lg border border-slate-200 bg-white p-5"
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(async () => setState(await saveRenewalAction(state, formData)));
      }}
    >
      <input type="hidden" name="documentId" value={documentId} />
      <fieldset disabled={pending} className="contents">
        <RenewalFields kind={kind} options={options} initial={initial} problems={state.problems} />
        <div className="mt-4 flex items-center gap-3">
          <button
            type="submit"
            className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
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
