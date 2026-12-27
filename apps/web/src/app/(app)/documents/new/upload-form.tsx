'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { completeUploadAction } from '../actions';
import { type AttachmentTypeOption, AttachmentRows, readAttachmentRows } from '../attachment-rows';
import { RenewalFields, type RenewalOptions, type RenewalValues } from '../renewal-fields';
import { ACCEPTED_FILES, sendFile } from '../send-file';

type Phase = 'idle' | 'uploading' | 'checking';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

/**
 * Uploads straight from the browser to storage through a one-time URL (so large
 * PDFs never pass through our server's request limit), then asks the server to
 * check, fingerprint and record the file.
 */
export interface VersionCandidate {
  id: string;
  title: string;
  kind: string;
  issuerId: string | null;
  legalEntityId: string | null;
  licenseTypeId: string | null;
  licenseScope: string | null;
  versionNo: number | null;
  familyTitle: string | null;
}

export function UploadForm({
  kinds,
  legalEntities,
  issuers,
  canManageIssuers,
  candidates,
  previousId,
  renewalOptions,
  previousRenewal,
  attachmentTypes,
  canManageAttachmentTypes,
  licenseTypes,
  initialKind,
}: {
  kinds: string[];
  legalEntities: { id: string; name: string }[];
  issuers: { id: string; name: string; shortName: string | null }[];
  canManageIssuers: boolean;
  /** Documents that can take a new version (standalone or newest of their history). */
  candidates: VersionCandidate[];
  /** Preselected earlier version ("Upload new version" on a document page). */
  previousId?: string;
  renewalOptions: RenewalOptions;
  /** The preselected earlier version's renewal, to prefill this one's. */
  previousRenewal?: Partial<RenewalValues>;
  attachmentTypes: AttachmentTypeOption[];
  canManageAttachmentTypes: boolean;
  /** Active license types (S4.1), shown when the document is a license. */
  licenseTypes: { id: string; name: string }[];
  /** Preselected document type, e.g. "license" from the license register. */
  initialKind?: string;
}) {
  const t = useTranslations('documents');
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const preset = candidates.find((c) => c.id === previousId);
  // Standalone is the default (R8.1.1); a version history only when chosen.
  const [mode, setMode] = useState<'standalone' | 'version'>(preset ? 'version' : 'standalone');
  const [kind, setKind] = useState(preset?.kind ?? initialKind ?? 'regulation');
  const [expiresOn, setExpiresOn] = useState('');
  const [renewalProblems, setRenewalProblems] = useState<string[]>([]);
  const [attachmentProblem, setAttachmentProblem] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return;
    setProblem(null);
    setRenewalProblems([]);
    setAttachmentProblem(null);
    const rows = readAttachmentRows(form);
    if (rows.some((r) => !r.fields.attachmentTypeId)) {
      setAttachmentProblem('attachment_type');
      setProblem('attachment');
      return;
    }
    setPhase('uploading');
    try {
      const sent = await sendFile(file);
      if (!sent.ok) throw new Error(sent.problem);
      // Attachments go to storage the same way; the server saves all in one step (R8.3).
      const attachments: Record<string, string>[] = [];
      for (const r of rows) {
        const a = await sendFile(r.file);
        if (!a.ok) {
          setAttachmentProblem(a.problem);
          throw new Error('attachment');
        }
        attachments.push({ key: a.key, fileName: a.fileName, mimeType: a.mimeType, ...r.fields });
      }

      setPhase('checking');
      const fields: Record<string, string> = {
        key: sent.key,
        fileName: sent.fileName,
        mimeType: sent.mimeType,
      };
      for (const name of [
        'kind',
        'title',
        'reference',
        'issuerId',
        'issuedOn',
        'effectiveOn',
        'expiresOn',
        'legalEntityId',
        'licenseTypeId',
        'licenseScope',
      ]) {
        fields[name] = String(form.get(name) ?? '');
      }
      fields.previousVersionId =
        mode === 'version' ? String(form.get('previousVersionId') ?? '') : '';
      const renewal: Record<string, string> = {};
      if (fields.expiresOn) {
        for (const name of [
          'plan',
          'picUserId',
          'backupPicUserId',
          'departmentId',
          'leadDays',
          'businessDayRule',
          'riskRating',
          'reason',
        ]) {
          renewal[name] = String(form.get(name) ?? '');
        }
      }
      const done = await completeUploadAction({ ...fields, renewal, attachments });
      if (!done.ok) {
        if (done.problem === 'renewal') setRenewalProblems(done.details ?? []);
        if (done.problem === 'attachment') setAttachmentProblem(done.details?.[0] ?? 'failed');
        throw new Error(done.problem);
      }
      if (done.status === 'duplicate') router.push(`/documents/${done.id}?duplicate=1`);
      // A new version goes straight to choosing which clauses to bring forward.
      else if (fields.previousVersionId) router.push(`/documents/${done.id}/carry?after=upload`);
      else router.push(`/documents/${done.id}`);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'failed';
      setProblem(
        [
          'type',
          'extension',
          'size',
          'content',
          'missing',
          'issuer',
          'dates',
          'version',
          'renewal',
          'attachment',
        ].includes(code)
          ? code
          : 'failed',
      );
      setPhase('idle');
    }
  }

  const busy = phase !== 'idle';
  return (
    <form
      onSubmit={onSubmit}
      className="mt-6 space-y-5 rounded-lg border border-slate-200 bg-white p-6"
    >
      {problem ? (
        <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-900">
          {t(`problems.${problem as 'failed'}`)}
          {problem === 'attachment' && attachmentProblem ? (
            <span className="mt-1 block">
              {t.has(`attachments.problems.${attachmentProblem as 'failed'}`)
                ? t(`attachments.problems.${attachmentProblem as 'failed'}`)
                : t('attachments.problems.failed')}
            </span>
          ) : null}
        </p>
      ) : null}
      <label className="block">
        <span className="text-sm font-medium">{t('form.file')}</span>
        <input
          name="file"
          type="file"
          required
          accept={ACCEPTED_FILES}
          className="mt-1 block w-full text-sm"
        />
        <span className="mt-1 block text-xs text-slate-500">{t('form.fileHint')}</span>
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('form.title')}</span>
        <input
          name="title"
          required
          maxLength={300}
          defaultValue={preset?.title ?? ''}
          className={input}
        />
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">{t('form.kind')}</span>
          <select
            name="kind"
            required
            value={kind}
            onChange={(e) => setKind(e.target.value)}
            className={input}
          >
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k as 'other'}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-sm font-medium">{t('form.issuer')}</span>
          <select name="issuerId" defaultValue={preset?.issuerId ?? ''} className={input}>
            <option value="">{t('form.noIssuer')}</option>
            {issuers.map((i) => (
              <option key={i.id} value={i.id}>
                {i.shortName ? `${i.name} (${i.shortName})` : i.name}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-slate-500">
            {canManageIssuers ? (
              <Link href="/settings/issuers" className="underline">
                {t('form.manageIssuers')}
              </Link>
            ) : (
              t('form.issuerHint')
            )}
          </span>
        </label>
      </div>
      {kind === 'license' ? (
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">{t('form.licenseType')}</span>
            <select
              name="licenseTypeId"
              defaultValue={preset?.licenseTypeId ?? ''}
              className={input}
            >
              <option value="">{t('form.noLicenseType')}</option>
              {licenseTypes.map((lt) => (
                <option key={lt.id} value={lt.id}>
                  {lt.name}
                </option>
              ))}
            </select>
            {canManageIssuers ? (
              <Link
                href="/settings/license-types"
                className="mt-1 block text-xs text-slate-500 underline"
              >
                {t('form.manageLicenseTypes')}
              </Link>
            ) : null}
          </label>
          <label className="block">
            <span className="text-sm font-medium">{t('form.licenseScope')}</span>
            <input
              name="licenseScope"
              maxLength={500}
              defaultValue={preset?.licenseScope ?? ''}
              className={input}
            />
            <span className="mt-1 block text-xs text-slate-500">{t('form.licenseScopeHint')}</span>
          </label>
        </div>
      ) : null}
      <label className="block">
        <span className="text-sm font-medium">{t('form.reference')}</span>
        <input name="reference" maxLength={500} className={input} />
        <span className="mt-1 block text-xs text-slate-500">{t('form.referenceHint')}</span>
      </label>
      <div className="grid gap-5 sm:grid-cols-3">
        <label className="block">
          <span className="text-sm font-medium">{t('form.issuedOn')}</span>
          <input name="issuedOn" type="date" className={input} />
        </label>
        <label className="block">
          <span className="text-sm font-medium">{t('form.effectiveOn')}</span>
          <input name="effectiveOn" type="date" className={input} />
        </label>
        <label className="block">
          <span className="text-sm font-medium">{t('form.expiresOn')}</span>
          <input
            name="expiresOn"
            type="date"
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
            className={input}
          />
        </label>
      </div>
      {expiresOn ? (
        <fieldset id="renewal" className="rounded-md border border-slate-200 p-4">
          <legend className="px-1 text-sm font-medium">{t('renewal.title')}</legend>
          <p className="mb-3 text-xs text-slate-500">{t('renewal.uploadHint')}</p>
          <RenewalFields
            kind={kind}
            options={renewalOptions}
            initial={mode === 'version' ? previousRenewal : undefined}
            note={
              mode === 'version' && previousRenewal ? t('renewal.prefilledFromPrevious') : undefined
            }
            problems={renewalProblems}
          />
        </fieldset>
      ) : null}
      <fieldset className="rounded-md border border-slate-200 p-4">
        <legend className="px-1 text-sm font-medium">{t('form.versioning')}</legend>
        <label className="flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="versioning"
            value="standalone"
            checked={mode === 'standalone'}
            onChange={() => setMode('standalone')}
            className="mt-1"
          />
          <span>
            {t('form.standalone')}
            <span className="block text-xs text-slate-500">{t('form.standaloneHint')}</span>
          </span>
        </label>
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="radio"
            name="versioning"
            value="version"
            checked={mode === 'version'}
            onChange={() => setMode('version')}
            disabled={candidates.length === 0}
            className="mt-1"
          />
          <span>
            {t('form.newVersion')}
            <span className="block text-xs text-slate-500">{t('form.newVersionHint')}</span>
          </span>
        </label>
        {mode === 'version' ? (
          <label className="mt-3 block">
            <span className="text-sm font-medium">{t('form.previousVersion')}</span>
            <select
              name="previousVersionId"
              required
              defaultValue={preset?.id ?? ''}
              className={input}
            >
              <option value="" disabled>
                {t('form.choosePrevious')}
              </option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {(c.versionNo ? `${c.familyTitle} · v${c.versionNo}: ${c.title}` : c.title) +
                    ` · ${t(`kinds.${c.kind as 'other'}`)}`}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </fieldset>
      <fieldset className="rounded-md border border-slate-200 p-4">
        <legend className="px-1 text-sm font-medium">{t('attachments.title')}</legend>
        <p className="mb-3 text-xs text-slate-500">{t('attachments.uploadIntro')}</p>
        <AttachmentRows
          kind={kind}
          types={attachmentTypes}
          canManageTypes={canManageAttachmentTypes}
        />
      </fieldset>
      {legalEntities.length > 1 ? (
        <label className="block">
          <span className="text-sm font-medium">{t('form.legalEntity')}</span>
          <select name="legalEntityId" defaultValue={preset?.legalEntityId ?? ''} className={input}>
            <option value="">{t('form.anyEntity')}</option>
            {legalEntities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={busy}
          className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {phase === 'uploading'
            ? t('form.uploading')
            : phase === 'checking'
              ? t('form.checking')
              : t('form.submit')}
        </button>
        <Link href="/documents" className="text-sm text-slate-600 underline">
          {t('form.cancel')}
        </Link>
      </div>
    </form>
  );
}
