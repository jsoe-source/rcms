'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useEffect, useRef } from 'react';
import type { CompanyFormState } from './company-actions';

type Action = (state: CompanyFormState, formData: FormData) => Promise<CompanyFormState>;

/**
 * A small form bound to one company action, showing its problems inline.
 * `resetOnDone` clears the fields after success (used by the "add" forms).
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
  const [state, formAction] = useActionState(action, { problems: [] });
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (resetOnDone && state.done) ref.current?.reset();
  }, [resetOnDone, state]);
  return (
    <form ref={ref} action={formAction} className={className}>
      {children}
      {state.problems.length ? (
        <p role="alert" className="mt-1 basis-full text-xs text-red-800">
          {state.problems.map((p) => t(p)).join(' ')}
        </p>
      ) : null}
    </form>
  );
}
