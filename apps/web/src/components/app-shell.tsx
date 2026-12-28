import { isReadOnlyRole, type Role } from '@rcms/core';
import { Building2, Eye, LogOut, Menu } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { type ReactNode, Suspense } from 'react';
import { navSectionsFor } from '@/lib/navigation';
import { currentTheme } from '@/lib/theme/current';
import { Brand } from './brand';
import { NAV_ICONS, NotificationsIcon } from './icons';
import { LanguageSwitcher } from './language-switcher';
import { ThemeSwitcher } from './theme-switcher';
import { NavLink } from './nav-link';

interface ShellProps {
  tenantName: string;
  userName: string;
  role: Role;
  canSwitchCompany: boolean;
  /** Unread in-app notifications for the signed-in person (S3.1). */
  unread: number;
  children: ReactNode;
}

/** Signed-in layout: sidebar navigation filtered by role, top bar, page content. */
export async function AppShell({
  tenantName,
  userName,
  role,
  canSwitchCompany,
  unread,
  children,
}: ShellProps) {
  const t = await getTranslations();
  const sections = navSectionsFor(role);

  const nav = sections.map(({ group, items }, i) => (
    <div
      key={group ?? items[0]?.key}
      // The ungrouped items after the last heading (Settings) get a divider instead.
      className={!group && i > 0 ? 'mt-3 border-t border-nav-line pt-3' : undefined}
    >
      {group ? (
        <p id={`nav-${group}`} className="px-3 pb-1.5 pt-4 text-xs font-semibold text-nav-muted">
          {t(`navGroups.${group}`)}
        </p>
      ) : null}
      <ul aria-labelledby={group ? `nav-${group}` : undefined} className="space-y-0.5">
        {items.map((item) => {
          const Icon = NAV_ICONS[item.key];
          const icon = (
            <Icon
              aria-hidden="true"
              className="size-5 shrink-0 text-nav-accent"
              strokeWidth={1.75}
            />
          );
          return (
            <li key={item.key}>
              {item.href ? (
                <NavLink href={item.href}>
                  {icon}
                  {t(`nav.${item.key}`)}
                </NavLink>
              ) : (
                <span
                  aria-disabled="true"
                  className="flex min-h-10.5 items-center gap-3 rounded-lg px-3 py-2 text-sm text-nav-muted"
                >
                  {icon}
                  {t(`nav.${item.key}`)}
                  <span className="ml-auto rounded bg-nav-line px-1.5 py-0.5 text-xs font-medium">
                    {t('shell.soon')}
                  </span>
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  ));

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="hidden w-64 shrink-0 flex-col bg-nav text-nav-strong md:flex">
        <div className="border-b border-nav-line px-5 py-4">
          <Link href="/" className="block rounded-lg outline-offset-4 outline-nav-accent">
            <Brand tagline />
          </Link>
        </div>
        <nav aria-label={t('shell.mainNav')} className="flex-1 p-3">
          {nav}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <Building2
              aria-hidden="true"
              className="size-5 shrink-0 text-slate-500"
              strokeWidth={1.75}
            />
            <div className="min-w-0">
              <p className="truncate font-medium">{tenantName}</p>
              {canSwitchCompany ? (
                <Link href="/select-tenant" className="text-xs text-slate-500 underline">
                  {t('shell.switchCompany')}
                </Link>
              ) : null}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {isReadOnlyRole(role) ? (
              <span className="flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
                <Eye aria-hidden="true" className="size-3.5" />
                {t('shell.readOnly')}
              </span>
            ) : null}
            <Link
              href="/notifications"
              aria-label={t('shell.notifications', { count: unread })}
              className="relative rounded-md p-2 text-slate-700 hover:bg-slate-100"
            >
              <NotificationsIcon aria-hidden="true" className="size-5" strokeWidth={1.75} />
              {unread > 0 ? (
                <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1 text-center text-[11px] font-semibold leading-5 text-white">
                  {unread > 99 ? '99+' : unread}
                </span>
              ) : null}
            </Link>
            <Suspense>
              <ThemeSwitcher current={await currentTheme()} />
              <LanguageSwitcher />
            </Suspense>
            <div className="hidden text-sm leading-snug sm:block">
              <p className="font-medium">{userName}</p>
              <p className="text-xs text-slate-500">{t(`roles.${role}`)}</p>
            </div>
            <form action="/auth/sign-out" method="post">
              <button
                type="submit"
                title={t('shell.signOut')}
                aria-label={t('shell.signOut')}
                className="block rounded-md border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-50"
              >
                <LogOut aria-hidden="true" className="size-4.5" strokeWidth={1.75} />
              </button>
            </form>
          </div>
        </header>

        <details className="bg-nav px-6 py-1 text-nav-strong md:hidden">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 text-sm font-medium">
            <Menu aria-hidden="true" className="size-5 text-nav-accent" />
            {t('shell.mainNav')}
          </summary>
          <nav aria-label={t('shell.mainNav')} className="-mx-3 pb-3">
            {nav}
          </nav>
        </details>

        <main className="flex-1 overflow-x-clip px-6 py-8">{children}</main>
      </div>
    </div>
  );
}
