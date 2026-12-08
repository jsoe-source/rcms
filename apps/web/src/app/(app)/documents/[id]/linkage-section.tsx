import { DOCUMENT_RELATION_KINDS, type DocumentStatus } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import type {
  getLinkage,
  listLinkableDocuments,
  listVersionCandidates,
} from '@/lib/documents/linkage';
import {
  addRelationAction,
  linkVersionAction,
  removeRelationAction,
  renameFamilyAction,
  unlinkVersionAction,
} from '../actions';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const smallButton =
  'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50';

const BADGE: Record<DocumentStatus, string> = {
  current: 'bg-emerald-50 text-emerald-900 border-emerald-200',
  upcoming: 'bg-sky-50 text-sky-900 border-sky-200',
  superseded: 'bg-slate-100 text-slate-700 border-slate-200',
  expired: 'bg-red-50 text-red-900 border-red-200',
};

/** The status pill shown by a document's title and in its version history. */
export async function StatusBadge({ status }: { status: DocumentStatus }) {
  const t = await getTranslations('documents');
  return (
    <span
      className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-medium ${BADGE[status]}`}
    >
      {t(`statuses.${status}`)}
    </span>
  );
}

type Linkage = NonNullable<Awaited<ReturnType<typeof getLinkage>>>;

/**
 * Version history and related documents on a document page (R8.1). A
 * standalone document shows one line and the optional ways to link it.
 */
export async function LinkageSection({
  doc,
  linkage,
  canWrite,
  candidates,
  linkable,
}: {
  doc: { id: string; kind: string; title: string };
  linkage: Linkage;
  canWrite: boolean;
  candidates: Awaited<ReturnType<typeof listVersionCandidates>>;
  linkable: Awaited<ReturnType<typeof listLinkableDocuments>>;
}) {
  const [t, format] = await Promise.all([getTranslations('documents'), getFormatter()]);
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'medium' }) : '—';
  const family = linkage.family;
  // Earlier documents this one could follow: same type, not itself.
  const earlier = candidates.filter((c) => c.id !== doc.id && c.kind === doc.kind);
  const others = linkable.filter((d) => d.id !== doc.id);

  return (
    <>
      <section id="versions" className="mt-10">
        <h2 className="text-lg font-semibold">{t('linkage.versionsTitle')}</h2>
        {family ? (
          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="font-medium">{t('linkage.historyTitle', { title: family.title })}</p>
              {canWrite ? (
                <details className="text-sm">
                  <summary className="cursor-pointer text-slate-600 underline">
                    {t('linkage.rename')}
                  </summary>
                  <form action={renameFamilyAction} className="mt-2 flex gap-2">
                    <input type="hidden" name="documentId" value={doc.id} />
                    <input type="hidden" name="familyId" value={family.id} />
                    <input
                      name="title"
                      required
                      maxLength={300}
                      defaultValue={family.title}
                      aria-label={t('linkage.rename')}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                    />
                    <button type="submit" className={smallButton}>
                      {t('linkage.renameSave')}
                    </button>
                  </form>
                </details>
              ) : null}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-slate-500">
                  <tr>
                    <th className="py-1.5 pr-4 font-medium">{t('linkage.colVersion')}</th>
                    <th className="py-1.5 pr-4 font-medium">{t('linkage.colTitle')}</th>
                    <th className="py-1.5 pr-4 font-medium">{t('linkage.colEffective')}</th>
                    <th className="py-1.5 pr-4 font-medium">{t('linkage.colExpires')}</th>
                    <th className="py-1.5 font-medium">{t('linkage.colStatus')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {family.versions.map((v) => (
                    <tr key={v.id} className={v.id === doc.id ? 'bg-sky-50' : undefined}>
                      <td className="py-1.5 pr-4 font-medium">
                        {t('linkage.versionLabel', { n: v.versionNo })}
                      </td>
                      <td className="py-1.5 pr-4">
                        {v.id === doc.id ? (
                          <span className="font-medium">
                            {v.title}{' '}
                            <span className="font-normal text-slate-500">
                              {t('linkage.thisVersion')}
                            </span>
                          </span>
                        ) : (
                          <Link
                            href={`/documents/${v.id}`}
                            className="underline-offset-2 hover:underline"
                          >
                            {v.title}
                          </Link>
                        )}
                      </td>
                      <td className="py-1.5 pr-4 text-slate-600">{date(v.effectiveOn)}</td>
                      <td className="py-1.5 pr-4 text-slate-600">{date(v.expiresOn)}</td>
                      <td className="py-1.5">
                        <StatusBadge status={v.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {linkage.obligationsOnOlderVersions > 0 ? (
              <p role="status" className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                {t('linkage.olderObligations', { count: linkage.obligationsOnOlderVersions })}{' '}
                {canWrite ? (
                  <Link href={`/documents/${doc.id}/carry`} className="underline">
                    {t('linkage.carryLink')}
                  </Link>
                ) : null}
              </p>
            ) : null}
            {linkage.status === 'superseded' && linkage.obligationCount > 0 ? (
              <p role="status" className="mt-3 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
                {t('linkage.ownObligationsSuperseded', { count: linkage.obligationCount })}{' '}
                {canWrite ? (
                  <Link
                    href={`/documents/${family.versions[0]!.id}/carry?from=${doc.id}`}
                    className="underline"
                  >
                    {t('linkage.carryLink')}
                  </Link>
                ) : null}
              </p>
            ) : null}
            {canWrite && linkage.isNewest ? (
              <div className="mt-4 flex flex-wrap items-start gap-2">
                <Link href={`/documents/new?previous=${doc.id}`} className={smallButton}>
                  {t('linkage.uploadNewVersion')}
                </Link>
                <Link href={`/documents/${doc.id}/carry`} className={smallButton}>
                  {t('linkage.bringClauses')}
                </Link>
                <form action={unlinkVersionAction}>
                  <input type="hidden" name="documentId" value={doc.id} />
                  <button
                    type="submit"
                    className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-sm text-red-700 hover:bg-red-50"
                  >
                    {t('linkage.removeFromHistory')}
                  </button>
                </form>
                <p className="w-full text-xs text-slate-500">{t('linkage.removeHint')}</p>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mt-3 rounded-lg border border-slate-200 bg-white p-5 text-sm">
            <p className="text-slate-600">{t('linkage.standaloneNote')}</p>
            {canWrite ? (
              <div className="mt-3 flex flex-wrap items-start gap-2">
                <Link href={`/documents/new?previous=${doc.id}`} className={smallButton}>
                  {t('linkage.uploadNewVersion')}
                </Link>
                {earlier.length > 0 ? (
                  <details className="w-full">
                    <summary className="cursor-pointer text-slate-600 underline">
                      {t('linkage.linkEarlier')}
                    </summary>
                    <p className="mt-2 text-xs text-slate-500">{t('linkage.linkEarlierHint')}</p>
                    <form action={linkVersionAction} className="mt-2 flex flex-wrap gap-2">
                      <input type="hidden" name="documentId" value={doc.id} />
                      <select
                        name="previousId"
                        required
                        defaultValue=""
                        aria-label={t('form.previousVersion')}
                        className="min-w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
                      >
                        <option value="" disabled>
                          {t('form.choosePrevious')}
                        </option>
                        {earlier.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.versionNo
                              ? `${c.familyTitle} · v${c.versionNo}: ${c.title}`
                              : c.title}
                          </option>
                        ))}
                      </select>
                      <button type="submit" className={smallButton}>
                        {t('linkage.linkEarlierSubmit')}
                      </button>
                    </form>
                  </details>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </section>

      <section id="related" className="mt-10">
        <h2 className="text-lg font-semibold">{t('linkage.relatedTitle')}</h2>
        {linkage.relations.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t('linkage.noRelated')}</p>
        ) : (
          <ul className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {linkage.relations.map((r) => (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm"
              >
                <span>
                  <span className="text-slate-500">
                    {r.direction === 'outgoing'
                      ? t(`relationKinds.${r.kind}`)
                      : t(`relationKindsIncoming.${r.kind}`)}
                    :
                  </span>{' '}
                  <Link
                    href={`/documents/${r.other.id}`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {r.other.title}
                  </Link>{' '}
                  <span className="text-slate-500">
                    · {t(`kinds.${r.other.kind}`)}
                    {r.other.archived ? ` · ${t('linkage.archivedOther')}` : ''}
                  </span>
                </span>
                {canWrite ? (
                  <form action={removeRelationAction}>
                    <input type="hidden" name="documentId" value={doc.id} />
                    <input type="hidden" name="relationId" value={r.id} />
                    <button
                      type="submit"
                      className="rounded px-2 py-1 text-xs text-red-700 hover:bg-red-50"
                    >
                      {t('linkage.removeRelated')}
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        )}
        {canWrite && others.length > 0 ? (
          <form
            action={addRelationAction}
            className="mt-3 flex flex-wrap items-end gap-2 rounded-lg border border-slate-200 bg-white p-4"
          >
            <input type="hidden" name="documentId" value={doc.id} />
            <label className="flex flex-col gap-1 text-xs text-slate-500">
              {t('linkage.thisDocument')}
              <select name="relation" defaultValue="outgoing:amends" className={input} required>
                {DOCUMENT_RELATION_KINDS.map((k) => (
                  <option key={`o-${k}`} value={`outgoing:${k}`}>
                    {t(`relationKinds.${k}`)}
                  </option>
                ))}
                {DOCUMENT_RELATION_KINDS.filter((k) => k !== 'relates_to').map((k) => (
                  <option key={`i-${k}`} value={`incoming:${k}`}>
                    {t(`relationKindsIncoming.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex min-w-64 flex-1 flex-col gap-1 text-xs text-slate-500">
              {t('linkage.chooseDocument')}
              <select name="otherId" required defaultValue="" className={input}>
                <option value="" disabled>
                  {t('linkage.chooseDocument')}
                </option>
                {others.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.versionNo ? `${d.title} (v${d.versionNo})` : d.title} ·{' '}
                    {t(`kinds.${d.kind}`)}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={smallButton}>
              {t('linkage.addRelatedSubmit')}
            </button>
          </form>
        ) : null}
      </section>
    </>
  );
}
