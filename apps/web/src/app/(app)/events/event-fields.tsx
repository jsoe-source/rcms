import { EVENT_KINDS, eventCode } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { ResponseFields } from './response-fields';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

export interface EventOptions {
  issuers: { id: string; name: string; shortName: string | null; kind: string }[];
  entities: { id: string; name: string }[];
  members: { id: string; name: string }[];
  events: { id: string; number: number; title: string }[];
}

export interface EventValues {
  id?: string;
  kind: string;
  issuerId: string;
  title: string;
  referenceNo: string | null;
  occurredOn: string;
  legalEntityId: string | null;
  internalPicUserId: string | null;
  regulatorContact: string | null;
  description: string | null;
  parentId: string | null;
  respondByOn: string | null;
  responseRisk: string | null;
}

/** The fields of a regulatory event, shared by the new and edit forms (S5.1). */
export async function EventFields({
  options,
  values,
}: {
  options: EventOptions & { responseDefaults: Partial<Record<string, number>> };
  values?: Partial<EventValues>;
}) {
  const t = await getTranslations('events');
  // Regulators first; other issuers stay available (for example a ministry).
  const issuers = [...options.issuers].sort(
    (a, b) => Number(b.kind === 'regulator') - Number(a.kind === 'regulator'),
  );
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <label className="block">
        <span className="text-sm font-medium">{t('fields.kind')}</span>
        <select name="kind" required defaultValue={values?.kind ?? ''} className={input}>
          <option value="" disabled>
            {t('fields.choose')}
          </option>
          {EVENT_KINDS.map((k) => (
            <option key={k} value={k}>
              {t(`kinds.${k}`)}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('fields.regulator')}</span>
        <select name="issuerId" required defaultValue={values?.issuerId ?? ''} className={input}>
          <option value="" disabled>
            {t('fields.choose')}
          </option>
          {issuers.map((i) => (
            <option key={i.id} value={i.id}>
              {i.shortName ? `${i.shortName} · ${i.name}` : i.name}
            </option>
          ))}
        </select>
      </label>
      <label className="block sm:col-span-2">
        <span className="text-sm font-medium">{t('fields.title')}</span>
        <input
          name="title"
          required
          maxLength={300}
          defaultValue={values?.title ?? ''}
          className={input}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('fields.referenceNo')}</span>
        <input
          name="referenceNo"
          maxLength={200}
          defaultValue={values?.referenceNo ?? ''}
          className={input}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('fields.occurredOn')}</span>
        <input
          name="occurredOn"
          type="date"
          required
          defaultValue={values?.occurredOn ?? ''}
          className={input}
        />
        <span className="mt-1 block text-xs text-slate-500">{t('fields.occurredOnHint')}</span>
      </label>
      {options.entities.length > 1 ? (
        <label className="block">
          <span className="text-sm font-medium">{t('fields.legalEntity')}</span>
          <select
            name="legalEntityId"
            required
            defaultValue={values?.legalEntityId ?? ''}
            className={input}
          >
            <option value="" disabled>
              {t('fields.choose')}
            </option>
            {options.entities.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <label className="block">
        <span className="text-sm font-medium">{t('fields.pic')}</span>
        <select
          name="internalPicUserId"
          defaultValue={values?.internalPicUserId ?? ''}
          className={input}
        >
          <option value="">{t('fields.none')}</option>
          {options.members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <ResponseFields
        prefill={!values?.id}
        defaults={options.responseDefaults}
        respondByOn={values?.respondByOn ?? null}
        responseRisk={values?.responseRisk ?? null}
      />
      <label className="block">
        <span className="text-sm font-medium">{t('fields.regulatorContact')}</span>
        <input
          name="regulatorContact"
          maxLength={300}
          defaultValue={values?.regulatorContact ?? ''}
          className={input}
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium">{t('fields.parent')}</span>
        <select name="parentId" defaultValue={values?.parentId ?? ''} className={input}>
          <option value="">{t('fields.noParent')}</option>
          {options.events
            .filter((e) => e.id !== values?.id)
            .map((e) => (
              <option key={e.id} value={e.id}>
                {eventCode(e.number)} · {e.title}
              </option>
            ))}
        </select>
      </label>
      <label className="block sm:col-span-2">
        <span className="text-sm font-medium">{t('fields.description')}</span>
        <textarea
          name="description"
          rows={4}
          maxLength={5000}
          defaultValue={values?.description ?? ''}
          className={input}
        />
      </label>
    </div>
  );
}
