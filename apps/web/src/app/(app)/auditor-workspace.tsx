import { type CivilDate, packPresets } from '@rcms/core';
import { Download, Eye, FileArchive, Fingerprint } from 'lucide-react';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { auditChainStatus, listRecentExports } from '@/lib/audit/viewer';
import { getDb } from '@/lib/db';
import { PanelHeading } from './deadlines/parts';

const panel = 'rounded-lg border border-slate-200 bg-white';
const link = 'text-sky-800 underline underline-offset-2';

/**
 * The top of an auditor's home page (S6.4, ADR 0045): what the role can do,
 * whether the audit trail is intact, evidence packs for common periods and the
 * auditor's own downloads. Nothing here writes; a pack is recorded on download.
 */
export async function AuditorWorkspace({
  tenantId,
  userId,
  today,
}: {
  tenantId: string;
  userId: string;
  today: CivilDate;
}) {
  const db = getDb();
  const [t, tAudit, format, chain, exports] = await Promise.all([
    getTranslations('auditorWorkspace'),
    getTranslations('audit'),
    getFormatter(),
    auditChainStatus(db, tenantId),
    listRecentExports(db, { tenantId, userId }),
  ]);
  const day = (d: string) =>
    format.dateTime(new Date(`${d}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });

  return (
    <>
      <p className="flex items-start gap-3 rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
        <Eye aria-hidden="true" className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
        <span>{t('notice')}</span>
      </p>

      <div className="grid items-start gap-6 lg:grid-cols-2">
        <section className={panel}>
          <PanelHeading icon={FileArchive} title={t('packs.title')} hint={t('packs.hint')} />
          <ul className="divide-y divide-slate-100 text-sm">
            {packPresets(today).map((p) => (
              <li key={p.key}>
                <Link
                  href={`/reports/evidence-pack?from=${p.from}&to=${p.to}`}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 hover:bg-slate-50"
                >
                  <span className="font-medium">{t(`packs.presets.${p.key}`)}</span>
                  <span className="text-slate-500">
                    {t('packs.range', { from: day(p.from), to: day(p.to) })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <p className="border-t border-slate-100 px-4 py-3 text-sm">
            <Link href="/reports/evidence-pack" className={link}>
              {t('packs.other')}
            </Link>
          </p>
        </section>

        <div className="space-y-6">
          <section className={panel}>
            <PanelHeading icon={Fingerprint} title={t('trail.title')} />
            <div className="space-y-2 px-4 py-3 text-sm">
              <p className={`font-semibold ${chain.ok ? 'text-emerald-800' : 'text-red-700'}`}>
                {chain.ok ? tAudit('chain.ok') : tAudit('chain.broken')}
              </p>
              <p className="text-slate-600">
                {chain.ok
                  ? tAudit('chain.okDetail', { count: chain.checked, ms: chain.tookMs })
                  : tAudit('chain.brokenDetail', {
                      seq: chain.seq,
                      checked: chain.checked,
                      reason: tAudit(`chain.reasons.${chain.reason}`),
                    })}
              </p>
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                <Link href="/audit" className={link}>
                  {t('trail.open')}
                </Link>
                <Link href="/audit?ai=1" className={link}>
                  {t('trail.openAi')}
                </Link>
              </p>
            </div>
          </section>

          <section className={panel}>
            <PanelHeading icon={Download} title={t('exports.title')} hint={t('exports.hint')} />
            {exports.length === 0 ? (
              <p className="px-4 py-3 text-sm text-slate-500">{t('exports.empty')}</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-sm">
                {exports.map((e) => (
                  <li key={e.id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2.5">
                    <span>
                      {e.pack
                        ? t('exports.pack', { from: day(e.pack.from), to: day(e.pack.to) })
                        : t('exports.report')}
                    </span>
                    <span className="text-slate-500">
                      {format.dateTime(e.occurredAt, {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                        timeZone: 'Asia/Jakarta',
                      })}{' '}
                      WIB
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      <h2 className="text-lg font-semibold">{t('position')}</h2>
    </>
  );
}
