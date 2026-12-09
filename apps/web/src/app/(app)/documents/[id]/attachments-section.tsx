import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { listAttachments, listAttachmentTypes } from '@/lib/documents/attachments';
import { archiveAttachmentAction } from '../actions';
import { formatBytes } from '../format';
import { AttachmentForm } from './attachment-form';

type Attachment = Awaited<ReturnType<typeof listAttachments>>[number];
type AttachmentType = Awaited<ReturnType<typeof listAttachmentTypes>>[number];

/** A document's attachments, missing expected ones, and the add form (R8.3). */
export async function AttachmentsSection({
  documentId,
  attachments,
  types,
  missing,
  canWrite,
  canManageTypes,
}: {
  documentId: string;
  attachments: Attachment[];
  types: AttachmentType[];
  missing: AttachmentType[];
  canWrite: boolean;
  canManageTypes: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations('documents.attachments'), getFormatter()]);
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });
  return (
    <section id="attachments" className="mt-10">
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      <p className="mt-1 text-sm text-slate-600">{t('intro')}</p>
      {missing.length ? (
        <p role="status" className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {t('missing', { count: missing.length, types: missing.map((m) => m.name).join(', ') })}
        </p>
      ) : null}
      {attachments.length === 0 ? (
        <p className="mt-2 text-sm text-slate-500">{t('empty')}</p>
      ) : (
        <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
          {attachments.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-start justify-between gap-3 px-4 py-2.5 text-sm"
            >
              <div>
                <span className="text-slate-500">{a.typeName}:</span>{' '}
                <a
                  href={`/documents/${documentId}/attachments/${a.id}`}
                  className="font-medium underline-offset-2 hover:underline"
                >
                  {a.title ?? a.fileName}
                </a>
                <span className="block text-xs text-slate-500">
                  {[
                    a.reference,
                    a.issuedOn ? date(a.issuedOn) : null,
                    a.fileName,
                    formatBytes(a.sizeBytes),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                {a.obligationCount > 0 ? (
                  <span className="block text-xs text-slate-500">
                    {t('usedBy', { count: a.obligationCount })}
                  </span>
                ) : null}
              </div>
              {canWrite ? (
                <form action={archiveAttachmentAction}>
                  <input type="hidden" name="documentId" value={documentId} />
                  <input type="hidden" name="attachmentId" value={a.id} />
                  <button
                    type="submit"
                    className="rounded px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                  >
                    {t('archive')}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {canWrite ? (
        types.length ? (
          <AttachmentForm
            documentId={documentId}
            types={types.map((ty) => ({ id: ty.id, name: ty.name, expectedFor: ty.expectedFor }))}
            defaultTypeId={missing[0]?.id}
          />
        ) : (
          <p className="mt-3 text-xs text-slate-500">
            {t('noTypes')}{' '}
            {canManageTypes ? (
              <Link href="/settings/attachment-types" className="underline">
                {t('manageTypes')}
              </Link>
            ) : null}
          </p>
        )
      ) : null}
    </section>
  );
}
