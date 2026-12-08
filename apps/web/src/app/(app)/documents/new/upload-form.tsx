'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { SOURCE_DOCUMENTS_BUCKET } from '@/lib/documents/storage';
import { createSupabaseBrowserClient } from '@/lib/supabase/browser';
import { completeUploadAction, prepareUploadAction } from '../actions';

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
export function UploadForm({
  kinds,
  legalEntities,
  issuers,
  canManageIssuers,
}: {
  kinds: string[];
  legalEntities: { id: string; name: string }[];
  issuers: { id: string; name: string; shortName: string | null }[];
  canManageIssuers: boolean;
}) {
  const t = useTranslations('documents');
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get('file');
    if (!(file instanceof File) || file.size === 0) return;
    const mimeType = typeOf(file);
    setProblem(null);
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
        'legalEntityId',
      ]) {
        fields[name] = String(form.get(name) ?? '');
      }
      const done = await completeUploadAction(fields);
      if (!done.ok) throw new Error(done.problem);
      router.push(`/documents/${done.id}${done.status === 'duplicate' ? '?duplicate=1' : ''}`);
    } catch (error) {
      const code = error instanceof Error ? error.message : 'failed';
      setProblem(
        ['type', 'extension', 'size', 'content', 'missing', 'issuer'].includes(code)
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
        <input name="title" required maxLength={300} className={input} />
      </label>
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">{t('form.kind')}</span>
          <select name="kind" required defaultValue="regulation" className={input}>
            {kinds.map((k) => (
              <option key={k} value={k}>
                {t(`kinds.${k as 'other'}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-sm font-medium">{t('form.issuer')}</span>
          <select name="issuerId" defaultValue="" className={input}>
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
      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block">
          <span className="text-sm font-medium">{t('form.issuedOn')}</span>
          <input name="issuedOn" type="date" className={input} />
        </label>
        <label className="block">
          <span className="text-sm font-medium">{t('form.effectiveOn')}</span>
          <input name="effectiveOn" type="date" className={input} />
        </label>
      </div>
      {legalEntities.length > 1 ? (
        <label className="block">
          <span className="text-sm font-medium">{t('form.legalEntity')}</span>
          <select name="legalEntityId" defaultValue="" className={input}>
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
