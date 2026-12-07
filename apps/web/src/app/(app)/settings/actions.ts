'use server';

import { revalidatePath } from 'next/cache';
import { ZodError } from 'zod';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { setCollectiveLeavePolicy } from '@/lib/occurrences/service';

export interface SettingsState {
  status: 'idle' | 'saved' | 'invalid';
  rescheduled?: number;
}

export async function saveCollectiveLeaveAction(
  _: SettingsState,
  formData: FormData,
): Promise<SettingsState> {
  const session = await requirePermission('tenant.manage');
  try {
    const { rescheduled } = await setCollectiveLeavePolicy(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      formData.get('collectiveLeavePolicy'),
    );
    revalidatePath('/settings');
    revalidatePath('/obligations', 'layout');
    return { status: 'saved', rescheduled };
  } catch (error) {
    if (error instanceof ZodError) return { status: 'invalid' };
    throw error;
  }
}
