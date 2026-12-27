import { paginate, parsePageSize } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { Pager } from '@/components/pager';
import { requirePermission } from '@/lib/authorize';
import {
  auditChainStatus,
  auditFilterOptions,
  entityHref,
  isAiAction,
  isAiEvent,
  listAuditEvents,
  parseAuditFilters,
} from '@/lib/audit/viewer';
import { getDb } from '@/lib/db';
import { searchKey } from '@/lib/search-key';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

const field = 'rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const PARAMS = ['actor', 'type', 'action', 'entity', 'ai', 'from', 'to'] as const;

/** AI actions that have a plain-language label (messages `audit.ai.actions`). */
const AI_LABEL_KEYS = [
  'tenant__ai_settings_updated',
  'source_document__ai_clauses_proposed',
  'source_document__ai_obligations_proposed',
  'regulatory_event__ai_letter_read',
  'regulatory_event__ai_letter_applied',
  'regulatory_event__ai_letter_rejected',
  'outgoing_letter__ai_body_drafted',
  'outgoing_letter__ai_body_inserted',
  'outgoing_letter__ai_body_discarded',
  'obligation__ai_items_suggested',
  'obligation__ai_items_accepted',
  'obligation__ai_items_rejected',
  'ai_suggestion__accepted',
  'ai_suggestion__rejected',
] as const;
type AiLabelKey = (typeof AI_LABEL_KEYS)[number];
const aiLabelKey = (action: string): AiLabelKey | null => {
  const key = action.replace('.', '__');
  return (AI_LABEL_KEYS as readonly string[]).includes(key) ? (key as AiLabelKey) : null;
};

const json = (v: unknown) => (v === null || v === undefined ? null : JSON.stringify(v, null, 2));

/** The audit trail (M8, S6.1): every recorded change, read-only, with the chain check. */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Partial<Record<(typeof PARAMS)[number] | 'page' | 'size', string>>>;
}) {
  const session = await requirePermission('audit.read');
  const params = await searchParams;
  const filters = parseAuditFilters(params);
  const filtered = PARAMS.some((p) => params[p]);
  const db = getDb();
  const size = parsePageSize(params.size);
  const askedPage = Math.max(1, Number.parseInt(params.page ?? '', 10) || 1);
  const [t, format, options, chain] = await Promise.all([
    getTranslations('audit'),
    getFormatter(),
    auditFilterOptions(db, session.tenantId),
    auditChainStatus(db, session.tenantId),
  ]);
  let result = await listAuditEvents(db, session.tenantId, filters, {
    offset: (askedPage - 1) * size,
    size,
  });
  const pg = paginate(result.total, params.page, params.size);
  if (pg.page !== askedPage) {
    // A page past the end shows the last page.
    result = await listAuditEvents(db, session.tenantId, filters, { offset: pg.offset, size });
  }
  const label = (text: string, control: React.ReactNode) => (
    <label className="flex flex-col gap-1 text-xs text-slate-500">
      {text}
      {control}
    </label>
  );

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader icon={NAV_ICONS.audit} title={t('title')} intro={t('intro')} />

      <section
        role="status"
        className={`mt-6 rounded-lg border p-4 text-sm ${
          chain.ok
            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
            : 'border-red-300 bg-red-50 text-red-900'
        }`}
      >
        <p className="font-semibold">{chain.ok ? t('chain.ok') : t('chain.broken')}</p>
        <p className="mt-1">
          {chain.ok
            ? t('chain.okDetail', { count: chain.checked, ms: chain.tookMs })
            : t('chain.brokenDetail', {
                seq: chain.seq,
                checked: chain.checked,
                reason: t(`chain.reasons.${chain.reason}`),
              })}
        </p>
        {chain.ok && chain.checked > 0 ? (
          <p className="mt-1 font-mono text-xs break-all opacity-80">
            {t('chain.head')}: {chain.headHash}
          </p>
        ) : null}
        <p className="mt-1 text-xs opacity-80">{t('chain.how')}</p>
      </section>

      <form
        key={searchKey(params)}
        className="mt-6 flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4"
        role="search"
      >
        {params.size ? <input type="hidden" name="size" value={params.size} /> : null}
        {filters.entity ? <input type="hidden" name="entity" value={filters.entity} /> : null}
        {label(
          t('filters.actor'),
          <select name="actor" defaultValue={filters.actor ?? ''} className={field}>
            <option value="">{t('filters.anyone')}</option>
            <option value="system">{t('system')}</option>
            {options.actors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>,
        )}
        {label(
          t('filters.type'),
          <select name="type" defaultValue={filters.type ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.types.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>,
        )}
        {label(
          t('filters.action'),
          <select name="action" defaultValue={filters.action ?? ''} className={field}>
            <option value="">{t('filters.any')}</option>
            {options.actions.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>,
        )}
        {label(
          t('filters.from'),
          <input name="from" type="date" defaultValue={filters.from ?? ''} className={field} />,
        )}
        {label(
          t('filters.to'),
          <input name="to" type="date" defaultValue={filters.to ?? ''} className={field} />,
        )}
        <label className="flex items-center gap-2 py-2 text-sm text-slate-700">
          <input type="checkbox" name="ai" value="1" defaultChecked={filters.ai === '1'} />
          {t('filters.aiOnly')}
        </label>
        <button
          type="submit"
          className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm text-white"
        >
          {t('filters.apply')}
        </button>
        {filtered ? (
          <Link href="/audit" className="py-2 text-sm text-slate-600 underline">
            {t('filters.clear')}
          </Link>
        ) : null}
      </form>
      {filters.entity ? (
        <p className="mt-3 text-sm text-slate-600">
          {t('filters.entityOnly', { id: filters.entity })}{' '}
          <Link href={`/audit${params.size ? `?size=${params.size}` : ''}`} className="underline">
            {t('filters.allRecords')}
          </Link>
        </p>
      ) : null}

      {result.total === 0 ? (
        <p className="mt-6 rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          {filtered ? t('noMatch') : t('empty')}
        </p>
      ) : (
        <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-4 py-2 font-medium">#</th>
                <th className="px-4 py-2 font-medium">{t('columns.when')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.who')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.action')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.record')}</th>
                <th className="px-4 py-2 font-medium">{t('columns.change')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {result.rows.map((r) => {
                const href = entityHref(r.entityType, r.entityId);
                const before = json(r.before);
                const after = json(r.after);
                const aiKey = isAiAction(r.action) ? aiLabelKey(r.action) : null;
                return (
                  <tr key={r.id} className="align-top">
                    <td className="px-4 py-2 font-mono text-xs text-slate-500">{r.seq}</td>
                    <td className="px-4 py-2 whitespace-nowrap text-slate-600">
                      {format.dateTime(r.occurredAt, { dateStyle: 'medium', timeStyle: 'medium' })}
                    </td>
                    <td className="px-4 py-2">
                      {r.actorUserId ? (r.actorName ?? t('unknownUser')) : t('system')}
                    </td>
                    <td className="px-4 py-2 text-xs">
                      {isAiEvent(r.action, r.after) ? (
                        <span className="mr-1 rounded bg-violet-100 px-1.5 py-0.5 font-medium text-violet-800">
                          {t('ai.badge')}
                        </span>
                      ) : null}
                      <span className="font-mono">{r.action}</span>
                      {aiKey ? (
                        <span className="mt-0.5 block text-slate-600">
                          {t(`ai.actions.${aiKey}`)}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-4 py-2 text-xs">
                      <span className="font-mono">{r.entityType}</span>
                      <span className="mt-0.5 flex flex-wrap gap-2">
                        {href ? (
                          <Link href={href} className="text-sky-800 underline">
                            {t('open')}
                          </Link>
                        ) : null}
                        <Link
                          href={`/audit?entity=${r.entityId}${params.size ? `&size=${params.size}` : ''}`}
                          className="text-sky-800 underline"
                        >
                          {t('history')}
                        </Link>
                      </span>
                    </td>
                    <td className="px-4 py-2 text-xs">
                      {before || after ? (
                        <details>
                          <summary className="cursor-pointer text-slate-600">
                            {t('showChange')}
                          </summary>
                          <div className="mt-2 grid gap-2 md:grid-cols-2">
                            {before ? (
                              <div>
                                <p className="font-medium text-slate-500">{t('before')}</p>
                                <pre className="max-w-md overflow-x-auto rounded bg-slate-50 p-2 whitespace-pre-wrap">
                                  {before}
                                </pre>
                              </div>
                            ) : null}
                            {after ? (
                              <div>
                                <p className="font-medium text-slate-500">{t('after')}</p>
                                <pre className="max-w-md overflow-x-auto rounded bg-slate-50 p-2 whitespace-pre-wrap">
                                  {after}
                                </pre>
                              </div>
                            ) : null}
                          </div>
                          <p className="mt-1 font-mono break-all text-slate-400">{r.hash}</p>
                        </details>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <Pager pagination={pg} path="/audit" params={params} />
    </div>
  );
}
