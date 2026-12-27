import { formatReminderDays, isEditable, obligationCode } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { notFound, redirect } from 'next/navigation';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { getObligation, obligationFormOptions } from '@/lib/obligations/service';
import { updateObligationAction } from '../../actions';
import { ObligationForm } from '../../obligation-form';
import { NAV_ICONS } from '@/components/icons';
import { PageHeader } from '@/components/page-header';

export const dynamic = 'force-dynamic';

export default async function EditObligationPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission('obligation.write');
  const { id } = await params;
  const [o, options, t] = await Promise.all([
    getObligation(getDb(), session.tenantId, id),
    obligationFormOptions(getDb(), session.tenantId),
    getTranslations('obligations'),
  ]);
  if (!o) notFound();
  if (!isEditable(o.status)) redirect(`/obligations/${id}`);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        icon={NAV_ICONS.obligations}
        title={t('form.editHeading', { code: obligationCode(o.number) })}
      />
      <ObligationForm
        action={updateObligationAction}
        options={options}
        values={{
          id: o.id,
          title: o.title,
          description: o.description,
          legalEntityId: o.legalEntityId,
          sourceDocumentId: o.sourceDocumentId,
          sourceClauseId: o.sourceClauseId,
          sourceAttachmentId: o.sourceAttachmentId,
          departmentId: o.departmentId,
          picUserId: o.picUserId,
          backupPicUserId: o.backupPicUserId,
          frequency: o.frequency,
          firstDueOn: o.firstDueOn,
          businessDayRule: o.businessDayRule,
          riskRating: o.riskRating,
          evidenceRequired: o.evidenceRequired,
          reminderMode:
            o.reminderDays === null ? 'default' : o.reminderDays.length ? 'custom' : 'none',
          reminderDays: o.reminderDays?.length ? formatReminderDays(o.reminderDays) : '',
        }}
        submitLabel={t('form.save')}
        cancelHref={`/obligations/${id}`}
      />
    </div>
  );
}
