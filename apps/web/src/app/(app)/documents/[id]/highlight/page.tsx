import { highlightParts } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getObligationReview } from '@/lib/obligations/ai-suggestions';
import { highlightObligationsAction, rejectSuggestionAction } from './actions';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';
// Reading a long document with AI takes a while.
export const maxDuration = 300;

const OUTCOMES = [
  'ok',
  'none_found',
  'refused',
  'invalid_output',
  'error',
  'over_cap',
  'ai_off',
  'feature_off',
  'not_configured',
  'no_clauses',
] as const;
const PROBLEMS = ['decided', 'not_found', 'stale'] as const;
const box = 'mt-6 rounded-lg border border-slate-200 bg-white p-5';

/**
 * Highlight obligations (S7.3): AI marks the words in each clause that create
 * an obligation and proposes it. The reviewer opens a proposal in the
 * obligation form to edit and save it, or rejects it.
 */
export default async function HighlightObligationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePermission('ai.review');
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const review = await getObligationReview(getDb(), session.tenantId, id);
  if (!review) notFound();
  const t = await getTranslations('documents.highlight');
  const tf = await getTranslations('obligations.frequencies');
  const outcome = OUTCOMES.find((o) => o === sp.outcome);
  const problem = PROBLEMS.find((p) => p === sp.problem);
  const { document: doc, clauses } = review;
  const pending = clauses.reduce((n, c) => n + c.suggestions.length, 0);
  const failed = Number(sp.failed) || 0;

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        icon={NAV_ICONS.documents}
        back={{ href: `/documents/${doc.id}#clauses`, label: <>← {doc.title}</> }}
        title={t('heading')}
        intro={t('intro')}
      />

      {problem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`problems.${problem}`)}
        </p>
      ) : null}
      {sp.rejected ? (
        <p role="status" className="mt-4 rounded-md bg-slate-100 p-3 text-sm text-slate-800">
          {t('rejected')}
        </p>
      ) : null}
      {outcome ? (
        <p
          role="status"
          className={`mt-4 rounded-md p-3 text-sm ${outcome === 'ok' ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}
        >
          {t(`outcome.${outcome}`, {
            proposed: Number(sp.proposed) || 0,
            clauses: Number(sp.clauses) || 0,
          })}
          {failed > 0 ? ` ${t('outcome.failedBatches', { count: failed })}` : null}
        </p>
      ) : null}

      <section className={box}>
        <p className="text-sm text-slate-600">
          {t('clausesRead', { count: review.clauseCount })}
          {review.accepted + review.rejected > 0
            ? ` ${t('decidedCounts', { accepted: review.accepted, rejected: review.rejected })}`
            : null}
        </p>
        {review.clauseCount === 0 ? (
          <p className="mt-2 text-sm text-slate-600">
            {t('noClauses')}{' '}
            <Link href={`/documents/${doc.id}/read`} className="underline">
              {t('link')}
            </Link>
          </p>
        ) : !review.aiAvailable ? (
          <p className="mt-2 text-sm text-slate-600">{t('off')}</p>
        ) : (
          <form
            action={highlightObligationsAction}
            className="mt-3 flex flex-wrap items-center gap-3"
          >
            <input type="hidden" name="documentId" value={doc.id} />
            <button
              type="submit"
              className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
            >
              {pending > 0 ? t('rerun') : t('run')}
            </button>
            {pending > 0 ? <span className="text-xs text-slate-500">{t('rerunHint')}</span> : null}
          </form>
        )}
      </section>

      <p className="mt-6 text-sm font-medium text-slate-700">
        {pending > 0
          ? t('pendingCount', { count: pending, clauses: clauses.length })
          : t('nothingPending')}
      </p>

      <ol className="mt-3 space-y-4">
        {clauses.map((c) => (
          <li key={c.id} className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-baseline gap-2">
              <h2 className="font-semibold">{c.reference}</h2>
              {c.heading ? <span className="text-sm text-slate-500">{c.heading}</span> : null}
              {c.obligationCount > 0 ? (
                <span className="ml-auto text-xs text-slate-500">
                  {t('hasObligations', { count: c.obligationCount })}
                </span>
              ) : null}
            </div>
            <p className="mt-2 whitespace-pre-line text-sm leading-6 text-slate-700">
              {highlightParts(
                c.text,
                c.suggestions.flatMap((s) => (s.highlight ? [s.highlight] : [])),
              ).map((part, i) =>
                part.marked ? (
                  <mark key={i} className="rounded bg-amber-200 px-0.5 text-slate-900">
                    {part.text}
                  </mark>
                ) : (
                  <span key={i}>{part.text}</span>
                ),
              )}
            </p>
            <ul className="mt-4 space-y-3">
              {c.suggestions.map((s) => (
                <li key={s.id} className="rounded-md border border-amber-200 bg-amber-50 p-4">
                  <p className="font-medium">{s.title}</p>
                  <p className="mt-1 text-sm text-slate-700">{s.summary}</p>
                  <dl className="mt-2 grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[10rem_1fr]">
                    {s.appliesTo ? (
                      <>
                        <dt className="text-slate-500">{t('appliesTo')}</dt>
                        <dd>{s.appliesTo}</dd>
                      </>
                    ) : null}
                    <dt className="text-slate-500">{t('frequency')}</dt>
                    <dd>{s.frequency ? tf(s.frequency) : t('eventDriven')}</dd>
                    {s.deadlineText ? (
                      <>
                        <dt className="text-slate-500">{t('deadline')}</dt>
                        <dd>“{s.deadlineText}”</dd>
                      </>
                    ) : null}
                    {s.evidence ? (
                      <>
                        <dt className="text-slate-500">{t('evidence')}</dt>
                        <dd>{s.evidence}</dd>
                      </>
                    ) : null}
                  </dl>
                  {!s.highlight ? (
                    <p className="mt-2 text-xs text-amber-800">{t('quoteNotFound')}</p>
                  ) : null}
                  <div className="mt-3 flex flex-wrap items-end gap-3">
                    <Link
                      href={`/obligations/new?suggestion=${s.id}`}
                      className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
                    >
                      {t('review')}
                    </Link>
                    <form action={rejectSuggestionAction} className="flex items-end gap-2">
                      <input type="hidden" name="documentId" value={doc.id} />
                      <input type="hidden" name="suggestionId" value={s.id} />
                      <input
                        name="reason"
                        maxLength={500}
                        placeholder={t('rejectReason')}
                        aria-label={t('rejectReason')}
                        className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                      />
                      <button
                        type="submit"
                        className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm hover:bg-slate-50"
                      >
                        {t('reject')}
                      </button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
    </div>
  );
}
