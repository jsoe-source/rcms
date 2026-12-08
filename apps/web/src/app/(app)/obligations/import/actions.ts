'use server';

import { IMPORT_MAX_BYTES } from '@rcms/core';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import {
  ImportError,
  importObligations,
  type ImportPreview,
  previewImport,
} from '@/lib/obligations/import';

// Characters, not bytes: the service checks the byte limit and reports it properly.
const input = z.object({ text: z.string().max(IMPORT_MAX_BYTES + 1), activate: z.boolean() });

export async function previewImportAction(raw: {
  text: string;
  activate: boolean;
}): Promise<ImportPreview> {
  const session = await requirePermission('obligation.write');
  const parsed = input.safeParse(raw);
  // Over the limit: let the service report it as a file problem.
  const { text, activate } = parsed.success
    ? parsed.data
    : { text: 'x'.repeat(IMPORT_MAX_BYTES + 1), activate: false };
  return previewImport(getDb(), session.tenantId, text, { activate });
}

export type ImportResult =
  | {
      ok: true;
      created: number;
      activated: number;
      skipped: number;
      firstNumber: number | null;
      lastNumber: number | null;
    }
  | { ok: false; preview: ImportPreview };

export async function runImportAction(raw: {
  text: string;
  activate: boolean;
}): Promise<ImportResult> {
  const session = await requirePermission('obligation.write');
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, preview: await previewImportAction(raw) };
  try {
    const result = await importObligations(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      parsed.data.text,
      { activate: parsed.data.activate },
    );
    revalidatePath('/obligations');
    revalidatePath('/');
    return { ok: true, ...result };
  } catch (error) {
    if (error instanceof ImportError) return { ok: false, preview: error.preview };
    throw error;
  }
}
