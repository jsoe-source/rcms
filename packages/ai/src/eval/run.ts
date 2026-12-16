import { completeTemplate } from '../gateway';
import {
  OBLIGATION_BATCH_MAX_CHARS,
  obligationExtraction,
  type ObligationExtractionInput,
} from '../prompts';
import type { ModelClient } from '../providers';
import type { LabeledCase } from './labeled-set';
import { clauseKey, scoreCase, summarize, type ClauseResult, type EvalSummary } from './score';

export interface CaseRun {
  caseId: string;
  status: 'ok' | 'refused' | 'invalid_output' | 'error' | 'too_long';
  errorCode?: string;
  inputTokens?: number;
  outputTokens?: number;
  durationMs?: number;
  unknownKeys: string[];
  clauses: ClauseResult[];
}

export interface EvalReport {
  template: { id: string; version: number };
  model: string;
  /** Model the provider says answered, when it reported one. */
  answeredBy: string[];
  syntheticOnly: boolean;
  startedAt: string;
  runs: CaseRun[];
  /** Scores over the cases that returned an answer. */
  summary: EvalSummary;
}

/** Builds the same input the app sends for these clauses (keys C1, C2, …). */
export function caseInput(c: LabeledCase): ObligationExtractionInput {
  return {
    documentId: c.id,
    title: c.title,
    documentKind: c.documentKind,
    company: c.company,
    clauses: c.clauses.map((clause, i) => ({
      key: clauseKey(i),
      reference: clause.reference,
      heading: clause.heading,
      text: clause.text,
    })),
  };
}

/**
 * Runs the real obligation-extraction prompt over a labeled set and scores
 * the answers (S7.4). Nothing is stored and no company settings apply: the
 * caller picks the provider and model. A failed call counts every labeled
 * obligation in that case as missed, because that is what a user would see.
 */
export async function runObligationEval(
  cases: LabeledCase[],
  client: ModelClient,
  model: string,
  options: { concurrency?: number; onCase?: (run: CaseRun) => void; now?: Date } = {},
): Promise<EvalReport> {
  const runs: CaseRun[] = new Array(cases.length);
  const answeredBy = new Set<string>();
  let next = 0;
  const worker = async () => {
    while (next < cases.length) {
      const i = next++;
      const c = cases[i]!;
      const run = await runCase(c, client, model, answeredBy);
      runs[i] = run;
      options.onCase?.(run);
    }
  };
  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(options.concurrency ?? 3, cases.length)) }, worker),
  );
  return {
    template: { id: obligationExtraction.id, version: obligationExtraction.version },
    model,
    answeredBy: [...answeredBy].sort(),
    syntheticOnly: cases.every((c) => c.synthetic),
    startedAt: (options.now ?? new Date()).toISOString(),
    runs,
    summary: summarize(runs.flatMap((r) => r.clauses)),
  };
}

async function runCase(
  c: LabeledCase,
  client: ModelClient,
  model: string,
  answeredBy: Set<string>,
): Promise<CaseRun> {
  const missedAll = (): ClauseResult[] =>
    scoreCase(c, { clauses: [] }).clauses.map((r) => ({ ...r }));
  const size = c.clauses.reduce((n, clause) => n + clause.text.length, 0);
  if (size > OBLIGATION_BATCH_MAX_CHARS) {
    return { caseId: c.id, status: 'too_long', unknownKeys: [], clauses: missedAll() };
  }
  const result = await completeTemplate(client, model, obligationExtraction, caseInput(c));
  const usage = {
    inputTokens: result.usage.inputTokens,
    outputTokens: result.usage.outputTokens,
    durationMs: result.usage.durationMs,
  };
  if (result.status !== 'ok') {
    return {
      caseId: c.id,
      status: result.status,
      errorCode: 'errorCode' in result ? result.errorCode : undefined,
      ...usage,
      unknownKeys: [],
      clauses: missedAll(),
    };
  }
  answeredBy.add(result.usage.model);
  const score = scoreCase(c, result.data);
  return { caseId: c.id, status: 'ok', ...usage, ...score };
}

const pct = (v: number | null) => (v === null ? 'n/a' : `${(v * 100).toFixed(1)}%`);

/** Plain-text report for the terminal. Holds clause references, never clause text. */
export function formatReport(report: EvalReport): string {
  const s = report.summary;
  const lines = [
    `Obligation extraction eval — prompt ${report.template.id} v${report.template.version}, model ${report.model}${
      report.answeredBy.length && report.answeredBy.join(',') !== report.model
        ? ` (answered by ${report.answeredBy.join(', ')})`
        : ''
    }`,
    report.syntheticOnly
      ? 'Labeled set: synthetic sample only. These numbers do not show quality on real documents.'
      : 'Labeled set: includes real labeled documents.',
    `Cases: ${report.runs.length} (${report.runs.filter((r) => r.status === 'ok').length} answered), clauses: ${s.clauses}`,
    '',
    `Clause level (does the clause create an obligation?)`,
    `  precision ${pct(s.clauseLevel.precision)}  recall ${pct(s.clauseLevel.recall)}  F1 ${pct(s.clauseLevel.f1)}  (TP ${s.clauseLevel.truePositive}, FP ${s.clauseLevel.falsePositive}, FN ${s.clauseLevel.falseNegative})`,
    `Obligation level (how many per clause)`,
    `  precision ${pct(s.obligationLevel.precision)}  recall ${pct(s.obligationLevel.recall)}  F1 ${pct(s.obligationLevel.f1)}  (TP ${s.obligationLevel.truePositive}, FP ${s.obligationLevel.falsePositive}, FN ${s.obligationLevel.falseNegative})`,
    `Frequency right: ${pct(s.frequencyAccuracy)}   Quotes found in clause: ${pct(s.quoteFoundRate)}   Key phrase in quote: ${pct(s.keyPhraseRate)}`,
  ];
  const failed = report.runs.filter((r) => r.status !== 'ok');
  if (failed.length) {
    lines.push('', 'Cases without an answer:');
    for (const r of failed) {
      lines.push(`  ${r.caseId}: ${r.status}${r.errorCode ? ` (${r.errorCode})` : ''}`);
    }
  }
  const wrong = report.runs.flatMap((r) =>
    r.clauses.filter((c) => c.verdict !== 'right' && c.verdict !== 'right_none'),
  );
  if (wrong.length) {
    lines.push('', 'Clauses to look at:');
    for (const c of wrong) {
      lines.push(
        `  ${c.caseId} ${c.reference}: ${c.verdict} (expected ${c.expected}, got ${c.predicted})`,
      );
    }
  }
  const tokensIn = report.runs.reduce((n, r) => n + (r.inputTokens ?? 0), 0);
  const tokensOut = report.runs.reduce((n, r) => n + (r.outputTokens ?? 0), 0);
  lines.push('', `Tokens: ${tokensIn} in, ${tokensOut} out`);
  return lines.join('\n');
}
