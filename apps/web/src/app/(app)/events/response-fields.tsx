'use client';

import { RISK_RATINGS, suggestRespondBy } from '@rcms/core';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

const input = 'mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm';

/**
 * The response deadline of an event (S5.2). While the date is untouched, it
 * follows the company's default days for the chosen type from the event date;
 * the user always checks it against the letter. A suggestion only.
 */
export function ResponseFields({
  defaults,
  respondByOn,
  responseRisk,
  prefill,
}: {
  /** Only a new event follows the defaults: an edit never gains a deadline by itself. */
  prefill: boolean;
  defaults: Partial<Record<string, number>>;
  respondByOn: string | null;
  responseRisk: string | null;
}) {
  const t = useTranslations('events');
  const tObl = useTranslations('obligations');
  const box = useRef<HTMLDivElement>(null);
  const [date, setDate] = useState(respondByOn ?? '');
  const [suggestedDays, setSuggestedDays] = useState<number | null>(null);
  // An existing deadline or the user's own typing is never overwritten.
  const touched = useRef(!prefill || Boolean(respondByOn));

  useEffect(() => {
    const form = box.current?.closest('form');
    if (!form) return;
    const follow = () => {
      if (touched.current) return;
      const kind = (form.elements.namedItem('kind') as HTMLSelectElement | null)?.value ?? '';
      const occurredOn =
        (form.elements.namedItem('occurredOn') as HTMLInputElement | null)?.value ?? '';
      const days = defaults[kind];
      const suggestion = occurredOn ? suggestRespondBy(occurredOn, days) : null;
      setSuggestedDays(suggestion ? days! : null);
      setDate(suggestion ?? '');
    };
    follow();
    form.addEventListener('change', follow);
    return () => form.removeEventListener('change', follow);
  }, [defaults]);

  return (
    <div ref={box} className="grid gap-4 sm:col-span-2 sm:grid-cols-2">
      <label className="block">
        <span className="text-sm font-medium">{t('fields.respondByOn')}</span>
        <input
          name="respondByOn"
          type="date"
          value={date}
          onChange={(e) => {
            touched.current = true;
            setSuggestedDays(null);
            setDate(e.target.value);
          }}
          className={input}
        />
        <span className="mt-1 block text-xs text-slate-500">
          {suggestedDays !== null
            ? t('fields.respondBySuggested', { days: suggestedDays })
            : t('fields.respondByHint')}
        </span>
      </label>
      {date ? (
        <label className="block">
          <span className="text-sm font-medium">{t('fields.responseRisk')}</span>
          <select name="responseRisk" required defaultValue={responseRisk ?? ''} className={input}>
            <option value="" disabled>
              {t('fields.choose')}
            </option>
            {RISK_RATINGS.map((r) => (
              <option key={r} value={r}>
                {tObl(`risks.${r}`)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
