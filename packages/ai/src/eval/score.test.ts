import { describe, expect, it } from 'vitest';
import { labeledCaseSchema, type LabeledCase } from './labeled-set';
import { scoreCase, summarize, tally } from './score';

const labeled: LabeledCase = labeledCaseSchema.parse({
  id: 'unit',
  synthetic: true,
  title: 'Unit case',
  documentKind: 'regulation',
  company: { sectors: [], regulators: [] },
  clauses: [
    { reference: 'Pasal 1', text: 'Definitions only.', expected: [] },
    {
      reference: 'Pasal 2',
      text: 'The company must submit a monthly report.',
      expected: [{ frequency: 'monthly', keyPhrase: 'must submit a monthly report' }],
    },
    {
      reference: 'Pasal 3',
      text: 'The company must keep records and must not share them.',
      expected: [
        { frequency: null, keyPhrase: 'must keep records' },
        { frequency: null, keyPhrase: 'must not share them' },
      ],
    },
    {
      reference: 'Pasal 4',
      text: 'The regulator may ask for more data.',
      expected: [],
    },
  ],
});

const ob = (quote: string, frequency: 'monthly' | 'annual' | null = null) => ({
  title: 'Do it',
  summary: 'Do it.',
  appliesTo: null,
  frequency,
  deadlineText: null,
  evidence: null,
  quote,
});

describe('scoreCase', () => {
  it('marks right, missed, extra and count_off clauses', () => {
    const score = scoreCase(labeled, {
      clauses: [
        { key: 'C2', obligations: [ob('must submit a  MONTHLY report', 'annual')] },
        { key: 'C3', obligations: [ob('must keep records')] },
        { key: 'C4', obligations: [ob('words that are not there')] },
        { key: 'C9', obligations: [ob('stray')] },
      ],
    });
    expect(score.unknownKeys).toEqual(['C9']);
    expect(score.clauses.map((c) => c.verdict)).toEqual([
      'right_none',
      'right',
      'count_off',
      'extra',
    ]);
    const [, c2, c3, c4] = score.clauses;
    expect(c2).toMatchObject({ frequencyRight: 0, frequencyChecked: 1, quotesFound: 1 });
    expect(c2!.keyPhrasesInQuotes).toBe(1);
    expect(c3).toMatchObject({ frequencyRight: 1, frequencyChecked: 1, quotesFound: 1 });
    expect(c4).toMatchObject({ quotesFound: 0, frequencyChecked: 0 });
  });

  it('counts a clause the model left out as missed', () => {
    const score = scoreCase(labeled, { clauses: [] });
    expect(score.clauses[1]!.verdict).toBe('missed');
  });
});

describe('summarize', () => {
  it('adds up clause and obligation precision and recall', () => {
    const { clauses } = scoreCase(labeled, {
      clauses: [
        { key: 'C2', obligations: [ob('must submit a monthly report', 'monthly')] },
        { key: 'C4', obligations: [ob('The regulator may ask')] },
      ],
    });
    const s = summarize(clauses);
    expect(s.clauses).toBe(4);
    // C2 right, C3 missed, C4 extra.
    expect(s.clauseLevel).toMatchObject({ truePositive: 1, falsePositive: 1, falseNegative: 1 });
    expect(s.clauseLevel.precision).toBe(0.5);
    expect(s.clauseLevel.recall).toBe(0.5);
    expect(s.obligationLevel).toMatchObject({
      truePositive: 1,
      falsePositive: 1,
      falseNegative: 2,
    });
    expect(s.frequencyAccuracy).toBe(1);
    expect(s.quoteFoundRate).toBe(1);
    expect(s.keyPhraseRate).toBe(1);
  });

  it('reports n/a (null) when nothing was predicted', () => {
    const s = summarize(scoreCase(labeled, { clauses: [] }).clauses);
    expect(s.clauseLevel.precision).toBeNull();
    expect(s.clauseLevel.recall).toBe(0);
    expect(s.quoteFoundRate).toBeNull();
  });

  it('computes F1', () => {
    expect(tally(3, 1, 1).f1).toBeCloseTo(0.75);
    expect(tally(0, 0, 0).f1).toBeNull();
  });
});

describe('labeledCaseSchema', () => {
  it('rejects a key phrase that is not in the clause', () => {
    const result = labeledCaseSchema.safeParse({
      ...labeled,
      clauses: [
        {
          reference: 'X',
          text: 'Some text.',
          expected: [{ frequency: null, keyPhrase: 'missing words' }],
        },
      ],
    });
    expect(result.success).toBe(false);
  });
});
