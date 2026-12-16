'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { LetterTemplateError, saveLetterTemplate } from '@/lib/letters/templates';
import type { CompanyFormState } from '../company-actions';

/** Saves one legal entity's letter template for one language (S8.1). Admin only. */
export async function saveLetterTemplateAction(
  _: CompanyFormState,
  f: FormData,
): Promise<CompanyFormState> {
  const session = await requirePermission('tenant.manage');
  const s = (k: string) => String(f.get(k) ?? '');
  try {
    await saveLetterTemplate(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      {
        legalEntityId: s('legalEntityId'),
        language: s('language'),
        letterheadName: s('letterheadName'),
        letterheadLines: s('letterheadLines'),
        place: s('place'),
        numberFormat: s('numberFormat'),
        signatoryName: s('signatoryName'),
        signatoryTitle: s('signatoryTitle'),
        closing: s('closing'),
      },
    );
  } catch (error) {
    if (error instanceof LetterTemplateError)
      return {
        problems: [
          error.problem === 'number_format'
            ? 'number_format'
            : error.problem === 'entity'
              ? 'not_found'
              : 'invalid',
        ],
      };
    throw error;
  }
  revalidatePath('/settings/letter-templates');
  return { problems: [], done: true };
}
