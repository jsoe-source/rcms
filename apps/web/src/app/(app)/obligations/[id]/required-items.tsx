import { isAiFeatureOn } from '@rcms/ai';
import { can, type Role } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { getDb } from '@/lib/db';
import { getPendingItems, listRequiredItems } from '@/lib/submissions/service';
import {
  acceptRequiredItemsAction,
  addRequiredItemAction,
  archiveRequiredItemAction,
  rejectRequiredItemsAction,
  suggestRequiredItemsAction,
} from '../required-items-actions';

const PROBLEMS = ['invalid', 'not_found', 'decided', 'too_many'] as const;
const OUTCOMES = [
  'ok',
  'accepted',
  'rejected',
  'refused',
  'invalid_output',
  'error',
  'over_cap',
  'ai_off',
  'feature_off',
  'not_configured',
] as const;
const input = 'rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm';
const primary =
  'rounded-md bg-brand hover:bg-brand-hover px-3 py-1.5 text-sm font-medium text-white';

/**
 * The obligation's required items (S8.3): what every submission must include.
 * People add items; AI may suggest them from the source clause, and a person
 * picks which to add.
 */
export async function RequiredItems({
  tenantId,
  role,
  obligationId,
  hasClause,
  editable,
  problem: rawProblem,
  outcome: rawOutcome,
}: {
  tenantId: string;
  role: Role;
  obligationId: string;
  hasClause: boolean;
  editable: boolean;
  problem?: string;
  outcome?: string;
}) {
  const db = getDb();
  const canWrite = editable && can(role, 'obligation.write');
  const canAi = canWrite && can(role, 'ai.review');
  const [t, items, aiOn, pending] = await Promise.all([
    getTranslations('pack.required'),
    listRequiredItems(db, tenantId, obligationId),
    canAi ? isAiFeatureOn(db, tenantId, 'submission_pack') : false,
    canAi ? getPendingItems(db, tenantId, obligationId) : null,
  ]);
  const problem = PROBLEMS.find((p) => p === rawProblem);
  const outcome = OUTCOMES.find((o) => o === rawOutcome);

  return (
    <section
      id="required-items"
      className="mt-6 rounded-lg border border-slate-200 bg-white p-5 text-sm"
    >
      <h2 className="text-slate-500">{t('title')}</h2>
      <p className="mt-1 text-slate-600">{t('hint')}</p>
      {problem ? (
        <p role="alert" className="mt-2 text-red-800">
          {t(`problems.${problem}`)}
        </p>
      ) : null}
      {outcome ? (
        <p
          role="status"
          className={`mt-2 ${['ok', 'accepted', 'rejected'].includes(outcome) ? 'text-slate-700' : 'text-amber-900'}`}
        >
          {t(`outcomes.${outcome}`)}
        </p>
      ) : null}
      {items.length ? (
        <ol className="mt-3 divide-y divide-slate-100">
          {items.map((item, i) => (
            <li key={item.id} className="flex items-start justify-between gap-3 py-2">
              <span>
                {i + 1}. {item.label}
                {item.aiSuggestionId ? (
                  <span className="ml-2 rounded bg-violet-50 px-1.5 py-0.5 text-xs text-violet-800">
                    {t('fromAi')}
                  </span>
                ) : null}
              </span>
              {canWrite ? (
                <form action={archiveRequiredItemAction}>
                  <input type="hidden" name="obligationId" value={obligationId} />
                  <input type="hidden" name="itemId" value={item.id} />
                  <button type="submit" className="text-xs text-red-700 underline">
                    {t('remove')}
                  </button>
                </form>
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="mt-2 text-slate-500">{t('empty')}</p>
      )}
      {canWrite ? (
        <form action={addRequiredItemAction} className="mt-3 flex flex-wrap gap-2">
          <input type="hidden" name="obligationId" value={obligationId} />
          <input
            name="label"
            required
            maxLength={300}
            placeholder={t('placeholder')}
            aria-label={t('label')}
            className={`${input} min-w-60 flex-1`}
          />
          <button type="submit" className={primary}>
            {t('add')}
          </button>
        </form>
      ) : null}

      {canAi ? (
        <div
          id="required-items-ai"
          className="mt-4 rounded-md border border-violet-200 bg-violet-50/50 p-4"
        >
          <p className="font-medium text-violet-900">{t('ai.title')}</p>
          {!aiOn ? (
            <p className="mt-1 text-slate-600">{t('ai.off')}</p>
          ) : pending ? (
            <form action={acceptRequiredItemsAction} className="mt-2 space-y-2">
              <input type="hidden" name="obligationId" value={obligationId} />
              <input type="hidden" name="suggestionId" value={pending.id} />
              <p className="text-slate-600">{t('ai.review')}</p>
              {pending.answer.items.length === 0 ? (
                <p className="text-slate-500">{t('ai.none')}</p>
              ) : (
                pending.answer.items.map((item, i) => (
                  <div key={i} className="rounded-md border border-slate-200 bg-white p-3">
                    <label className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        name="pick"
                        value={i}
                        defaultChecked
                        className="mt-2"
                        aria-label={t('ai.pick', { n: i + 1 })}
                      />
                      <input
                        name={`label-${i}`}
                        defaultValue={item.label}
                        maxLength={300}
                        className={`${input} flex-1`}
                        aria-label={t('label')}
                      />
                    </label>
                    {item.quote ? (
                      <blockquote className="mt-2 ml-6 border-l-2 border-violet-300 pl-2 text-xs text-slate-600">
                        “{item.quote}”
                        {pending.quoteFound[i] ? null : (
                          <span className="ml-1 font-medium text-amber-800">
                            {t('ai.quoteMissing')}
                          </span>
                        )}
                      </blockquote>
                    ) : (
                      <p className="mt-1 ml-6 text-xs text-slate-500">{t('ai.noQuote')}</p>
                    )}
                  </div>
                ))
              )}
              <div className="flex flex-wrap items-center gap-3">
                {pending.answer.items.length ? (
                  <button type="submit" className={primary}>
                    {t('ai.accept')}
                  </button>
                ) : null}
                <button
                  type="submit"
                  formAction={rejectRequiredItemsAction}
                  className="text-sm text-red-700 underline"
                >
                  {t('ai.reject')}
                </button>
              </div>
            </form>
          ) : (
            <form action={suggestRequiredItemsAction} className="mt-2">
              <input type="hidden" name="obligationId" value={obligationId} />
              <p className="text-slate-600">{hasClause ? t('ai.hint') : t('ai.hintNoClause')}</p>
              <button
                type="submit"
                className="mt-2 rounded-md bg-violet-800 px-3 py-1.5 text-sm font-medium text-white"
              >
                {t('ai.suggest')}
              </button>
            </form>
          )}
        </div>
      ) : null}
    </section>
  );
}
