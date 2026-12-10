import { PAGE_SIZES } from '@rcms/core';

type Params = Record<string, string | string[] | undefined>;

/** The URL of a list with the same filters and another page or size. */
export function pageHref(
  path: string,
  params: Params,
  change: { page?: number; size?: number },
  hash = '',
) {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (k === 'page' || k === 'size') continue;
    for (const value of Array.isArray(v) ? v : [v]) if (value) search.append(k, value);
  }
  const size = change.size ?? Number(params.size);
  if (size && PAGE_SIZES.includes(size as never)) search.set('size', String(size));
  if (change.page && change.page > 1) search.set('page', String(change.page));
  const qs = search.toString();
  return `${path}${qs ? `?${qs}` : ''}${hash}`;
}
