'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ACCEPTED_FILES, sendFile } from '../../documents/send-file';
import { addEventFileAction, prepareEventFileUploadAction } from '../file-actions';

/** Adds one or more files to an event (S5.3). Each file is uploaded and checked in turn. */
export function EventFileForm({ eventId }: { eventId: string }) {
  const t = useTranslations('events.files');
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<{ fileName: string; problem: string }[]>([]);
  const describe = (problem: string) =>
    t.has(`problems.${problem as 'failed'}`)
      ? t(`problems.${problem as 'failed'}`)
      : t('problems.failed');
  return (
    <form
      ref={ref}
      className="mt-3 space-y-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const files = form
          .getAll('files')
          .filter((f): f is File => f instanceof File && f.size > 0);
        const description = String(form.get('description') ?? '');
        setProblems([]);
        if (files.length === 0) {
          setProblems([{ fileName: '', problem: 'invalid' }]);
          return;
        }
        const failed: { fileName: string; problem: string }[] = [];
        for (const file of files) {
          setBusy(file.name);
          try {
            const sent = await sendFile(file, prepareEventFileUploadAction);
            if (!sent.ok) throw new Error(sent.problem);
            const r = await addEventFileAction(eventId, {
              key: sent.key,
              fileName: sent.fileName,
              mimeType: sent.mimeType,
              description,
            });
            if (!r.ok) throw new Error(r.problem);
          } catch (error) {
            failed.push({
              fileName: file.name,
              problem: error instanceof Error ? error.message : 'failed',
            });
          }
        }
        setBusy(null);
        setProblems(failed);
        if (failed.length < files.length) {
          ref.current?.reset();
          router.refresh();
        }
      }}
    >
      <fieldset disabled={busy !== null} className="space-y-2">
        <input
          type="file"
          name="files"
          multiple
          accept={ACCEPTED_FILES}
          aria-label={t('choose')}
          className="block w-full text-xs"
        />
        <input
          name="description"
          maxLength={500}
          placeholder={t('descriptionPlaceholder')}
          aria-label={t('description')}
          className="block w-full rounded-md border border-slate-300 px-2 py-1 text-xs"
        />
        <button
          type="submit"
          className="rounded-md border border-slate-300 bg-white px-3 py-1 text-xs hover:bg-slate-50 disabled:opacity-60"
        >
          {busy ? t('uploading', { name: busy }) : t('add')}
        </button>
      </fieldset>
      <p className="text-xs text-slate-500">{t('types')}</p>
      {problems.length ? (
        <ul role="alert" className="text-xs text-red-800">
          {problems.map((p) => (
            <li key={p.fileName + p.problem}>
              {p.fileName ? `${p.fileName}: ` : ''}
              {describe(p.problem)}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
