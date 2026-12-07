import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { obligationFormOptions } from '@/lib/obligations/service';
import { createObligationAction } from '../actions';
import { ObligationForm } from '../obligation-form';

export const dynamic = 'force-dynamic';

export default async function NewObligationPage({
  searchParams,
}: {
  searchParams: Promise<{ clause?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const [{ clause }, t, options] = await Promise.all([
    searchParams,
    getTranslations('obligations'),
    obligationFormOptions(getDb(), session.tenantId),
  ]);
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
