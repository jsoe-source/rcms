import { can, PERMISSIONS, ROLES } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import { requirePermission } from '@/lib/authorize';
import { permissionMessageKey } from '@/lib/navigation';
import { SettingsHeading } from '../settings-heading';

/** Read-only view of the fixed role matrix in @rcms/core (ADR 0003). */
export default async function RolesPage() {
  await requirePermission('members.manage');
  const [t, tr, tp] = await Promise.all([
    getTranslations('company'),
    getTranslations('roles'),
    getTranslations('permissions'),
  ]);
  return (
    <>
      <SettingsHeading icon="roles">{t('roles.title')}</SettingsHeading>
      <p className="mt-1 text-sm text-slate-600">{t('roles.intro')}</p>
      <div className="mt-6 overflow-x-auto">
        <table className="w-full rounded-lg border border-slate-200 bg-white text-sm">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-2 text-left font-medium">{t('roles.permission')}</th>
              {ROLES.map((r) => (
                <th key={r} className="px-3 py-2 text-center font-medium">
                  {tr(r)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERMISSIONS.map((p) => (
              <tr key={p} className="border-t border-slate-100">
                <td className="px-4 py-2">{tp(permissionMessageKey(p))}</td>
                {ROLES.map((r) => (
                  <td key={r} className="px-3 py-2 text-center">
                    {can(r, p) ? (
                      <span aria-label={t('roles.yes')}>✓</span>
                    ) : (
                      <span aria-label={t('roles.no')} className="text-slate-300">
                        –
                      </span>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
