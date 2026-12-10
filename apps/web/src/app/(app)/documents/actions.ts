'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { redirect } from 'next/navigation';
import { ZodError } from 'zod';
import { getDb } from '@/lib/db';
import { requirePermission } from '@/lib/authorize';
import {
  addClause,
  archiveClause,
  archiveDocument,
  completeUpload,
  moveClause,
  prepareUpload,
  updateClause,
  updateDocumentDetails,
  UploadError,
  type UploadProblem,
} from '@/lib/documents/service';
import {
  addRelation,
  carryClauses,
  LinkError,
  linkVersion,
  removeRelation,
  renameFamily,
  unlinkVersion,
} from '@/lib/documents/linkage';
import {
  RenewalError,
  type RenewalErrorCode,
  type RenewalText,
  saveRenewal,
} from '@/lib/documents/renewal';
import { addAttachment, archiveAttachment, AttachmentError } from '@/lib/documents/attachments';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';

export type ActionResult<T> =
  ({ ok: true } & T) | { ok: false; problem: UploadProblem | 'failed'; details?: string[] };

async function guard<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, ...(await fn()) };
  } catch (error) {
    if (error instanceof UploadError) {
      return { ok: false, problem: error.problem, details: error.details };
    }
    console.error('[documents] upload failed', error instanceof Error ? error.name : 'unknown');
    return { ok: false, problem: 'failed' };
  }
}

/** Step 1 of an upload: validates the file details and returns a one-time upload URL. */
export async function prepareUploadAction(file: {
  fileName: string;
  size: number;
  mimeType: string;
}) {
  const session = await requirePermission('obligation.write');
  return guard(() =>
    prepareUpload(
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      file,
    ),
  );
}

/** Words for a new renewal obligation, in the saving person's language. */
async function renewalText(): Promise<RenewalText> {
  const t = await getTranslations('documents.renewal');
  return { title: (title) => t('obligationTitle', { title }), evidence: t('evidence') };
}

/** Step 2: the browser has uploaded the file; check, fingerprint and record it. */
export async function completeUploadAction(input: Record<string, unknown>) {
  const session = await requirePermission('obligation.write');
  const text = await renewalText();
  const result = await guard(() =>
    completeUpload(
      getDb(),
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      input as unknown as Parameters<typeof completeUpload>[3],
      text,
    ),
  );
  if (result.ok) {
    revalidatePath('/documents');
    revalidatePath('/obligations');
  }
  return result;
}

export interface RenewalFormState {
  problems: RenewalErrorCode[];
  done?: boolean;
}

/** Saves the renewal section of a document page (R8.2). */
export async function saveRenewalAction(
  _: RenewalFormState,
  formData: FormData,
): Promise<RenewalFormState> {
  const session = await requirePermission('obligation.write');
  const documentId = String(formData.get('documentId') ?? '');
  const f = (k: string) => String(formData.get(k) ?? '');
  try {
    await saveRenewal(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      documentId,
      {
        plan: f('plan'),
        picUserId: f('picUserId'),
        backupPicUserId: f('backupPicUserId'),
        departmentId: f('departmentId'),
        leadDays: f('leadDays'),
        businessDayRule: f('businessDayRule'),
        riskRating: f('riskRating'),
        reason: f('reason'),
      },
      await renewalText(),
    );
  } catch (error) {
    if (error instanceof RenewalError) return { problems: error.problems };
    throw error;
  }
  revalidatePath(`/documents/${documentId}`);
  revalidatePath('/obligations');
  revalidatePath('/');
  return { problems: [], done: true };
}

export async function addClauseAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const documentId = String(formData.get('documentId') ?? '');
  await addClause(
    getDb(),
    { tenantId: session.tenantId, userId: session.user.id },
    {
      documentId,
      reference: String(formData.get('reference') ?? ''),
      heading: String(formData.get('heading') ?? ''),
      text: String(formData.get('text') ?? ''),
    },
  );
  revalidatePath(`/documents/${documentId}`);
  redirect(`/documents/${documentId}#clauses`);
}

export async function archiveDocumentAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const id = String(formData.get('documentId') ?? '');
  try {
    await archiveDocument(getDb(), { tenantId: session.tenantId, userId: session.user.id }, id);
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;
    redirect(`/documents/${id}?linkError=${error.problem}#versions`);
  }
  revalidatePath('/documents');
  redirect('/documents');
}

/** Clause edits come back to the document page, at the clause list. */
async function clauseAction(
  formData: FormData,
  fn: (actor: { tenantId: string; userId: string }, id: string) => Promise<unknown>,
) {
  const session = await requirePermission('obligation.write');
  const documentId = String(formData.get('documentId') ?? '');
  await fn(
    { tenantId: session.tenantId, userId: session.user.id },
    String(formData.get('clauseId') ?? ''),
  );
  revalidatePath(`/documents/${documentId}`);
  redirect(`/documents/${documentId}#clauses`);
}

export async function updateClauseAction(formData: FormData) {
  await clauseAction(formData, (actor, id) =>
    updateClause(getDb(), actor, {
      id,
      reference: String(formData.get('reference') ?? ''),
      heading: String(formData.get('heading') ?? ''),
      text: String(formData.get('text') ?? ''),
    }),
  );
}

export async function moveClauseAction(formData: FormData) {
  const direction = formData.get('direction') === 'up' ? 'up' : 'down';
  await clauseAction(formData, (actor, id) => moveClause(getDb(), actor, id, direction));
}

export async function archiveClauseAction(formData: FormData) {
  await clauseAction(formData, (actor, id) => archiveClause(getDb(), actor, id));
}

/** Edits a document's details (title, type, reference, issuer, dates, legal entity). */
export async function updateDocumentAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const id = String(formData.get('documentId') ?? '');
  const field = (k: string) => String(formData.get(k) ?? '');
  let problem: string | null = null;
  try {
    await updateDocumentDetails(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      id,
      {
        kind: field('kind') as Parameters<typeof updateDocumentDetails>[3]['kind'],
        title: field('title'),
        reference: field('reference'),
        issuerId: field('issuerId'),
        issuedOn: field('issuedOn'),
        effectiveOn: field('effectiveOn'),
        expiresOn: field('expiresOn'),
        legalEntityId: field('legalEntityId'),
        licenseTypeId: field('licenseTypeId'),
        licenseScope: field('licenseScope'),
      },
    );
  } catch (error) {
    if (error instanceof UploadError) problem = error.problem;
    else if (error instanceof ZodError) problem = 'invalid';
    else throw error;
  }
  revalidatePath('/documents');
  revalidatePath(`/documents/${id}`);
  redirect(problem ? `/documents/${id}?editError=${problem}#details` : `/documents/${id}?saved=1`);
}

/**
 * Version history and related-document actions (R8.1). Each runs one change,
 * then returns to the document page with a notice or the problem code.
 */
async function linkageAction(
  documentId: string,
  anchor: string,
  notice: string,
  fn: (actor: { tenantId: string; userId: string }) => Promise<unknown>,
) {
  const session = await requirePermission('obligation.write');
  let problem: string | null = null;
  try {
    await fn({ tenantId: session.tenantId, userId: session.user.id });
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;
    problem = error.problem;
  }
  revalidatePath('/documents');
  revalidatePath(`/documents/${documentId}`);
  redirect(
    problem
      ? `/documents/${documentId}?linkError=${problem}#${anchor}`
      : `/documents/${documentId}?notice=${notice}#${anchor}`,
  );
}

const field = (formData: FormData, k: string) => String(formData.get(k) ?? '');

export async function linkVersionAction(formData: FormData) {
  const documentId = field(formData, 'documentId');
  await linkageAction(documentId, 'versions', 'linked', (actor) =>
    linkVersion(getDb(), actor, { previousId: field(formData, 'previousId'), documentId }),
  );
}

export async function unlinkVersionAction(formData: FormData) {
  const documentId = field(formData, 'documentId');
  await linkageAction(documentId, 'versions', 'unlinked', (actor) =>
    unlinkVersion(getDb(), actor, documentId),
  );
}

export async function renameFamilyAction(formData: FormData) {
  const documentId = field(formData, 'documentId');
  await linkageAction(documentId, 'versions', 'linked', (actor) =>
    renameFamily(getDb(), actor, field(formData, 'familyId'), field(formData, 'title')),
  );
}

export async function addRelationAction(formData: FormData) {
  const documentId = field(formData, 'documentId');
  // "Amended by X" on this page is stored as "X amends this document".
  const [direction, kind] = field(formData, 'relation').split(':');
  const incoming = direction === 'incoming';
  const other = field(formData, 'otherId');
  await linkageAction(documentId, 'related', 'relationAdded', (actor) =>
    addRelation(getDb(), actor, {
      documentId: incoming ? other : documentId,
      relatedDocumentId: incoming ? documentId : other,
      kind: kind as 'amends',
    }),
  );
}

export async function removeRelationAction(formData: FormData) {
  const documentId = field(formData, 'documentId');
  await linkageAction(documentId, 'related', 'relationRemoved', (actor) =>
    removeRelation(getDb(), actor, field(formData, 'relationId')),
  );
}

/** Copies the ticked clauses of an earlier version into this one (R8.1.6). */
export async function carryClausesAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const targetId = field(formData, 'targetId');
  const sourceId = field(formData, 'sourceId');
  let result: { carried: number; moved: number } | null = null;
  let problem: string | null = null;
  try {
    result = await carryClauses(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      {
        targetId,
        sourceId,
        clauseIds: formData.getAll('clauseId').map(String),
        moveObligationsFor: formData.getAll('moveFor').map(String),
      },
    );
  } catch (error) {
    if (!(error instanceof LinkError)) throw error;
    problem = error.problem;
  }
  revalidatePath(`/documents/${targetId}`);
  revalidatePath('/obligations');
  if (problem) redirect(`/documents/${targetId}/carry?from=${sourceId}&linkError=${problem}`);
  redirect(`/documents/${targetId}?carried=${result!.carried}&moved=${result!.moved}#clauses`);
}

/** Adds an attachment the browser has uploaded to an existing document (R8.3). */
export async function addAttachmentAction(
  documentId: string,
  input: Record<string, string>,
): Promise<{ ok: true } | { ok: false; problem: string }> {
  const session = await requirePermission('obligation.write');
  try {
    await addAttachment(
      getDb(),
      createSupabaseStorage(),
      { tenantId: session.tenantId, userId: session.user.id },
      documentId,
      input,
    );
  } catch (error) {
    if (error instanceof UploadError || error instanceof AttachmentError) {
      return { ok: false, problem: error.problem };
    }
    console.error('[documents] attachment failed', error instanceof Error ? error.name : 'unknown');
    return { ok: false, problem: 'failed' };
  }
  revalidatePath(`/documents/${documentId}`);
  revalidatePath('/');
  return { ok: true };
}

export async function archiveAttachmentAction(formData: FormData) {
  const session = await requirePermission('obligation.write');
  const documentId = String(formData.get('documentId') ?? '');
  try {
    await archiveAttachment(
      getDb(),
      { tenantId: session.tenantId, userId: session.user.id },
      String(formData.get('attachmentId') ?? ''),
    );
  } catch (error) {
    if (!(error instanceof AttachmentError)) throw error;
  }
  revalidatePath(`/documents/${documentId}`);
  revalidatePath('/');
  redirect(`/documents/${documentId}?notice=attachmentArchived#attachments`);
}
