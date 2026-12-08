'use client';

import { IMPORT_MAX_BYTES } from '@rcms/core';
import { useFormatter, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState, useTransition } from 'react';
import type { ImportFileProblem, ImportPreview, NextDue } from '@/lib/obligations/import';
import { type ImportResult, previewImportAction, runImportAction } from './actions';

const button = 'rounded-md px-4 py-2 text-sm font-medium disabled:opacity-50';

/**
 * Pick a CSV file, check it, then import. The file is read in the browser and
 * sent as text; the server checks it again when importing, so nothing from the
 * preview is trusted.
 */
export function ImportForm() {
  const t = useTranslations('obligations');
  const format = useFormatter();
  const [text, setText] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [activate, setActivate] = useState(true);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [result, setResult] = useState<Extract<ImportResult, { ok: true }> | null>(null);
  const [pending, startTransition] = useTransition();

  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' });

  async function onFile(file: File | undefined) {
    setPreview(null);
    setResult(null);
    if (!file) return setText(null);
    setFileName(file.name);
    if (file.size > IMPORT_MAX_BYTES) {
      setText(null);
      setPreview({
        fileProblems: [{ code: 'too_large', limit: IMPORT_MAX_BYTES }],
        ignoredColumns: [],
        rows: [],
        counts: { total: 0, valid: 0, invalid: 0, activate: 0 },
        needsPolicy: false,
      });
      return;
    }
    const content = await file.text();
    setText(content);
    startTransition(async () => setPreview(await previewImportAction({ text: content, activate })));
  }

  function recheck(nextActivate: boolean) {
    setActivate(nextActivate);
    if (!text) return;
    startTransition(async () =>
      setPreview(await previewImportAction({ text, activate: nextActivate })),
    );
  }

  function runImport() {
    if (!text) return;
    startTransition(async () => {
      const r = await runImportAction({ text, activate });
      if (r.ok) {
        setResult(r);
        setPreview(null);
        setText(null);
      } else {
        setPreview(r.preview);
      }
    });
  }

  const fileProblem = (p: ImportFileProblem) =>
    p.code === 'missing_column' || p.code === 'duplicate_column'
      ? t(`import.fileProblems.${p.code}`, { column: p.column })
      : p.code === 'too_large'
        ? t('import.fileProblems.too_large', { limit: Math.round(p.limit / 1000) })
        : p.code === 'too_many_rows'
          ? t('import.fileProblems.too_many_rows', { limit: p.limit })
          : t(`import.fileProblems.${p.code}`);

  const nextDue = (n: NextDue) =>
    n.kind === 'date' ? (
      <span>{date(n.dueOn)}</span>
    ) : n.kind === 'pending_calendar' ? (
      <span className="text-amber-800">
        {t('import.nextDue.pending_calendar', { year: n.year })}
      </span>
    ) : (
      <span className={n.kind === 'needs_policy' ? 'text-amber-800' : 'text-slate-500'}>
        {t(`import.nextDue.${n.kind}`)}
      </span>
    );

  return (
    <div className="mt-6 space-y-6">
      {result ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p className="font-medium">
            {t('import.done', { created: result.created, activated: result.activated })}
          </p>
          {result.skipped ? <p>{t('import.doneSkipped', { count: result.skipped })}</p> : null}
          <Link href="/obligations" className="mt-2 inline-block underline">
            {t('import.viewObligations')}
          </Link>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-4 rounded-lg border border-slate-200 bg-white p-4">
        <label className="text-sm">
          <span className="sr-only">{t('import.chooseFile')}</span>
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => void onFile(e.target.files?.[0])}
            className="text-sm"
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={activate} onChange={(e) => recheck(e.target.checked)} />
          {t('import.activate')}
        </label>
        {pending ? <span className="text-sm text-slate-500">{t('import.working')}</span> : null}
      </div>
      <p className="-mt-4 text-xs text-slate-500">{t('import.encodingHint')}</p>

      {preview ? (
        <section className="space-y-4">
          {preview.fileProblems.length ? (
            <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <p className="font-medium">{t('import.fileRejected', { file: fileName })}</p>
              <ul className="mt-1 list-disc pl-5">
                {preview.fileProblems.map((p, i) => (
                  <li key={i}>{fileProblem(p)}</li>
                ))}
              </ul>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm text-slate-700">
                  {t('import.summary', {
                    total: preview.counts.total,
                    valid: preview.counts.valid,
                    invalid: preview.counts.invalid,
                    activate: preview.counts.activate,
                  })}
                </p>
                <button
                  type="button"
                  onClick={runImport}
                  disabled={pending || preview.counts.valid === 0}
                  className={`${button} bg-slate-900 text-white`}
                >
                  {t('import.importButton', { count: preview.counts.valid })}
                </button>
              </div>
              {preview.ignoredColumns.length ? (
                <p className="text-sm text-amber-800">
                  {t('import.ignoredColumns', { columns: preview.ignoredColumns.join(', ') })}
                </p>
              ) : null}
              {preview.needsPolicy ? (
                <p className="text-sm text-amber-800">
                  {t('import.needsPolicy')}{' '}
                  <Link href="/settings" className="underline">
                    {t('import.openSettings')}
                  </Link>
                </p>
              ) : null}
              <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-3 py-2 font-medium">{t('import.table.line')}</th>
                      <th className="px-3 py-2 font-medium">{t('columns.title')}</th>
                      <th className="px-3 py-2 font-medium">{t('columns.pic')}</th>
                      <th className="px-3 py-2 font-medium">{t('columns.department')}</th>
                      <th className="px-3 py-2 font-medium">{t('columns.frequency')}</th>
                      <th className="px-3 py-2 font-medium">{t('import.table.firstDue')}</th>
                      <th className="px-3 py-2 font-medium">{t('import.table.nextDue')}</th>
                      <th className="px-3 py-2 font-medium">{t('columns.risk')}</th>
                      <th className="px-3 py-2 font-medium">{t('import.table.result')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {preview.rows.map((r) => (
                      <tr
                        key={r.line}
                        className={`align-top ${r.errors.length ? 'bg-red-50/50' : ''}`}
                      >
                        <td className="px-3 py-2 font-mono text-xs text-slate-500">{r.line}</td>
                        <td className="px-3 py-2">{r.title || '—'}</td>
                        <td className="px-3 py-2 text-slate-600">{r.picName ?? '—'}</td>
                        <td className="px-3 py-2 text-slate-600">{r.departmentName ?? '—'}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {r.frequency ? t(`frequencies.${r.frequency}`) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2 text-slate-600">
                          {r.firstDueOn ? date(r.firstDueOn) : '—'}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2">{nextDue(r.nextDue)}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {r.riskRating ? t(`risks.${r.riskRating}`) : '—'}
                        </td>
                        <td className="px-3 py-2">
                          {r.errors.length ? (
                            <ul className="space-y-0.5 text-red-800">
                              {r.errors.map((e) => (
                                <li key={e}>{t(`import.rowErrors.${e}`)}</li>
                              ))}
                            </ul>
                          ) : (
                            <span className="font-medium text-emerald-800">
                              {r.willActivate ? t('import.willActivate') : t('import.willDraft')}
                            </span>
                          )}
                          {r.warnings.length ? (
                            <ul className="mt-1 space-y-0.5 text-amber-800">
                              {r.warnings.map((w) => (
                                <li key={w}>{t(`import.warnings.${w}`)}</li>
                              ))}
                            </ul>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
