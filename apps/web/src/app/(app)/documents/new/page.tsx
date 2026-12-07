import { PageHeading } from '@rcms/ui';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { DOCUMENT_KINDS, listLegalEntities } from '@/lib/documents/service';
import { UploadForm } from './upload-form';

export const dynamic = 'force-dynamic';

export default async function NewDocumentPage() {
  const session = await requirePermission('obligation.write');
  const [t, entities] = await Promise.all([
    getTranslations('documents'),
    listLegalEntities(getDb(), session.tenantId),
  ]);
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeading>{t('form.heading')}</PageHeading>
      <UploadForm kinds={[...DOCUMENT_KINDS]} legalEntities={entities} />
    </div>
  );
}
