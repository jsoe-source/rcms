'use client';

import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import type { EventFormState } from './actions';

type Action = (state: EventFormState, formData: FormData) => Promise<EventFormState>;

/** A form bound to one event action, showing its problems inline (S5.1). */
export function EventForm({
  action,
  children,
  className,
  doneText,
}: {
  action: Action;
  children: React.ReactNode;
  className?: string;
  doneText?: string;
}) {
  const t = useTranslations('events.problems');
  const [state, setState] = useState<EventFormState>({ problems: [] });
  const [pending, startTransition] = useTransition();
  return (
    <form
      className={className}
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(async () => setState((await action(state, formData)) ?? { problems: [] }));
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {state.problems.length ? (
        <p role="alert" className="mt-2 w-full text-sm text-red-800">
          {state.problems
            .map((p) => (t.has(p as 'invalid') ? t(p as 'invalid') : t('invalid')))
            .join(' ')}
        </p>
      ) : null}
      {state.done && doneText ? (
        <p role="status" className="mt-2 w-full text-sm text-emerald-800">
          {doneText}
        </p>
      ) : null}
    </form>
  );
}
