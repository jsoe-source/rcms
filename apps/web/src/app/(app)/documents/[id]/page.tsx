import { can } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { clauseMatches } from '@/lib/documents/clause-search';
import {
  DOCUMENT_KINDS,
  getDocument,
  listActiveIssuers,
  listLegalEntities,
} from '@/lib/documents/service';
import {
  addClauseAction,
  archiveClauseAction,
  archiveDocumentAction,
  moveClauseAction,
  updateClauseAction,
  updateDocumentAction,
} from '../actions';
import { formatBytes } from '../format';

export const dynamic = 'force-dynamic';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ duplicate?: string; q?: string; saved?: string; editError?: string }>;
}) {
  const session = await requirePermission('obligation.read');
  const [{ id }, { duplicate, q: rawQuery, saved, editError }] = await Promise.all([
    params,
    searchParams,
  ]);
  const q = (typeof rawQuery === 'string' ? rawQuery : '').trim().slice(0, 200);
  const doc = await getDocument(getDb(), session.tenantId, id);
  if (!doc) notFound();
  const canWrite = can(session.role, 'obligation.write') && !doc.archivedAt;
  const db = getDb();
  const [t, format, issuers, entities] = await Promise.all([
    getTranslations('documents'),
    getFormatter(),
    canWrite ? listActiveIssuers(db, session.tenantId) : Promise.resolve([]),
    canWrite ? listLegalEntities(db, session.tenantId) : Promise.resolve([]),
  ]);
  // Keep an archived issuer selectable on the document that already has it.
  const issuerChoices =
    doc.issuerId && !issuers.some((i) => i.id === doc.issuerId)
      ? [...issuers, { id: doc.issuerId, name: doc.issuerName ?? '', shortName: null }]
      : issuers;
  const issuerLabel = doc.issuerName
    ? `${doc.issuerName}${doc.issuerShortName ? ` (${doc.issuerShortName})` : ''} · ${t(`issuerKinds.${doc.issuerKind!}`)}`
    : (doc.issuer ?? '—');
  const date = (d: string | null) =>
    d ? format.dateTime(new Date(`${d}T12:00:00Z`), { dateStyle: 'long' }) : '—';

  // Keep each clause's position in the full list so move up/down stays correct.
  const shown = doc.clauses.map((c, i) => ({ c, i })).filter(({ c }) => clauseMatches(c, q));

  const facts: [string, string][] = [
    [t('form.kind'), t(`kinds.${doc.kind}`)],
    [t('form.reference'), doc.reference ?? '—'],
    [t('form.issuer'), issuerLabel],
    [t('form.issuedOn'), date(doc.issuedOn)],
    [t('form.effectiveOn'), date(doc.effectiveOn)],
    [t('form.legalEntity'), doc.legalEntityName ?? t('form.anyEntity')],
    [t('detail.fileName'), `${doc.fileName} · ${formatBytes(doc.sizeBytes)}`],
    [
      t('detail.uploaded'),
      format.dateTime(doc.createdAt, { dateStyle: 'medium', timeStyle: 'short' }),
    ],
  ];

  return (
    <div className="mx-auto max-w-4xl">
      <Link href="/documents" className="text-sm text-slate-600 underline">
        ← {t('detail.back')}
      </Link>
      {duplicate ? (
        <p role="status" className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {t('detail.duplicate')}
        </p>
      ) : null}
      {doc.archivedAt ? (
        <p role="status" className="mt-4 rounded-md bg-slate-100 p-3 text-sm text-slate-700">
          {t('detail.archived')}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <PageHeading>{doc.title}</PageHeading>
        <a
          href={`/documents/${doc.id}/file`}
          className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50"
        >
          {t('detail.download')}
        </a>
      </div>

      <dl className="mt-6 grid gap-x-8 gap-y-3 rounded-lg border border-slate-200 bg-white p-5 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-slate-500">{label}</dt>
            <dd className="mt-0.5 font-medium">{value}</dd>
          </div>
        ))}
        <div className="sm:col-span-2">
          <dt className="text-slate-500">{t('detail.fingerprint')}</dt>
          <dd className="mt-0.5 break-all font-mono text-xs">{doc.sha256}</dd>
          <dd className="mt-1 text-xs text-slate-500">{t('detail.fingerprintHint')}</dd>
        </div>
      </dl>

      {saved ? (
        <p role="status" className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          {t('detail.saved')}
        </p>
      ) : null}
      {canWrite ? (
        <details
          id="details"
          open={Boolean(editError)}
          className="mt-4 rounded-lg border border-slate-200 bg-white p-5"
        >
          <summary className="cursor-pointer text-sm font-medium">
            {t('detail.editDetails')}
          </summary>
          {editError ? (
            <p role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-900">
              {t(editError === 'issuer' ? 'problems.issuer' : 'problems.invalid')}
            </p>
          ) : null}
          <form action={updateDocumentAction} className="mt-4 grid gap-4 sm:grid-cols-2">
            <input type="hidden" name="documentId" value={doc.id} />
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium">{t('form.title')}</span>
              <input
                name="title"
                required
                maxLength={300}
                defaultValue={doc.title}
                className={input}
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">{t('form.kind')}</span>
              <select name="kind" defaultValue={doc.kind} className={input}>
                {DOCUMENT_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {t(`kinds.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium">{t('form.issuer')}</span>
              <select name="issuerId" defaultValue={doc.issuerId ?? ''} className={input}>
                <option value="">{t('form.noIssuer')}</option>
                {issuerChoices.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.shortName ? `${i.name} (${i.shortName})` : i.name}
                  </option>
                ))}
              </select>
              {!doc.issuerId && doc.issuer ? (
                <span className="mt-1 block text-xs text-slate-500">
                  {t('detail.legacyIssuer', { issuer: doc.issuer })}
                </span>
              ) : null}
            </label>
            <label className="block sm:col-span-2">
              <span className="text-sm font-medium">{t('form.reference')}</span>
              <input
                name="reference"
                maxLength={500}
                defaultValue={doc.reference ?? ''}
                className={input}
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">{t('form.issuedOn')}</span>
              <input
                name="issuedOn"
                type="date"
                defaultValue={doc.issuedOn ?? ''}
                className={input}
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">{t('form.effectiveOn')}</span>
              <input
                name="effectiveOn"
                type="date"
                defaultValue={doc.effectiveOn ?? ''}
                className={input}
              />
            </label>
            {entities.length > 1 ? (
              <label className="block sm:col-span-2">
                <span className="text-sm font-medium">{t('form.legalEntity')}</span>
                <select
                  name="legalEntityId"
                  defaultValue={doc.legalEntityId ?? ''}
                  className={input}
                >
                  <option value="">{t('form.anyEntity')}</option>
                  {entities.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <input type="hidden" name="legalEntityId" value={doc.legalEntityId ?? ''} />
            )}
            <div className="sm:col-span-2">
              <button
                type="submit"
                className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white"
              >
                {t('detail.saveDetails')}
              </button>
            </div>
          </form>
        </details>
      ) : null}

      <section id="clauses" className="mt-10">
        <h2 className="text-lg font-semibold">{t('detail.clauses')}</h2>
        {doc.clauses.length > 0 ? (
          <form
            key={q || 'none'}
            method="get"
            action="#clauses"
            role="search"
            className="mt-3 flex gap-2"
          >
            <input
              type="search"
              name="q"
              defaultValue={q}
              maxLength={200}
              placeholder={t('detail.searchClauses')}
              aria-label={t('detail.searchClauses')}
              className="w-full max-w-md rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            />
            <button
              type="submit"
              className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm hover:bg-slate-50"
            >
              {t('detail.search')}
            </button>
            {q ? (
              <Link
                href={`/documents/${doc.id}#clauses`}
                className="self-center text-sm text-slate-600 underline"
              >
                {t('detail.clearSearch')}
              </Link>
            ) : null}
          </form>
        ) : null}
        {q ? (
          <p className="mt-2 text-sm text-slate-500">
            {t('detail.searchResults', { shown: shown.length, total: doc.clauses.length })}
          </p>
        ) : null}
        {doc.clauses.length === 0 ? (
          <p className="mt-2 text-sm text-slate-500">{t('detail.noClauses')}</p>
        ) : (
          <ol className="mt-3 space-y-3">
            {shown.map(({ c, i }) => (
              <li key={c.id} className="rounded-lg border border-slate-200 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <p className="text-sm font-semibold">
                    {c.reference}
                    {c.heading ? (
                      <span className="font-normal text-slate-600"> · {c.heading}</span>
                    ) : null}
                  </p>
                  {canWrite ? (
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <Link
                        href={`/obligations/new?clause=${c.id}`}
                        className="rounded border border-slate-300 px-2 py-1 font-medium hover:bg-slate-50"
                      >
                        {t('clauseActions.createObligation')}
                      </Link>
                      {(['up', 'down'] as const).map((direction) =>
                        (direction === 'up' ? i > 0 : i < doc.clauses.length - 1) ? (
                          <form key={direction} action={moveClauseAction}>
                            <input type="hidden" name="documentId" value={doc.id} />
                            <input type="hidden" name="clauseId" value={c.id} />
                            <input type="hidden" name="direction" value={direction} />
                            <button
                              type="submit"
                              className="rounded px-2 py-1 text-slate-600 hover:bg-slate-100"
                            >
                              {direction === 'up'
                                ? `↑ ${t('clauseActions.moveUp')}`
                                : `↓ ${t('clauseActions.moveDown')}`}
                            </button>
                          </form>
                        ) : null,
                      )}
                      <form action={archiveClauseAction}>
                        <input type="hidden" name="documentId" value={doc.id} />
                        <input type="hidden" name="clauseId" value={c.id} />
                        <button
                          type="submit"
                          className="rounded px-2 py-1 text-red-700 hover:bg-red-50"
                        >
                          {t('clauseActions.archiveClause')}
                        </button>
                      </form>
                    </div>
                  ) : null}
                </div>
                <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{c.text}</p>
                {canWrite ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-slate-600 underline">
                      {t('clauseActions.editClause')}
                    </summary>
                    <form action={updateClauseAction} className="mt-3 space-y-3">
                      <input type="hidden" name="documentId" value={doc.id} />
                      <input type="hidden" name="clauseId" value={c.id} />
                      <div className="grid gap-3 sm:grid-cols-2">
                        <label className="block">
                          <span className="text-xs font-medium">{t('detail.clauseReference')}</span>
                          <input
                            name="reference"
                            required
                            maxLength={100}
                            defaultValue={c.reference}
                            className={input}
                          />
                        </label>
                        <label className="block">
                          <span className="text-xs font-medium">{t('detail.clauseHeading')}</span>
                          <input
                            name="heading"
                            maxLength={500}
                            defaultValue={c.heading ?? ''}
                            className={input}
                          />
                        </label>
                      </div>
                      <label className="block">
                        <span className="text-xs font-medium">{t('detail.clauseText')}</span>
                        <textarea
                          name="text"
                          required
                          rows={4}
                          maxLength={20000}
                          defaultValue={c.text}
                          className={input}
                        />
                      </label>
                      <button
                        type="submit"
                        className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white"
                      >
                        {t('clauseActions.saveClause')}
                      </button>
                    </form>
                  </details>
                ) : null}
              </li>
            ))}
          </ol>
        )}

        {canWrite ? (
          <form
            action={addClauseAction}
            className="mt-6 space-y-4 rounded-lg border border-slate-200 bg-white p-5"
          >
            <h3 className="font-medium">{t('detail.addClause')}</h3>
            <input type="hidden" name="documentId" value={doc.id} />
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="text-sm font-medium">{t('detail.clauseReference')}</span>
                <input name="reference" required maxLength={100} className={input} />
                <span className="mt-1 block text-xs text-slate-500">
                  {t('detail.clauseReferenceHint')}
                </span>
              </label>
              <label className="block">
                <span className="text-sm font-medium">{t('detail.clauseHeading')}</span>
                <input name="heading" maxLength={500} className={input} />
              </label>
            </div>
            <label className="block">
              <span className="text-sm font-medium">{t('detail.clauseText')}</span>
              <textarea name="text" required rows={4} maxLength={20000} className={input} />
            </label>
            <button
              type="submit"
              className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {t('detail.saveClause')}
            </button>
          </form>
        ) : null}
      </section>

      {canWrite ? (
        <form action={archiveDocumentAction} className="mt-10 border-t border-slate-200 pt-6">
          <input type="hidden" name="documentId" value={doc.id} />
          <button
            type="submit"
            className="rounded-md border border-red-300 bg-white px-4 py-2 text-sm text-red-700 hover:bg-red-50"
          >
            {t('detail.archive')}
          </button>
          <p className="mt-2 text-xs text-slate-500">{t('detail.archiveHint')}</p>
        </form>
      ) : null}
    </div>
  );
}
