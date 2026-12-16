import { can } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getClauseSplit } from '@/lib/documents/clause-split';
import { getDb } from '@/lib/db';
import {
  addSplitClausesAction,
  decideAiClausesAction,
  proposeWithAiAction,
  readTextAction,
} from './actions';

export const dynamic = 'force-dynamic';
// Reading a long PDF or asking AI can take a while.
export const maxDuration = 300;

const PROBLEMS = ['stale', 'nothing_selected', 'no_text', 'too_long', 'not_found'] as const;
const AI_OUTCOMES = [
  'ok',
  'empty',
  'refused',
  'invalid_output',
  'error',
  'over_cap',
  'ai_off',
  'feature_off',
  'not_configured',
] as const;
const FAILURES = ['encrypted', 'unreadable', 'unsupported_type', 'file_missing'] as const;

const button =
  'rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60';
const secondary = 'rounded-md border border-slate-300 bg-white px-4 py-2 text-sm hover:bg-slate-50';
const box = 'mt-6 rounded-lg border border-slate-200 bg-white p-5';

/**
 * Read clauses from the file (S7.2): extracts the text, shows the clauses the
 * rules found, and lets the user tick which to add. For documents the rules
 * cannot split, offers AI proposals when the company has switched them on.
 */
export default async function ReadClausesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePermission('obligation.write');
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const view = await getClauseSplit(getDb(), session.tenantId, id);
  if (!view) notFound();
  const t = await getTranslations('documents.read');
  const format = await getFormatter();
  const canReviewAi = can(session.role, 'ai.review');
  const problem = PROBLEMS.find((p) => p === sp.problem);
  const aiOutcome = AI_OUTCOMES.find((o) => o === sp.ai);
  const none = sp.select === 'none';
  const { document: doc, text, split, proposals, aiPending } = view;
  const offered = proposals.filter((p) => !p.alreadyExists);
  const usable = text?.status === 'ok' || text?.status === 'partial_scan';

  return (
    <div className="mx-auto max-w-4xl">
      <Link href={`/documents/${doc.id}#clauses`} className="text-sm text-slate-600 underline">
        ← {doc.title}
      </Link>
      <div className="mt-4">
        <PageHeading>{t('heading')}</PageHeading>
      </div>
      <p className="mt-2 text-slate-600">{t('intro')}</p>

      {problem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`problems.${problem}`)}
        </p>
      ) : null}
      {sp.added ? (
        <p role="status" className="mt-4 rounded-md bg-green-50 p-3 text-sm text-green-900">
          {t('added', { count: Number(sp.added) || 0 })}{' '}
          <Link href={`/documents/${doc.id}#clauses`} className="underline">
            {t('back')}
          </Link>
        </p>
      ) : null}
      {sp.decided ? (
        <p role="status" className="mt-4 rounded-md bg-green-50 p-3 text-sm text-green-900">
          {t('ai.decided', {
            accepted: Number(sp.accepted) || 0,
            rejected: Number(sp.rejected) || 0,
          })}{' '}
          <Link href={`/documents/${doc.id}#clauses`} className="underline">
            {t('back')}
          </Link>
        </p>
      ) : null}
      {aiOutcome ? (
        <p
          role="status"
          className={`mt-4 rounded-md p-3 text-sm ${aiOutcome === 'ok' ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}
        >
          {t(`ai.outcome.${aiOutcome}`, { proposed: Number(sp.proposed) || 0 })}
          {aiOutcome === 'ok' && Number(sp.missing) > 0
            ? ` ${t('ai.outcome.missing', { missing: Number(sp.missing) })}`
            : null}
        </p>
      ) : null}

      {!view.extractable ? (
        <p className={`${box} text-slate-600`}>{t('notExtractable')}</p>
      ) : !text || text.status === 'failed' ? (
        <form action={readTextAction} className={box}>
          <input type="hidden" name="documentId" value={doc.id} />
          {text?.status === 'failed' ? (
            <p role="alert" className="mb-3 text-sm text-red-900">
              {t(`failed.${FAILURES.find((f) => f === text.errorCode) ?? 'unreadable'}`)}
            </p>
          ) : null}
          <button type="submit" className={button}>
            {text ? t('retryButton') : t('readButton')}
          </button>
        </form>
      ) : text.status === 'needs_ocr' || text.status === 'empty' ? (
        <p className={`${box} text-slate-600`}>
          {text.status === 'needs_ocr' ? t('needsOcr') : t('empty')}
        </p>
      ) : null}

      {usable && text && split ? (
        <section className={box}>
          <p className="text-sm text-slate-600">
            {t('summary', { pages: text.pageCount, chars: format.number(text.charCount) })}
          </p>
          {text.scannedPages.length ? (
            <p className="mt-1 text-sm text-amber-800">
              {t('scannedPages', { pages: text.scannedPages.join(', ') })}
            </p>
          ) : null}
          <p
            className={`mt-3 text-sm font-medium ${split.confidence === 'high' ? 'text-green-800' : 'text-amber-800'}`}
          >
            {t(`confidence.${split.confidence}`)}
          </p>
          {split.issues.length ? (
            <ul className="mt-1 list-disc pl-5 text-sm text-slate-600">
              {split.issues.map((issue) => (
                <li key={issue}>{t(`issues.${issue}`)}</li>
              ))}
            </ul>
          ) : null}

          {proposals.length > 0 ? (
            <form
              key={`${split.fingerprint}-${none}`}
              action={addSplitClausesAction}
              className="mt-5"
            >
              <input type="hidden" name="documentId" value={doc.id} />
              <input type="hidden" name="fingerprint" value={split.fingerprint} />
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-semibold">
                  {t('proposals', { count: proposals.length })}
                </h2>
                {offered.length > 0 ? (
                  <span className="ml-auto text-sm text-slate-600">
                    <Link href={`/documents/${doc.id}/read`} className="underline">
                      {t('selectAll')}
                    </Link>
                    {' · '}
                    <Link href={`/documents/${doc.id}/read?select=none`} className="underline">
                      {t('selectNone')}
                    </Link>
                  </span>
                ) : null}
              </div>
              <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {proposals.map((p) => (
                  <li key={p.index} className="flex items-start gap-3 px-4 py-3">
                    <input
                      type="checkbox"
                      name="pick"
                      value={p.index}
                      id={`pick-${p.index}`}
                      defaultChecked={!none && !p.alreadyExists}
                      disabled={p.alreadyExists}
                      className="mt-1 h-4 w-4"
                    />
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`pick-${p.index}`} className="block text-sm font-semibold">
                        {p.reference}
                        <span className="ml-2 font-normal text-slate-500">
                          {t('page', { page: p.page })}
                        </span>
                        {p.alreadyExists ? (
                          <span className="ml-2 font-normal text-slate-500">
                            · {t('alreadyExists')}
                          </span>
                        ) : null}
                      </label>
                      {p.heading ? (
                        <span className="block text-xs text-slate-500">{p.heading}</span>
                      ) : null}
                      <details className="mt-1 text-sm text-slate-700">
                        <summary className="cursor-pointer truncate">{p.text}</summary>
                        <p className="mt-1 whitespace-pre-line">{p.text}</p>
                      </details>
                    </div>
                  </li>
                ))}
              </ul>
              <button type="submit" disabled={offered.length === 0} className={`mt-4 ${button}`}>
                {t('add')}
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      {usable && aiPending.length > 0 ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t('ai.heading')}</h2>
          <p className="mt-1 text-sm text-slate-600">{t('ai.pendingIntro')}</p>
          {canReviewAi ? (
            <form action={decideAiClausesAction} className="mt-4">
              <input type="hidden" name="documentId" value={doc.id} />
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {aiPending.map((p) => (
                  <li key={p.id} className="flex items-start gap-3 px-4 py-3">
                    <input type="hidden" name="shown" value={p.id} />
                    <input
                      type="checkbox"
                      name="accept"
                      value={p.id}
                      id={`ai-${p.id}`}
                      defaultChecked={!p.alreadyExists}
                      disabled={p.alreadyExists}
                      className="mt-1 h-4 w-4"
                    />
                    <div className="min-w-0 flex-1">
                      <label htmlFor={`ai-${p.id}`} className="block text-sm font-semibold">
                        {p.reference}
                        <span className="ml-2 font-normal text-slate-500">
                          {t('page', { page: p.page })}
                        </span>
                        {p.alreadyExists ? (
                          <span className="ml-2 font-normal text-slate-500">
                            · {t('alreadyExists')}
                          </span>
                        ) : null}
                      </label>
                      {p.heading ? (
                        <span className="block text-xs text-slate-500">{p.heading}</span>
                      ) : null}
                      <details className="mt-1 text-sm text-slate-700">
                        <summary className="cursor-pointer truncate">{p.text}</summary>
                        <p className="mt-1 whitespace-pre-line">{p.text}</p>
                      </details>
                    </div>
                  </li>
                ))}
              </ul>
              <button type="submit" className={`mt-4 ${button}`}>
                {t('ai.decide')}
              </button>
            </form>
          ) : (
            <p className="mt-2 text-sm text-slate-500">{t('ai.noPermission')}</p>
          )}
        </section>
      ) : usable && split && split.confidence !== 'high' ? (
        <section className={box}>
          <h2 className="text-lg font-semibold">{t('ai.heading')}</h2>
          {!view.aiAvailable ? (
            <p className="mt-1 text-sm text-slate-600">{t('ai.off')}</p>
          ) : !canReviewAi ? (
            <p className="mt-1 text-sm text-slate-600">{t('ai.noPermission')}</p>
          ) : (
            <form action={proposeWithAiAction} className="mt-1">
              <input type="hidden" name="documentId" value={doc.id} />
              <p className="text-sm text-slate-600">{t('ai.offer')}</p>
              <button type="submit" className={`mt-3 ${secondary}`}>
                {t('ai.button')}
              </button>
            </form>
          )}
        </section>
      ) : null}

      <p className="mt-6">
        <Link href={`/documents/${doc.id}#clauses`} className="text-sm text-slate-600 underline">
          {t('back')}
        </Link>
      </p>
    </div>
  );
}
