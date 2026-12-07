import { activationProblems, can, isEditable, obligationCode } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getObligation, obligationHistory } from '@/lib/obligations/service';
import { RiskBadge, StatusBadge } from '../badges';
import { StatusButtons } from './status-buttons';

export const dynamic = 'force-dynamic';

/** Audit field keys → form label keys, for the history list. */
const FIELD_LABELS: Record<string, string> = {
  title: 'title',
  description: 'description',
  legalEntityId: 'legalEntity',
  sourceDocumentId: 'document',
  sourceClauseId: 'clause',
  departmentId: 'department',
  picUserId: 'pic',
  backupPicUserId: 'backupPic',
  frequency: 'frequency',
  firstDueOn: 'firstDueOn',
  businessDayRule: 'businessDayRule',
  riskRating: 'risk',
  evidenceRequired: 'evidence',
};

export default async function ObligationPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('obligation.read');
  const { id } = await params;
  const db = getDb();
  const o = await getObligation(db, session.tenantId, id);
  if (!o) notFound();
  const showHistory = can(session.role, 'audit.read');
  const [t, format, history] = await Promise.all([
    getTranslations('obligations'),
    getFormatter(),
    showHistory ? obligationHistory(db, session.tenantId, id) : Promise.resolve([]),
  ]);
  const canWrite = can(session.role, 'obligation.write') && isEditable(o.status);
  const missing = o.status === 'draft' ? activationProblems(o) : [];
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'long' }) : '—';
  const label = (key: string) => t(`form.${(FIELD_LABELS[key] ?? 'title') as 'title'}`);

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
  ];

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/obligations" className="text-sm text-slate-600 underline">
        ← {t('detail.back')}
      </Link>
      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-xs text-slate-500">{obligationCode(o.number)}</p>
          <PageHeading>{o.title}</PageHeading>
          <div className="mt-2 flex gap-2">
            <StatusBadge status={o.status} label={t(`statuses.${o.status}`)} />
            <RiskBadge
              risk={o.riskRating}
              label={`${t('form.risk')}: ${t(`risks.${o.riskRating}`)}`}
            />
          </div>
        </div>
        {canWrite ? (
          <Link
            href={`/obligations/${o.id}/edit`}
            className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50"
          >
            {t('detail.edit')}
          </Link>
        ) : null}
      </div>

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
            <Link href={`/documents/${o.sourceDocumentId}`} className="font-medium underline">
              {o.documentTitle}
            </Link>
            {o.clauseReference ? (
              <blockquote className="mt-2 border-l-2 border-slate-300 pl-3 text-slate-700">
                <p className="font-medium">{o.clauseReference}</p>
                <p className="mt-1 whitespace-pre-line">{o.clauseText}</p>
              </blockquote>
            ) : null}
          </div>
        ) : (
          <p className="mt-1">{t('detail.noSource')}</p>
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
