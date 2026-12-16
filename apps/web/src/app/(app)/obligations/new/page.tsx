import { can } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { describeProposal, getSuggestionForForm } from '@/lib/obligations/ai-suggestions';
import { obligationFormOptions } from '@/lib/obligations/service';
import { createObligationAction } from '../actions';
import { ObligationForm } from '../obligation-form';

export const dynamic = 'force-dynamic';

export default async function NewObligationPage({
  searchParams,
}: {
  searchParams: Promise<{ clause?: string; suggestion?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const [{ clause, suggestion }, t, th, options] = await Promise.all([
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
          <PageHeading>{th('fromAi.heading')}</PageHeading>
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
        <PageHeading>{th('fromAi.heading')}</PageHeading>
        <p className="mt-2 text-slate-600">{th('fromAi.intro')}</p>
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

  // "Create obligation" from a clause pre-fills its document and clause.
  const fromClause = options.clauses.find((c) => c.id === clause);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeading>{t('form.newHeading')}</PageHeading>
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
