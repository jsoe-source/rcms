'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { markAllNotificationsRead } from '@/lib/reminders/service';

/** Marks the signed-in person's notifications as read. */
export async function markAllReadAction() {
  const session = await requirePermission('obligation.read');
  await markAllNotificationsRead(getDb(), {
    tenantId: session.tenantId,
    userId: session.user.id,
  });
  revalidatePath('/', 'layout');
}
