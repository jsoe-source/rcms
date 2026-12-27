import { can, eventCode } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getLetterAskForForm } from '@/lib/events/letter-reader';
import { describeProposal, getSuggestionForForm } from '@/lib/obligations/ai-suggestions';
import { obligationFormOptions } from '@/lib/obligations/service';
import { createObligationAction } from '../actions';
import { ObligationForm } from '../obligation-form';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

export default async function NewObligationPage({
  searchParams,
}: {
  searchParams: Promise<{ clause?: string; suggestion?: string; letter?: string; ask?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const [{ clause, suggestion, letter, ask }, t, th, options] = await Promise.all([
    searchParams,
    getTranslations('obligations'),
    getTranslations('documents.highlight'),
    obligationFormOptions(getDb(), session.tenantId),
  ]);

  // "Review and create obligation" from an AI proposal (S7.3).
  if (suggestion) {
    const proposal = can(session.role, 'ai.review')
      ? await getSuggestionForForm(getDb(), session.tenantId, suggestion)
      : null;
    if (!proposal) {
      return (
        <div className="mx-auto max-w-3xl">
          <PageHeader icon={NAV_ICONS.obligations} title={th('fromAi.heading')} />
          <p className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">
            {th('fromAi.gone')}
          </p>
          <Link href="/documents" className="mt-4 inline-block text-sm underline">
            {t('form.cancel')}
          </Link>
        </div>
      );
    }
    const p = proposal.payload;
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader
          icon={NAV_ICONS.obligations}
          title={th('fromAi.heading')}
          intro={th('fromAi.intro')}
        />
        {proposal.clauseText ? (
          <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">
            <p className="font-medium">
              {th('fromAi.clause')}: {proposal.clauseReference}
            </p>
            <p className="mt-1 whitespace-pre-line text-slate-700">{proposal.clauseText}</p>
          </div>
        ) : null}
        <ObligationForm
          action={createObligationAction}
          options={options}
          values={{
            aiSuggestionId: proposal.id,
            title: p.title,
            description: describeProposal(p, {
              appliesTo: th('appliesTo'),
              deadline: th('deadline'),
            }),
            sourceDocumentId: proposal.documentId,
            sourceClauseId: proposal.clauseId,
            frequency: p.frequency,
            evidenceRequired: p.evidence,
          }}
          submitLabel={t('form.create')}
          cancelHref={`/documents/${proposal.documentId}/highlight`}
        />
      </div>
    );
  }

  // "Create an obligation for this" from an ask in a regulator letter (S7.5).
  // A plain manual obligation: the person completes and saves it.
  if (letter) {
    const tl = await getTranslations('events.letter.fromAsk');
    const found = await getLetterAskForForm(getDb(), session.tenantId, letter, Number(ask));
    if (!found) {
      return (
        <div className="mx-auto max-w-3xl">
          <PageHeader icon={NAV_ICONS.obligations} title={tl('heading')} />
          <p className="mt-4 rounded-md bg-amber-50 p-3 text-sm text-amber-900">{tl('gone')}</p>
          <Link href="/events" className="mt-4 inline-block text-sm underline">
            {t('form.cancel')}
          </Link>
        </div>
      );
    }
    const code = eventCode(found.event.number);
    return (
      <div className="mx-auto max-w-3xl">
        <PageHeader
          icon={NAV_ICONS.obligations}
          title={tl('heading')}
          intro={tl('intro', { code })}
        />
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm">
          <p className="font-medium">
            {code} · {found.event.title}
          </p>
          <p className="mt-1 italic text-slate-700">“{found.ask.quote}”</p>
        </div>
        <ObligationForm
          action={createObligationAction}
          options={options}
          values={{
            title: found.ask.what.slice(0, 300),
            frequency: 'once',
            description: [
              `${tl('from', { code })}: "${found.ask.quote}"`,
              found.ask.ownDeadlineText
                ? `${tl('deadline')}: "${found.ask.ownDeadlineText}"`
                : null,
            ]
              .filter(Boolean)
              .join('\n'),
            picUserId: found.event.internalPicUserId ?? undefined,
            legalEntityId: found.event.legalEntityId,
          }}
          submitLabel={t('form.create')}
          cancelHref={`/events/${found.event.id}/letter`}
        />
      </div>
    );
  }

  // "Create obligation" from a clause pre-fills its document and clause.
  const fromClause = options.clauses.find((c) => c.id === clause);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader icon={NAV_ICONS.obligations} title={t('form.newHeading')} />
      <ObligationForm
        action={createObligationAction}
        options={options}
        values={
          fromClause
            ? { sourceDocumentId: fromClause.documentId, sourceClauseId: fromClause.id }
            : {}
        }
        submitLabel={t('form.create')}
        cancelHref="/obligations"
      />
    </div>
  );
}
