import { permissionsFor } from '@rcms/core';
import { getMessages, PageHeading } from '@rcms/ui';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAppSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

export default async function HomePage() {
  const session = await getAppSession();
  if (session.status === 'signed_out') redirect('/login');
  if (session.status === 'no_access') redirect('/no-access');
  if (session.status === 'needs_tenant') redirect('/select-tenant');
  const m = getMessages();

  return (
    <main className="mx-auto max-w-3xl px-6 py-16">
      <div className="flex items-start justify-between gap-4">
        <div>
          <PageHeading>{session.tenantName}</PageHeading>
          <p className="mt-2 text-slate-600">
            {m.home.signedInAs} {session.user.fullName} · {m.home.role}: {m.roles[session.role]}
          </p>
        </div>
        <form action="/auth/sign-out" method="post">
          <button type="submit" className="rounded-md border border-slate-300 px-3 py-1.5 text-sm">
            {m.home.signOut}
          </button>
        </form>
      </div>
      {session.memberships.length > 1 ? (
        <Link href="/select-tenant" className="mt-4 inline-block text-sm underline">
          {m.home.switchCompany}
        </Link>
      ) : null}
      <section className="mt-10">
        <h2 className="text-lg font-semibold">{m.home.permissions}</h2>
        <ul className="mt-2 list-disc pl-5 text-sm text-slate-700">
          {permissionsFor(session.role).map((p) => (
            <li key={p}>
              <code>{p}</code>
            </li>
          ))}
        </ul>
        <p className="mt-6 text-sm text-slate-500">{m.home.scaffold}</p>
      </section>
    </main>
  );
}
