import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ProviderError, type ModelClient, type ModelRequest } from '../providers';
import { loadLabeledSet } from './labeled-set';
import { caseInput, formatReport, runObligationEval } from './run';

const setDir = fileURLToPath(new URL('../../evals/obligation-extraction', import.meta.url));

/** Answers every case with the labeled obligations, so a perfect model scores 100%. */
async function perfectClient(): Promise<{ client: ModelClient; sent: ModelRequest[] }> {
  const cases = await loadLabeledSet(setDir);
  const byTitle = new Map(cases.map((c) => [c.title, c]));
  const sent: ModelRequest[] = [];
  return {
    sent,
    client: {
      async complete(req) {
        sent.push(req);
        const c = [...byTitle.values()].find((x) => req.user.includes(x.title))!;
        const clauses = c.clauses
          .map((clause, i) => ({
            key: `C${i + 1}`,
            obligations: clause.expected.map((e) => ({
              title: 'Labeled duty',
              summary: 'As labeled.',
              appliesTo: null,
              frequency: e.frequency,
              deadlineText: null,
              evidence: null,
              quote: e.keyPhrase,
            })),
          }))
          .filter((x) => x.obligations.length > 0);
        return {
          model: req.model,
          text: JSON.stringify({ clauses }),
          stop: 'end',
          inputTokens: 100,
          outputTokens: 20,
        };
      },
    },
  };
}

describe('the labeled set', () => {
  it('loads and is marked synthetic', async () => {
    const cases = await loadLabeledSet(setDir);
    expect(cases.length).toBeGreaterThanOrEqual(3);
    expect(cases.every((c) => c.synthetic)).toBe(true);
    expect(caseInput(cases[0]!).clauses[0]!.key).toBe('C1');
  });
});

describe('runObligationEval', () => {
  it('scores a perfect answer at 100% and sends the real prompt', async () => {
    const cases = await loadLabeledSet(setDir);
    const { client, sent } = await perfectClient();
    const report = await runObligationEval(cases, client, 'test-model');
    expect(sent).toHaveLength(cases.length);
    expect(sent[0]!.system).toContain('obligations');
    expect(sent[0]!.jsonSchema).toBeTruthy();
    expect(report.template).toEqual({ id: 'obligation_extraction', version: 1 });
    expect(report.syntheticOnly).toBe(true);
    expect(report.summary.clauseLevel.precision).toBe(1);
    expect(report.summary.clauseLevel.recall).toBe(1);
    expect(report.summary.obligationLevel.f1).toBe(1);
    expect(report.summary.frequencyAccuracy).toBe(1);
    expect(report.summary.quoteFoundRate).toBe(1);
    const text = formatReport(report);
    expect(text).toContain('synthetic sample only');
    expect(text).not.toContain('Clauses to look at');
  });

  it('counts a failed call as missing every labeled obligation', async () => {
    const cases = (await loadLabeledSet(setDir)).slice(0, 1);
    const client: ModelClient = {
      complete: () => Promise.reject(new ProviderError('rate_limited', 'slow down')),
    };
    const report = await runObligationEval(cases, client, 'test-model');
    expect(report.runs[0]).toMatchObject({ status: 'error', errorCode: 'rate_limited' });
    expect(report.summary.clauseLevel.recall).toBe(0);
    expect(formatReport(report)).toContain('rate_limited');
  });

  it('never puts clause text in the printed report', async () => {
    const cases = await loadLabeledSet(setDir);
    const client: ModelClient = {
      complete: async (req) => ({
        model: req.model,
        text: '{"clauses":[]}',
        stop: 'end',
        inputTokens: 1,
        outputTokens: 1,
      }),
    };
    const text = formatReport(await runObligationEval(cases, client, 'test-model'));
    expect(text).toContain('missed');
    for (const c of cases) for (const clause of c.clauses) expect(text).not.toContain(clause.text);
  });
});
