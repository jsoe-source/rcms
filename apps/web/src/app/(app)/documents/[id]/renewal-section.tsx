import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type { getRenewal } from '@/lib/documents/renewal';
import type { RenewalOptions } from '../renewal-fields';
import { RenewalForm } from './renewal-form';

type Renewal = NonNullable<Awaited<ReturnType<typeof getRenewal>>>;

/** What on the renewal still needs someone, for the page's attention box. */
export function renewalAttention(
  renewal: Renewal,
): 'missing' | 'missingObligation' | 'draft' | null {
  if (!renewal.expiresOn || renewal.plan === 'not_renewed') return null;
  if (renewal.plan === 'renew') {
    if (!renewal.obligation) return 'missingObligation';
    return renewal.obligation.status === 'draft' ? 'draft' : null;
  }
  return renewal.required ? 'missing' : null;
}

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

  const needsAction = tone.startsWith('bg-amber');
  return (
    <section id="renewal" className="scroll-mt-16 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="font-semibold">{t('title')}</h2>
      <div role="status" className={`mt-2 rounded-md p-3 text-sm ${tone}`}>
        {summary}
      </div>
      {canWrite && renewal.expiresOn ? (
        // Open straight away when a decision is still missing.
        <details open={needsAction && renewal.plan !== 'renew'} className="mt-3">
          <summary className="cursor-pointer text-sm text-slate-600 underline">
            {t('change')}
          </summary>
          <p className="mt-2 text-xs text-slate-500">{t('intro')}</p>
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
        </details>
      ) : null}
    </section>
  );
}
