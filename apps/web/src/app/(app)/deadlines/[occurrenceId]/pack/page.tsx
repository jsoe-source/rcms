import { can, canChangeEvidence, LETTER_LANGUAGES, obligationCode } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { listOccurrenceLetters } from '@/lib/letters/outgoing';
import { getSubmissionPack } from '@/lib/submissions/service';
import { createCoverNoteAction, setItemCheckAction } from './actions';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const card = 'rounded-lg border border-slate-200 bg-white p-5';
const input = 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm';
const PROBLEMS = ['invalid', 'not_found', 'locked', 'not_assigned'] as const;
const LETTER_PROBLEMS = ['no_template', 'invalid', 'not_found'] as const;

/** The submission pack for one deadline: required items ticked off, evidence and the cover note. */
export default async function SubmissionPackPage({
  params,
  searchParams,
}: {
  params: Promise<{ occurrenceId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePermission('obligation.read');
  const [{ occurrenceId }, sp] = await Promise.all([params, searchParams]);
  const db = getDb();
  const pack = await getSubmissionPack(db, session.tenantId, occurrenceId);
  if (!pack) notFound();
  const [t, tl, to, format, letters] = await Promise.all([
    getTranslations('pack'),
    getTranslations('letters'),
    getTranslations('obligations'),
    getFormatter(),
    listOccurrenceLetters(db, session.tenantId, occurrenceId),
  ]);
  const { occurrence: occ, obligation: o } = pack;
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'long', timeZone: 'UTC' }) : '—';
  // A PIC-role user ticks only on obligations assigned to them (checked again on the server).
  const assigned =
    session.role !== 'pic' || [o.picUserId, o.backupPicUserId].includes(session.user.id);
  const canTick =
    assigned && can(session.role, 'obligation.submit') && canChangeEvidence(occ.status);
  const canWrite = can(session.role, 'obligation.write');
  const problem = PROBLEMS.find((p) => p === sp.problem);
  const letterProblem = LETTER_PROBLEMS.find((p) => p === sp.letterProblem);
  const total = pack.items.length;
  const fileName = new Map(pack.evidence.map((f) => [f.id, f.fileName]));

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        icon={NAV_ICONS.deadlines}
        back={{
          href: `/obligations/${o.id}`,
          label: t('back', { code: obligationCode(o.number), title: o.title }),
        }}
        title={t('title', { title: o.title })}
        intro={
          <>
            {t('due', { date: date(occ.dueOn) })}
            {' · '}
            {to(`occurrences.statuses.${occ.status}`)}
            {pack.regulator ? ` · ${t('to', { name: pack.regulator.name })}` : null}
          </>
        }
      />

      {problem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`problems.${problem}`)}
        </p>
      ) : sp.saved === '1' ? (
        <p role="status" className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          {t('saved')}
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_20rem]">
        <section id="items" className={card}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-semibold">{t('items.title')}</h2>
            {total ? (
              <p className="text-sm text-slate-600">
                {t('items.progress', { ready: pack.ready, total })}
              </p>
            ) : null}
          </div>
          {total ? (
            <div
              className="mt-2 h-2 rounded-full bg-slate-100"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={pack.ready}
            >
              <div
                className="h-2 rounded-full bg-emerald-600"
                style={{ width: `${Math.round((pack.ready / total) * 100)}%` }}
              />
            </div>
          ) : null}
          <p className="mt-2 text-sm text-slate-600">{t('items.hint')}</p>
          {!canChangeEvidence(occ.status) ? (
            <p className="mt-2 text-sm text-amber-900">{t('items.locked')}</p>
          ) : null}
          {total === 0 ? (
            <p className="mt-3 text-sm text-slate-500">
              {t('items.empty')}{' '}
              <Link href={`/obligations/${o.id}#required-items`} className="underline">
                {t('items.define')}
              </Link>
            </p>
          ) : (
            <ol className="mt-3 divide-y divide-slate-100">
              {pack.items.map((item, i) => (
                <li key={item.id} className="py-3 text-sm">
                  <div className="flex items-start gap-2">
                    <span
                      aria-hidden
                      className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-xs ${
                        item.check ? 'bg-emerald-600 text-white' : 'border border-slate-300'
                      }`}
                    >
                      {item.check ? '✓' : ''}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium">
                        {i + 1}. {item.label}
                      </p>
                      {item.check ? (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {t('items.readyBy', {
                            name: item.check.checkedByName ?? '—',
                            at: format.dateTime(item.check.checkedAt, { dateStyle: 'medium' }),
                          })}
                          {item.check.evidenceId
                            ? ` · ${t('items.file', { name: fileName.get(item.check.evidenceId) ?? '—' })}`
                            : ''}
                          {item.check.note ? ` · ${item.check.note}` : ''}
                        </p>
                      ) : (
                        <p className="mt-0.5 text-xs text-slate-500">{t('items.notReady')}</p>
                      )}
                      {canTick ? (
                        <form
                          action={setItemCheckAction}
                          className="mt-2 flex flex-wrap items-center gap-2"
                        >
                          <input type="hidden" name="occurrenceId" value={occ.id} />
                          <input type="hidden" name="itemId" value={item.id} />
                          <select
                            name="evidenceId"
                            defaultValue={item.check?.evidenceId ?? ''}
                            aria-label={t('items.fileLabel')}
                            className={input}
                          >
                            <option value="">{t('items.noFile')}</option>
                            {pack.evidence.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.fileName}
                              </option>
                            ))}
                          </select>
                          <input
                            name="note"
                            defaultValue={item.check?.note ?? ''}
                            maxLength={500}
                            placeholder={t('items.note')}
                            aria-label={t('items.note')}
                            className={`${input} min-w-40 flex-1`}
                          />
                          <button
                            type="submit"
                            name="checked"
                            value="1"
                            className="rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white"
                          >
                            {item.check ? t('items.update') : t('items.markReady')}
                          </button>
                          {item.check ? (
                            <button
                              type="submit"
                              name="checked"
                              value="0"
                              className="text-sm text-red-700 underline"
                            >
                              {t('items.unmark')}
                            </button>
                          ) : null}
                        </form>
                      ) : null}
                    </div>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <div className="space-y-6">
          <section id="cover" className={card}>
            <h2 className="font-semibold">{t('cover.title')}</h2>
            <p className="mt-1 text-sm text-slate-600">{t('cover.hint')}</p>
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
                    <span className="mt-1 flex gap-3 text-xs">
                      <a href={`/letters/${l.id}/export?format=pdf`} className="underline">
                        PDF
                      </a>
                      <a href={`/letters/${l.id}/export?format=docx`} className="underline">
                        Word
                      </a>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {letterProblem ? (
              <p role="alert" className="mt-2 text-sm text-red-800">
                {tl(`problems.${letterProblem}`)}{' '}
                {letterProblem === 'no_template' ? (
                  <Link href="/settings/letter-templates" className="underline">
                    {tl('openTemplates')}
                  </Link>
                ) : null}
              </p>
            ) : null}
            {canWrite ? (
              <form
                action={createCoverNoteAction}
                className="mt-3 flex flex-wrap items-center gap-2"
              >
                <input type="hidden" name="occurrenceId" value={occ.id} />
                <select
                  name="language"
                  defaultValue="id"
                  aria-label={tl('card.language')}
                  className={input}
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
                  {t('cover.start')}
                </button>
              </form>
            ) : null}
          </section>

          <section className={card}>
            <h2 className="font-semibold">{t('evidence.title')}</h2>
            {pack.evidence.length ? (
              <ul className="mt-2 space-y-1 text-sm">
                {pack.evidence.map((f) => (
                  <li key={f.id}>
                    <a href={`/evidence/${f.id}`} className="text-sky-800 underline">
                      {f.fileName}
                    </a>
                    {f.description ? (
                      <span className="block text-xs text-slate-500">{f.description}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-1 text-sm text-slate-500">{t('evidence.none')}</p>
            )}
            <Link
              href={`/obligations/${o.id}`}
              className="mt-3 inline-block text-sm text-sky-800 underline"
            >
              {t('evidence.manage')}
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}
