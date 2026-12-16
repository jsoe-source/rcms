'use server';

import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { redirect } from 'next/navigation';
import {
  LetterTemplateError,
  MAX_LOGO_BYTES,
  saveLetterTemplate,
  setLetterLogo,
} from '@/lib/letters/templates';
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

/** Sets or removes a template's letterhead logo (S8.2). Admin only. */
export async function setLogoAction(f: FormData) {
  const session = await requirePermission('tenant.manage');
  const templateId = String(f.get('templateId') ?? '');
  const lang = String(f.get('language') ?? 'id') === 'en' ? 'en' : 'id';
  const remove = f.get('remove') === '1';
  const file = f.get('logo');
  let query = `lang=${lang}`;
  try {
    const bytes =
      remove || !(file instanceof File) || file.size === 0
        ? null
        : file.size > MAX_LOGO_BYTES
          ? new Uint8Array(MAX_LOGO_BYTES + 1)
          : new Uint8Array(await file.arrayBuffer());
    if (!remove && !bytes) throw new LetterTemplateError('logo');
    await setLetterLogo(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      templateId,
      bytes,
    );
    query += remove ? '&logo=removed' : '&logo=saved';
  } catch (error) {
    if (!(error instanceof LetterTemplateError)) throw error;
    query += '&logo=invalid';
  }
  revalidatePath('/settings/letter-templates');
  redirect(`/settings/letter-templates?${query}`);
}
