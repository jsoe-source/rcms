'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/authorize';
import {
  AiSettingsError,
  setAiSettings,
  testAiConnection,
  type ConnectionTestResult,
} from '@/lib/ai/settings';
import { getDb } from '@/lib/db';
import type { CompanyFormState } from '../company-actions';

/** Saves the company's AI settings (S7.1). Admin only. */
export async function saveAiSettingsAction(
  _: CompanyFormState,
  f: FormData,
): Promise<CompanyFormState> {
  const session = await requirePermission('tenant.manage');
  try {
    await setAiSettings(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      {
        enabled: f.get('enabled') === 'on',
        provider: String(f.get('provider') ?? ''),
        model: String(f.get('model') ?? ''),
        capUsd: String(f.get('capUsd') ?? ''),
        features: f.getAll('features').map(String),
      },
    );
  } catch (error) {
    if (error instanceof AiSettingsError) return { problems: ['invalid'] };
    throw error;
  }
  revalidatePath('/settings/ai');
  return { problems: [], done: true };
}

/** Sends a fixed test prompt with no company data and reports the result. */
export async function testAiConnectionAction(): Promise<ConnectionTestResult> {
  const session = await requirePermission('tenant.manage');
  const result = await testAiConnection(getDb(), {
    tenantId: session.tenantId,
    userId: session.user.id,
  });
  revalidatePath('/settings/ai');
  return result;
}
