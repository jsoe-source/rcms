import {
  can,
  documentCode,
  missingAttachmentTypes,
  obligationCode,
  pageOf,
  paginate,
} from '@rcms/core';
import { isExtractable } from '@rcms/docs-pipeline';
import { PageHeading } from '@rcms/ui';
import { getFormatter, getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Pager } from '@/components/pager';
import { requirePermission } from '@/lib/authorize';
import { listLicenseTypes } from '@/lib/company/service';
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
import {
  carriedSources,
  getLinkage,
  listLinkableDocuments,
  listVersionCandidates,
} from '@/lib/documents/linkage';
import { listAttachments, listAttachmentTypes } from '@/lib/documents/attachments';
import { getRenewal, renewalFormOptions } from '@/lib/documents/renewal';
import { documentObligationSummary } from '@/lib/obligations/service';
import { LinkageSection, StatusBadge } from './linkage-section';
import { AttachmentsSection } from './attachments-section';
import { RenewalSection, renewalAttention } from './renewal-section';

export const dynamic = 'force-dynamic';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export default async function DocumentPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    duplicate?: string;
    q?: string;
    saved?: string;
    editError?: string;
    linkError?: string;
    notice?: string;
    carried?: string;
    moved?: string;
    page?: string;
    size?: string;
  }>;
}) {
  const session = await requirePermission('obligation.read');
  const [
    { id },
    { duplicate, q: rawQuery, saved, editError, linkError, notice, carried, moved, page, size },
  ] = await Promise.all([params, searchParams]);
  const q = (typeof rawQuery === 'string' ? rawQuery : '').trim().slice(0, 200);
  const doc = await getDocument(getDb(), session.tenantId, id);
  if (!doc) notFound();
  const canWrite = can(session.role, 'obligation.write') && !doc.archivedAt;
  const db = getDb();
  const carriedIds = doc.clauses.flatMap((c) =>
    c.carriedFromClauseId ? [c.carriedFromClauseId] : [],
  );
  const [attachments, attachmentTypes, renewal, renewalOptions, obligationSummary] =
    await Promise.all([
      listAttachments(db, session.tenantId, doc.id),
      listAttachmentTypes(db, session.tenantId),
      getRenewal(db, session.tenantId, doc.id),
      canWrite
        ? renewalFormOptions(db, session.tenantId)
        : Promise.resolve({ members: [], departments: [], defaults: [] }),
      documentObligationSummary(db, session.tenantId, doc.id),
    ]);
  const [t, format, issuers, entities, linkage, candidates, linkable, sources] = await Promise.all([
    getTranslations('documents'),
    getFormatter(),
    canWrite ? listActiveIssuers(db, session.tenantId) : Promise.resolve([]),
    canWrite ? listLegalEntities(db, session.tenantId) : Promise.resolve([]),
    getLinkage(db, session.tenantId, doc.id),
    canWrite && !doc.familyId
      ? listVersionCandidates(db, session.tenantId)
      : Promise.resolve([] as Awaited<ReturnType<typeof listVersionCandidates>>),
    canWrite
      ? listLinkableDocuments(db, session.tenantId)
      : Promise.resolve([] as Awaited<ReturnType<typeof listLinkableDocuments>>),
    carriedSources(db, session.tenantId, carriedIds),
  ]);
  // License types for the edit form (S4.1); an archived one stays on the license that has it.
  const licenseTypes =
    canWrite && doc.kind === 'license'
      ? (await listLicenseTypes(db, session.tenantId)).filter(
          (lt) => !lt.archivedAt || lt.id === doc.licenseTypeId,
        )
      : [];
  const LINK_PROBLEMS = [
    'same',
    'archived',
    'kind',
    'notLatest',
    'alreadyVersioned',
    'order',
    'missing',
    'notInFamily',
    'hasLaterVersion',
    'notEarlierVersion',
    'relationDuplicate',
    'invalid',
  ] as const;
  const linkProblem = LINK_PROBLEMS.find((p) => p === linkError);
  const NOTICES = ['linked', 'unlinked', 'relationAdded', 'relationRemoved'] as const;
  const attachmentArchived = notice === 'attachmentArchived';
  const noticeKey = NOTICES.find((n) => n === notice);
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
  // Long regulations have hundreds of clauses: show them a page at a time.
  const clausePages = paginate(shown.length, page, size);

  const facts: [string, string][] = [
    [t('form.kind'), t(`kinds.${doc.kind}`)],
    [t('form.reference'), doc.reference ?? '—'],
    [t('form.issuer'), issuerLabel],
    [t('form.issuedOn'), date(doc.issuedOn)],
    [t('form.effectiveOn'), date(doc.effectiveOn)],
    [t('form.expiresOn'), date(doc.expiresOn)],
    [t('form.legalEntity'), doc.legalEntityName ?? t('form.anyEntity')],
    ...(doc.kind === 'license'
      ? ([
          [t('form.licenseType'), doc.licenseTypeName ?? '—'],
          [t('form.licenseScope'), doc.licenseScope ?? '—'],
        ] as [string, string][])
      : []),
  ];

  const missing = doc.archivedAt
    ? []
    : missingAttachmentTypes(
        doc.kind,
        attachmentTypes,
        attachments.map((a) => a.attachmentTypeId),
      );
  const showRenewal = Boolean(
    renewal && (doc.expiresOn || renewal.plan) && linkage?.isNewest !== false,
  );
  const renewalIssue = renewal && showRenewal && !doc.archivedAt ? renewalAttention(renewal) : null;
  const family = linkage?.family ?? null;
  const thisVersion = family?.versions.find((v) => v.id === doc.id);
  const canUploadVersion = canWrite && (!doc.familyId || linkage?.isNewest === true);
  const relationCount = (family?.versions.length ?? 0) + (linkage?.relations.length ?? 0);

  // Everything on the page that needs someone, gathered in one place, each
  // with the link that fixes it.
  const attention: { key: string; text: string; href?: string; action?: string }[] = [];
  if (missing.length) {
    attention.push({
      key: 'attachments',
      text: t('attachments.missing', {
        count: missing.length,
        types: missing.map((m) => m.name).join(', '),
      }),
      href: '#attachments',
      action: canWrite ? t('attachments.add') : undefined,
    });
  }
  if (renewalIssue) {
    attention.push({
      key: 'renewal',
      text: t(`renewal.${renewalIssue}`),
      href: '#renewal',
      action: t('detail.attentionOpen'),
    });
  }
  if (linkage && !doc.archivedAt && linkage.obligationsOnOlderVersions > 0) {
    attention.push({
      key: 'older',
      text: t('linkage.olderObligations', { count: linkage.obligationsOnOlderVersions }),
      href: canWrite ? `/documents/${doc.id}/carry` : undefined,
      action: canWrite ? t('linkage.carryLink') : undefined,
    });
  }
  if (linkage && family && linkage.status === 'superseded' && linkage.obligationCount > 0) {
    attention.push({
      key: 'superseded',
      text: t('linkage.ownObligationsSuperseded', { count: linkage.obligationCount }),
      href: canWrite ? `/documents/${family.versions[0]!.id}/carry?from=${doc.id}` : undefined,
      action: canWrite ? t('linkage.carryLink') : undefined,
    });
  }
  const subtitle = [
    t(`kinds.${doc.kind}`),
    doc.issuerName ?? doc.issuer,
    doc.effectiveOn ? t('detail.effectiveShort', { date: date(doc.effectiveOn) }) : null,
    doc.expiresOn ? t('detail.expiresShort', { date: date(doc.expiresOn) }) : null,
  ].filter(Boolean);

  const buttonClass =
    'rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50';
  const tab = 'px-3 py-2.5 text-slate-600 hover:text-slate-900';

  return (
    <div className="mx-auto max-w-6xl">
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

      <header className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono text-sm text-slate-500">{documentCode(doc.number)}</span>
            {/* A standalone document with no dates is simply current: no badge needed. */}
            {linkage && (doc.familyId || doc.effectiveOn || doc.expiresOn) ? (
              <StatusBadge status={linkage.status} />
            ) : null}
            {family && thisVersion ? (
              <span className="text-xs text-slate-500">
                {t('detail.versionOf', { n: thisVersion.versionNo, total: family.versions.length })}
              </span>
            ) : null}
          </div>
          <PageHeading>{doc.title}</PageHeading>
          <p className="text-sm text-slate-600">{subtitle.join(' · ')}</p>
        </div>
        <div className="flex flex-wrap items-start gap-2">
          <a href={`/documents/${doc.id}/file`} className={buttonClass}>
            {t('detail.download')}
          </a>
          {canUploadVersion ? (
            <Link
              href={`/documents/new?previous=${doc.id}`}
              className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {t('linkage.uploadNewVersion')}
            </Link>
          ) : null}
          {canWrite ? (
            <details className="relative">
              <summary
                aria-label={t('detail.moreActions')}
                className="cursor-pointer list-none rounded-md border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50"
              >
                ⋯
              </summary>
              <div className="absolute right-0 z-20 mt-2 w-72 rounded-lg border border-slate-200 bg-white p-4 shadow-lg">
                <form action={archiveDocumentAction}>
                  <input type="hidden" name="documentId" value={doc.id} />
                  <button
                    type="submit"
                    className="w-full rounded-md border border-red-300 bg-white px-4 py-2 text-sm text-red-700 hover:bg-red-50"
                  >
                    {t('detail.archive')}
                  </button>
                </form>
                <p className="mt-2 text-xs text-slate-500">{t('detail.archiveHint')}</p>
              </div>
            </details>
          ) : null}
        </div>
      </header>

      {linkProblem ? (
        <p role="alert" className="mt-4 rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`linkProblems.${linkProblem}`)}
        </p>
      ) : null}
      {noticeKey ? (
        <p role="status" className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          {t(`linkage.${noticeKey}`)}
        </p>
      ) : null}
      {attachmentArchived ? (
        <p role="status" className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          {t('attachments.archived')}
        </p>
      ) : null}
      {carried !== undefined ? (
        <p role="status" className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          {t('linkage.carried', { carried: Number(carried) || 0, moved: Number(moved) || 0 })}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="mt-4 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          {t('detail.saved')}
        </p>
      ) : null}

      {attention.length ? (
        <section
          aria-labelledby="attention-title"
          className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"
        >
          <h2 id="attention-title" className="font-semibold">
            {t('detail.needsAttention', { count: attention.length })}
          </h2>
          <ul className="mt-2 space-y-1.5">
            {attention.map((a) => (
              <li key={a.key} className="flex flex-wrap justify-between gap-x-4 gap-y-1">
                <span>{a.text}</span>
                {a.href && a.action ? (
                  <Link href={a.href} className="font-medium underline">
                    {a.action}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <nav
        aria-label={t('detail.sections')}
        className="sticky top-0 z-10 mt-5 flex gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 text-sm"
      >
        <a href="#document" className={tab}>
          {t('detail.sectionDocument')}
        </a>
        {linkage ? (
          <a href="#relations" className={tab}>
            {t('detail.sectionRelations', { count: relationCount })}
          </a>
        ) : null}
        <a href="#clauses" className={tab}>
          {t('detail.sectionClauses', { count: doc.clauses.length })}
        </a>
      </nav>

      <div className="mt-5 grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-5">
          <section
            id="document"
            className="relative scroll-mt-16 space-y-5 rounded-lg border border-slate-200 bg-white p-5"
          >
            <h2 className="text-lg font-semibold">{t('detail.sectionDocument')}</h2>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-slate-500">{label}</dt>
                  <dd className="mt-0.5 font-medium">{value}</dd>
                </div>
              ))}
            </dl>
            {canWrite ? (
              <details id="details" open={Boolean(editError)} className="group">
                {/* Sits in the section's top-right corner; the form opens under the facts. */}
                <summary className="absolute right-5 top-4 cursor-pointer list-none rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium hover:bg-slate-50">
                  <span className="group-open:hidden">{t('detail.editDetails')}</span>
                  <span className="hidden group-open:inline">{t('detail.closeEdit')}</span>
                </summary>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-5">
                  {editError ? (
                    <p role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-900">
                      {t(
                        editError === 'issuer'
                          ? 'problems.issuer'
                          : editError === 'license_type'
                            ? 'problems.license_type'
                            : editError === 'dates'
                              ? 'problems.dates'
                              : editError === 'renewal'
                                ? 'problems.renewal'
                                : 'problems.invalid',
                      )}
                    </p>
                  ) : null}
                  <form action={updateDocumentAction} className="grid gap-4 sm:grid-cols-2">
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
                    {doc.kind === 'license' ? (
                      <>
                        <label className="block">
                          <span className="text-sm font-medium">{t('form.licenseType')}</span>
                          <select
                            name="licenseTypeId"
                            defaultValue={doc.licenseTypeId ?? ''}
                            className={input}
                          >
                            <option value="">{t('form.noLicenseType')}</option>
                            {licenseTypes.map((lt) => (
                              <option key={lt.id} value={lt.id}>
                                {lt.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="block">
                          <span className="text-sm font-medium">{t('form.licenseScope')}</span>
                          <input
                            name="licenseScope"
                            maxLength={500}
                            defaultValue={doc.licenseScope ?? ''}
                            className={input}
                          />
                        </label>
                      </>
                    ) : null}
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
                    <label className="block">
                      <span className="text-sm font-medium">{t('form.expiresOn')}</span>
                      <input
                        name="expiresOn"
                        type="date"
                        defaultValue={doc.expiresOn ?? ''}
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
                </div>
              </details>
            ) : null}

            <AttachmentsSection
              documentId={doc.id}
              attachments={attachments}
              types={attachmentTypes}
              missing={missing}
              canWrite={canWrite}
              canManageTypes={can(session.role, 'tenant.manage')}
            />
          </section>

          {linkage ? (
            <LinkageSection
              doc={doc}
              linkage={linkage}
              canWrite={canWrite}
              candidates={candidates}
              linkable={linkable}
            />
          ) : null}

          <section
            id="clauses"
            className="scroll-mt-16 rounded-lg border border-slate-200 bg-white p-5"
          >
            <h2 className="text-lg font-semibold">
              {t('detail.clausesCount', { count: doc.clauses.length })}
              {doc.clauses.length ? (
                <span className="ml-2 text-sm font-normal text-slate-500">
                  {t('detail.clausesCovered', {
                    count: doc.clauses.filter((c) => c.obligations.length > 0).length,
                  })}
                </span>
              ) : null}
            </h2>
            {canWrite && isExtractable(doc.mimeType) ? (
              <p className="mt-1 text-sm">
                <Link href={`/documents/${doc.id}/read`} className="text-slate-700 underline">
                  {t('read.link')}
                </Link>
                <span className="ml-2 text-slate-500">{t('read.linkHint')}</span>
              </p>
            ) : null}
            {canWrite && can(session.role, 'ai.review') && doc.clauses.length > 0 ? (
              <p className="mt-1 text-sm">
                <Link href={`/documents/${doc.id}/highlight`} className="text-slate-700 underline">
                  {t('highlight.link')}
                </Link>
                <span className="ml-2 text-slate-500">{t('highlight.linkHint')}</span>
              </p>
            ) : null}
            {doc.clauses.length > 0 ? (
              <form
                key={q || 'none'}
                method="get"
                action="#clauses"
                role="search"
                className="mt-3 flex gap-2"
              >
                {size ? <input type="hidden" name="size" value={size} /> : null}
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
                {pageOf(shown, clausePages).map(({ c, i }) => (
                  <li key={c.id} className="rounded-lg border border-slate-200 p-4">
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
                    {c.carriedFromClauseId && sources.get(c.carriedFromClauseId) ? (
                      <p className="mt-1 text-xs text-slate-500">
                        {t('linkage.carriedFrom', {
                          source: sources.get(c.carriedFromClauseId)!.versionNo
                            ? `v${sources.get(c.carriedFromClauseId)!.versionNo}`
                            : sources.get(c.carriedFromClauseId)!.documentTitle,
                          reference: sources.get(c.carriedFromClauseId)!.reference,
                        })}
                        {sources.get(c.carriedFromClauseId)!.text !== c.text ? (
                          <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-amber-900">
                            {t('linkage.changedSinceCarried')}
                          </span>
                        ) : null}
                      </p>
                    ) : null}
                    <p className="mt-1 whitespace-pre-line text-sm text-slate-700">{c.text}</p>
                    {c.obligations.length ? (
                      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
                        <span className="text-slate-500">
                          {t('detail.clauseObligations', { count: c.obligations.length })}
                        </span>
                        {c.obligations.map((o) => (
                          <Link
                            key={o.id}
                            href={`/obligations/${o.id}`}
                            title={o.title}
                            className={`rounded border px-1.5 py-0.5 font-mono hover:underline ${
                              o.status === 'retired'
                                ? 'border-slate-200 text-slate-400 line-through'
                                : o.status === 'draft'
                                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            }`}
                          >
                            {obligationCode(o.number)}
                            {o.status === 'draft' ? ` · ${t('detail.obligationDraft')}` : ''}
                          </Link>
                        ))}
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-slate-400">
                        {t('detail.noClauseObligations')}
                      </p>
                    )}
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
                              <span className="text-xs font-medium">
                                {t('detail.clauseReference')}
                              </span>
                              <input
                                name="reference"
                                required
                                maxLength={100}
                                defaultValue={c.reference}
                                className={input}
                              />
                            </label>
                            <label className="block">
                              <span className="text-xs font-medium">
                                {t('detail.clauseHeading')}
                              </span>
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
            <Pager
              pagination={clausePages}
              path={`/documents/${doc.id}`}
              params={{ q: q || undefined, size }}
              hash="#clauses"
            />

            {canWrite ? (
              <form
                action={addClauseAction}
                className="mt-6 space-y-4 rounded-lg border border-slate-200 bg-slate-50 p-5"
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
        </div>

        <aside className="space-y-4">
          {renewal && showRenewal ? (
            <RenewalSection
              documentId={doc.id}
              renewal={renewal}
              options={renewalOptions}
              canWrite={canWrite}
            />
          ) : null}
          <section
            id="obligations"
            className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600"
          >
            <h2 className="font-semibold text-slate-900">{t('detail.obligationsTitle')}</h2>
            <p className="text-3xl font-semibold text-slate-900">{obligationSummary.total}</p>
            {obligationSummary.total ? (
              <>
                <p>
                  {t('detail.obligationsBreakdown', {
                    active: obligationSummary.active,
                    draft: obligationSummary.draft,
                    retired: obligationSummary.retired,
                  })}
                </p>
                {obligationSummary.nextDueOn ? (
                  <p>
                    {t('detail.obligationsNextDue', { date: date(obligationSummary.nextDueOn) })}
                  </p>
                ) : null}
                <Link href={`/obligations?document=${doc.id}`} className="inline-block underline">
                  {t('detail.obligationsView')}
                </Link>
              </>
            ) : (
              <p>{t('detail.obligationsNone')}</p>
            )}
          </section>
          <section className="space-y-1.5 rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">
            <h2 className="font-semibold text-slate-900">{t('detail.fileTitle')}</h2>
            <p>
              {doc.fileName} · {formatBytes(doc.sizeBytes)}
            </p>
            <p>
              {t('detail.uploaded')}{' '}
              {format.dateTime(doc.createdAt, { dateStyle: 'medium', timeStyle: 'short' })}
            </p>
            <details>
              <summary className="cursor-pointer underline">{t('detail.fingerprint')}</summary>
              <p className="mt-1 break-all font-mono text-xs">{doc.sha256}</p>
              <p className="mt-1 text-xs text-slate-500">{t('detail.fingerprintHint')}</p>
            </details>
          </section>
        </aside>
      </div>
    </div>
  );
}
