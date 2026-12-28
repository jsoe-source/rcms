import { jakartaToday, obligationCode } from '@rcms/core';
import {
  Building2,
  CalendarClock,
  Paperclip,
  TriangleAlert,
  UserRoundX,
  Users,
} from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getComplianceDashboard, getMyDashboard, NO_DEPARTMENT } from '@/lib/dashboard/service';
import { getDb } from '@/lib/db';
import { listMissingAttachments } from '@/lib/documents/attachments';
import { listRenewalGaps } from '@/lib/documents/renewal';
import { getAppSession } from '@/lib/session';
import {
  CountCards,
  DeadlineTable,
  deadlinesHref,
  GroupTable,
  PanelHeading,
  StatCard,
} from './deadlines/parts';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';
import { AuditorWorkspace } from './auditor-workspace';

export const dynamic = 'force-dynamic';

const panel = 'rounded-lg border border-slate-200 bg-white';

export default async function DashboardPage() {
  const session = await getAppSession();
  if (session.status !== 'ok') redirect('/login');
  const db = getDb();
  const today = jakartaToday(new Date());
  // PICs get their own work first; everyone else sees the whole company.
  const companyWide = session.role !== 'pic';
  const auditor = session.role === 'auditor';
  const [t, format, company, mine, renewalGaps, attachmentGaps] = await Promise.all([
    getTranslations(),
    getFormatter(),
    companyWide ? getComplianceDashboard(db, session.tenantId, today) : Promise.resolve(null),
    getMyDashboard(db, session.tenantId, session.user.id, today),
    companyWide ? listRenewalGaps(db, session.tenantId) : Promise.resolve([]),
    companyWide ? listMissingAttachments(db, session.tenantId) : Promise.resolve([]),
  ]);
  const GAPS_SHOWN = 10;
  const longDate = format.dateTime(new Date(`${today}T12:00:00Z`), { dateStyle: 'full' });
  const showMine = !companyWide || mine.total.outstanding > 0;

  return (
    <div className="mx-auto max-w-6xl space-y-8">
      <PageHeader
        icon={NAV_ICONS.dashboard}
        title={auditor ? t('auditorWorkspace.title') : t('home.title')}
        intro={
          <>
            {t('home.welcome', { name: session.user.fullName })} ·{' '}
            {t('home.context', {
              company: session.tenantName,
              role: t(`roles.${session.role}`),
            })}
          </>
        }
        actions={
          <Link
            href="/deadlines"
            className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50"
          >
            <CalendarClock aria-hidden="true" className="size-4" />
            {t('home.viewAll')}
          </Link>
        }
      >
        <p className="mt-0.5 text-sm text-slate-500">{t('home.today', { date: longDate })}</p>
      </PageHeader>

      {auditor ? (
        <AuditorWorkspace tenantId={session.tenantId} userId={session.user.id} today={today} />
      ) : null}

      {company ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <CountCards counts={company.total} link={{}} />
            <StatCard
              label={t('home.cards.incomplete')}
              hint={t('home.cardHints.incomplete')}
              value={company.incomplete.count}
              tone="warn"
              icon={UserRoundX}
              href="/obligations?status=draft"
            />
          </div>

          <section className={panel}>
            <PanelHeading
              icon={TriangleAlert}
              title={t('home.attention')}
              hint={t('home.attentionHint')}
            />
            {company.attention.length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-500">{t('home.attentionEmpty')}</p>
            ) : (
              <DeadlineTable rows={company.attention} today={today} />
            )}
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <GroupTable
              title={t('home.byDepartment')}
              icon={Building2}
              groups={company.byDepartment}
              param="department"
              noneLabel={t('home.noDepartment')}
              noneValue={NO_DEPARTMENT}
            />
            <GroupTable
              title={t('home.byPic')}
              icon={Users}
              groups={company.byPic}
              param="pic"
              noneLabel={t('home.noPic')}
              noneValue={null}
            />
          </div>

          {company.incomplete.count > 0 ? (
            <section className={panel}>
              <PanelHeading icon={UserRoundX} title={t('home.incomplete')} />
              <ul className="divide-y divide-slate-100 text-sm">
                {company.incomplete.rows.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                    <span className="font-mono text-xs text-slate-500">
                      {obligationCode(o.number)}
                    </span>
                    <Link
                      href={`/obligations/${o.id}`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {o.title}
                    </Link>
                    {o.missingPic ? (
                      <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                        {t('home.missingPic')}
                      </span>
                    ) : null}
                    {o.missingDate ? (
                      <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                        {t('home.missingDate')}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {attachmentGaps.length > 0 ? (
            <section className={panel}>
              <PanelHeading
                icon={Paperclip}
                title={t('home.attachmentGaps.title')}
                hint={t('home.attachmentGaps.hint')}
              />
              <ul className="divide-y divide-slate-100 text-sm">
                {attachmentGaps.slice(0, GAPS_SHOWN).map((d) => (
                  <li
                    key={`${d.id}-${d.typeName}`}
                    className="flex flex-wrap items-center gap-3 px-4 py-2"
                  >
                    <Link
                      href={`/documents/${d.id}#attachments`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {d.title}
                    </Link>
                    <span className="text-xs text-slate-500">{t(`documents.kinds.${d.kind}`)}</span>
                    <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                      {d.typeName}
                    </span>
                  </li>
                ))}
              </ul>
              {attachmentGaps.length > GAPS_SHOWN ? (
                <p className="border-t border-slate-100 px-4 py-2 text-sm text-slate-500">
                  {t('home.renewalGaps.more', { count: attachmentGaps.length - GAPS_SHOWN })}
                </p>
              ) : null}
            </section>
          ) : null}

          {renewalGaps.length > 0 ? (
            <section className={panel}>
              <PanelHeading
                icon={CalendarClock}
                title={t('home.renewalGaps.title')}
                hint={t('home.renewalGaps.hint')}
              />
              <ul className="divide-y divide-slate-100 text-sm">
                {renewalGaps.slice(0, GAPS_SHOWN).map((d) => (
                  <li key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                    <Link
                      href={`/documents/${d.id}#renewal`}
                      className="font-medium underline-offset-2 hover:underline"
                    >
                      {d.title}
                    </Link>
                    <span className="text-xs text-slate-500">{t(`documents.kinds.${d.kind}`)}</span>
                    <span className="rounded bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                      {t('home.renewalGaps.expires', {
                        date: format.dateTime(new Date(`${d.expiresOn}T12:00:00Z`), {
                          dateStyle: 'medium',
                        }),
                      })}
                    </span>
                  </li>
                ))}
              </ul>
              {renewalGaps.length > GAPS_SHOWN ? (
                <p className="border-t border-slate-100 px-4 py-2 text-sm text-slate-500">
                  {t('home.renewalGaps.more', { count: renewalGaps.length - GAPS_SHOWN })}
                </p>
              ) : null}
            </section>
          ) : null}
        </>
      ) : null}

      {showMine ? (
        <section className="space-y-4">
          <div>
            <h2 className="text-lg font-semibold">{t('home.mine')}</h2>
            <p className="text-sm text-slate-500">{t('home.mineHint')}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <CountCards counts={mine.total} link={{ mine: '1' }} />
          </div>
          <div className={panel}>
            {mine.rows.length === 0 ? (
              <p className="px-4 py-6 text-sm text-slate-500">{t('home.mineEmpty')}</p>
            ) : (
              <DeadlineTable rows={mine.rows} today={today} />
            )}
            {mine.total.outstanding > mine.rows.length ? (
              <p className="border-t border-slate-100 px-4 py-2 text-sm">
                <Link href={deadlinesHref({ mine: '1' })} className="underline">
                  {t('home.viewAll')}
                </Link>
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {!companyWide ? (
        mine.department ? (
          <section className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold">
                {t('home.department', { name: mine.department.name ?? '' })}
              </h2>
              <p className="text-sm text-slate-500">{t('home.departmentHint')}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <CountCards
                counts={mine.department.total}
                link={{ department: mine.department.id }}
              />
            </div>
            <GroupTable
              title={t('home.byPic')}
              icon={Users}
              groups={mine.department.byPic}
              param="pic"
              noneLabel={t('home.noPic')}
              noneValue={null}
              link={{ department: mine.department.id }}
            />
          </section>
        ) : (
          <p className="text-sm text-slate-500">{t('home.noDepartmentSet')}</p>
        )
      ) : null}
    </div>
  );
}
