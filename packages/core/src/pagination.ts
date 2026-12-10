/**
 * Pagination for result lists: page sizes the user can choose and the slice
 * of a list to show. Pure; the page and size come from the URL.
 */
export const PAGE_SIZES = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZES)[number];
export const DEFAULT_PAGE_SIZE: PageSize = 25;

export interface Pagination {
  /** 1-based page shown, clamped to the last page. */
  page: number;
  size: PageSize;
  /** At least 1, so an empty list still has a page. */
  pages: number;
  total: number;
  /** Index of the first row on this page. */
  offset: number;
  /** 1-based numbers of the first and last row shown (0 and 0 when empty). */
  from: number;
  to: number;
}

/** A size from the URL, or the default when it is not one of the offered sizes. */
export function parsePageSize(text: string | undefined | null): PageSize {
  const n = Number(text);
  return (PAGE_SIZES as readonly number[]).includes(n) ? (n as PageSize) : DEFAULT_PAGE_SIZE;
}

/** Which rows to show for a page and size typed in the URL. */
export function paginate(
  total: number,
  pageText: string | undefined | null,
  sizeText: string | undefined | null,
): Pagination {
  const size = parsePageSize(sizeText);
  const pages = Math.max(1, Math.ceil(total / size));
  const asked = Number.parseInt(pageText ?? '', 10);
  const page = Number.isFinite(asked) && asked >= 1 ? Math.min(asked, pages) : 1;
  const offset = (page - 1) * size;
  return {
    page,
    size,
    pages,
    total,
    offset,
    from: total === 0 ? 0 : offset + 1,
    to: Math.min(total, offset + size),
  };
}

/** The rows of the current page. */
export function pageOf<T>(rows: readonly T[], p: Pagination): T[] {
  return rows.slice(p.offset, p.offset + p.size);
}

/**
 * Page numbers to offer as links: the first, the last, and two either side
 * of the current page, with null where pages are skipped ("…").
 */
export function pageLinks(p: Pick<Pagination, 'page' | 'pages'>): (number | null)[] {
  const keep = new Set([1, p.pages]);
  for (let n = p.page - 2; n <= p.page + 2; n++) if (n >= 1 && n <= p.pages) keep.add(n);
  const sorted = [...keep].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  for (const n of sorted) {
    const last = out.at(-1);
    if (typeof last === 'number' && n - last > 1) out.push(null);
    out.push(n);
  }
  return out;
}
