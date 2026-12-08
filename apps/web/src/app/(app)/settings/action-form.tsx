'use client';

import { useTranslations } from 'next-intl';
import { useRef, useState, useTransition } from 'react';
import type { CompanyFormState } from './company-actions';

type Action = (state: CompanyFormState, formData: FormData) => Promise<CompanyFormState>;

/**
 * A small form bound to one company action, showing its problems inline.
 * It submits without React's automatic form reset, so what the user typed
 * stays after an error. `resetOnDone` clears the fields after success (used by
 * the "add" forms).
 */
export function ActionForm({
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
  const t = useTranslations('company.problems');
  const [state, setState] = useState<CompanyFormState>({ problems: [] });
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
          setState(next);
          if (resetOnDone && next.done) ref.current?.reset();
        });
      }}
    >
      <fieldset disabled={pending} className="contents">
        {children}
      </fieldset>
      {state.problems.length ? (
        <p role="alert" className="mt-1 basis-full text-xs text-red-800">
          {state.problems.map((p) => t(p)).join(' ')}
        </p>
      ) : null}
    </form>
  );
}
