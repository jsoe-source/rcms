'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { addAttachmentAction } from '../actions';
import { AttachmentFields, type AttachmentTypeOption } from '../attachment-rows';
import { sendFile } from '../send-file';

/** Adds one attachment to an existing document (R8.3). */
export function AttachmentForm({
  documentId,
  types,
  defaultTypeId,
}: {
  documentId: string;
  types: AttachmentTypeOption[];
  defaultTypeId?: string;
}) {
  const t = useTranslations('documents.attachments');
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  return (
    <form
      ref={ref}
      className="mt-3 rounded-lg border border-slate-200 bg-white p-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const file = form.get('file');
        const typeId = String(form.get('type') ?? '');
        setProblem(null);
        setDone(false);
        if (!(file instanceof File) || file.size === 0 || !typeId) {
          setProblem('invalid');
          return;
        }
        setBusy(true);
        try {
          const sent = await sendFile(file);
          if (!sent.ok) throw new Error(sent.problem);
          const r = await addAttachmentAction(documentId, {
            key: sent.key,
            fileName: sent.fileName,
            mimeType: sent.mimeType,
            attachmentTypeId: typeId,
            title: String(form.get('title') ?? ''),
            reference: String(form.get('reference') ?? ''),
            issuedOn: String(form.get('issuedOn') ?? ''),
          });
          if (!r.ok) throw new Error(r.problem);
          ref.current?.reset();
          setDone(true);
          router.refresh();
        } catch (error) {
          setProblem(error instanceof Error ? error.message : 'failed');
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3 className="mb-3 text-sm font-medium">{t('add')}</h3>
      <fieldset disabled={busy} className="contents">
        <AttachmentFields types={types} defaultTypeId={defaultTypeId} />
        <div className="mt-3 flex items-center gap-3">
          <button
            type="submit"
            className="rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
          >
            {busy ? t('saving') : t('save')}
          </button>
          {done ? (
            <span role="status" className="text-sm text-emerald-800">
              {t('added')}
            </span>
          ) : null}
        </div>
      </fieldset>
      {problem ? (
        <p role="alert" className="mt-2 text-sm text-red-800">
          {t.has(`problems.${problem as 'failed'}`)
            ? t(`problems.${problem as 'failed'}`)
            : t('problems.failed')}
        </p>
      ) : null}
    </form>
  );
}
