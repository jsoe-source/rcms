import { isAiFeatureOn } from '@rcms/ai';
import { can, eventCode, RISK_RATINGS } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import { getLetterReview, letterFiles, letterParts } from '@/lib/events/letter-reader';
import { getEvent } from '@/lib/events/service';
import { applyLetterAction, readLetterAction, rejectLetterAction } from './actions';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';
// Reading a letter with AI can take a minute.
export const maxDuration = 300;

const OUTCOMES = [
  'ok',
  'refused',
  'invalid_output',
  'error',
  'over_cap',
  'ai_off',
  'feature_off',
  'not_configured',
] as const;
const PROBLEMS = [
  'not_found',
  'not_extractable',
  'file_missing',
  'unreadable',
  'no_text',
  'too_long',
  'decided',
  'stale',
] as const;
const card = 'rounded-lg border border-slate-200 bg-white p-5';
const input = 'mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm';

/**
 * Regulator letter reader (S7.5, ADR 0036): AI drafts a summary, the asks and
 * the deadline wording from a letter on the event; RCMS counts the days; the
 * person edits and applies, or discards.
 */
export default async function LetterReaderPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePermission('ai.review');
  if (!can(session.role, 'obligation.write')) await requirePermission('obligation.write');
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const db = getDb();
  const event = await getEvent(db, session.tenantId, id);
  if (!event || event.archivedAt) notFound();
  const [t, tr, te, format, files, aiOn] = await Promise.all([
    getTranslations('events.letter'),
    getTranslations('obligations.risks'),
    getTranslations('events.problems'),
    getFormatter(),
    letterFiles(db, session.tenantId, id),
    isAiFeatureOn(db, session.tenantId, 'letter_summary'),
  ]);
  const review = await getLetterReview(db, createSupabaseStorage(), session.tenantId, id);
  const draft = review?.draft ?? null;
  const outcome = OUTCOMES.find((o) => o === sp.outcome);
  const problem = PROBLEMS.find((p) => p === sp.problem);
  const eventProblem =
    sp.eventProblem && te.has(sp.eventProblem as 'invalid') ? sp.eventProblem : null;
  const date = (d: string) =>
    format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const pending = draft?.status === 'pending';

  const notices = (
    <>
      {problem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`problems.${problem}`)}
        </p>
      ) : null}
      {eventProblem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {te(eventProblem as 'invalid')}
        </p>
      ) : null}
      {outcome ? (
        <p
          role="status"
          className={`mt-4 rounded-md p-3 text-sm ${outcome === 'ok' ? 'bg-green-50 text-green-900' : 'bg-amber-50 text-amber-900'}`}
        >
          {t(`outcome.${outcome}`)}
        </p>
      ) : null}
      {sp.applied ? (
        <p role="status" className="mt-4 rounded-md bg-green-50 p-3 text-sm text-green-900">
          {t('applied')}{' '}
          <Link href={`/events/${id}`} className="underline">
            {t('back')}
          </Link>
        </p>
      ) : null}
      {sp.discarded ? (
        <p role="status" className="mt-4 rounded-md bg-slate-100 p-3 text-sm text-slate-800">
          {t('discarded')}
        </p>
      ) : null}
    </>
  );

  const readForm = !aiOn ? (
    <p className="text-sm text-slate-600">{t('off')}</p>
  ) : files.length === 0 ? (
    <p className="text-sm text-slate-600">{t('noFiles')}</p>
  ) : (
    <form action={readLetterAction} className="space-y-3">
      <input type="hidden" name="eventId" value={id} />
      <fieldset>
        <legend className="text-sm font-medium">{t('chooseFile')}</legend>
        <ul className="mt-2 space-y-2 text-sm">
          {files.map((f, i) => (
            <li key={f.id}>
              <label className="flex items-start gap-2">
                <input
                  type="radio"
                  name="fileId"
                  value={f.id}
                  defaultChecked={i === 0}
                  className="mt-1"
                />
                <span>
                  {f.fileName}
                  {f.description ? (
                    <span className="block text-xs text-slate-500">{f.description}</span>
                  ) : null}
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <p className="text-xs text-slate-500">{t('privacy')}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
        >
          {draft ? t('card.again') : t('run')}
        </button>
        {pending ? <span className="text-xs text-slate-500">{t('rerunHint')}</span> : null}
      </div>
    </form>
  );

  const header = (
    <PageHeader
      icon={NAV_ICONS.events}
      back={{ href: `/events/${id}`, label: <>← {t('back')}</> }}
      meta={<span className="font-mono">{eventCode(event.number)}</span>}
      title={t('heading')}
      intro={event.title}
    />
  );

  if (!draft) {
    return (
      <div className="mx-auto max-w-3xl">
        {header}
        <p className="mt-3 text-sm text-slate-600">{t('intro')}</p>
        {notices}
        <section className={`${card} mt-6`}>{readForm}</section>
      </div>
    );
  }

  const a = draft.answer;
  const d = draft.deadline;
  const proposedDate = d.kind === 'counted' || d.kind === 'fixed' ? d.date : '';
  const currentRisk = event.response?.riskRating ?? '';

  return (
    <div className="mx-auto max-w-6xl">
      {header}
      {notices}
      <p
        className={`mt-4 rounded-md border px-4 py-2 text-sm ${pending ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-slate-200 bg-slate-50 text-slate-700'}`}
      >
        {pending
          ? t('draftFrom', { file: draft.fileName })
          : t('appliedFrom', {
              file: draft.fileName,
              date: draft.decidedAt
                ? format.dateTime(draft.decidedAt, { dateStyle: 'medium' })
                : '—',
            })}
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className={card}>
          <h2 className="font-semibold">{t('letter')}</h2>
          <p className="mt-1 flex gap-2 text-xs text-slate-500">
            <span className="rounded bg-amber-100 px-1 ring-1 ring-amber-300">
              {t('legendAsks')}
            </span>
            <span className="rounded bg-sky-100 px-1 ring-1 ring-sky-300">
              {t('legendDeadline')}
            </span>
          </p>
          {draft.text ? (
            <div className="mt-4 whitespace-pre-wrap text-sm leading-6 text-slate-800">
              {letterParts(draft.text, draft.marks).map((p, i) =>
                p.mark ? (
                  <mark
                    key={i}
                    className={`rounded px-0.5 text-inherit ${p.mark.kind === 'ask' ? 'bg-amber-100 ring-1 ring-amber-300' : 'bg-sky-100 ring-1 ring-sky-300'}`}
                  >
                    {p.text}
                    {p.mark.n ? (
                      <sup className="ml-0.5 font-semibold text-amber-800">{p.mark.n}</sup>
                    ) : null}
                  </mark>
                ) : (
                  <span key={i}>{p.text}</span>
                ),
              )}
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">{t('letterUnavailable')}</p>
          )}
          {draft.text && draft.unquotedAsks.length ? (
            <p className="mt-3 text-xs text-amber-800">
              {t('unquoted', {
                count: draft.unquotedAsks.length,
                list: draft.unquotedAsks.join(', '),
              })}
            </p>
          ) : null}
        </section>

        <div className="space-y-6">
          <form action={applyLetterAction} className="space-y-6">
            <input type="hidden" name="eventId" value={id} />
            <input type="hidden" name="suggestionId" value={draft.id} />
            <fieldset disabled={!pending} className="contents">
              <section className={card}>
                <div className="flex items-center justify-between">
                  <h2 className="font-semibold">{t('summary')}</h2>
                  <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-800">
                    {t('aiDraft')}
                  </span>
                </div>
                <textarea
                  name="description"
                  rows={10}
                  required
                  maxLength={5000}
                  defaultValue={a.summary}
                  aria-label={t('summary')}
                  className={input}
                />
                <p className="mt-1 text-xs text-slate-500">{t('summaryHint')}</p>
              </section>

              <section className={card}>
                <h2 className="font-semibold">{t('found')}</h2>
                <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-slate-500">{t('referenceNo')}</dt>
                    <dd>
                      <input
                        name="referenceNo"
                        maxLength={200}
                        defaultValue={a.referenceNo ?? event.referenceNo ?? ''}
                        aria-label={t('referenceNo')}
                        className={input}
                      />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t('letterDate')}</dt>
                    <dd className="mt-2">
                      {a.letterDate ? (
                        <>
                          {date(a.letterDate)}{' '}
                          {a.letterDate === event.occurredOn ? (
                            <span className="text-emerald-700">✓ {t('sameDate')}</span>
                          ) : (
                            <span className="text-amber-800">
                              {t('otherDate', { date: date(event.occurredOn) })}
                            </span>
                          )}
                        </>
                      ) : (
                        t('notStated')
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t('sender')}</dt>
                    <dd className="mt-1">{a.sender ?? t('notStated')}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">{t('addressedTo')}</dt>
                    <dd className="mt-1">{a.addressedTo ?? t('notStated')}</dd>
                  </div>
                </dl>
              </section>

              <section className={card}>
                <h2 className="font-semibold">{t('asks', { count: a.asks.length })}</h2>
                {a.asks.length ? (
                  <ol className="mt-3 space-y-3 text-sm">
                    {a.asks.map((ask, i) => (
                      <li key={i} className="flex gap-3">
                        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-semibold text-amber-800">
                          {i + 1}
                        </span>
                        <span>
                          {ask.what}
                          <span className="block text-xs italic text-slate-500">“{ask.quote}”</span>
                          {ask.ownDeadlineText ? (
                            <span className="mt-1 block text-xs">
                              {t('ownDeadline')}: “{ask.ownDeadlineText}” ·{' '}
                              <Link
                                href={`/obligations/new?letter=${draft.id}&ask=${i + 1}`}
                                className="text-sky-800 underline"
                              >
                                {t('createObligation')}
                              </Link>
                            </span>
                          ) : null}
                        </span>
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="mt-2 text-sm text-slate-600">{t('noAsks')}</p>
                )}
                {a.asks.length ? (
                  <p className="mt-3 text-xs text-slate-500">{t('asksHint')}</p>
                ) : null}
              </section>

              <section className={card}>
                <h2 className="font-semibold">{t('deadline')}</h2>
                {a.responseDeadline ? (
                  <p className="mt-2 text-sm italic text-slate-700">“{a.responseDeadline.quote}”</p>
                ) : (
                  <p className="mt-2 text-sm text-slate-600">{t('noDeadline')}</p>
                )}
                {d.kind === 'counted' ? (
                  <div className="mt-3 rounded-md bg-sky-50 p-3 text-sm text-sky-900">
                    {t('counted', {
                      count: d.count,
                      unit: t(`units.${d.unit}`, { count: d.count }),
                      from: date(d.from),
                      date: date(d.date),
                    })}
                    {d.skipped.length ? (
                      <span className="block text-xs">
                        {t('skipped', {
                          list: d.skipped.map((h) => `${date(h.date)} (${h.name})`).join(', '),
                        })}
                      </span>
                    ) : null}
                    {d.countsFrom === 'receipt_date' ? (
                      <span className="block text-xs">{t('countsFromReceipt')}</span>
                    ) : d.countsFrom === 'other' ? (
                      <span className="block text-xs">{t('countsFromOther')}</span>
                    ) : null}
                  </div>
                ) : d.kind === 'fixed' ? (
                  <p className="mt-3 rounded-md bg-sky-50 p-3 text-sm text-sky-900">
                    {t('fixed', { date: date(d.date) })}
                  </p>
                ) : d.kind === 'needs_policy' ? (
                  <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                    {t('needsPolicy')}
                  </p>
                ) : d.kind === 'calendar_missing' ? (
                  <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                    {t('calendarMissing')}
                  </p>
                ) : d.kind === 'not_countable' ? (
                  <p className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                    {t('notCountable')}
                  </p>
                ) : null}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className="font-medium">{t('respondBy')}</span>
                    <input
                      type="date"
                      name="respondByOn"
                      min={event.occurredOn}
                      defaultValue={
                        pending
                          ? proposedDate || (event.respondByOn ?? '')
                          : (event.respondByOn ?? '')
                      }
                      className={input}
                    />
                  </label>
                  <label className="block text-sm">
                    <span className="font-medium">{t('risk')}</span>
                    <select name="responseRisk" defaultValue={currentRisk} className={input}>
                      <option value="">{t('chooseRisk')}</option>
                      {RISK_RATINGS.map((r) => (
                        <option key={r} value={r}>
                          {tr(r)}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                <p className="mt-2 text-xs text-slate-500">
                  {event.picName ? t('deadlineHint', { pic: event.picName }) : t('noPic')}
                </p>
              </section>

              {pending ? (
                <div>
                  <button
                    type="submit"
                    className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
                  >
                    {t('apply')}
                  </button>
                  <p className="mt-2 text-xs text-slate-500">{t('applyHint')}</p>
                </div>
              ) : null}
            </fieldset>
          </form>

          {pending ? (
            <form action={rejectLetterAction} className="flex flex-wrap items-center gap-2">
              <input type="hidden" name="eventId" value={id} />
              <input type="hidden" name="suggestionId" value={draft.id} />
              <input
                name="reason"
                maxLength={500}
                placeholder={t('discardReason')}
                aria-label={t('discardReason')}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
              />
              <button type="submit" className="text-sm text-red-700 underline">
                {t('discard')}
              </button>
            </form>
          ) : null}

          <section className={card}>{readForm}</section>
        </div>
      </div>
    </div>
  );
}
