/**
 * Rule-based clause splitting (S7.2, ADR 0033). Indonesian regulations and most
 * contracts share one structure: BAB, Bagian, Paragraf, Pasal, ayat. This
 * splitter reads that structure from extracted text with plain rules, so it is
 * deterministic, unit-tested and needs no model (CLAUDE.md rule 2). Documents
 * it cannot split confidently are reported as such; a person then adds clauses
 * by hand or, if the company switched it on, asks AI to propose them.
 *
 * It only proposes. Nothing is saved until a person picks which clauses to add.
 */

/** Bumped whenever the rules change, so a proposal list can be tied to the rules that made it. */
export const CLAUSE_SPLITTER_VERSION = 1;

/** The clause table accepts up to this many characters per clause. */
export const MAX_CLAUSE_CHARS = 20_000;
/** Longer articles are cut into parts of at most this size, at line breaks. */
const PART_CHARS = 18_000;

export interface ProposedClause {
  /** For example "Pasal 5 ayat (2)", "Pasal I angka 3" or "Article 4(1)". */
  reference: string;
  /** Where the clause sits: chapter, part and article headings, joined with " › ". */
  heading: string | null;
  text: string;
  /** 1-based page the clause starts on (1 for files without pages). */
  page: number;
}

export type SplitConfidence = 'high' | 'low' | 'none';

export type SplitIssue =
  /** No Pasal or Article headings were found. */
  | 'no_articles'
  /** Lines that look like article headings appear out of order (left as text). */
  | 'out_of_sequence'
  /** An article was longer than a clause may be and was cut into parts. */
  | 'long_article_cut'
  /** Most of the body text sits outside any article. */
  | 'text_outside_articles'
  /** An amending regulation (Pasal I, Pasal II): split by its numbered changes. */
  | 'amending_regulation';

export interface SplitResult {
  version: number;
  clauses: ProposedClause[];
  confidence: SplitConfidence;
  issues: SplitIssue[];
}

interface Line {
  text: string;
  page: number;
}

const ROMAN = /^[IVXLCDM]+$/;
const NOISE_LINES = [
  /^-\s*\d+\s*-$/, // "- 5 -" page numbers
  /^\d+\s*\/\s*\d+$/, // "5 / 30"
  /^(halaman|page)\s+\d+(\s+(dari|of)\s+\d+)?$/i,
  /^\d{1,3}$/, // a bare page number
];

const ARTICLE = /^(pasal|article)\s+(\d+[A-Z]?|[IVXLCDM]+)\s*$/i;
const ARTICLE_WITH_TITLE = /^(pasal|article)\s+(\d+[A-Z]?)\s*[.:\-–—]\s*(\S.{0,118})$/i;
const CHAPTER = /^(BAB|CHAPTER)\s+([IVXLCDM]+|\d+)\s*[.:\-–—]?\s*(.*)$/;
const PART = /^(Bagian|Paragraf|Part)\s+(\S+)\s*[.:\-–—]?\s*(.*)$/;
const PARAGRAPH_START = /^\((\d{1,3}[a-z]?)\)\s*(.*)$/;
const AMENDMENT_POINT =
  /^(\d{1,3})\.\s+(Ketentuan|Di\s*antara|Judul|Lampiran|Penjelasan|Pasal|BAB|Bagian|Paragraf|Menambahkan|Menghapus)/i;
const BODY_END = /^(Ditetapkan\s+di|Diundangkan\s+di|Agar\s+setiap\s+orang\s+mengetahuinya)/i;
const ELUCIDATION_START = /^PENJELASAN(\s+ATAS\b.*)?$/;
const NOTHING_TO_ADD = /^cukup\s+jelas\.?$/i;

function normalizeLine(s: string): string {
  return s
    .normalize('NFC')
    .replace(/[\u00A0\u2007\u202F]/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function toLines(pages: readonly string[]): Line[] {
  const lines: Line[] = [];
  pages.forEach((pageText, i) => {
    for (const raw of pageText.replace(/\r\n?/g, '\n').split('\n')) {
      const text = normalizeLine(raw);
      if (!text || NOISE_LINES.some((re) => re.test(text))) continue;
      lines.push({ text, page: i + 1 });
    }
  });
  return lines;
}

/** "5" -> {n: 5, suffix: ""}, "5A" -> {n: 5, suffix: "A"}. */
function parseNumber(label: string): { n: number; suffix: string } {
  const m = /^(\d+)([A-Za-z]?)$/.exec(label);
  return m ? { n: Number(m[1]), suffix: (m[2] ?? '').toUpperCase() } : { n: NaN, suffix: '' };
}

/**
 * Whether `next` may follow `prev` as an article or paragraph number:
 * 5 -> 6, 5 -> 5A, 5A -> 5B, 5A -> 6.
 */
function followsInSequence(prev: string | null, next: string): boolean {
  const b = parseNumber(next);
  if (Number.isNaN(b.n)) return false;
  if (prev === null) return true;
  const a = parseNumber(prev);
  if (b.n === a.n + 1 && b.suffix === '') return true;
  if (b.n === a.n && b.suffix !== '') {
    const expected = a.suffix === '' ? 'A' : String.fromCharCode(a.suffix.charCodeAt(0) + 1);
    return b.suffix === expected;
  }
  return false;
}

function romanValue(s: string): number {
  const v: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = v[s[i]!]!;
    const nxt = v[s[i + 1] ?? ''] ?? 0;
    total += cur < nxt ? -cur : cur;
  }
  return total;
}

/** A short line written in capitals, such as a chapter or article title. */
function isTitleLine(s: string): boolean {
  return s.length <= 120 && /[A-Z]/.test(s) && s === s.toUpperCase() && !/^\(?\d/.test(s);
}

/** Joins wrapped lines into running text, keeping list items on their own lines. */
function joinText(lines: readonly string[]): string {
  let out = '';
  for (const line of lines) {
    if (!out) {
      out = line;
    } else if (/^([a-z]|\d{1,3})[.)]\s/.test(line) || /^\([a-z0-9]{1,3}\)\s/.test(line)) {
      out += `\n${line}`;
    } else if (/[A-Za-z]-$/.test(out) && /^[a-z]/.test(line)) {
      out += line; // "masing-\nmasing" -> "masing-masing"
    } else {
      out += ` ${line}`;
    }
  }
  return out.trim();
}

/** Cuts text longer than a clause may be into parts, at line breaks or spaces. */
function cutLong(text: string): string[] {
  if (text.length <= MAX_CLAUSE_CHARS) return [text];
  const parts: string[] = [];
  let rest = text;
  while (rest.length > PART_CHARS) {
    let at = rest.lastIndexOf('\n', PART_CHARS);
    if (at < PART_CHARS / 2) at = rest.lastIndexOf(' ', PART_CHARS);
    if (at < PART_CHARS / 2) at = PART_CHARS;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

interface Article {
  word: string; // "Pasal" or "Article" as written, capitalized
  label: string; // "5", "5A", "I"
  title: string | null;
  page: number;
  headings: string[];
  lines: Line[];
}

interface ParseState {
  articles: Article[];
  outside: number;
  outOfSequence: number;
}

/** Splits a run of lines into articles, tracking chapter and part headings. */
function parseArticles(lines: readonly Line[]): ParseState {
  const state: ParseState = { articles: [], outside: 0, outOfSequence: 0 };
  let chapter: string | null = null;
  let part: string | null = null;
  let current: Article | null = null;
  let lastArabic: string | null = null;
  let lastRoman = 0;
  let pendingTitleFor: 'chapter' | 'part' | 'article' | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const t = line.text;

    const article = ARTICLE.exec(t);
    const titled = article ? null : ARTICLE_WITH_TITLE.exec(t);
    const label = article?.[2] ?? titled?.[2];
    if (label) {
      const word = (article?.[1] ?? titled?.[1])!;
      const isRoman = ROMAN.test(label) && !/^\d/.test(label);
      let accepted = false;
      if (isRoman) {
        const value = romanValue(label.toUpperCase());
        accepted = value === lastRoman + 1;
        if (accepted) lastRoman = value;
      } else {
        // Inside an amending article (Pasal I), quoted articles are its text.
        const insideAmendment = current !== null && ROMAN.test(current.label);
        accepted = !insideAmendment && followsInSequence(lastArabic, label);
        if (accepted) lastArabic = label.toUpperCase();
      }
      if (accepted) {
        current = {
          word: word.charAt(0).toUpperCase() + word.slice(1).toLowerCase(),
          label: label.toUpperCase(),
          title: titled?.[3]?.trim() ?? null,
          page: line.page,
          headings: [chapter, part].filter((h): h is string => Boolean(h)),
          lines: [],
        };
        state.articles.push(current);
        pendingTitleFor = current.title ? null : 'article';
        continue;
      }
      const insideAmendment = current !== null && ROMAN.test(current.label);
      if (!insideAmendment) state.outOfSequence++;
    }

    const chapterMatch: RegExpExecArray | null =
      current && ROMAN.test(current.label) ? null : CHAPTER.exec(t);
    if (chapterMatch) {
      chapter = [chapterMatch[1], chapterMatch[2], chapterMatch[3]].filter(Boolean).join(' ');
      part = null;
      current = null;
      pendingTitleFor = chapterMatch[3] ? null : 'chapter';
      continue;
    }
    const partMatch: RegExpExecArray | null =
      current && ROMAN.test(current.label) ? null : PART.exec(t);
    if (partMatch && /^[A-Z]/.test(partMatch[2] ?? '')) {
      // "Bagian Kesatu", "Paragraf 2"; a body sentence starting with "Bagian" has lowercase words.
      part = [partMatch[1], partMatch[2], partMatch[3]].filter(Boolean).join(' ');
      current = null;
      pendingTitleFor = partMatch[3] ? null : 'part';
      continue;
    }
    if (partMatch && /^\d/.test(partMatch[2] ?? '') && partMatch[1] === 'Paragraf') {
      part = [partMatch[1], partMatch[2], partMatch[3]].filter(Boolean).join(' ');
      current = null;
      pendingTitleFor = partMatch[3] ? null : 'part';
      continue;
    }

    if (pendingTitleFor === 'chapter' && isTitleLine(t)) {
      chapter = `${chapter} ${t}`;
      continue;
    }
    if (pendingTitleFor === 'part' && t.length <= 120 && !PARAGRAPH_START.test(t)) {
      part = `${part} ${t}`;
      pendingTitleFor = null;
      continue;
    }
    if (pendingTitleFor === 'article' && current && isTitleLine(t)) {
      current.title = t;
      pendingTitleFor = null;
      continue;
    }
    pendingTitleFor = null;

    if (current) current.lines.push(line);
    else if (state.articles.length > 0 || chapter) state.outside++;
  }
  return state;
}

function headingFor(a: Article): string | null {
  const parts = [...a.headings];
  if (a.title) parts.push(a.title);
  return parts.length ? parts.join(' › ') : null;
}

/** Splits one article into clauses: by ayat, by amendment point, or whole. */
function articleClauses(a: Article, prefix: string): ProposedClause[] {
  const base = `${prefix}${a.word} ${a.label}`;
  const heading = headingFor(a);
  const out: ProposedClause[] = [];
  const push = (reference: string, lines: Line[]) => {
    const text = joinText(lines.map((l) => l.text));
    if (!text) return;
    const pieces = cutLong(text);
    pieces.forEach((piece, i) =>
      out.push({
        reference: pieces.length > 1 ? `${reference} (${i + 1}/${pieces.length})` : reference,
        heading,
        text: piece,
        page: lines[0]?.page ?? a.page,
      }),
    );
  };

  // An amending article (Pasal I) is split by its numbered changes: "Pasal I angka 3".
  const amending = ROMAN.test(a.label);
  const marker = amending ? AMENDMENT_POINT : PARAGRAPH_START;
  const groups: { label: string; lines: Line[] }[] = [];
  const lead: Line[] = [];
  let last: string | null = null;
  for (const line of a.lines) {
    const m = marker.exec(line.text);
    if (m && followsInSequence(last, m[1]!)) {
      last = m[1]!;
      groups.push({ label: m[1]!, lines: [line] });
    } else if (groups.length) {
      groups[groups.length - 1]!.lines.push(line);
    } else {
      lead.push(line);
    }
  }

  // Ayat numbering must start at (1); a stray "(3)" is just text.
  if (groups.length === 0 || (!amending && groups[0]!.label !== '1')) {
    push(base, a.lines);
    return out;
  }
  if (lead.length) push(base, lead);
  for (const g of groups) {
    if (amending) {
      push(`${base} angka ${g.label}`, g.lines);
    } else {
      // Strip the "(2)" marker; the reference already carries it.
      const [first, ...rest] = g.lines;
      const firstText = PARAGRAPH_START.exec(first!.text)?.[2] ?? '';
      const lines = firstText ? [{ ...first!, text: firstText }, ...rest] : rest;
      const ref = a.word === 'Pasal' ? `${base} ayat (${g.label})` : `${base}(${g.label})`;
      push(ref, lines.length ? lines : [first!]);
    }
  }
  return out;
}

/**
 * Splits extracted text (one string per page) into proposed clauses.
 * Pages matter only for the `page` each clause starts on.
 */
export function splitIntoClauses(pages: readonly string[]): SplitResult {
  const lines = toLines(pages);
  const issues = new Set<SplitIssue>();

  // The body ends at the signature block; the elucidation (Penjelasan) follows it.
  let bodyEnd = lines.findIndex((l) => BODY_END.test(l.text));
  const elucidationStart = lines.findIndex(
    (l, i) => (bodyEnd < 0 || i > bodyEnd) && ELUCIDATION_START.test(l.text),
  );
  if (bodyEnd < 0) bodyEnd = elucidationStart >= 0 ? elucidationStart : lines.length;

  const body = parseArticles(lines.slice(0, bodyEnd));
  const clauses = body.articles.flatMap((a) => articleClauses(a, ''));

  if (elucidationStart >= 0) {
    const elucidation = parseArticles(lines.slice(elucidationStart + 1));
    for (const a of elucidation.articles) {
      const text = joinText(a.lines.map((l) => l.text));
      if (!text || NOTHING_TO_ADD.test(text)) continue;
      for (const c of articleClauses(a, 'Penjelasan ')) clauses.push(c);
    }
  }

  if (body.articles.length === 0) issues.add('no_articles');
  if (body.outOfSequence > 0) issues.add('out_of_sequence');
  if (clauses.some((c) => /\(\d+\/\d+\)$/.test(c.reference))) issues.add('long_article_cut');
  if (body.articles.some((a) => ROMAN.test(a.label))) issues.add('amending_regulation');
  const inside = body.articles.reduce((n, a) => n + a.lines.length, 0);
  if (inside > 0 && body.outside > inside) issues.add('text_outside_articles');

  let confidence: SplitConfidence;
  if (clauses.length === 0) confidence = 'none';
  else if (
    issues.has('out_of_sequence') ||
    issues.has('text_outside_articles') ||
    body.articles.length < 2
  )
    confidence = 'low';
  else confidence = 'high';

  return { version: CLAUSE_SPLITTER_VERSION, clauses, confidence, issues: [...issues] };
}

/** Compares clause references the way people read them: case and spacing ignored. */
export function sameClauseReference(a: string, b: string): boolean {
  const norm = (s: string) =>
    s
      .toLowerCase()
      .replace(/\s+/g, ' ')
      .replace(/\s*\(\s*/g, ' (')
      .trim();
  return norm(a) === norm(b);
}

export interface ClauseAnchor {
  reference: string;
  heading: string | null;
  /** The first words of the clause, copied exactly from the text. */
  startsWith: string;
}

/**
 * Turns clause starts proposed by a model into clauses, cutting the document's
 * own text (S7.2 AI fallback). The model never writes clause text: each clause
 * runs from its anchor to the next one, so what is saved is always the
 * document's words. Anchors that cannot be found in order are reported and
 * dropped. Whitespace and case are ignored when matching.
 */
export function cutAtAnchors(
  pages: readonly string[],
  anchors: readonly ClauseAnchor[],
): { clauses: ProposedClause[]; missing: string[] } {
  // One searchable string with a map back to page numbers.
  let flat = '';
  const pageAt: number[] = [];
  pages.forEach((p, i) => {
    const text = normalizeLine(p.replace(/\s+/g, ' ')) + ' ';
    flat += text;
    for (let k = 0; k < text.length; k++) pageAt.push(i + 1);
  });
  const haystack = flat.toLowerCase();

  const found: { anchor: ClauseAnchor; at: number }[] = [];
  const missing: string[] = [];
  let from = 0;
  for (const anchor of anchors) {
    const needle = normalizeLine(anchor.startsWith.replace(/\s+/g, ' ')).toLowerCase();
    const at = needle ? haystack.indexOf(needle, from) : -1;
    if (at < 0) {
      missing.push(anchor.reference);
      continue;
    }
    found.push({ anchor, at });
    from = at + needle.length;
  }

  const clauses: ProposedClause[] = [];
  found.forEach(({ anchor, at }, i) => {
    const end = found[i + 1]?.at ?? flat.length;
    const text = flat.slice(at, end).trim();
    const pieces = cutLong(text);
    pieces.forEach((piece, j) =>
      clauses.push({
        reference: (pieces.length > 1
          ? `${anchor.reference} (${j + 1}/${pieces.length})`
          : anchor.reference
        ).slice(0, 100),
        heading: anchor.heading?.slice(0, 200) || null,
        text: piece,
        page: pageAt[at] ?? 1,
      }),
    );
  });
  return { clauses, missing };
}
