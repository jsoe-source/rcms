import { can } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { DOCUMENT_KINDS, listActiveIssuers, listLegalEntities } from '@/lib/documents/service';
import { listVersionCandidates } from '@/lib/documents/linkage';
import { listAttachmentTypes } from '@/lib/documents/attachments';
import { getRenewal, renewalFormOptions } from '@/lib/documents/renewal';
import { listLicenseTypes } from '@/lib/company/service';
import { UploadForm } from './upload-form';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

export default async function NewDocumentPage({
  searchParams,
}: {
  searchParams: Promise<{ previous?: string; kind?: string }>;
}) {
  const session = await requirePermission('obligation.write');
  const db = getDb();
  const [
    t,
    entities,
    issuers,
    candidates,
    renewalOptions,
    attachmentTypes,
    licenseTypes,
    { previous, kind },
  ] = await Promise.all([
    getTranslations('documents'),
    listLegalEntities(db, session.tenantId),
    listActiveIssuers(db, session.tenantId),
    listVersionCandidates(db, session.tenantId),
    renewalFormOptions(db, session.tenantId),
    listAttachmentTypes(db, session.tenantId),
    listLicenseTypes(db, session.tenantId),
    searchParams,
  ]);
  const previousId = typeof previous === 'string' ? previous : undefined;
  // A renewal names the same people as last time unless the uploader changes them.
  const prior = previousId ? await getRenewal(db, session.tenantId, previousId) : null;
  const previousRenewal = prior
    ? {
        plan: prior.plan,
        leadDays: prior.leadDays,
        picUserId: prior.obligation?.picUserId ?? null,
        backupPicUserId: prior.obligation?.backupPicUserId ?? null,
        departmentId: prior.obligation?.departmentId ?? null,
        businessDayRule: prior.obligation?.businessDayRule ?? null,
        riskRating: prior.obligation?.riskRating ?? null,
      }
    : undefined;
  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader icon={NAV_ICONS.documents} title={t('form.heading')} />
      <UploadForm
        kinds={[...DOCUMENT_KINDS]}
        legalEntities={entities}
        issuers={issuers}
        canManageIssuers={can(session.role, 'tenant.manage')}
        candidates={candidates}
        previousId={previousId}
        renewalOptions={renewalOptions}
        previousRenewal={previousRenewal}
        attachmentTypes={attachmentTypes}
        canManageAttachmentTypes={can(session.role, 'tenant.manage')}
        licenseTypes={licenseTypes.filter((lt) => !lt.archivedAt)}
        initialKind={
          kind && (DOCUMENT_KINDS as readonly string[]).includes(kind) ? kind : undefined
        }
      />
    </div>
  );
}
