'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ACCEPTED_FILES, sendFile } from '../../documents/send-file';
import { addEvidenceAction, prepareEvidenceUploadAction } from '../evidence-actions';

/** Adds one evidence file to a deadline (S3.4). */
export function EvidenceForm({
  obligationId,
  occurrenceId,
}: {
  obligationId: string;
  occurrenceId: string;
}) {
  const t = useTranslations('obligations.evidence');
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      ref={ref}
      className="mt-2 flex flex-wrap items-center gap-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const file = form.get('file');
        setProblem(null);
        if (!(file instanceof File) || file.size === 0) {
          setProblem('invalid');
          return;
        }
        setBusy(true);
        try {
          const sent = await sendFile(file, prepareEvidenceUploadAction);
          if (!sent.ok) throw new Error(sent.problem);
          const r = await addEvidenceAction(obligationId, occurrenceId, {
            key: sent.key,
            fileName: sent.fileName,
            mimeType: sent.mimeType,
            description: String(form.get('description') ?? ''),
          });
          if (!r.ok) throw new Error(r.problem);
          ref.current?.reset();
          router.refresh();
        } catch (error) {
          setProblem(error instanceof Error ? error.message : 'failed');
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy} className="contents">
        <input
          type="file"
          name="file"
          accept={ACCEPTED_FILES}
          aria-label={t('file')}
          className="max-w-56 text-xs"
        />
        <input
          name="description"
          maxLength={500}
          placeholder={t('descriptionPlaceholder')}
          aria-label={t('description')}
          className="w-48 rounded-md border border-slate-300 px-2 py-1 text-xs"
        />
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-60"
        >
          {busy ? t('uploading') : t('add')}
        </button>
      </fieldset>
      {problem ? (
        <p role="alert" className="w-full text-xs text-red-800">
          {t.has(`problems.${problem as 'failed'}`)
            ? t(`problems.${problem as 'failed'}`)
            : t('problems.failed')}
        </p>
      ) : null}
    </form>
  );
}
