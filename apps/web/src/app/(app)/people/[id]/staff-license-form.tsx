'use client';

import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { RenewalFields, type RenewalOptions } from '../../documents/renewal-fields';
import { ACCEPTED_FILES, sendFile } from '../../documents/send-file';
import { addStaffLicenseAction } from '../actions';

const RENEWAL_FIELDS = [
  'plan',
  'picUserId',
  'backupPicUserId',
  'departmentId',
  'leadDays',
  'businessDayRule',
  'riskRating',
  'reason',
];

export interface CertificationTypeOption {
  id: string;
  name: string;
  renewalLeadDays: number | null;
  renewalBusinessDayRule: string | null;
}

const input = 'mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm';

/**
 * Adds a license or certificate to a person, with an optional copy (S4.2).
 * With an expiry date it needs a renewal decision, like a license document.
 */
export function StaffLicenseForm({
  personId,
  types,
  held,
  renewalOptions,
}: {
  personId: string;
  types: CertificationTypeOption[];
  /** The person's active licenses, offered as "replaces". */
  held: { id: string; certificationTypeId: string; label: string }[];
  renewalOptions: RenewalOptions;
}) {
  const t = useTranslations('people');
  const router = useRouter();
  const ref = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [renewalProblems, setRenewalProblems] = useState<string[]>([]);
  const [typeId, setTypeId] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [round, setRound] = useState(0);
  const type = types.find((c) => c.id === typeId);
  const replaceable = held.filter((l) => l.certificationTypeId === typeId);
  return (
    <form
      ref={ref}
      className="mt-3 grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-4 sm:grid-cols-2"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const file = form.get('file');
        setProblem(null);
        setRenewalProblems([]);
        setBusy(true);
        try {
          const fields: Record<string, string> = {
            certificationTypeId: String(form.get('certificationTypeId') ?? ''),
            licenseNumber: String(form.get('licenseNumber') ?? ''),
            issuedOn: String(form.get('issuedOn') ?? ''),
            expiresOn: String(form.get('expiresOn') ?? ''),
            replacesLicenseId: String(form.get('replacesLicenseId') ?? ''),
          };
          for (const k of RENEWAL_FIELDS) fields[`renewal.${k}`] = String(form.get(k) ?? '');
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
          if (r.renewalProblems?.length) {
            setRenewalProblems(r.renewalProblems);
            return;
          }
          if (r.problems.length) throw new Error(r.problems[0]);
          ref.current?.reset();
          setTypeId('');
          setExpiresOn('');
          setRound((n) => n + 1);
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
          <select
            name="certificationTypeId"
            required
            value={typeId}
            onChange={(e) => setTypeId(e.target.value)}
            className={input}
          >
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
          <input
            name="expiresOn"
            type="date"
            value={expiresOn}
            onChange={(e) => setExpiresOn(e.target.value)}
            className={input}
          />
          <span className="mt-1 block text-xs text-slate-500">{t('licenses.noExpiryHint')}</span>
        </label>
        {replaceable.length ? (
          <label className="block text-sm sm:col-span-2">
            <span className="font-medium">{t('licenses.replaces')}</span>
            <select name="replacesLicenseId" defaultValue="" className={input}>
              <option value="">{t('licenses.replacesNone')}</option>
              {replaceable.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-slate-500">{t('licenses.replacesHint')}</span>
          </label>
        ) : null}
        <label className="block text-sm sm:col-span-2">
          <span className="font-medium">{t('licenses.file')}</span>
          <input name="file" type="file" accept={ACCEPTED_FILES} className="mt-1 block text-sm" />
        </label>
        {expiresOn ? (
          <div className="rounded-md border border-slate-200 bg-white p-4 sm:col-span-2">
            <h3 className="mb-3 text-sm font-semibold">{t('renewal.title')}</h3>
            <RenewalFields
              key={`${round}-${typeId}`}
              kind="license"
              options={renewalOptions}
              problems={renewalProblems}
              fallback={
                type
                  ? {
                      leadDays: type.renewalLeadDays,
                      businessDayRule: type.renewalBusinessDayRule,
                    }
                  : null
              }
            />
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <button
            type="submit"
            className="rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white disabled:opacity-60"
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
