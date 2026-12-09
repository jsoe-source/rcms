import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { getDb } from '@/lib/db';
import { unreadNotificationCount } from '@/lib/reminders/service';
import { getAppSession } from '@/lib/session';

export const dynamic = 'force-dynamic';

/** Every page in this group needs a signed-in member with an active company. */
export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await getAppSession();
  if (session.status === 'signed_out') redirect('/login');
  if (session.status === 'no_access') redirect('/no-access');
  if (session.status === 'needs_tenant') redirect('/select-tenant');

  const unread = await unreadNotificationCount(getDb(), {
    tenantId: session.tenantId,
    userId: session.user.id,
  });
  return (
    <AppShell
      unread={unread}
      tenantName={session.tenantName}
      userName={session.user.fullName}
      role={session.role}
      canSwitchCompany={session.memberships.length > 1}
    >
      {children}
    </AppShell>
  );
}
