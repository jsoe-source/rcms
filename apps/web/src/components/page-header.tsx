import type { LucideIcon } from 'lucide-react';
import { PageHeading } from '@rcms/ui';
import Link from 'next/link';
import type { ReactNode } from 'react';

interface PageHeaderProps {
  icon: LucideIcon;
  title: ReactNode;
  /** One or two lines under the title. */
  intro?: ReactNode;
  /** Link to the parent page, shown above the title. */
  back?: { href: string; label: ReactNode };
  /** Record code and similar small details, shown just above the title. */
  meta?: ReactNode;
  /** Buttons and links on the right. */
  actions?: ReactNode;
  /** Badges and extra lines below the intro. */
  children?: ReactNode;
}

/**
 * The band at the top of every signed-in page: icon, title, intro and actions.
 * It must be the first element of the page. The ::before layer stretches the band
 * across the whole content area whatever the width of the page's own container
 * (the shell clips the overflow).
 */
export function PageHeader({
  icon: Icon,
  title,
  intro,
  back,
  meta,
  actions,
  children,
}: PageHeaderProps) {
  return (
    <header className="relative isolate z-10 -mt-8 py-6 before:absolute before:inset-y-0 before:left-1/2 before:-z-10 before:w-screen before:-translate-x-1/2 before:border-b before:border-slate-200 before:bg-white">
      {back ? (
        <Link
          href={back.href}
          className="mb-3 inline-block text-sm text-slate-600 underline underline-offset-2 hover:text-slate-900"
        >
          {back.label}
        </Link>
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4">
        <div
          className={`flex min-w-0 flex-1 basis-80 gap-4 sm:gap-5 ${meta || intro || children ? 'items-start' : 'items-center'}`}
        >
          <span
            aria-hidden="true"
            className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-tile text-nav-accent sm:size-15"
          >
            <Icon className="size-6 sm:size-7.5" strokeWidth={1.6} />
          </span>
          <div className="min-w-0 flex-1">
            {meta ? (
              <div className="mb-1 flex flex-wrap items-center gap-2.5 text-xs text-slate-500">
                {meta}
              </div>
            ) : null}
            <PageHeading>{title}</PageHeading>
            {intro ? <p className="mt-1.5 max-w-prose text-slate-600">{intro}</p> : null}
            {children}
          </div>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </header>
  );
}
