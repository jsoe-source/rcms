'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

/** Sidebar link that marks itself as the current page. */
export function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const pathname = usePathname();
  const active = href === '/' ? pathname === '/' : pathname.startsWith(href);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className="flex min-h-10.5 items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-nav-text outline-offset-2 outline-nav-accent hover:bg-nav-hover focus-visible:outline-2 aria-[current=page]:bg-nav-active aria-[current=page]:font-semibold aria-[current=page]:text-nav-strong"
    >
      {children}
    </Link>
  );
}
