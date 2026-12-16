import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { SettingsTabs } from './settings-tabs';

/** Company settings: admin only (tenant.manage and members.manage). */
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  await requirePermission('tenant.manage');
  const t = await getTranslations('company.tabs');
  const tabs = [
    { href: '/settings', label: t('general') },
    { href: '/settings/entities', label: t('entities') },
    { href: '/settings/departments', label: t('departments') },
    { href: '/settings/issuers', label: t('issuers') },
    { href: '/settings/attachment-types', label: t('attachmentTypes') },
    { href: '/settings/license-types', label: t('licenseTypes') },
    { href: '/settings/certification-types', label: t('certificationTypes') },
    { href: '/settings/licensed-roles', label: t('licensedRoles') },
    { href: '/settings/renewals', label: t('renewals') },
    { href: '/settings/event-responses', label: t('eventResponses') },
    { href: '/settings/reminders', label: t('reminders') },
    { href: '/settings/letter-templates', label: t('letterTemplates') },
    { href: '/settings/ai', label: t('ai') },
    { href: '/settings/members', label: t('members') },
    { href: '/settings/roles', label: t('roles') },
  ];
  return (
    <div className="mx-auto max-w-4xl">
      <SettingsTabs tabs={tabs} />
      <div className="mt-6">{children}</div>
    </div>
  );
}
