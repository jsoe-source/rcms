/**
 * Rule-based splitting for numbered documents (S7.2c, ADR 0041): contracts,
 * deeds, policies and English regulations numbered 1. / 1.1 / 1.1.1, often
 * with "Section" or "Clause" headings and schedules (Schedule, Annex,
 * Appendix, Lampiran) after the signatures. Like the article splitter it is
 * plain, deterministic code (CLAUDE.md rule 2) and only proposes clauses.
 *
 * `splitIntoClauses` runs this when the Pasal/Article rules do not recognize
 * the document well, and keeps whichever result is better.
 */
import type { ProposedClause, SplitConfidence, SplitIssue } from './clause-split';
import { cutLong, joinText, type Line } from './clause-text';

/** "1.", "1)", "1.1", "1.1." or "1.1.1" followed by text. */
const NUMBERED = /^(\d{1,3}(?:\.\d{1,3}){0,3})(\.|\))?\s+(\S.*)$/;
/** "Section 4", "CLAUSE 4.2 - Payment", "Section 4." on its own. */
const KEYWORD = /^(section|clause)\s+(\d{1,3}(?:\.\d{1,3}){0,3})\.?(?:\s*[.:\-–—]\s*|\s+|$)(.*)$/i;
const SCHEDULE =
  /^(SCHEDULE|Schedule|ANNEX|Annex|APPENDIX|Appendix|EXHIBIT|Exhibit|ATTACHMENT|Attachment|LAMPIRAN|Lampiran)(?:\s+(\d{1,2}|[A-Z]|[IVX]{1,4}))?\s*(?:[.:\-–—]\s*(.*))?$/;
/** Where the signatures start; schedules may still follow. */
const BODY_END =
  /^(IN WITNESS WHEREOF|IN WITNESS THEREOF|AS WITNESS WHEREOF|EXECUTED as a|Signed for and on behalf|DEMIKIAN(LAH)?\s+PERJANJIAN|Demikian(lah)?\s+(Perjanjian|Akta)|Demikianlah\b)/i;
/** A table-of-contents line: "1. Definitions ........ 3". */
const CONTENTS_LINE = /(\.{3,}|…+|_{3,})\s*\d{1,3}$/;

const INDONESIAN_WORDS = /\b(yang|dan|dengan|wajib|atau|dalam|ini|kepada|tersebut)\b/gi;
const ENGLISH_WORDS = /\b(the|and|shall|of|to|in|this|any|such)\b/gi;

export interface NumberedSplit {
  clauses: ProposedClause[];
  confidence: SplitConfidence;
  issues: SplitIssue[];
}

interface Unit {
  nums: number[];
  /** The text on the numbered line after the number. */
  first: string;
  lines: Line[];
  page: number;
  schedule: string | null;
  children: number;
}

interface Schedule {
  name: string; // "Schedule 1", "Lampiran II", "Annex"
  title: string | null;
  page: number;
  lead: Line[];
}

/** A short line written in capitals: "DEFINITIONS AND INTERPRETATION". */
function isCapsTitle(s: string): boolean {
  return s.length <= 120 && /[A-Z]/.test(s) && s === s.toUpperCase() && !/[.;,]$/.test(s);
}

/** Text that reads like a heading rather than a sentence. */
function isTitleLike(s: string): boolean {
  return s.length <= 100 && /^[A-Z(]/.test(s) && !/[.;:,]$/.test(s) && s.split(/\s+/).length <= 12;
}

function nextLabel(prev: string | null, next: string): boolean {
  if (prev === null) return true;
  if (/^\d+$/.test(prev) && /^\d+$/.test(next)) return Number(next) === Number(prev) + 1;
  if (/^[A-Z]$/.test(prev) && /^[A-Z]$/.test(next))
    return next.charCodeAt(0) === prev.charCodeAt(0) + 1;
  const roman = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const a = roman.indexOf(prev);
  return a >= 0 && roman[a + 1] === next;
}

function scheduleWord(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** Whether `nums` may follow the current position `path` (1 -> 2, 1.2 -> 1.3, 1.3 -> 1.3.1, 1.3.1 -> 2). */
function follows(path: readonly number[], nums: readonly number[]): boolean {
  const level = nums.length;
  if (level > path.length + 1) return false;
  for (let i = 0; i < level - 1; i++) if (nums[i] !== path[i]) return false;
  return nums[level - 1] === (path[level - 1] ?? 0) + 1;
}

export function splitNumbered(lines: readonly Line[]): NumberedSplit {
  const all = lines.filter((l) => !CONTENTS_LINE.test(l.text));
  const sample = all.map((l) => l.text).join(' ');
  const indonesian =
    (sample.match(INDONESIAN_WORDS)?.length ?? 0) > (sample.match(ENGLISH_WORDS)?.length ?? 0);
  // In the body of documents with decimal numbering (1.1), plain "2." lines are mostly list items.
  const decimal = all.filter((l) => /^\d{1,3}\.\d{1,3}\.?\s/.test(l.text)).length >= 2;

  let units: Unit[] = [];
  const schedules: Schedule[] = [];
  let path: number[] = [];
  let current: Unit | null = null;
  let schedule: Schedule | null = null;
  let afterBody = false;
  let keywordWord: string | null = null;
  let outOfSequence = 0;
  let outside = 0;

  // A second "1" after a run of entries with no text: what came before was a table of contents.
  const restartsAfterContents = (nums: readonly number[]) =>
    nums.length === 1 &&
    nums[0] === 1 &&
    !schedule &&
    units.length >= 2 &&
    units.every((u) => u.lines.length === 0);

  const startUnit = (nums: number[], first: string, line: Line): Unit => {
    if (nums.length > 1) {
      const parentKey = nums.slice(0, -1).join('.');
      const parent = units.find(
        (u) => u.schedule === (schedule?.name ?? null) && u.nums.join('.') === parentKey,
      );
      if (parent) parent.children++;
    }
    const unit: Unit = {
      nums,
      first,
      lines: [],
      page: line.page,
      schedule: schedule?.name ?? null,
      children: 0,
    };
    units.push(unit);
    path = nums;
    return unit;
  };

  for (let i = 0; i < all.length; i++) {
    const line = all[i]!;
    const t = line.text;

    const sch = t.length <= 120 ? SCHEDULE.exec(t) : null;
    if (sch && (afterBody || schedules.length > 0 || isCapsTitle(t))) {
      const label = sch[2] ?? '';
      const prev = schedules.at(-1);
      const prevLabel = prev ? (prev.name.split(' ')[1] ?? '') : null;
      if (!prev || (label && nextLabel(prevLabel || null, label))) {
        schedule = {
          name: [scheduleWord(sch[1]!), label].filter(Boolean).join(' '),
          title: sch[3]?.trim() || null,
          page: line.page,
          lead: [],
        };
        schedules.push(schedule);
        path = [];
        current = null;
        afterBody = false;
        // A capitals line right after the heading is the schedule's title.
        const nextLine = all[i + 1]?.text;
        if (!schedule.title && nextLine && isCapsTitle(nextLine) && !NUMBERED.test(nextLine)) {
          schedule.title = nextLine;
          i++;
        }
        continue;
      }
    }

    if (BODY_END.test(t)) {
      afterBody = true;
      current = null;
      continue;
    }
    if (afterBody) continue;

    const kw = KEYWORD.exec(t);
    if (kw) {
      const nums = kw[2]!.split('.').map(Number);
      if (restartsAfterContents(nums)) {
        units = [];
        path = [];
      }
      if (follows(path, nums)) {
        keywordWord ??= scheduleWord(kw[1]!);
        current = startUnit(nums, kw[3]?.trim() ?? '', line);
        continue;
      }
      if (units.length) outOfSequence++;
    }

    const m = NUMBERED.exec(t);
    if (m) {
      const nums = m[1]!.split('.').map(Number);
      const rest = m[3]!;
      const level = nums.length;
      const punct = m[2] ?? '';
      const restart = restartsAfterContents(nums);
      let ok = restart || follows(path, nums);
      if (ok && level === 1) {
        const nextIsChild = all[i + 1]?.text.startsWith(`${nums[0]}.1`) ?? false;
        if (punct === '') ok = isCapsTitle(rest) || nextIsChild;
        else if (decimal && !schedule) ok = isCapsTitle(rest) || isTitleLike(rest) || nextIsChild;
        else ok = /^[A-Z("']/.test(rest);
      }
      if (ok) {
        if (restart) units = [];
        current = startUnit(nums, rest, line);
        continue;
      }
      if (level > 1 && units.length) outOfSequence++;
    }

    if (current) current.lines.push(line);
    else if (schedule) schedule.lead.push(line);
    else if (units.length) outside++;
  }

  return finish({ units, schedules, indonesian, keywordWord, outOfSequence, outside });
}

function finish(p: {
  units: Unit[];
  schedules: Schedule[];
  indonesian: boolean;
  keywordWord: string | null;
  outOfSequence: number;
  outside: number;
}): NumberedSplit {
  const word = p.keywordWord ?? (p.indonesian ? 'Angka' : 'Clause');
  const inScheduleWord = p.indonesian ? 'angka' : 'paragraph';
  const clauses: ProposedClause[] = [];
  const titles = new Map<string, string>(); // unit key -> title
  const key = (u: Unit) => `${u.schedule ?? ''}|${u.nums.join('.')}`;

  const push = (reference: string, heading: string | null, text: string, page: number) => {
    if (!text) return;
    const pieces = cutLong(text);
    pieces.forEach((piece, i) =>
      clauses.push({
        reference: (pieces.length > 1
          ? `${reference} (${i + 1}/${pieces.length})`
          : reference
        ).slice(0, 100),
        heading: heading?.slice(0, 200) ?? null,
        text: piece,
        page,
      }),
    );
  };

  const scheduleHeading = (name: string | null) => {
    if (!name) return [];
    const s = p.schedules.find((x) => x.name === name);
    return [s?.title ? `${name} ${s.title}` : name];
  };

  const emitSchedule = (s: Schedule) => {
    push(
      s.name,
      s.title ? `${s.name} ${s.title}` : null,
      joinText(s.lead.map((l) => l.text)),
      s.lead[0]?.page ?? s.page,
    );
  };

  const emitUnit = (u: Unit) => {
    const first = u.first;
    const firstNext = u.lines[0]?.text ?? '';
    const isTitle =
      first !== '' &&
      (isCapsTitle(first) ||
        (u.lines.length === 0 && u.children > 0 && isTitleLike(first)) ||
        (isTitleLike(first) && first.split(/\s+/).length <= 6 && /^[A-Z(]/.test(firstNext)));
    if (isTitle) titles.set(key(u), first);

    const ancestors: string[] = [];
    for (let l = 1; l < u.nums.length; l++) {
      const title = titles.get(`${u.schedule ?? ''}|${u.nums.slice(0, l).join('.')}`);
      if (title) ancestors.push(title);
    }
    const headingParts = [
      ...scheduleHeading(u.schedule),
      ...ancestors,
      ...(isTitle ? [first] : []),
    ];
    const heading = headingParts.length ? headingParts.join(' › ') : null;

    const text = joinText([...(isTitle || !first ? [] : [first]), ...u.lines.map((l) => l.text)]);
    const number = u.nums.join('.');
    const reference = u.schedule
      ? `${u.schedule} ${inScheduleWord} ${number}`
      : `${word} ${number}`;
    push(reference, heading, text, u.page);
  };

  for (const u of p.units) if (!u.schedule) emitUnit(u);
  for (const s of p.schedules) {
    emitSchedule(s);
    for (const u of p.units) if (u.schedule === s.name) emitUnit(u);
  }

  const issues: SplitIssue[] = ['numbered_document'];
  if (p.outOfSequence > 0) issues.push('out_of_sequence');
  if (clauses.some((c) => /\(\d+\/\d+\)$/.test(c.reference))) issues.push('long_article_cut');
  const inside = p.units.reduce((n, u) => n + u.lines.length + 1, 0);
  if (inside > 0 && p.outside > inside) issues.push('text_outside_articles');

  const topLevel = p.units.filter((u) => u.nums.length === 1 && !u.schedule).length;
  let confidence: SplitConfidence;
  if (clauses.length === 0) confidence = 'none';
  else if (topLevel < 2 || p.outOfSequence > 0 || issues.includes('text_outside_articles'))
    confidence = 'low';
  else confidence = 'high';

  return { clauses, confidence, issues };
}
