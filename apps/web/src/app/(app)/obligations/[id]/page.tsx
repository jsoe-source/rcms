import {
  actionsFor,
  activationProblems,
  can,
  canChangeEvidence,
  formatReminderDays,
  isEditable,
  isOccurrenceOverdue,
  isSelfApproval,
  jakartaToday,
  OCCURRENCE_ACTIONS,
  documentCode,
  obligationCode,
  eventCode,
} from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Fragment } from 'react';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getReminderPolicies } from '@/lib/reminders/service';
import { getDb } from '@/lib/db';
import { getObligation, obligationHistory } from '@/lib/obligations/service';
import { listEvidence } from '@/lib/occurrences/evidence';
import { getCompanySettings, listOccurrences } from '@/lib/occurrences/service';
import { archiveEvidenceAction } from '../evidence-actions';
import { packProgress } from '@/lib/submissions/service';
import { RiskBadge, StatusBadge } from '../badges';
import { EvidenceForm } from './evidence-form';
import { OccurrenceActions } from './occurrence-actions';
import { RequiredItems } from './required-items';
import { StatusButtons } from './status-buttons';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

/** Audit field keys → form label keys, for the history list. */
const FIELD_LABELS: Record<string, string> = {
  title: 'title',
  description: 'description',
  legalEntityId: 'legalEntity',
  sourceDocumentId: 'document',
  sourceClauseId: 'clause',
  sourceAttachmentId: 'attachment',
  departmentId: 'department',
  picUserId: 'pic',
  backupPicUserId: 'backupPic',
  frequency: 'frequency',
  firstDueOn: 'firstDueOn',
  businessDayRule: 'businessDayRule',
  riskRating: 'risk',
  evidenceRequired: 'evidence',
  reminderDays: 'reminders',
};

export default async function ObligationPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const session = await requirePermission('obligation.read');
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const db = getDb();
  const o = await getObligation(db, session.tenantId, id);
  if (!o) notFound();
  const showHistory = can(session.role, 'audit.read');
  const [t, tp, format, history, occurrences, company, reminderDefaults] = await Promise.all([
    getTranslations('obligations'),
    getTranslations('pack'),
    getFormatter(),
    showHistory ? obligationHistory(db, session.tenantId, id) : Promise.resolve([]),
    listOccurrences(db, session.tenantId, id),
    getCompanySettings(db, session.tenantId),
    getReminderPolicies(db, session.tenantId),
  ]);
  const canWrite = can(session.role, 'obligation.write') && isEditable(o.status);
  const missing = o.status === 'draft' ? activationProblems(o, company) : [];
  const today = jakartaToday(new Date());
  // A PIC-role user acts only on obligations assigned to them (checked again on the server).
  const assigned =
    session.role !== 'pic' || [o.picUserId, o.backupPicUserId].includes(session.user.id);
  const allowedActions = (occ: (typeof occurrences)[number]) =>
    assigned
      ? actionsFor(occ.status).filter(
          (a) =>
            can(session.role, OCCURRENCE_ACTIONS[a].permission) &&
            // Maker-checker (S3.4): the submitter never approves their own work.
            !(
              occ.status === 'submitted' && isSelfApproval(a, occ.statusChangedBy, session.user.id)
            ),
        )
      : [];
  const [evidenceByOccurrence, progress] = await Promise.all([
    listEvidence(
      db,
      session.tenantId,
      occurrences.map((occ) => occ.id),
    ),
    packProgress(
      db,
      session.tenantId,
      occurrences.map((occ) => occ.id),
    ),
  ]);
  const canAddEvidence = assigned && can(session.role, 'obligation.submit');
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'long' }) : '—';
  const label = (key: string) => t(`form.${(FIELD_LABELS[key] ?? 'title') as 'title'}`);

  // The schedule that applies: the obligation's own, else the company's for its risk.
  const companyDays = reminderDefaults[o.riskRating];
  const reminderText =
    o.reminderDays !== null
      ? o.reminderDays.length
        ? t('detail.remindersCustom', { days: formatReminderDays(o.reminderDays) })
        : t('form.reminderModes.none')
      : companyDays === undefined
        ? t('detail.remindersUnset')
        : companyDays.length
          ? t('detail.remindersCompany', { days: formatReminderDays(companyDays) })
          : t('form.reminderModes.none');
  const facts: [string, React.ReactNode][] = [
    [t('form.pic'), o.picName ?? '—'],
    [t('form.backupPic'), o.backupPicName ?? '—'],
    [t('form.department'), o.departmentName ?? '—'],
    [t('form.legalEntity'), o.legalEntityName ?? '—'],
    [t('form.frequency'), t(`frequencies.${o.frequency}`)],
    [t('form.firstDueOn'), date(o.firstDueOn)],
    [
      t('form.businessDayRule'),
      o.businessDayRule ? t(`businessDayRules.${o.businessDayRule}`) : '—',
    ],
    [t('detail.origin'), t(`origins.${o.origin}`)],
    ...(o.staffLicensePersonId
      ? ([
          [
            t('detail.staffLicense'),
            <Link
              key="staff-license"
              href={`/people/${o.staffLicensePersonId}`}
              className="text-sky-800 underline"
            >
              {o.staffLicenseTypeName} · {o.staffLicensePersonName}
            </Link>,
          ],
        ] as [string, React.ReactNode][])
      : []),
    ...(o.regulatoryEventId && o.eventNumber !== null
      ? ([
          [
            t('detail.regulatoryEvent'),
            <Link
              key="regulatory-event"
              href={`/events/${o.regulatoryEventId}`}
              className="text-sky-800 underline"
            >
              {eventCode(o.eventNumber)} · {o.eventTitle}
            </Link>,
          ],
        ] as [string, React.ReactNode][])
      : []),
    [t('form.reminders'), reminderText],
  ];

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        icon={NAV_ICONS.obligations}
        back={{ href: '/obligations', label: <>← {t('detail.back')}</> }}
        meta={<span className="font-mono">{obligationCode(o.number)}</span>}
        title={o.title}
        actions={
          canWrite ? (
            <Link
              href={`/obligations/${o.id}/edit`}
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50"
            >
              {t('detail.edit')}
            </Link>
          ) : null
        }
      >
        <div className="mt-2 flex gap-2">
          <StatusBadge status={o.status} label={t(`statuses.${o.status}`)} />
          <RiskBadge
            risk={o.riskRating}
            label={`${t('form.risk')}: ${t(`risks.${o.riskRating}`)}`}
          />
        </div>
      </PageHeader>

      {o.description ? (
        <p className="mt-4 whitespace-pre-line text-slate-700">{o.description}</p>
      ) : null}

      {missing.length ? (
        <div className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">{t('detail.missing')}</p>
          <ul className="mt-1 list-disc pl-5">
            {missing.map((p) => (
              <li key={p}>{t(`problems.${p}`)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <dl className="mt-6 grid gap-x-8 gap-y-3 rounded-lg border border-slate-200 bg-white p-5 text-sm sm:grid-cols-2">
        {facts.map(([k, value]) => (
          <div key={k}>
            <dt className="text-slate-500">{k}</dt>
            <dd className="mt-0.5 font-medium">{value}</dd>
          </div>
        ))}
        <div className="sm:col-span-2">
          <dt className="text-slate-500">{t('form.evidence')}</dt>
          <dd className="mt-0.5 whitespace-pre-line">{o.evidenceRequired ?? '—'}</dd>
        </div>
      </dl>

      <section className="mt-6 rounded-lg border border-slate-200 bg-white p-5 text-sm">
        <h2 className="text-slate-500">{t('detail.source')}</h2>
        {o.sourceDocumentId ? (
          <div className="mt-1">
            <span className="mr-2 font-mono text-xs text-slate-500">
              {o.documentNumber ? documentCode(o.documentNumber) : null}
            </span>
            <Link href={`/documents/${o.sourceDocumentId}`} className="font-medium underline">
              {o.documentTitle}
            </Link>
            {o.clauseReference ? (
              <blockquote className="mt-2 border-l-2 border-slate-300 pl-3 text-slate-700">
                <p className="font-medium">{o.clauseReference}</p>
                <p className="mt-1 whitespace-pre-line">{o.clauseText}</p>
              </blockquote>
            ) : null}
            {o.sourceAttachmentId ? (
              <p className="mt-2">
                <span className="text-slate-500">{t('form.attachment')}:</span>{' '}
                <a
                  href={`/documents/${o.sourceDocumentId}/attachments/${o.sourceAttachmentId}`}
                  className="font-medium underline"
                >
                  {o.attachmentTypeName}: {o.attachmentTitle ?? o.attachmentFileName}
                </a>
              </p>
            ) : null}
          </div>
        ) : (
          <p className="mt-1">{t('detail.noSource')}</p>
        )}
      </section>

      <RequiredItems
        tenantId={session.tenantId}
        role={session.role}
        obligationId={o.id}
        hasClause={Boolean(o.clauseReference)}
        editable={isEditable(o.status)}
        problem={sp.itemProblem}
        outcome={sp.itemOutcome}
      />

      <section className="mt-6">
        <h2 className="text-lg font-semibold">{t('occurrences.title')}</h2>
        {occurrences.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t('occurrences.empty')}</p>
        ) : (
          <>
            {/* On phones each deadline stacks as a card, so its buttons stay on screen. */}
            <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white">
              <table className="w-full text-sm max-sm:block">
                <thead className="bg-slate-50 text-left text-slate-500 max-sm:hidden">
                  <tr>
                    <th className="px-4 py-2 font-medium">{t('occurrences.due')}</th>
                    <th className="px-4 py-2 font-medium">{t('occurrences.status')}</th>
                    <th className="px-4 py-2 font-medium">{t('occurrences.lastChange')}</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="max-sm:block">
                  {occurrences.map((occ) => {
                    const overdue = isOccurrenceOverdue(occ, today);
                    const actions = allowedActions(occ);
                    const files = evidenceByOccurrence.get(occ.id) ?? [];
                    const editable = canAddEvidence && canChangeEvidence(occ.status);
                    return (
                      <Fragment key={occ.id}>
                        <tr className="border-t border-slate-100 align-top max-sm:block max-sm:py-2">
                          <td className="px-4 py-2 max-sm:block max-sm:py-1">
                            {occ.dueOn ? (
                              <span className="font-medium">{date(occ.dueOn)}</span>
                            ) : (
                              <span className="text-amber-800">
                                {t('occurrences.pending', { year: occ.nominalOn.slice(0, 4) })}
                              </span>
                            )}
                            {occ.dueOn && occ.dueOn !== occ.nominalOn ? (
                              <p className="text-xs text-slate-500">
                                {t('occurrences.moved', { date: date(occ.nominalOn) })}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-4 py-2 max-sm:block max-sm:py-1">
                            <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-medium">
                              {t(`occurrences.statuses.${occ.status}`)}
                            </span>
                            {overdue ? (
                              <span className="ml-2 rounded bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">
                                {t('occurrences.overdue')}
                              </span>
                            ) : null}
                          </td>
                          <td
                            className={`px-4 py-2 text-xs text-slate-600 max-sm:py-1 ${occ.statusChangedAt ? 'max-sm:block' : 'max-sm:hidden'}`}
                          >
                            {occ.statusChangedAt ? (
                              <>
                                {occ.statusChangedByName ?? t('detail.system')}
                                {' · '}
                                {format.dateTime(occ.statusChangedAt, { dateStyle: 'medium' })}
                                {occ.statusNote ? (
                                  <p className="mt-0.5 whitespace-pre-line">{occ.statusNote}</p>
                                ) : null}
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-4 py-2 max-sm:block max-sm:py-1">
                            {actions.length ? (
                              <OccurrenceActions
                                id={occ.id}
                                obligationId={o.id}
                                actions={actions}
                              />
                            ) : null}
                            <Link
                              href={`/deadlines/${occ.id}/pack`}
                              className="mt-1 block text-xs text-sky-800 underline"
                            >
                              {progress.get(occ.id)
                                ? tp('link', progress.get(occ.id)!)
                                : tp('linkEmpty')}
                            </Link>
                            {occ.status === 'submitted' &&
                            occ.statusChangedBy === session.user.id &&
                            can(session.role, 'obligation.approve') ? (
                              <p className="mt-1 text-xs text-slate-500">
                                {t('evidence.otherApprover')}
                              </p>
                            ) : null}
                          </td>
                        </tr>
                        {files.length || editable ? (
                          <tr className="text-xs max-sm:block">
                            <td colSpan={4} className="px-4 pb-3 max-sm:block">
                              <div className="rounded-md bg-slate-50 px-3 py-2">
                                <p className="font-medium text-slate-600">
                                  {t('evidence.title')}
                                  {canChangeEvidence(occ.status) ? null : (
                                    <span className="ml-2 font-normal text-slate-500">
                                      {t(
                                        occ.status === 'submitted'
                                          ? 'evidence.fixed'
                                          : 'evidence.locked',
                                      )}
                                    </span>
                                  )}
                                </p>
                                {files.length === 0 ? (
                                  <p className="mt-1 text-slate-500">{t('evidence.none')}</p>
                                ) : (
                                  <ul className="mt-1 space-y-1">
                                    {files.map((f) => (
                                      <li key={f.id} className="flex flex-wrap items-center gap-2">
                                        <a
                                          href={`/evidence/${f.id}`}
                                          className="font-medium text-sky-800 underline-offset-2 hover:underline"
                                        >
                                          {f.fileName}
                                        </a>
                                        {f.description ? (
                                          <span className="text-slate-600">{f.description}</span>
                                        ) : null}
                                        <span className="text-slate-500">
                                          {f.createdByName ?? t('detail.system')} ·{' '}
                                          {format.dateTime(f.createdAt, { dateStyle: 'medium' })}
                                        </span>
                                        {editable ? (
                                          <form action={archiveEvidenceAction}>
                                            <input type="hidden" name="evidenceId" value={f.id} />
                                            <input type="hidden" name="obligationId" value={o.id} />
                                            <button
                                              type="submit"
                                              className="text-slate-500 underline-offset-2 hover:underline"
                                            >
                                              {t('evidence.remove')}
                                            </button>
                                          </form>
                                        ) : null}
                                      </li>
                                    ))}
                                  </ul>
                                )}
                                {editable ? (
                                  <>
                                    {o.evidenceRequired ? (
                                      <p className="mt-2 text-slate-600">
                                        {t('evidence.expected', { what: o.evidenceRequired })}
                                      </p>
                                    ) : null}
                                    <EvidenceForm obligationId={o.id} occurrenceId={occ.id} />
                                  </>
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        ) : null}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">{t('occurrences.horizon')}</p>
          </>
        )}
      </section>

      {canWrite ? (
        <div className="mt-8 border-t border-slate-200 pt-6">
          <StatusButtons id={o.id} status={o.status} />
        </div>
      ) : null}

      {showHistory ? (
        <section className="mt-10">
          <h2 className="text-lg font-semibold">{t('detail.history')}</h2>
          {history.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500">{t('detail.noHistory')}</p>
          ) : (
            <ol className="mt-3 space-y-2 text-sm">
              {history.map((h) => {
                const verb = h.action.split('.')[1] as 'created';
                const changed =
                  h.action === 'obligation.updated' && h.after && typeof h.after === 'object'
                    ? Object.keys(h.after).map(label).join(', ')
                    : null;
                return (
                  <li key={h.id} className="rounded-md border border-slate-200 bg-white px-4 py-2">
                    <span className="font-medium">{t(`actions.${verb}`)}</span>
                    <span className="text-slate-500">
                      {' · '}
                      {h.actorName ?? t('detail.system')}
                      {' · '}
                      {format.dateTime(h.occurredAt, { dateStyle: 'medium', timeStyle: 'short' })}
                    </span>
                    {changed ? (
                      <p className="mt-0.5 text-slate-600">
                        {t('detail.changed', { fields: changed })}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      ) : null}
    </div>
  );
}
