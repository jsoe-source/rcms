import { findQuote, type Frequency } from '@rcms/core';
import type { LabeledCase } from './labeled-set';
import type { ObligationExtractionOutput } from '../prompts';

type Predicted = ObligationExtractionOutput['clauses'][number]['obligations'][number];

/** Counts of right and wrong answers, with precision, recall and F1. */
export interface Tally {
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface ClauseResult {
  caseId: string;
  reference: string;
  expected: number;
  predicted: number;
  /** Expected obligations whose frequency the model got right, of those matched. */
  frequencyRight: number;
  frequencyChecked: number;
  /** Predicted quotes found word for word in the clause. */
  quotesFound: number;
  /** Expected key phrases that appear in one of the predicted quotes. */
  keyPhrasesInQuotes: number;
  verdict: 'right' | 'missed' | 'extra' | 'count_off' | 'right_none';
}

export interface CaseScore {
  clauses: ClauseResult[];
  /** Model keys that did not match any clause sent (ignored, as the app does). */
  unknownKeys: string[];
}

export interface EvalSummary {
  clauses: number;
  /** Does the clause create an obligation at all? */
  clauseLevel: Tally;
  /** How many obligations each clause creates, matched by count. */
  obligationLevel: Tally;
  /** Share of matched obligations with the right frequency, or null if none matched. */
  frequencyAccuracy: number | null;
  /** Share of predicted quotes found in the clause text, or null if none predicted. */
  quoteFoundRate: number | null;
  /** Share of matched obligations whose key phrase is inside a predicted quote. */
  keyPhraseRate: number | null;
}

/** Key the eval sends for the clause at index i, matching the app (C1, C2, …). */
export const clauseKey = (i: number) => `C${i + 1}`;

/**
 * Scores one case. Deterministic: no model calls. Obligations within a clause
 * are matched by count, frequency by best pairing, so the score does not
 * depend on how the model words titles.
 */
export function scoreCase(labeled: LabeledCase, output: ObligationExtractionOutput): CaseScore {
  const byKey = new Map<string, Predicted[]>();
  const known = new Set(labeled.clauses.map((_, i) => clauseKey(i)));
  const unknownKeys: string[] = [];
  for (const c of output.clauses) {
    if (!known.has(c.key)) {
      unknownKeys.push(c.key);
      continue;
    }
    byKey.set(c.key, [...(byKey.get(c.key) ?? []), ...c.obligations]);
  }

  const clauses = labeled.clauses.map((clause, i): ClauseResult => {
    const predicted = byKey.get(clauseKey(i)) ?? [];
    const expected = clause.expected;
    const matched = Math.min(predicted.length, expected.length);
    const frequencyRight = matchFrequencies(
      expected.map((e) => e.frequency),
      predicted.map((p) => p.frequency),
    );
    const quotesFound = predicted.filter((p) => findQuote(clause.text, p.quote) !== null).length;
    const keyPhrasesInQuotes = expected.filter((e) =>
      predicted.some((p) => findQuote(p.quote, e.keyPhrase) !== null),
    ).length;
    let verdict: ClauseResult['verdict'];
    if (expected.length === 0 && predicted.length === 0) verdict = 'right_none';
    else if (predicted.length === 0) verdict = 'missed';
    else if (expected.length === 0) verdict = 'extra';
    else if (predicted.length !== expected.length) verdict = 'count_off';
    else verdict = 'right';
    return {
      caseId: labeled.id,
      reference: clause.reference,
      expected: expected.length,
      predicted: predicted.length,
      frequencyRight: Math.min(frequencyRight, matched),
      frequencyChecked: matched,
      quotesFound,
      keyPhrasesInQuotes: Math.min(keyPhrasesInQuotes, matched),
      verdict,
    };
  });
  return { clauses, unknownKeys };
}

/** Largest number of expected frequencies that can be paired with an equal predicted one. */
function matchFrequencies(expected: (Frequency | null)[], predicted: (Frequency | null)[]): number {
  const pool = [...predicted];
  let right = 0;
  for (const e of expected) {
    const at = pool.indexOf(e);
    if (at >= 0) {
      right++;
      pool.splice(at, 1);
    }
  }
  return right;
}

export function tally(tp: number, fp: number, fn: number): Tally {
  const precision = tp + fp === 0 ? null : tp / (tp + fp);
  const recall = tp + fn === 0 ? null : tp / (tp + fn);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);
  return { truePositive: tp, falsePositive: fp, falseNegative: fn, precision, recall, f1 };
}

const ratio = (n: number, d: number) => (d === 0 ? null : n / d);

/** Adds up clause results from every case into one set of numbers. */
export function summarize(results: ClauseResult[]): EvalSummary {
  let ctp = 0,
    cfp = 0,
    cfn = 0,
    otp = 0,
    ofp = 0,
    ofn = 0,
    freqRight = 0,
    freqChecked = 0,
    quotes = 0,
    quotesFound = 0,
    keyHits = 0;
  for (const r of results) {
    if (r.expected > 0 && r.predicted > 0) ctp++;
    else if (r.predicted > 0) cfp++;
    else if (r.expected > 0) cfn++;
    otp += Math.min(r.expected, r.predicted);
    ofp += Math.max(0, r.predicted - r.expected);
    ofn += Math.max(0, r.expected - r.predicted);
    freqRight += r.frequencyRight;
    freqChecked += r.frequencyChecked;
    quotes += r.predicted;
    quotesFound += r.quotesFound;
    keyHits += r.keyPhrasesInQuotes;
  }
  return {
    clauses: results.length,
    clauseLevel: tally(ctp, cfp, cfn),
    obligationLevel: tally(otp, ofp, ofn),
    frequencyAccuracy: ratio(freqRight, freqChecked),
    quoteFoundRate: ratio(quotesFound, quotes),
    keyPhraseRate: ratio(keyHits, freqChecked),
  };
}
