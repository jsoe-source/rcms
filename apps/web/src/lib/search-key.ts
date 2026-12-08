/**
 * A React key for a GET search form, built from the current search params.
 * The form's fields are uncontrolled (defaultValue), and React keeps what is
 * on screen when the same page re-renders, for example after "Clear filters"
 * navigates to the page without a query. Keying the form on its params makes
 * React rebuild it, so every field shows the filters actually applied.
 */
export function searchKey(params: Record<string, string | string[] | undefined>): string {
  const search = new URLSearchParams();
  for (const [k, v] of Object.entries(params).sort(([a], [b]) => a.localeCompare(b))) {
    for (const value of Array.isArray(v) ? v : [v]) if (value) search.append(k, value);
  }
  return search.toString() || 'none';
}
