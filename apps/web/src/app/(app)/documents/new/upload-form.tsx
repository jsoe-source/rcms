'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { SOURCE_DOCUMENTS_BUCKET } from '@/lib/documents/storage';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { completeUploadAction, prepareUploadAction } from '../actions';
import { RenewalFields, type RenewalOptions, type RenewalValues } from '../renewal-fields';

type Phase = 'idle' | 'uploading' | 'checking';

/** Some systems report no type for Office files; fall back to the extension. */
const TYPE_BY_EXTENSION: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  doc: 'application/msword',
  xls: 'application/vnd.ms-excel',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  txt: 'text/plain',
};
const typeOf = (file: File) =>
  file.type || TYPE_BY_EXTENSION[file.name.toLowerCase().split('.').pop() ?? ''] || '';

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
}) {
  const t = useTranslations('documents');
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<string | null>(null);
  const preset = candidates.find((c) => c.id === previousId);
  // Standalone is the default (R8.1.1); a version history only when chosen.
  const [mode, setMode] = useState<'standalone' | 'version'>(preset ? 'version' : 'standalone');
  const [kind, setKind] = useState(preset?.kind ?? 'regulation');
  const [expiresOn, setExpiresOn] = useState('');
  const [renewalProblems, setRenewalProblems] = useState<string[]>([]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return;
    const mimeType = typeOf(file);
    setProblem(null);
    setRenewalProblems([]);
    setPhase('uploading');
    try {
      const prepared = await prepareUploadAction({
        fileName: file.name,
        size: file.size,
        mimeType,
      });
      if (!prepared.ok) throw new Error(prepared.problem);

      const { error } = await createSupabaseBrowserClient()
        .storage.from(SOURCE_DOCUMENTS_BUCKET)
        .uploadToSignedUrl(prepared.path, prepared.token, file, { contentType: mimeType });
      if (error) throw new Error('failed');

      setPhase('checking');
      const fields: Record<string, string> = {
        key: prepared.path,
        fileName: file.name,
        mimeType,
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
      const done = await completeUploadAction({ ...fields, renewal });
      if (!done.ok) {
        if (done.problem === 'renewal') setRenewalProblems(done.details ?? []);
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
        </p>
      ) : null}
      <label className="block">
        <span className="text-sm font-medium">{t('form.file')}</span>
        <input
          name="file"
          type="file"
          required
          accept=".pdf,.docx,.doc,.xlsx,.xls,.png,.jpg,.jpeg,.txt"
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
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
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
