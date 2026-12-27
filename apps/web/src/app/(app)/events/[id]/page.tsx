import {
  can,
  EVENT_STATUSES,
  eventCode,
  EXPECTS_REPLY,
  followUpPrompts,
  LETTER_LANGUAGES,
  obligationCode,
  type EventKind,
  type EventStatus,
  jakartaToday,
} from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listEventFiles } from '@/lib/events/files';
import { letterDraftStatus } from '@/lib/events/letter-reader';
import { eventFormOptions, getEvent } from '@/lib/events/service';
import { listEventLetters } from '@/lib/letters/outgoing';
import { createLetterAction } from '../../letters/actions';
import { archiveEventAction, setEventStatusAction, updateEventAction } from '../actions';
import { archiveEventFileAction } from '../file-actions';
import { EventFileForm } from './event-file-form';
import { EventFields } from '../event-fields';
import { EventForm } from '../event-form';
import { ResponseCountdown } from '../countdown';
import { EventStatusBadge } from '../status-badge';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const card = 'rounded-lg border border-slate-200 bg-white p-5';

/** One regulator interaction: details, status, the chain of follow-ups (S5.1). */
export default async function EventPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ letterProblem?: string }>;
}) {
  const session = await requirePermission('obligation.read');
  const [{ id }, { letterProblem }] = await Promise.all([params, searchParams]);
  const db = getDb();
  const e = await getEvent(db, session.tenantId, id);
  if (!e || e.archivedAt) notFound();
  const canWrite = can(session.role, 'obligation.write');
  // The AI letter reader (S7.5) is for letters received, not ones the company sent.
  const canReadLetter =
    canWrite && can(session.role, 'ai.review') && e.kind !== 'letter_out' && e.kind !== 'meeting';
  const answersByLetter = EXPECTS_REPLY.includes(e.kind);
  const [t, tl, format, options, files, letterDraft, letters] = await Promise.all([
    getTranslations('events'),
    getTranslations('letters'),
    getFormatter(),
    eventFormOptions(db, session.tenantId),
    listEventFiles(db, session.tenantId, e.id),
    canReadLetter ? letterDraftStatus(db, session.tenantId, e.id) : null,
    answersByLetter ? listEventLetters(db, session.tenantId, e.id) : [],
  ]);
  const letterProblemText =
    letterProblem === 'no_template' || letterProblem === 'invalid' || letterProblem === 'not_found'
      ? tl(`problems.${letterProblem}`)
      : null;
  const today = jakartaToday(new Date());
  const prompts = followUpPrompts(e, e.children);
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' }) : '—';
  const facts: [string, React.ReactNode][] = [
    [t('fields.kind'), t(`kinds.${e.kind}`)],
    [
      t('fields.regulator'),
      e.issuerShortName ? `${e.issuerShortName} · ${e.issuerName}` : e.issuerName,
    ],
    [t('fields.referenceNo'), e.referenceNo ?? '—'],
    [t('fields.occurredOn'), date(e.occurredOn)],
    [t('fields.legalEntity'), e.legalEntityName],
    [t('fields.pic'), e.picName ?? '—'],
    [t('fields.regulatorContact'), e.regulatorContact ?? '—'],
    [t('detail.loggedBy'), e.createdByName ?? '—'],
  ];
  const related = (r: {
    id: string;
    number: number;
    title: string;
    kind: EventKind;
    occurredOn: string;
    status: EventStatus;
  }) => (
    <li key={r.id} className="py-2">
      <span className="font-mono text-xs text-slate-500">{eventCode(r.number)}</span>{' '}
      <Link href={`/events/${r.id}`} className="underline">
        {r.title}
      </Link>
      <span className="block text-xs text-slate-500">
        {t(`kinds.${r.kind}`)} · {date(r.occurredOn)} · {t(`statuses.${r.status}`)}
      </span>
    </li>
  );

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        icon={NAV_ICONS.events}
        back={{ href: '/events', label: t('back') }}
        meta={<span className="font-mono">{eventCode(e.number)}</span>}
        title={e.title}
      >
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <EventStatusBadge status={e.status} label={t(`statuses.${e.status}`)} />
          {e.closedOn ? (
            <span className="text-xs text-slate-500">
              {t('detail.closedOn', { date: date(e.closedOn) })}
            </span>
          ) : null}
        </div>
      </PageHeader>

      <div className="mt-6 grid gap-6 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-6">
          <section className={card}>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              {facts.map(([k, v]) => (
                <div key={k}>
                  <dt className="text-xs text-slate-500">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            {e.description ? (
              <p className="mt-4 whitespace-pre-line text-sm text-slate-700">{e.description}</p>
            ) : null}
          </section>

          <section className={card}>
            <h2 className="font-semibold">{t('files.title')}</h2>
            {files.length ? (
              <ul className="mt-2 divide-y divide-slate-100 text-sm">
                {files.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                    <span>
                      <a href={`/events/files/${f.id}`} className="text-sky-800 underline">
                        {f.fileName}
                      </a>
                      {f.description ? (
                        <span className="block text-xs text-slate-600">{f.description}</span>
                      ) : null}
                      <span className="block text-xs text-slate-500">
                        {t('files.added', {
                          name: f.createdByName ?? '—',
                          date: format.dateTime(f.createdAt, { dateStyle: 'medium' }),
                          size: Math.max(1, Math.round(f.sizeBytes / 1024)),
                        })}
                      </span>
                    </span>
                    {canWrite ? (
                      <form action={archiveEventFileAction}>
                        <input type="hidden" name="fileId" value={f.id} />
                        <input type="hidden" name="eventId" value={e.id} />
                        <button type="submit" className="text-xs text-red-700 underline">
                          {t('files.archive')}
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-slate-500">{t('files.none')}</p>
            )}
            {canWrite ? <EventFileForm eventId={e.id} /> : null}
          </section>

          <section className={card}>
            <h2 className="font-semibold">{t('detail.chain')}</h2>
            {e.parent ? (
              <>
                <h3 className="mt-3 text-xs font-medium text-slate-500">{t('detail.parent')}</h3>
                <ul>{related(e.parent)}</ul>
              </>
            ) : null}
            <h3 className="mt-3 text-xs font-medium text-slate-500">{t('detail.followUps')}</h3>
            {e.children.length ? (
              <ul className="divide-y divide-slate-100">{e.children.map(related)}</ul>
            ) : (
              <p className="mt-1 text-sm text-slate-500">{t('detail.noFollowUps')}</p>
            )}
            {canWrite ? (
              <Link
                href={`/events/new?parent=${e.id}`}
                className="mt-3 inline-block text-sm text-sky-800 underline"
              >
                {t('detail.addFollowUp')}
              </Link>
            ) : null}
          </section>

          {canWrite ? (
            <section className={card}>
              <details>
                <summary className="cursor-pointer font-semibold">{t('detail.edit')}</summary>
                <EventForm
                  action={updateEventAction}
                  className="mt-4 space-y-4"
                  doneText={t('detail.saved')}
                >
                  <input type="hidden" name="id" value={e.id} />
                  <EventFields
                    options={options}
                    values={{ ...e, responseRisk: e.response?.riskRating ?? null }}
                  />
                  <button
                    type="submit"
                    className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white"
                  >
                    {t('save')}
                  </button>
                </EventForm>
              </details>
            </section>
          ) : null}
        </div>

        <aside className="space-y-6">
          {canReadLetter ? (
            <section className="rounded-lg border border-violet-200 bg-violet-50 p-5 text-sm">
              <h2 className="font-semibold">{t('letter.card.title')}</h2>
              <p className="mt-1 text-slate-700">
                {letterDraft?.status === 'pending'
                  ? t('letter.card.pending')
                  : letterDraft?.status === 'accepted' && letterDraft.decidedAt
                    ? t('letter.card.applied', {
                        date: format.dateTime(letterDraft.decidedAt, { dateStyle: 'medium' }),
                      })
                    : t('letter.card.hint')}
              </p>
              <Link
                href={`/events/${e.id}/letter`}
                className="mt-2 inline-block rounded-md bg-violet-700 px-3 py-1.5 font-medium text-white"
              >
                {letterDraft?.status === 'pending'
                  ? t('letter.card.review')
                  : letterDraft
                    ? t('letter.card.again')
                    : t('letter.card.open')}
              </Link>
            </section>
          ) : null}
          {answersByLetter && (canWrite || letters.length) ? (
            <section id="letters" className={card}>
              <h2 className="font-semibold">{tl('card.title')}</h2>
              <p className="mt-1 text-sm text-slate-600">{tl('card.hint')}</p>
              {letters.length ? (
                <ul className="mt-2 divide-y divide-slate-100 text-sm">
                  {letters.map((l) => (
                    <li key={l.id} className="py-2">
                      <Link href={`/letters/${l.id}`} className="text-sky-800 underline">
                        {l.subject}
                      </Link>
                      <span className="block text-xs text-slate-500">
                        {l.status === 'final'
                          ? tl('card.final', {
                              number: l.letterNumber ?? '',
                              date: date(l.letterDate),
                            })
                          : tl('card.draft', { language: tl(`languages.${l.language}`) })}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {letterProblemText ? (
                <p role="alert" className="mt-2 text-sm text-red-800">
                  {letterProblemText}{' '}
                  {letterProblem === 'no_template' ? (
                    <Link href="/settings/letter-templates" className="underline">
                      {tl('openTemplates')}
                    </Link>
                  ) : null}
                </p>
              ) : null}
              {canWrite ? (
                <form
                  action={createLetterAction}
                  className="mt-3 flex flex-wrap items-center gap-2"
                >
                  <input type="hidden" name="eventId" value={e.id} />
                  <select
                    name="language"
                    defaultValue="id"
                    aria-label={tl('card.language')}
                    className="rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm"
                  >
                    {LETTER_LANGUAGES.map((l) => (
                      <option key={l} value={l}>
                        {tl(`languages.${l}`)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white"
                  >
                    {tl('card.start')}
                  </button>
                </form>
              ) : null}
            </section>
          ) : null}
          <section className={card}>
            <h2 className="font-semibold">{t('response.title')}</h2>
            {e.respondByOn ? (
              <div className="mt-2 space-y-1 text-sm">
                <p>{t('response.dueOn', { date: date(e.respondByOn) })}</p>
                <ResponseCountdown respondByOn={e.respondByOn} status={e.status} today={today} />
                {e.response ? (
                  <p>
                    <Link href={`/obligations/${e.response.id}`} className="text-sky-800 underline">
                      {e.response.status === 'draft'
                        ? t('response.obligationDraft', { code: obligationCode(e.response.number) })
                        : t('response.obligation', { code: obligationCode(e.response.number) })}
                    </Link>
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="mt-2 text-sm text-slate-500">{t('response.none')}</p>
            )}
          </section>
          {prompts.length ? (
            <section className="rounded-lg border border-sky-200 bg-sky-50 p-5 text-sm">
              <h2 className="font-semibold">{t('prompts.title')}</h2>
              {prompts.map((p) => (
                <p key={p} className="mt-2">
                  {t(`prompts.${p}`)}
                  {p === 'log_reply' && canWrite ? (
                    <Link
                      href={`/events/new?parent=${e.id}&kind=letter_out`}
                      className="mt-1 block text-sky-800 underline"
                    >
                      {t('prompts.log_replyAction')}
                    </Link>
                  ) : null}
                </p>
              ))}
            </section>
          ) : null}
          {canWrite ? (
            <section className={card}>
              <h2 className="font-semibold">{t('fields.status')}</h2>
              <EventForm action={setEventStatusAction} className="mt-3 space-y-3">
                <input type="hidden" name="id" value={e.id} />
                <select
                  name="status"
                  defaultValue={e.status}
                  aria-label={t('fields.status')}
                  className="block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {EVENT_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {t(`statuses.${s}`)}
                    </option>
                  ))}
                </select>
                <label className="block text-sm">
                  <span className="text-xs text-slate-500">{t('detail.closedOnLabel')}</span>
                  <input
                    name="closedOn"
                    type="date"
                    defaultValue={e.closedOn ?? jakartaToday(new Date())}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </label>
                <button
                  type="submit"
                  className="rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white"
                >
                  {t('detail.updateStatus')}
                </button>
              </EventForm>
            </section>
          ) : null}
          {canWrite ? (
            <section className={card}>
              <form action={archiveEventAction}>
                <input type="hidden" name="id" value={e.id} />
                <button type="submit" className="text-sm text-red-700 underline">
                  {t('detail.archive')}
                </button>
              </form>
              <p className="mt-1 text-xs text-slate-500">{t('detail.archiveHint')}</p>
            </section>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
