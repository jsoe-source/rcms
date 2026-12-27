'use client';

import {
  BUSINESS_DAY_RULES,
  formatReminderDays,
  FREQUENCIES,
  RISK_RATINGS,
  type RiskRating,
} from '@rcms/core';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { useActionState, useState } from 'react';
import type { FormState } from './actions';

type Option = { id: string; name: string };

export interface ObligationFormOptions {
  entities: Option[];
  departments: Option[];
  members: Option[];
  documents: { id: string; title: string }[];
  clauses: { id: string; documentId: string; reference: string; heading: string | null }[];
  attachments: { id: string; documentId: string; label: string }[];
  /** Company reminder schedule per risk rating (S3.1). */
  reminderDefaults: Partial<Record<RiskRating, number[]>>;
}

export type ObligationFormValues = Partial<
  Record<
    | 'id'
    | 'aiSuggestionId'
    | 'title'
    | 'description'
    | 'legalEntityId'
    | 'sourceDocumentId'
    | 'sourceClauseId'
    | 'sourceAttachmentId'
    | 'departmentId'
    | 'picUserId'
    | 'backupPicUserId'
    | 'frequency'
    | 'firstDueOn'
    | 'businessDayRule'
    | 'riskRating'
    | 'evidenceRequired'
    | 'reminderMode'
    | 'reminderDays',
    string | null
  >
>;

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';
const label = 'text-sm font-medium';

/**
 * Create and edit form. The clause list follows the chosen source document.
 * After a rejected submit the fields show what the user entered, not the
 * original values (React resets a form after its action runs).
 */
export function ObligationForm({
  action,
  options,
  values = {},
  submitLabel,
  cancelHref,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  options: ObligationFormOptions;
  values?: ObligationFormValues;
  submitLabel: string;
  cancelHref: string;
}) {
  const t = useTranslations('obligations');
  const [state, formAction, pending] = useActionState(action, { problems: [] });
  return (
    <form
      action={formAction}
      className="mt-6 space-y-5 rounded-lg border border-slate-200 bg-white p-6"
    >
      {state.problems.length ? (
        <ul role="alert" className="list-disc rounded-md bg-red-50 p-3 pl-8 text-sm text-red-900">
          {state.problems.map((p) => (
            <li key={p}>{t(`problems.${p}`)}</li>
          ))}
        </ul>
      ) : null}
      <Fields
        key={state.attempt ?? 0}
        options={options}
        values={
          state.values
            ? { ...state.values, id: values.id, aiSuggestionId: values.aiSuggestionId }
            : values
        }
        isNew={!values.id}
      />
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-brand hover:bg-brand-hover px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
        >
          {submitLabel}
        </button>
        <Link href={cancelHref} className="text-sm text-slate-600 underline">
          {t('form.cancel')}
        </Link>
      </div>
    </form>
  );
}

const clauseLabel = (c: { reference: string; heading: string | null }) =>
  c.heading ? `${c.reference} — ${c.heading}` : c.reference;

function Fields({
  options,
  values,
  isNew,
}: {
  options: ObligationFormOptions;
  values: ObligationFormValues;
  isNew: boolean;
}) {
  const t = useTranslations('obligations');
  const [documentId, setDocumentId] = useState(values.sourceDocumentId ?? '');
  const clauses = options.clauses.filter((c) => c.documentId === documentId);
  const attachments = options.attachments.filter((a) => a.documentId === documentId);
  const v = (k: keyof ObligationFormValues) => values[k] ?? '';
  const [risk, setRisk] = useState<RiskRating>((values.riskRating as RiskRating) || 'medium');
  const [reminderMode, setReminderMode] = useState(values.reminderMode || 'default');
  const companyDays = options.reminderDefaults[risk];

  return (
    <>
      {values.id ? <input type="hidden" name="id" value={values.id} /> : null}
      {values.aiSuggestionId ? (
        <input type="hidden" name="aiSuggestionId" value={values.aiSuggestionId} />
      ) : null}

      <label className="block">
        <span className={label}>{t('form.title')}</span>
        <input name="title" required maxLength={300} defaultValue={v('title')} className={input} />
      </label>
      <label className="block">
        <span className={label}>{t('form.description')}</span>
        <textarea
          name="description"
          rows={3}
          maxLength={5000}
          defaultValue={v('description')}
          className={input}
        />
      </label>

      {options.entities.length > 1 ? (
        <label className="block">
          <span className={label}>{t('form.legalEntity')}</span>
          <select name="legalEntityId" required defaultValue={v('legalEntityId')} className={input}>
            <option value="">{t('form.chooseEntity')}</option>
            {options.entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}

      <div className="grid gap-5 sm:grid-cols-2">
        <label className="block">
          <span className={label}>{t('form.document')}</span>
          <select
            name="sourceDocumentId"
            value={documentId}
            onChange={(e) => setDocumentId(e.target.value)}
            className={input}
          >
            <option value="">{t('form.noDocument')}</option>
            {options.documents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.title}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>{t('form.clause')}</span>
          <select
            key={documentId}
            name="sourceClauseId"
            defaultValue={
              clauses.some((c) => c.id === values.sourceClauseId) ? v('sourceClauseId') : ''
            }
            disabled={!documentId}
            className={`${input} disabled:bg-slate-50`}
          >
            <option value="">{t('form.noClause')}</option>
            {clauses.map((c) => (
              <option key={c.id} value={c.id}>
                {clauseLabel(c)}
              </option>
            ))}
          </select>
        </label>
        {attachments.length ? (
          <label className="block sm:col-span-2">
            <span className={label}>{t('form.attachment')}</span>
            <select
              key={documentId}
              name="sourceAttachmentId"
              defaultValue={
                attachments.some((a) => a.id === values.sourceAttachmentId)
                  ? v('sourceAttachmentId')
                  : ''
              }
              className={input}
            >
              <option value="">{t('form.noAttachment')}</option>
              {attachments.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
            <span className="mt-1 block text-xs text-slate-500">{t('form.attachmentHint')}</span>
          </label>
        ) : null}
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <label className="block">
          <span className={label}>{t('form.department')}</span>
          <select name="departmentId" defaultValue={v('departmentId')} className={input}>
            <option value="">{t('form.noDepartment')}</option>
            {options.departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>{t('form.pic')}</span>
          <select name="picUserId" defaultValue={v('picUserId')} className={input}>
            <option value="">{t('form.nobody')}</option>
            {options.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>{t('form.backupPic')}</span>
          <select name="backupPicUserId" defaultValue={v('backupPicUserId')} className={input}>
            <option value="">{t('form.nobody')}</option>
            {options.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid gap-5 sm:grid-cols-3">
        <label className="block">
          <span className={label}>{t('form.frequency')}</span>
          <select
            name="frequency"
            required
            defaultValue={v('frequency') || 'monthly'}
            className={input}
          >
            {FREQUENCIES.map((f) => (
              <option key={f} value={f}>
                {t(`frequencies.${f}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={label}>{t('form.firstDueOn')}</span>
          <input name="firstDueOn" type="date" defaultValue={v('firstDueOn')} className={input} />
          <span className="mt-1 block text-xs text-slate-500">{t('form.firstDueHint')}</span>
        </label>
        <label className="block">
          <span className={label}>{t('form.risk')}</span>
          <select
            name="riskRating"
            required
            value={risk}
            onChange={(e) => setRisk(e.target.value as RiskRating)}
            className={input}
          >
            {RISK_RATINGS.map((r) => (
              <option key={r} value={r}>
                {t(`risks.${r}`)}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block">
        <span className={label}>{t('form.businessDayRule')}</span>
        <select name="businessDayRule" defaultValue={v('businessDayRule')} className={input}>
          <option value="">{t('form.chooseRule')}</option>
          {BUSINESS_DAY_RULES.map((r) => (
            <option key={r} value={r}>
              {t(`businessDayRules.${r}`)}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="space-y-2">
        <legend className={label}>{t('form.reminders')}</legend>
        <div className="flex flex-wrap items-center gap-2">
          <select
            name="reminderMode"
            value={reminderMode}
            onChange={(e) => setReminderMode(e.target.value)}
            aria-label={t('form.reminders')}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="default">{t('form.reminderModes.default')}</option>
            <option value="custom">{t('form.reminderModes.custom')}</option>
            <option value="none">{t('form.reminderModes.none')}</option>
          </select>
          {reminderMode === 'custom' ? (
            <input
              name="reminderDays"
              required
              maxLength={200}
              defaultValue={v('reminderDays')}
              placeholder="30, 7, 1"
              aria-label={t('form.reminderDays')}
              className="w-48 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
            />
          ) : null}
        </div>
        <p className="text-xs text-slate-500">
          {reminderMode === 'default'
            ? companyDays
              ? companyDays.length
                ? t('form.reminderCompany', {
                    risk: t(`risks.${risk}`),
                    days: formatReminderDays(companyDays),
                  })
                : t('form.reminderCompanyNone', { risk: t(`risks.${risk}`) })
              : t('form.reminderCompanyUnset', { risk: t(`risks.${risk}`) })
            : reminderMode === 'custom'
              ? t('form.reminderDaysHint')
              : t('form.reminderNoneHint')}
        </p>
      </fieldset>

      <label className="block">
        <span className={label}>{t('form.evidence')}</span>
        <textarea
          name="evidenceRequired"
          rows={2}
          maxLength={2000}
          defaultValue={v('evidenceRequired')}
          className={input}
        />
        <span className="mt-1 block text-xs text-slate-500">{t('form.evidenceHint')}</span>
      </label>

      {isNew ? <p className="text-xs text-slate-500">{t('form.draftHint')}</p> : null}
    </>
  );
}
