/**
 * Finds a quoted passage inside a text, ignoring differences in whitespace and
 * case, and returns its position in the original text (S7.3, used to
 * highlight the words of a clause that create an obligation). Returns null
 * when the passage is not there: a quote the model changed is never shown as
 * if it were the document's words.
 */
export function findQuote(text: string, quote: string): { start: number; end: number } | null {
  const needle = quote.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!needle) return null;
  // Collapse whitespace while remembering where each kept character came from.
  let flat = '';
  const origin: number[] = [];
  let lastSpace = true;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (/\s/.test(ch)) {
      if (lastSpace) continue;
      flat += ' ';
      lastSpace = true;
    } else {
      flat += ch.toLowerCase();
      lastSpace = false;
    }
    origin.push(i);
  }
  const at = flat.indexOf(needle);
  if (at < 0) return null;
  return { start: origin[at]!, end: origin[at + needle.length - 1]! + 1 };
}

/** Splits text into plain and highlighted parts for display. */
export function highlightParts(
  text: string,
  ranges: readonly { start: number; end: number }[],
): { text: string; marked: boolean }[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const parts: { text: string; marked: boolean }[] = [];
  let at = 0;
  for (const r of sorted) {
    const start = Math.max(r.start, at);
    if (r.end <= start) continue;
    if (start > at) parts.push({ text: text.slice(at, start), marked: false });
    parts.push({ text: text.slice(start, r.end), marked: true });
    at = r.end;
  }
  if (at < text.length) parts.push({ text: text.slice(at), marked: false });
  return parts;
}
