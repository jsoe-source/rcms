import { APP_TIME_ZONE } from '@rcms/core';
import { PageHeading } from '@rcms/ui';

export default function HomePage() {
  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <PageHeading>RCMS</PageHeading>
      <p className="mt-4 text-slate-600">
        Regulatory Compliance Management System. Scaffold only: modules arrive in later tasks (see
        docs/plan.md).
      </p>
      <p className="mt-2 text-sm text-slate-500">Deadline time zone: {APP_TIME_ZONE}</p>
    </main>
  );
}
