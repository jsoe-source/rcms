'use client';

import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useState } from 'react';
import { ACCEPTED_FILES } from './send-file';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export interface AttachmentTypeOption {
  id: string;
  name: string;
  expectedFor: string[];
}

/** Field names of attachment row `i`; read back by `readAttachmentRows`. */
const field = (i: number, name: string) => `attachment-${i}-${name}`;

/** The fields of one attachment: file, type, title, reference and date. */
export function AttachmentFields({
  types,
  prefix = '',
  defaultTypeId = '',
}: {
  types: AttachmentTypeOption[];
  prefix?: string;
  defaultTypeId?: string;
}) {
  const t = useTranslations('documents.attachments');
  const name = (n: string) => (prefix ? `${prefix}-${n}` : n);
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block sm:col-span-2">
        <span className="text-sm font-medium">{t('file')}</span>
        <input
          name={name('file')}
          type="file"
          accept={ACCEPTED_FILES}
          className="mt-1 block w-full text-sm"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('type')}</span>
        <select name={name('type')} defaultValue={defaultTypeId} className={input}>
          <option value="">{t('chooseType')}</option>
          {types.map((ty) => (
            <option key={ty.id} value={ty.id}>
              {ty.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('titleField')}</span>
        <input name={name('title')} maxLength={500} className={input} />
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('reference')}</span>
        <input name={name('reference')} maxLength={500} className={input} />
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('issuedOn')}</span>
        <input name={name('issuedOn')} type="date" className={input} />
      </label>
    </div>
  );
}

/**
 * Attachment rows on the upload form (R8.3). Starts with one row per type the
 * chosen document type is expected to have, then "Add another attachment".
 */
export function AttachmentRows({
  kind,
  types,
  canManageTypes,
}: {
  kind: string;
  types: AttachmentTypeOption[];
  canManageTypes: boolean;
}) {
  const t = useTranslations('documents.attachments');
  const [extra, setExtra] = useState<number[]>([]);
  const expected = types.filter((ty) => ty.expectedFor.includes(kind));
  // Expected rows first (keyed by kind so they follow a type change), then added ones.
  const rows = [
    ...expected.map((ty, i) => ({ key: `${kind}-${ty.id}`, index: i, typeId: ty.id })),
    ...extra.map((n, i) => ({ key: `extra-${n}`, index: expected.length + i, typeId: '' })),
  ];
  if (types.length === 0) {
    return (
      <p className="text-xs text-slate-500">
        {t('noTypes')}{' '}
        {canManageTypes ? (
          <Link href="/settings/attachment-types" className="underline">
            {t('manageTypes')}
          </Link>
        ) : null}
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <input type="hidden" name="attachment-count" value={rows.length} />
      {rows.map((r) => (
        <div key={r.key} className="rounded-md border border-slate-100 bg-slate-50 p-3">
          <AttachmentFields
            types={types}
            prefix={`attachment-${r.index}`}
            defaultTypeId={r.typeId}
          />
          {r.key.startsWith('extra-') ? (
            <button
              type="button"
              onClick={() => setExtra((e) => e.filter((n) => `extra-${n}` !== r.key))}
              className="mt-2 text-xs text-red-700 underline"
            >
              {t('remove')}
            </button>
          ) : null}
        </div>
      ))}
      {rows.length < 20 ? (
        <button
          type="button"
          onClick={() => setExtra((e) => [...e, (e.at(-1) ?? 0) + 1])}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm"
        >
          {rows.length ? t('addAnother') : t('add')}
        </button>
      ) : null}
    </div>
  );
}

/** The attachment rows of a submitted upload form that have a file. */
export function readAttachmentRows(form: FormData) {
  const count = Number(form.get('attachment-count') ?? 0);
  const rows: { file: File; fields: Record<string, string> }[] = [];
  for (let i = 0; i < count; i++) {
    const file = form.get(field(i, 'file'));
    if (!(file instanceof File) || file.size === 0) continue;
    rows.push({
      file,
      fields: {
        attachmentTypeId: String(form.get(field(i, 'type')) ?? ''),
        title: String(form.get(field(i, 'title')) ?? ''),
        reference: String(form.get(field(i, 'reference')) ?? ''),
        issuedOn: String(form.get(field(i, 'issuedOn')) ?? ''),
      },
    });
  }
  return rows;
}
