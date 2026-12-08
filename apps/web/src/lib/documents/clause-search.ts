/** Case- and accent-insensitive search over a clause's reference, heading and text. */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function clauseMatches(
  c: { reference: string; heading: string | null; text: string },
  query: string,
): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const haystack = fold(`${c.reference}\n${c.heading ?? ''}\n${c.text}`);
  // Every word must appear somewhere, in any order.
  return words.every((w) => haystack.includes(w));
}
