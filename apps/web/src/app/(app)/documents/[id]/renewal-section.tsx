import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { getRenewal } from '@/lib/documents/renewal';
import type { RenewalOptions } from '../renewal-fields';
import { RenewalForm } from './renewal-form';

type Renewal = NonNullable<Awaited<ReturnType<typeof getRenewal>>>;

/** Who renews this document, and the renewal obligation it created (R8.2). */
export async function RenewalSection({
  documentId,
  renewal,
  options,
  canWrite,
}: {
  documentId: string;
  renewal: Renewal;
  options: RenewalOptions;
  canWrite: boolean;
}) {
  const [t, format] = await Promise.all([getTranslations('documents.renewal'), getFormatter()]);
  const date = (d: string) => format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'long' });
  const o = renewal.obligation;

  let summary: React.ReactNode;
  let tone = 'bg-slate-50 text-slate-700';
  if (!renewal.expiresOn) summary = t('noExpiry');
  else if (renewal.plan === 'not_renewed')
    summary = t('notRequired', { reason: renewal.reason ?? '' });
  else if (renewal.plan === 'renew' && o) {
    summary = (
      <>
        {o.picName
          ? t('tracked', { pic: o.picName, due: date(o.dueOn ?? o.firstDueOn!) })
          : t('trackedNoPic', { due: date(o.dueOn ?? o.firstDueOn!) })}{' '}
        <Link href={`/obligations/${o.id}`} className="underline">
          {t('openObligation', { number: o.number })}
        </Link>
        {o.status === 'draft' ? <span className="mt-1 block">{t('draft')}</span> : null}
      </>
    );
    tone = o.status === 'draft' ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900';
  } else if (renewal.plan === 'renew') {
    summary = t('missingObligation');
    tone = 'bg-amber-50 text-amber-900';
  } else if (renewal.required) {
    summary = t('missing');
    tone = 'bg-amber-50 text-amber-900';
  } else summary = t('undecided');

  return (
    <section id="renewal" className="mt-10">
      <h2 className="text-lg font-semibold">{t('title')}</h2>
      <p className="mt-1 text-sm text-slate-600">{t('intro')}</p>
      <div role="status" className={`mt-3 rounded-md p-3 text-sm ${tone}`}>
        {summary}
      </div>
      {canWrite && renewal.expiresOn ? (
        <RenewalForm
          documentId={documentId}
          kind={renewal.kind}
          options={options}
          initial={{
            plan: renewal.plan,
            leadDays: renewal.leadDays,
            reason: renewal.reason,
            picUserId: o?.picUserId ?? null,
            backupPicUserId: o?.backupPicUserId ?? null,
            departmentId: o?.departmentId ?? null,
            businessDayRule: o?.businessDayRule ?? null,
            riskRating: o?.riskRating ?? null,
          }}
        />
      ) : null}
    </section>
  );
}
