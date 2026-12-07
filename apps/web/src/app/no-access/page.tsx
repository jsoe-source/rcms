import { getMessages, PageHeading } from '@rcms/ui';

export default function NoAccessPage() {
  const m = getMessages();
  return (
    <main className="mx-auto max-w-md px-6 py-16">
      <PageHeading>{m.noAccess.title}</PageHeading>
      <p className="mt-3 text-slate-600">{m.noAccess.body}</p>
      <form action="/auth/sign-out" method="post" className="mt-6">
        <button type="submit" className="rounded-md border border-slate-300 px-4 py-2">
          {m.home.signOut}
        </button>
      </form>
    </main>
  );
}
