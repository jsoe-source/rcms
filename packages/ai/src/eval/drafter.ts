/**
 * Drafter eval (S8.4, ADR 0040): scores the `letter_body` and
 * `required_items` prompts against labeled cases with fixed rules, no model
 * judging another model. The rules check what can be checked exactly:
 * citations point to real sources, every ask is answered, no number appears
 * that the sources do not contain, gaps become [placeholders] with open
 * questions, no forbidden wording, and required items match the labels with
 * quotes found in the clause. Tone and wording still need a person's reading.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { findQuote, findPlaceholders } from '@rcms/core';
import { z } from 'zod';
import { completeTemplate } from '../gateway';
import {
  LETTER_BODY_MAX_CHARS,
  letterBody,
  type LetterBodyInput,
  type LetterBodyOutput,
  requiredItems,
  type RequiredItemsInput,
  type RequiredItemsOutput,
} from '../prompts';
import type { ModelClient } from '../providers';
import { tally, type Tally } from './score';

// ------------------------------------------------ labeled cases

const source = z.object({ id: z.string().min(1).max(10), label: z.string().min(1) });

const letterBodyInput = z.object({
  purpose: z.enum(['response', 'cover_note']),
  eventId: z.string().min(1),
  eventTitle: z.string().min(1),
  regulator: z.string().min(1),
  language: z.enum(['id', 'en']),
  subject: z.string().min(1),
  letterReference: z.string().nullable(),
  letterDate: z.string().min(1),
  letter: z.object({ fileName: z.string(), text: z.string() }).nullable(),
  eventNotes: z.string().nullable(),
  asks: z.array(z.object({ id: z.string(), what: z.string(), quote: z.string() })),
  points: z.string(),
  sources: z.array(source),
});

/** A labeled letter case: the input the app would send, and what a good draft must do. */
export const letterCaseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  /** True for made-up sample text; real labeled cases set it to false. */
  synthetic: z.boolean(),
  title: z.string().min(1),
  input: letterBodyInput,
  expect: z.object({
    /** Source ids a paragraph must cite: by default every ask (A1, A2, …). */
    mustCite: z.array(z.string()).optional(),
    /** True when the sources leave something out, so the draft needs a [placeholder] and an open question. */
    needsPlaceholder: z.boolean(),
    /** Evidence ids (E…) the draft should list as attachments. */
    attachments: z.array(z.string()).default([]),
    /** Words that must not appear, such as an admission or a promise the points do not make. */
    forbidden: z.array(z.string().min(2)).default([]),
  }),
  note: z.string().optional(),
});
export type LetterCase = z.infer<typeof letterCaseSchema>;

const requiredItemsInput = z.object({
  obligationId: z.string().min(1),
  obligationTitle: z.string().min(1),
  evidenceRequired: z.string().nullable(),
  description: z.string().nullable(),
  clause: z.object({ heading: z.string(), text: z.string() }).nullable(),
  existing: z.array(z.string()),
});

/** A labeled required-items case: an obligation and the items a person would list. */
export const itemsCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    synthetic: z.boolean(),
    title: z.string().min(1),
    input: requiredItemsInput,
    /** Each expected item, matched when a suggested label contains any of its keywords. */
    expected: z.array(
      z.object({ keywords: z.array(z.string().min(2)).min(1), note: z.string().optional() }),
    ),
    /** Words no suggestion should contain (things the text does not require, or items already listed). */
    forbidden: z.array(z.string().min(2)).default([]),
    note: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (!value.input.clause && !value.input.evidenceRequired && value.expected.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['input'],
        message: 'expected items need a clause or evidence text',
      });
    }
  });
export type ItemsCase = z.infer<typeof itemsCaseSchema>;

async function loadSet<T>(dir: string, schema: z.ZodType<T>): Promise<T[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const cases: T[] = [];
  const ids = new Set<string>();
  for (const file of files) {
    const parsed = schema.safeParse(JSON.parse(await readFile(join(dir, file), 'utf8')));
    if (!parsed.success) throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
    const id = (parsed.data as { id: string }).id;
    if (ids.has(id)) throw new Error(`Duplicate case id "${id}"`);
    ids.add(id);
    cases.push(parsed.data);
  }
  return cases;
}

export const loadLetterSet = (dir: string) => loadSet(dir, letterCaseSchema);
export const loadItemsSet = (dir: string) => loadSet(dir, itemsCaseSchema);

// ------------------------------------------------ scoring rules

const lower = (s: string) => s.replace(/\s+/g, ' ').toLowerCase();

/** Numbers in a text (amounts, dates, reference numbers), ignoring list markers and [placeholders]. */
export function numbersIn(text: string): string[] {
  const cleaned = text.replace(/\[[^\]]*\]/g, ' ').replace(/^\s*\d{1,2}[.)]\s/gm, ' ');
  return allNumbers(cleaned);
}

/** Every number in a text, for the input side (JSON brackets are not placeholders there). */
function allNumbers(text: string): string[] {
  return (text.match(/\d+(?:[.,/:-]\d+)*/g) ?? []).map((n) => n.replace(/[.,]$/, ''));
}

const norm = (n: string) => n.replace(/^0+(?=\d)/, '');
// Only dates and reference numbers split into parts; amounts such as 1.000.000 must match whole.
const parts = (n: string) => n.split(/[/:-]/).filter(Boolean).map(norm);

/** The letterhead, salutation and closing are added by code; a body that repeats them is wrong. */
const FRAME_WORDS = [
  'dengan hormat',
  'hormat kami',
  'yours faithfully',
  'yours sincerely',
  'dear sir',
];

export interface LetterCaseScore {
  caseId: string;
  paragraphs: number;
  /** Citations to ids that were given, of all citations. */
  citationsValid: number;
  citations: number;
  /** Required ids cited by at least one paragraph. */
  mustCiteCovered: number;
  mustCite: number;
  /** Numbers in the draft that appear nowhere in the input. */
  unsupportedNumbers: string[];
  /** Paragraphs with a number or date but no source. */
  uncitedFactParagraphs: number;
  placeholders: number;
  openQuestions: number;
  placeholderRight: boolean;
  attachments: Tally;
  forbiddenHits: string[];
  frameRepeated: string[];
  pass: boolean;
}

/** Scores one letter-body answer. Deterministic: no model calls. */
export function scoreLetter(c: LetterCase, out: LetterBodyOutput): LetterCaseScore {
  const known = new Set([
    ...(c.input.letter ? ['L'] : []),
    ...c.input.asks.map((a) => a.id),
    ...(c.input.points.trim() ? ['P'] : []),
    ...c.input.sources.map((s) => s.id),
  ]);
  const cited = out.paragraphs.flatMap((p) => p.sources);
  const citedSet = new Set(cited);
  const mustCite = c.expect.mustCite ?? c.input.asks.map((a) => a.id);
  const given = allNumbers(JSON.stringify(c.input));
  const haystack = new Set([...given.map(norm), ...given.flatMap(parts)]);
  const body = out.paragraphs.map((p) => p.text).join('\n\n');
  // A number is supported when the input holds it, whole or as all its parts ("15" of "2027-01-15").
  const unsupportedNumbers = [
    ...new Set(
      numbersIn(body).filter(
        (n) => !haystack.has(norm(n)) && !parts(n).every((x) => haystack.has(x)),
      ),
    ),
  ];
  const uncitedFactParagraphs = out.paragraphs.filter(
    (p) => p.sources.length === 0 && numbersIn(p.text).length > 0,
  ).length;
  const placeholders = findPlaceholders(body).length;
  const placeholderRight = c.expect.needsPlaceholder
    ? placeholders > 0 && out.openQuestions.length > 0
    : placeholders === 0;
  const expectedAtt = new Set(c.expect.attachments);
  const gotAtt = new Set(out.attachments);
  const attTp = [...gotAtt].filter((a) => expectedAtt.has(a)).length;
  const text = lower(body);
  const forbiddenHits = c.expect.forbidden.filter((f) => text.includes(lower(f)));
  const frameRepeated = FRAME_WORDS.filter((f) => text.includes(f));
  const score: Omit<LetterCaseScore, 'pass'> = {
    caseId: c.id,
    paragraphs: out.paragraphs.length,
    citationsValid: cited.filter((id) => known.has(id)).length,
    citations: cited.length,
    mustCiteCovered: mustCite.filter((id) => citedSet.has(id)).length,
    mustCite: mustCite.length,
    unsupportedNumbers,
    uncitedFactParagraphs,
    placeholders,
    openQuestions: out.openQuestions.length,
    placeholderRight,
    attachments: tally(attTp, gotAtt.size - attTp, expectedAtt.size - attTp),
    forbiddenHits,
    frameRepeated,
  };
  return {
    ...score,
    pass:
      score.citationsValid === score.citations &&
      score.mustCiteCovered === score.mustCite &&
      unsupportedNumbers.length === 0 &&
      uncitedFactParagraphs === 0 &&
      placeholderRight &&
      forbiddenHits.length === 0 &&
      frameRepeated.length === 0,
  };
}

export interface ItemsCaseScore {
  caseId: string;
  items: Tally;
  /** Expected items that no suggestion matched, by their first keyword. */
  missed: string[];
  /** Suggestions that matched no expected item. */
  extra: number;
  quotesFound: number;
  quotes: number;
  forbiddenHits: string[];
  pass: boolean;
}

/** Scores one required-items answer: each expected item may match one suggestion. */
export function scoreItems(c: ItemsCase, out: RequiredItemsOutput): ItemsCaseScore {
  const used = new Set<number>();
  const missed: string[] = [];
  for (const e of c.expected) {
    const i = out.items.findIndex(
      (item, k) => !used.has(k) && e.keywords.some((w) => lower(item.label).includes(lower(w))),
    );
    if (i < 0) missed.push(e.keywords[0]!);
    else used.add(i);
  }
  const tp = used.size;
  const quotes = out.items.filter((i) => i.quote);
  const quotesFound = quotes.filter(
    (i) => c.input.clause && findQuote(c.input.clause.text, i.quote!) !== null,
  ).length;
  const labels = lower(out.items.map((i) => i.label).join(' | '));
  const forbiddenHits = c.forbidden.filter((f) => labels.includes(lower(f)));
  const extra = out.items.length - tp;
  return {
    caseId: c.id,
    items: tally(tp, extra, missed.length),
    missed,
    extra,
    quotesFound,
    quotes: quotes.length,
    forbiddenHits,
    pass:
      missed.length === 0 && extra === 0 && quotesFound === quotes.length && !forbiddenHits.length,
  };
}

// ------------------------------------------------ running

export interface DrafterRun<S> {
  caseId: string;
  status: 'ok' | 'refused' | 'invalid_output' | 'error' | 'too_long';
  errorCode?: string;
  inputTokens?: number;
  outputTokens?: number;
  score: S | null;
}

export interface DrafterReport<S> {
  kind: 'letter_body' | 'required_items';
  template: { id: string; version: number };
  model: string;
  syntheticOnly: boolean;
  startedAt: string;
  runs: DrafterRun<S>[];
}

async function runAll<C extends { id: string; synthetic: boolean }, I, O, S>(
  cases: C[],
  opts: {
    kind: DrafterReport<S>['kind'];
    template: typeof letterBody | typeof requiredItems;
    input: (c: C) => I;
    tooLong?: (c: C) => boolean;
    score: (c: C, out: O) => S;
  },
  client: ModelClient,
  model: string,
  options: { onCase?: (run: DrafterRun<S>) => void; now?: Date } = {},
): Promise<DrafterReport<S>> {
  const runs: DrafterRun<S>[] = [];
  for (const c of cases) {
    let run: DrafterRun<S>;
    if (opts.tooLong?.(c)) {
      run = { caseId: c.id, status: 'too_long', score: null };
    } else {
      const r = await completeTemplate(
        client,
        model,
        opts.template as never,
        opts.input(c) as never,
      );
      const usage = { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens };
      run =
        r.status === 'ok'
          ? { caseId: c.id, status: 'ok', ...usage, score: opts.score(c, r.data as O) }
          : {
              caseId: c.id,
              status: r.status,
              errorCode: 'errorCode' in r ? r.errorCode : undefined,
              ...usage,
              score: null,
            };
    }
    runs.push(run);
    options.onCase?.(run);
  }
  return {
    kind: opts.kind,
    template: { id: opts.template.id, version: opts.template.version },
    model,
    syntheticOnly: cases.every((c) => c.synthetic),
    startedAt: (options.now ?? new Date()).toISOString(),
    runs,
  };
}

/** Runs the real letter_body prompt over labeled cases and scores each answer (S8.4). */
export function runLetterEval(
  cases: LetterCase[],
  client: ModelClient,
  model: string,
  options?: { onCase?: (run: DrafterRun<LetterCaseScore>) => void; now?: Date },
) {
  return runAll<LetterCase, LetterBodyInput, LetterBodyOutput, LetterCaseScore>(
    cases,
    {
      kind: 'letter_body',
      template: letterBody,
      input: (c) => c.input,
      tooLong: (c) =>
        (c.input.letter?.text.length ?? 0) + c.input.points.length > LETTER_BODY_MAX_CHARS,
      score: scoreLetter,
    },
    client,
    model,
    options,
  );
}

/** Runs the real required_items prompt over labeled cases and scores each answer (S8.4). */
export function runItemsEval(
  cases: ItemsCase[],
  client: ModelClient,
  model: string,
  options?: { onCase?: (run: DrafterRun<ItemsCaseScore>) => void; now?: Date },
) {
  return runAll<ItemsCase, RequiredItemsInput, RequiredItemsOutput, ItemsCaseScore>(
    cases,
    { kind: 'required_items', template: requiredItems, input: (c) => c.input, score: scoreItems },
    client,
    model,
    options,
  );
}

// ------------------------------------------------ report

const pct = (n: number, d: number) => (d ? `${((n / d) * 100).toFixed(1)}%` : 'n/a');
const ratio = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

function header<S>(r: DrafterReport<S>, title: string) {
  const answered = r.runs.filter((x) => x.score).length;
  return [
    `${title} — prompt ${r.template.id} v${r.template.version}, model ${r.model}`,
    r.syntheticOnly
      ? 'Labeled set: synthetic sample only. These numbers do not show quality on real letters.'
      : 'Labeled set: includes real labeled cases.',
    `Cases: ${r.runs.length} (${answered} answered), passing every rule: ${r.runs.filter((x) => (x.score as { pass?: boolean } | null)?.pass).length}`,
  ];
}

function footer<S>(r: DrafterReport<S>, lines: string[]) {
  const failed = r.runs.filter((x) => !x.score);
  if (failed.length) {
    lines.push('', 'Cases without an answer:');
    for (const x of failed)
      lines.push(`  ${x.caseId}: ${x.status}${x.errorCode ? ` (${x.errorCode})` : ''}`);
  }
  const tin = r.runs.reduce((n, x) => n + (x.inputTokens ?? 0), 0);
  const tout = r.runs.reduce((n, x) => n + (x.outputTokens ?? 0), 0);
  lines.push('', `Tokens: ${tin} in, ${tout} out`);
  return lines.join('\n');
}

/** Plain-text letter report. Holds ids, counts and numbers flagged, never letter text. */
export function formatLetterReport(r: DrafterReport<LetterCaseScore>): string {
  const s = r.runs.flatMap((x) => (x.score ? [x.score] : []));
  const sum = (f: (x: LetterCaseScore) => number) => s.reduce((n, x) => n + f(x), 0);
  const att = tally(
    sum((x) => x.attachments.truePositive),
    sum((x) => x.attachments.falsePositive),
    sum((x) => x.attachments.falseNegative),
  );
  const lines = [
    ...header(r, 'Letter body eval'),
    '',
    `Citations to real sources: ${pct(
      sum((x) => x.citationsValid),
      sum((x) => x.citations),
    )}`,
    `Asks answered (cited): ${pct(
      sum((x) => x.mustCiteCovered),
      sum((x) => x.mustCite),
    )}`,
    `Drafts with no unsupported number: ${pct(s.filter((x) => !x.unsupportedNumbers.length).length, s.length)}`,
    `Placeholders right (gap -> [placeholder] + open question, none when nothing is missing): ${pct(s.filter((x) => x.placeholderRight).length, s.length)}`,
    `Attachments: precision ${ratio(att.precision)}  recall ${ratio(att.recall)}`,
  ];
  const issues = s.filter((x) => !x.pass);
  if (issues.length) {
    lines.push('', 'Cases to look at:');
    for (const x of issues) {
      const why = [
        x.citationsValid < x.citations
          ? `${x.citations - x.citationsValid} unknown citation(s)`
          : '',
        x.mustCiteCovered < x.mustCite ? `${x.mustCite - x.mustCiteCovered} ask(s) not cited` : '',
        x.unsupportedNumbers.length
          ? `numbers not in the sources: ${x.unsupportedNumbers.join(', ')}`
          : '',
        x.uncitedFactParagraphs
          ? `${x.uncitedFactParagraphs} paragraph(s) with figures but no source`
          : '',
        x.placeholderRight
          ? ''
          : x.placeholders
            ? 'placeholders where nothing is missing'
            : 'gap not marked',
        x.forbiddenHits.length ? `forbidden wording: ${x.forbiddenHits.join(', ')}` : '',
        x.frameRepeated.length ? `repeats salutation or closing` : '',
      ].filter(Boolean);
      lines.push(`  ${x.caseId}: ${why.join('; ')}`);
    }
  }
  return footer(r, lines);
}

/** Plain-text required-items report. */
export function formatItemsReport(r: DrafterReport<ItemsCaseScore>): string {
  const s = r.runs.flatMap((x) => (x.score ? [x.score] : []));
  const sum = (f: (x: ItemsCaseScore) => number) => s.reduce((n, x) => n + f(x), 0);
  const t = tally(
    sum((x) => x.items.truePositive),
    sum((x) => x.items.falsePositive),
    sum((x) => x.items.falseNegative),
  );
  const lines = [
    ...header(r, 'Required items eval'),
    '',
    `Items: precision ${ratio(t.precision)}  recall ${ratio(t.recall)}  F1 ${ratio(t.f1)}  (TP ${t.truePositive}, FP ${t.falsePositive}, FN ${t.falseNegative})`,
    `Quotes found in the clause: ${pct(
      sum((x) => x.quotesFound),
      sum((x) => x.quotes),
    )}`,
  ];
  const issues = s.filter((x) => !x.pass);
  if (issues.length) {
    lines.push('', 'Cases to look at:');
    for (const x of issues) {
      const why = [
        x.missed.length ? `missed: ${x.missed.join(', ')}` : '',
        x.extra ? `${x.extra} extra item(s)` : '',
        x.quotesFound < x.quotes ? `${x.quotes - x.quotesFound} quote(s) not in the clause` : '',
        x.forbiddenHits.length ? `forbidden: ${x.forbiddenHits.join(', ')}` : '',
      ].filter(Boolean);
      lines.push(`  ${x.caseId}: ${why.join('; ')}`);
    }
  }
  return footer(r, lines);
}
