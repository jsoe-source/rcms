import { can } from '@rcms/core';
import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { DOCUMENT_KINDS, listActiveIssuers, listLegalEntities } from '@/lib/documents/service';
import { listVersionCandidates } from '@/lib/documents/linkage';
import { UploadForm } from './upload-form';

export const dynamic = 'force-dynamic';

export default async function NewDocumentPage({
  searchParams,
}: {
  searchParams: Promise<{ previous?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const db = getDb();
  const [t, entities, issuers, candidates, { previous }] = await Promise.all([
    getTranslations('documents'),
    listLegalEntities(db, session.tenantId),
    listActiveIssuers(db, session.tenantId),
    listVersionCandidates(db, session.tenantId),
    searchParams,
  ]);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeading>{t('form.heading')}</PageHeading>
      <UploadForm
        kinds={[...DOCUMENT_KINDS]}
        legalEntities={entities}
        issuers={issuers}
        canManageIssuers={can(session.role, 'tenant.manage')}
        candidates={candidates}
        previousId={typeof previous === 'string' ? previous : undefined}
      />
    </div>
  );
}
