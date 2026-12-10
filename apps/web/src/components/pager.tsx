import { pageLinks, PAGE_SIZES, type Pagination } from '@rcms/core';
import { getTranslations } from 'next-intl/server';
import Link from 'next/link';
import { pageHref } from '@/lib/page-href';
import { PageSizeSelect } from './page-size-select';

type Params = Record<string, string | string[] | undefined>;

/**
 * Pages of a result list: "Showing 26–50 of 120", previous and next, nearby
 * page numbers, and a choice of how many rows per page. Filters in the URL
 * are kept; a new page size starts again at page 1.
 */
export async function Pager({
  pagination: p,
  path,
  params,
  hash,
}: {
  pagination: Pagination;
  path: string;
  params: Params;
  hash?: string;
}) {
  const t = await getTranslations('pager');
  if (p.total === 0) return null;
  const link = 'rounded-md border border-slate-300 bg-white px-2.5 py-1 hover:bg-slate-50';
  const sizeHrefs = Object.fromEntries(
    PAGE_SIZES.map((s) => [s, pageHref(path, params, { size: s }, hash)]),
  );
  return (
    <nav
      aria-label={t('label')}
      className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm"
    >
      <span className="text-slate-600">
        {t('showing', { from: p.from, to: p.to, total: p.total })}
      </span>
      <div className="flex flex-wrap items-center gap-1">
        {p.pages > 1 ? (
          <>
            {p.page > 1 ? (
              <Link href={pageHref(path, params, { page: p.page - 1 }, hash)} className={link}>
                ← {t('previous')}
              </Link>
            ) : null}
            {pageLinks(p).map((n, i) =>
              n === null ? (
                <span key={`gap-${i}`} className="px-1 text-slate-400">
                  …
                </span>
              ) : n === p.page ? (
                <span
                  key={n}
                  aria-current="page"
                  className="rounded-md bg-slate-900 px-2.5 py-1 text-white"
                >
                  {n}
                </span>
              ) : (
                <Link key={n} href={pageHref(path, params, { page: n }, hash)} className={link}>
                  {n}
                </Link>
              ),
            )}
            {p.page < p.pages ? (
              <Link href={pageHref(path, params, { page: p.page + 1 }, hash)} className={link}>
                {t('next')} →
              </Link>
            ) : null}
          </>
        ) : null}
        <PageSizeSelect size={p.size} hrefs={sizeHrefs} label={t('perPage')} />
      </div>
    </nav>
  );
}
