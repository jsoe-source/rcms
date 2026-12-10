'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { ACCEPTED_FILES, sendFile } from '../../documents/send-file';
import { addStaffLicenseAction } from '../actions';

const input = 'mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm';

/** Adds a license or certificate to a person, with an optional copy (S4.2). */
export function StaffLicenseForm({
  personId,
  types,
}: {
  personId: string;
  types: { id: string; name: string }[];
}) {
  const t = useTranslations('people');
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <form
      ref={ref}
      className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const file = form.get('file');
        setProblem(null);
        setBusy(true);
        try {
          const fields: Record<string, string> = {
            certificationTypeId: String(form.get('certificationTypeId') ?? ''),
            licenseNumber: String(form.get('licenseNumber') ?? ''),
            issuedOn: String(form.get('issuedOn') ?? ''),
            expiresOn: String(form.get('expiresOn') ?? ''),
          };
          if (file instanceof File && file.size > 0) {
            const sent = await sendFile(file);
            if (!sent.ok) throw new Error(sent.problem === 'type' ? 'type_file' : sent.problem);
            Object.assign(fields, {
              key: sent.key,
              fileName: sent.fileName,
              mimeType: sent.mimeType,
            });
          }
          const r = await addStaffLicenseAction(personId, fields);
          if (r.problems.length) throw new Error(r.problems[0]);
          ref.current?.reset();
          router.refresh();
        } catch (error) {
          setProblem(error instanceof Error ? error.message : 'failed');
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy} className="contents">
        <label className="block text-sm">
          <span className="font-medium">{t('licenses.type')}</span>
          <select name="certificationTypeId" required defaultValue="" className={input}>
            <option value="" disabled>
              {t('licenses.chooseType')}
            </option>
            {types.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          <span className="font-medium">{t('licenses.number')}</span>
          <input name="licenseNumber" maxLength={200} className={input} />
        </label>
        <label className="block text-sm">
          <span className="font-medium">{t('licenses.issuedOn')}</span>
          <input name="issuedOn" type="date" className={input} />
        </label>
        <label className="block text-sm">
          <span className="font-medium">{t('licenses.expiresOn')}</span>
          <input name="expiresOn" type="date" className={input} />
          <span className="mt-1 block text-xs text-slate-500">{t('licenses.noExpiryHint')}</span>
        </label>
        <label className="block text-sm sm:col-span-2">
          <span className="font-medium">{t('licenses.file')}</span>
          <input name="file" type="file" accept={ACCEPTED_FILES} className="mt-1 block text-sm" />
        </label>
        <div className="sm:col-span-2">
          <button
            type="submit"
            className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
          >
            {busy ? t('saving') : t('licenses.add')}
          </button>
        </div>
      </fieldset>
      {problem ? (
        <p role="alert" className="text-sm text-red-800 sm:col-span-2">
          {t.has(`problems.${problem as 'invalid'}`)
            ? t(`problems.${problem as 'invalid'}`)
            : t('problems.failed')}
        </p>
      ) : null}
    </form>
  );
}
