import type { Role } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { type ReactNode, Suspense } from 'react';
import { navFor } from '@/lib/navigation';
import { currentTheme } from '@/lib/theme/current';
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
  const items = navFor(role);

  const nav = (
    <ul className="space-y-1">
      {items.map((item) => (
        <li key={item.key}>
          {item.href ? (
            <NavLink href={item.href}>{t(`nav.${item.key}`)}</NavLink>
          ) : (
            <span
              aria-disabled="true"
              className="flex items-center justify-between rounded-md px-3 py-2 text-sm text-slate-400"
            >
              {t(`nav.${item.key}`)}
              <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide text-slate-500">
                {t('shell.soon')}
              </span>
            </span>
          )}
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex min-h-screen bg-slate-50">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-slate-200 bg-white md:flex">
        <div className="border-b border-slate-200 px-5 py-4">
          <Link href="/" className="font-semibold tracking-tight">
            {t('app.name')}
          </Link>
          <p className="mt-0.5 text-xs text-slate-500">{t('app.tagline')}</p>
        </div>
        <nav aria-label={t('shell.mainNav')} className="flex-1 p-3">
          {nav}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3">
          <div className="min-w-0">
            <p className="truncate font-medium">{tenantName}</p>
            {canSwitchCompany ? (
              <Link href="/select-tenant" className="text-xs text-slate-500 underline">
                {t('shell.switchCompany')}
              </Link>
            ) : null}
          </div>
          <div className="flex items-center gap-4">
            <Link
              href="/notifications"
              aria-label={t('shell.notifications', { count: unread })}
              className="relative rounded-md px-2 py-1 text-lg leading-none text-slate-600 hover:bg-slate-100"
            >
              <span aria-hidden="true">🔔</span>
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
            <span className="hidden text-sm text-slate-600 sm:inline">
              {userName} · {t(`roles.${role}`)}
            </span>
            <form action="/auth/sign-out" method="post">
              <button
                type="submit"
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm hover:bg-slate-50"
              >
                {t('shell.signOut')}
              </button>
            </form>
          </div>
        </header>

        <details className="border-b border-slate-200 bg-white px-6 py-2 md:hidden">
          <summary className="cursor-pointer text-sm font-medium">{t('shell.mainNav')}</summary>
          <nav aria-label={t('shell.mainNav')} className="mt-2">
            {nav}
          </nav>
        </details>

        <main className="flex-1 px-6 py-8">{children}</main>
      </div>
    </div>
  );
}
