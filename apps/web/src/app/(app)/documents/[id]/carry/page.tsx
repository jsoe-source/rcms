import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getCarryOptions } from '@/lib/documents/linkage';
import { carryClausesAction } from '../../actions';
import { StatusBadge } from '../linkage-section';

export const dynamic = 'force-dynamic';

const LINK_PROBLEMS = ['notEarlierVersion', 'notInFamily', 'missing', 'invalid'] as const;

/**
 * Bring clauses forward (R8.1.6): the user ticks which clauses of an earlier
 * version are copied into this one, and whether their obligations follow.
 */
export default async function CarryClausesPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string; select?: string; linkError?: string; after?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const [{ id }, { from, select, linkError, after }] = await Promise.all([params, searchParams]);
  const options = await getCarryOptions(getDb(), session.tenantId, id, from);
  if (!options) notFound();
  // Straight after uploading a new version, skip this step when there is nothing to carry.
  if (after === 'upload' && options.clauses.length === 0) redirect(`/documents/${id}`);
  const t = await getTranslations('documents');
  const { target, sources, source, clauses } = options;
  const none = select === 'none';
  const problem = LINK_PROBLEMS.find((p) => p === linkError);
  const offered = clauses.filter((c) => !c.alreadyCarried);

  return (
    <div className="mx-auto max-w-4xl">
      <Link href={`/documents/${target.id}`} className="text-sm text-slate-600 underline">
        ← {target.title}
      </Link>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <PageHeading>{t('carry.heading', { n: target.versionNo ?? 1 })}</PageHeading>
        <StatusBadge status={target.status} />
      </div>
      <p className="mt-2 text-slate-600">{t('carry.intro')}</p>
      {problem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`linkProblems.${problem}`)}
        </p>
      ) : null}

      {!source ? (
        <p className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {t('carry.noSources')}
        </p>
      ) : (
        <>
          <form method="get" className="mt-6 flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-slate-500">
              {t('carry.from')}
              <select
                name="from"
                defaultValue={source.id}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {`v${s.versionNo}: ${s.title} (${t(`statuses.${s.status}`)})`}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm hover:bg-slate-50"
            >
              {t('carry.change')}
            </button>
            {offered.length > 0 ? (
              <span className="ml-auto text-sm text-slate-600">
                <Link
                  href={`/documents/${target.id}/carry?from=${source.id}`}
                  className="underline"
                >
                  {t('carry.selectAll')}
                </Link>
                {' · '}
                <Link
                  href={`/documents/${target.id}/carry?from=${source.id}&select=none`}
                  className="underline"
                >
                  {t('carry.selectNone')}
                </Link>
              </span>
            ) : null}
          </form>

          {clauses.length === 0 ? (
            <p className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
              {t('carry.noClauses')}
            </p>
          ) : (
            <form
              key={`${source.id}-${select ?? 'all'}`}
              action={carryClausesAction}
              className="mt-4"
            >
              <input type="hidden" name="targetId" value={target.id} />
              <input type="hidden" name="sourceId" value={source.id} />
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                {clauses.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start gap-3 px-4 py-3">
                    <input
                      type="checkbox"
                      name="clauseId"
                      value={c.id}
                      id={`clause-${c.id}`}
                      defaultChecked={!none && c.selectedByDefault}
                      disabled={c.alreadyCarried}
                      className="mt-1 h-4 w-4"
                    />
                    <label htmlFor={`clause-${c.id}`} className="min-w-0 flex-1">
                      <span className="block text-sm font-semibold">
                        {c.reference}
                        {c.heading ? (
                          <span className="font-normal text-slate-600"> · {c.heading}</span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 block truncate text-sm text-slate-500">{c.text}</span>
                    </label>
                    <div className="w-60 text-sm">
                      {c.alreadyCarried ? (
                        <span className="text-slate-500">{t('carry.alreadyCarried')}</span>
                      ) : (
                        <>
                          <span className={c.obligationCount ? '' : 'text-slate-500'}>
                            {t('carry.obligations', { count: c.obligationCount })}
                          </span>
                          {c.obligationCount > 0 ? (
                            <label className="mt-1 flex items-center gap-2">
                              <input
                                type="checkbox"
                                name="moveFor"
                                value={c.id}
                                defaultChecked={c.moveByDefault}
                                className="h-3.5 w-3.5"
                              />
                              {t('carry.moveObligations')}
                            </label>
                          ) : null}
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-slate-500">{t('carry.moveHint')}</p>
              <div className="mt-4 flex items-center gap-3">
                <button
                  type="submit"
                  disabled={offered.length === 0}
                  className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
                >
                  {t('carry.submit', { n: target.versionNo ?? 1 })}
                </button>
                <Link href={`/documents/${target.id}`} className="text-sm text-slate-600 underline">
                  {t('carry.skip')}
                </Link>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
