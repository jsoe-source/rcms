'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState, useTransition } from 'react';
import type { PeopleFormState } from './actions';

type Action = (state: PeopleFormState, formData: FormData) => Promise<PeopleFormState>;

/** A form bound to one people action, showing its problems inline (S4.2). */
export function PeopleForm({
  action,
  children,
  className,
  resetOnDone = false,
}: {
  action: Action;
  children: React.ReactNode;
  className?: string;
  resetOnDone?: boolean;
}) {
  const t = useTranslations('people.problems');
  const [state, setState] = useState<PeopleFormState>({ problems: [] });
  const [pending, startTransition] = useTransition();
  const ref = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={ref}
      className={className}
      aria-busy={pending}
      onSubmit={(event) => {
        event.preventDefault();
        const formData = new FormData(event.currentTarget);
        startTransition(async () => {
          const next = await action(state, formData);
          setState(next ?? { problems: [] });
          if (resetOnDone && !next?.problems.length) ref.current?.reset();
        });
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
    </form>
  );
}
