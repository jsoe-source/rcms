import type { ReactNode } from 'react';
import { SETTINGS_ICONS, type SettingsKey } from '@/components/icons';

/** Title of one settings page, with the same icon as its tab. */
export function SettingsHeading({ icon, children }: { icon: SettingsKey; children: ReactNode }) {
  const Icon = SETTINGS_ICONS[icon];
  return (
    <h2 className="flex items-center gap-2.5 text-xl font-semibold tracking-tight">
      <Icon aria-hidden="true" className="size-5.5 shrink-0 text-brand" strokeWidth={1.75} />
      {children}
    </h2>
  );
}
