# ADR 0030: Pagination of result lists

- Status: accepted (10 December 2026), asked for by Julius Soesantio: pagination on every search result list, a page size the user chooses, and the same for clauses on the document page.

## Decision

- **Where:** documents, obligations, deadlines, licenses, licensed people, regulatory events, notifications, and the clauses of a document (with or without a clause search).
- **How:** `page` and `size` in the URL, so a page can be bookmarked and shared, and the browser's back button works. Sizes on offer: 10, 25 (default), 50 and 100. Another size returns to page 1. Filter forms keep the chosen size, and a new search starts at page 1.
- **Pure rules** in `@rcms/core` (`paginate`, `pageOf`, `pageLinks`, `parsePageSize`): a page past the end shows the last page, and an unknown size falls back to the default.
- **One shared component** (`Pager`): "Showing 26–50 of 120", previous and next, nearby page numbers with gaps, and the size choice.
- **Slicing happens after the query.** The lists already load their filtered rows in one query, and prototype volumes are small, so counts and filters stay exactly as before. When a tenant's lists grow to thousands of rows, move to `limit`/`offset` with a count query in each list service. The page URLs will not change.
- Not paged: dashboards, short previews, Settings tables, the at-risk page (three short sections) and the calendar.

## Consequences

- No schema change. The notifications page now loads up to 1,000 (was 100) so older ones are reachable a page at a time. The deadlines list keeps its 500-row cap and warning.
