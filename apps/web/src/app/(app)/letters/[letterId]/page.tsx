import { isAiFeatureOn } from '@rcms/ai';
import { can, eventCode, placeholderParts } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LetterPreview, logoDataUrl } from '@/components/letter-preview';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { letterFiles } from '@/lib/events/letter-reader';
import { getLetter, getPendingBody, subjectHref } from '@/lib/letters/outgoing';
import {
  archiveLetterAction,
  discardBodyAction,
  draftBodyAction,
  finalizeLetterAction,
  insertBodyAction,
  saveLetterAction,
} from '../actions';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';
// Drafting a body with AI can take a minute.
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
  'invalid',
  'no_template',
  'not_draft',
  'empty_body',
  'placeholders',
  'number_taken',
  'too_long',
  'decided',
  'wrong_kind',
] as const;
const NOTICES = ['saved', 'inserted', 'discarded', 'finalized'] as const;
const card = 'rounded-lg border border-slate-200 bg-white p-5';
const input = 'mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm';
const primary =
  'rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white';
const secondary =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50';

function Marked({ text }: { text: string }) {
  return (
    <>
      {placeholderParts(text).map((p, i) =>
        p.placeholder ? (
          <mark key={i} className="rounded bg-amber-200 px-0.5">
            {p.text}
          </mark>
        ) : (
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

/**
 * One outgoing letter (S8.2, ADR 0038): the person edits it, may ask AI for a
 * body draft with sources, previews it, downloads DOCX or PDF, and marks it
 * final to number it. RCMS never sends it.
 */
export default async function LetterPage({
  params,
  searchParams,
}: {
  params: Promise<{ letterId: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePermission('obligation.read');
  const [{ letterId }, sp] = await Promise.all([params, searchParams]);
  const db = getDb();
  const found = await getLetter(db, session.tenantId, letterId);
  if (!found) notFound();
  const { letter, event, cover, layout, check, template } = found;
  const canWrite = can(session.role, 'obligation.write');
  const draft = letter.status === 'draft';
  const canAi = draft && canWrite && can(session.role, 'ai.review');
  const [t, format, aiOn, files, pending] = await Promise.all([
    getTranslations('letters'),
    getFormatter(),
    canAi ? isAiFeatureOn(db, session.tenantId, 'letter_drafting') : false,
    canAi && event ? letterFiles(db, session.tenantId, event.id) : [],
    canAi ? getPendingBody(db, session.tenantId, letter.id) : null,
  ]);
  const outcome = OUTCOMES.find((o) => o === sp.outcome);
  const problem = PROBLEMS.find((p) => p === sp.problem);
  const notice = NOTICES.find((n) => sp[n] === '1');
  const date = (d: string) =>
    format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const sourceLabel = new Map(pending?.sources.map((s) => [s.id, s.label]) ?? []);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        icon={event ? NAV_ICONS.events : NAV_ICONS.deadlines}
        back={{
          href: subjectHref(letter),
          label: event
            ? t('back', { code: eventCode(event.number), title: event.title })
            : t('backPack', { title: cover?.obligationTitle ?? '' }),
        }}
        title={letter.subject}
        intro={
          draft
            ? t('status.draft', { language: t(`languages.${letter.language}`) })
            : t('status.final', {
                number: letter.letterNumber ?? '',
                date: date(letter.letterDate ?? ''),
                name: found.finalizedByName ?? '—',
              })
        }
      >
        <p className="mt-1 text-xs text-slate-500">{t(event ? 'neverSent' : 'neverSentCover')}</p>
      </PageHeader>

      {problem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`problems.${problem}`)}
          {problem === 'no_template' ? (
            <>
              {' '}
              <Link href="/settings/letter-templates" className="underline">
                {t('openTemplates')}
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {outcome && outcome !== 'ok' ? (
        <p role="alert" className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {t(`outcomes.${outcome}`)}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          {t(`notices.${notice}`)}
        </p>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          {draft && canWrite ? (
            <section className={card}>
              <h2 className="font-semibold">{t('edit.title')}</h2>
              {/* Keyed by the last change, so fields show the saved letter after an insert or save. */}
              <form
                key={letter.updatedAt.toISOString()}
                action={saveLetterAction}
                className="mt-3 space-y-3 text-sm"
              >
                <input type="hidden" name="letterId" value={letter.id} />
                <label className="block">
                  <span className="font-medium">{t('edit.subject')}</span>
                  <input
                    name="subject"
                    required
                    maxLength={500}
                    defaultValue={letter.subject}
                    className={input}
                  />
                </label>
                <label className="block">
                  <span className="font-medium">{t('edit.addressee')}</span>
                  <textarea
                    name="addressee"
                    required
                    rows={3}
                    maxLength={1000}
                    defaultValue={letter.addressee}
                    className={input}
                  />
                </label>
                <label className="block">
                  <span className="font-medium">{t('edit.attachment')}</span>
                  <input
                    name="attachment"
                    maxLength={300}
                    defaultValue={letter.attachment ?? ''}
                    placeholder={t('edit.attachmentHint')}
                    className={input}
                  />
                </label>
                <label className="block">
                  <span className="font-medium">{t('edit.body')}</span>
                  <textarea
                    name="body"
                    rows={16}
                    maxLength={30000}
                    defaultValue={letter.body}
                    className={`${input} font-serif`}
                  />
                  <span className="text-xs text-slate-500">{t('edit.bodyHint')}</span>
                </label>
                <label className="block">
                  <span className="font-medium">{t('edit.cc')}</span>
                  <textarea
                    name="cc"
                    rows={2}
                    maxLength={1000}
                    defaultValue={letter.cc ?? ''}
                    className={input}
                  />
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block">
                    <span className="font-medium">{t('edit.signatoryName')}</span>
                    <input
                      name="signatoryName"
                      maxLength={200}
                      defaultValue={letter.signatoryName ?? ''}
                      placeholder={template?.signatoryName ?? ''}
                      className={input}
                    />
                  </label>
                  <label className="block">
                    <span className="font-medium">{t('edit.signatoryTitle')}</span>
                    <input
                      name="signatoryTitle"
                      maxLength={200}
                      defaultValue={letter.signatoryTitle ?? ''}
                      placeholder={template?.signatoryTitle ?? ''}
                      className={input}
                    />
                  </label>
                </div>
                <p className="text-xs text-slate-500">{t('edit.signatoryHint')}</p>
                <button type="submit" className={primary}>
                  {t('edit.save')}
                </button>
              </form>
            </section>
          ) : null}

          {canAi ? (
            <section
              id="ai"
              className="rounded-lg border border-violet-200 bg-violet-50 p-5 text-sm"
            >
              <h2 className="font-semibold">{t('ai.title')}</h2>
              {!aiOn ? (
                <p className="mt-1 text-slate-700">{t('ai.off')}</p>
              ) : pending ? (
                <div className="mt-2 space-y-3">
                  <p className="text-slate-700">
                    {t('ai.pending', {
                      date: format.dateTime(pending.createdAt, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      }),
                    })}
                  </p>
                  <ol className="space-y-2">
                    {pending.answer.paragraphs.map((p, i) => (
                      <li key={i} className="rounded-md border border-violet-200 bg-white p-3">
                        <p className="font-serif whitespace-pre-line">
                          <Marked text={p.text} />
                        </p>
                        <p className="mt-1 flex flex-wrap gap-1 text-xs">
                          {p.sources.length ? (
                            p.sources.map((s) => (
                              <span
                                key={s}
                                title={sourceLabel.get(s)}
                                className="rounded bg-violet-100 px-1.5 py-0.5 text-violet-900"
                              >
                                {s}
                              </span>
                            ))
                          ) : (
                            <span className="text-amber-800">{t('ai.noSource')}</span>
                          )}
                        </p>
                      </li>
                    ))}
                  </ol>
                  <div>
                    <h3 className="text-xs font-semibold text-slate-600">{t('ai.sources')}</h3>
                    <ul className="mt-1 space-y-0.5 text-xs text-slate-700">
                      {pending.sources.map((s) => (
                        <li key={s.id}>
                          <span className="font-mono">{s.id}</span> ·{' '}
                          {s.id === 'P' ? t('ai.pointsSource') : s.label}
                        </li>
                      ))}
                    </ul>
                  </div>
                  {pending.answer.attachments.length ? (
                    <p className="text-xs text-slate-700">
                      {t('ai.attachments', { ids: pending.answer.attachments.join(', ') })}
                    </p>
                  ) : null}
                  {pending.answer.openQuestions.length ? (
                    <div>
                      <h3 className="text-xs font-semibold text-slate-600">
                        {t('ai.openQuestions')}
                      </h3>
                      <ul className="mt-1 list-disc pl-5 text-xs text-slate-700">
                        {pending.answer.openQuestions.map((q, i) => (
                          <li key={i}>{q}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <p className="text-xs text-slate-600">{t('ai.insertHint')}</p>
                  <div className="flex flex-wrap items-start gap-2">
                    <form action={insertBodyAction}>
                      <input type="hidden" name="letterId" value={letter.id} />
                      <input type="hidden" name="suggestionId" value={pending.id} />
                      <button
                        type="submit"
                        className="rounded-md bg-violet-700 px-3 py-1.5 font-medium text-white"
                      >
                        {t('ai.insert')}
                      </button>
                    </form>
                    <form action={discardBodyAction} className="flex gap-2">
                      <input type="hidden" name="letterId" value={letter.id} />
                      <input type="hidden" name="suggestionId" value={pending.id} />
                      <input
                        name="note"
                        maxLength={1000}
                        placeholder={t('ai.discardNote')}
                        aria-label={t('ai.discardNote')}
                        className="rounded-md border border-slate-300 px-2 py-1.5 text-sm"
                      />
                      <button type="submit" className={secondary}>
                        {t('ai.discard')}
                      </button>
                    </form>
                  </div>
                </div>
              ) : (
                <form action={draftBodyAction} className="mt-2 space-y-3">
                  <input type="hidden" name="letterId" value={letter.id} />
                  <p className="text-slate-700">{t(event ? 'ai.hint' : 'ai.hintCover')}</p>
                  {event ? (
                    <label className="block">
                      <span className="font-medium">{t('ai.file')}</span>
                      <select name="fileId" defaultValue={files[0]?.id ?? ''} className={input}>
                        <option value="">{t('ai.noFile')}</option>
                        {files.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.fileName}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  <label className="block">
                    <span className="font-medium">{t('ai.points')}</span>
                    <textarea
                      name="points"
                      rows={6}
                      maxLength={10000}
                      placeholder={t('ai.pointsHint')}
                      className={input}
                    />
                  </label>
                  <p className="text-xs text-slate-600">{t('ai.privacy')}</p>
                  <button
                    type="submit"
                    className="rounded-md bg-violet-700 px-3 py-1.5 font-medium text-white"
                  >
                    {t('ai.draft')}
                  </button>
                </form>
              )}
            </section>
          ) : null}
        </div>

        <div className="space-y-6">
          <section className={card}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">{t('preview')}</h2>
              {layout ? (
                <div className="flex gap-2 text-sm">
                  <a href={`/letters/${letter.id}/export?format=docx`} className={secondary}>
                    {t('download.docx')}
                  </a>
                  <a href={`/letters/${letter.id}/export?format=pdf`} className={secondary}>
                    {t('download.pdf')}
                  </a>
                </div>
              ) : null}
            </div>
            <div className="mt-3">
              {layout ? (
                <LetterPreview
                  letter={layout}
                  label={t('preview')}
                  logoSrc={logoDataUrl(template?.logo ?? null)}
                  draftMark={draft ? t('draftMark') : null}
                />
              ) : (
                <p className="text-sm text-slate-600">
                  {t('problems.no_template')}{' '}
                  <Link href="/settings/letter-templates" className="underline">
                    {t('openTemplates')}
                  </Link>
                </p>
              )}
            </div>
          </section>

          {draft && canWrite && check ? (
            <section className={card}>
              <h2 className="font-semibold">{t('finalize.title')}</h2>
              <p className="mt-1 text-sm text-slate-600">{t('finalize.hint')}</p>
              {check.problem === 'placeholders' ? (
                <div className="mt-2 text-sm text-amber-900">
                  <p>{t('finalize.placeholders')}</p>
                  <ul className="mt-1 flex flex-wrap gap-1">
                    {check.placeholders.map((p) => (
                      <li key={p}>
                        <mark className="rounded bg-amber-200 px-1">{p}</mark>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : check.problem === 'empty_body' ? (
                <p className="mt-2 text-sm text-amber-900">{t('problems.empty_body')}</p>
              ) : (
                <form action={finalizeLetterAction} className="mt-3">
                  <input type="hidden" name="letterId" value={letter.id} />
                  <button type="submit" className={primary}>
                    {t('finalize.button')}
                  </button>
                </form>
              )}
              <form action={archiveLetterAction} className="mt-4">
                <input type="hidden" name="letterId" value={letter.id} />
                <button type="submit" className="text-sm text-red-700 underline">
                  {t('archive')}
                </button>
              </form>
            </section>
          ) : null}

          {!draft && canWrite && event ? (
            <section className="rounded-lg border border-sky-200 bg-sky-50 p-5 text-sm">
              <h2 className="font-semibold">{t('sent.title')}</h2>
              <p className="mt-1">{t('sent.hint')}</p>
              <Link
                href={`/events/new?parent=${event.id}&kind=letter_out&letter=${letter.id}`}
                className="mt-2 inline-block text-sky-800 underline"
              >
                {t('sent.action')}
              </Link>
            </section>
          ) : null}
          {!draft && canWrite && cover ? (
            <section className="rounded-lg border border-sky-200 bg-sky-50 p-5 text-sm">
              <h2 className="font-semibold">{t('sent.title')}</h2>
              <p className="mt-1">{t('sent.coverHint')}</p>
              <Link
                href={`/deadlines/${cover.id}/pack`}
                className="mt-2 inline-block text-sky-800 underline"
              >
                {t('sent.coverAction')}
              </Link>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}
