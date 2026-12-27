import { getTranslations } from 'next-intl/server';
import { NAV_ICONS, SETTINGS_ICONS, type SettingsKey } from '@/components/icons';
import { PageHeader } from '@/components/page-header';
import { requirePermission } from '@/lib/authorize';
import { SettingsTabs } from './settings-tabs';

/** Company settings: admin only (tenant.manage and members.manage). */
export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  await requirePermission('tenant.manage');
  const [t, ts] = await Promise.all([getTranslations('company.tabs'), getTranslations('settings')]);
  const tab = (href: string, key: SettingsKey) => {
    const Icon = SETTINGS_ICONS[key];
    return { href, label: t(key), icon: <Icon aria-hidden="true" className="size-4" /> };
  };
  const tabs = [
    tab('/settings', 'general'),
    tab('/settings/entities', 'entities'),
    tab('/settings/departments', 'departments'),
    tab('/settings/issuers', 'issuers'),
    tab('/settings/attachment-types', 'attachmentTypes'),
    tab('/settings/license-types', 'licenseTypes'),
    tab('/settings/certification-types', 'certificationTypes'),
    tab('/settings/licensed-roles', 'licensedRoles'),
    tab('/settings/renewals', 'renewals'),
    tab('/settings/event-responses', 'eventResponses'),
    tab('/settings/reminders', 'reminders'),
    tab('/settings/letter-templates', 'letterTemplates'),
    tab('/settings/ai', 'ai'),
    tab('/settings/members', 'members'),
    tab('/settings/roles', 'roles'),
  ];
  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader icon={NAV_ICONS.settings} title={ts('title')} intro={ts('overview')} />
      <div className="mt-4">
        <SettingsTabs tabs={tabs} />
      </div>
      <div className="mt-6">{children}</div>
    </div>
  );
}
