'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { ACCEPTED_FILES, sendFile } from '../../documents/send-file';
import { createEventForFilesAction } from '../actions';
import { addEventFileAction, prepareEventFileUploadAction } from '../file-actions';

type Failure = { fileName: string; problem: string };

/**
 * The "Log an event" form with the first files, such as the regulator's letter
 * (S5.3). The event is saved first; then each chosen file is uploaded straight
 * to storage and recorded on it, and the event page opens.
 */
export function NewEventForm({ children }: { children: React.ReactNode }) {
  const t = useTranslations('events');
  const router = useRouter();
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; files: Failure[] } | null>(null);
  const describe = (problem: string) =>
    t.has(`files.problems.${problem as 'failed'}`)
      ? t(`files.problems.${problem as 'failed'}`)
      : t('files.problems.failed');

  return (
    <form
      className="mt-6 space-y-4 rounded-lg border border-slate-200 bg-white p-5"
      aria-busy={busy !== null}
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const files = form
          .getAll('files')
          .filter((f): f is File => f instanceof File && f.size > 0);
        const description = String(form.get('filesDescription') ?? '');
        // Files go straight to storage, never through the server action.
        form.delete('files');
        form.delete('filesDescription');
        setProblems([]);
        setBusy(t('saving'));
        const saved = await createEventForFilesAction(form);
        if (!saved.id) {
          setBusy(null);
          setProblems(saved.problems.length ? saved.problems : ['invalid']);
          return;
        }
        const failures: Failure[] = [];
        for (const file of files) {
          setBusy(t('files.uploading', { name: file.name }));
          try {
            const sent = await sendFile(file, prepareEventFileUploadAction);
            if (!sent.ok) throw new Error(sent.problem);
            const r = await addEventFileAction(saved.id, {
              key: sent.key,
              fileName: sent.fileName,
              mimeType: sent.mimeType,
              description,
            });
            if (!r.ok) throw new Error(r.problem);
          } catch (error) {
            failures.push({
              fileName: file.name,
              problem: error instanceof Error ? error.message : 'failed',
            });
          }
        }
        if (failures.length) {
          // The event is saved: say which files did not make it, then let the user go on.
          setBusy(null);
          setFailed({ id: saved.id, files: failures });
          return;
        }
        router.push(`/events/${saved.id}`);
      }}
    >
      <fieldset disabled={busy !== null || failed !== null} className="space-y-4">
        {children}
        <div className="rounded-md border border-dashed border-slate-300 p-3">
          <label className="block">
            <span className="text-sm font-medium">{t('files.initial')}</span>
            <input
              type="file"
              name="files"
              multiple
              accept={ACCEPTED_FILES}
              className="mt-1 block w-full text-sm"
            />
          </label>
          <input
            name="filesDescription"
            maxLength={500}
            placeholder={t('files.descriptionPlaceholder')}
            aria-label={t('files.description')}
            className="mt-2 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
          />
          <p className="mt-1 text-xs text-slate-500">{t('files.types')}</p>
        </div>
        <button
          type="submit"
          className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {busy ?? t('save')}
        </button>
      </fieldset>
      {problems.length ? (
        <p role="alert" className="text-sm text-red-800">
          {problems
            .map((p) =>
              t.has(`problems.${p as 'invalid'}`)
                ? t(`problems.${p as 'invalid'}`)
                : t('problems.invalid'),
            )
            .join(' ')}
        </p>
      ) : null}
      {failed ? (
        <div role="alert" className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          <p>{t('files.savedWithFailures')}</p>
          <ul className="mt-1 list-disc pl-5">
            {failed.files.map((f) => (
              <li key={f.fileName}>
                {f.fileName}: {describe(f.problem)}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => router.push(`/events/${failed.id}`)}
            className="mt-2 rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-white"
          >
            {t('files.openEvent')}
          </button>
        </div>
      ) : null}
    </form>
  );
}
