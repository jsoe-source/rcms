import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { LetterBodyOutput, RequiredItemsOutput } from '../prompts';
import { ProviderError, type ModelClient, type ModelRequest } from '../providers';
import {
  formatItemsReport,
  formatLetterReport,
  type ItemsCase,
  type LetterCase,
  loadItemsSet,
  loadLetterSet,
  numbersIn,
  runItemsEval,
  runLetterEval,
  scoreItems,
  scoreLetter,
} from './drafter';

const dir = (name: string) => fileURLToPath(new URL(`../../evals/${name}`, import.meta.url));

/** A draft that follows every rule for a case: cites each ask, uses only given numbers. */
function goodLetter(c: LetterCase): LetterBodyOutput {
  const cite = c.expect.mustCite ?? c.input.asks.map((a) => a.id);
  return {
    paragraphs: [
      ...cite.map((id) => ({
        text: c.expect.needsPlaceholder
          ? `Untuk butir ${id}: [informasi yang diminta].`
          : `Untuk butir ${id} kami sampaikan sebagaimana terlampir.`,
        sources: [id],
      })),
      { text: 'Atas perhatian Bapak/Ibu, kami ucapkan terima kasih.', sources: [] },
    ],
    attachments: c.expect.attachments,
    openQuestions: c.expect.needsPlaceholder ? ['Informasi apa yang diminta?'] : [],
  };
}

function goodItems(c: ItemsCase): RequiredItemsOutput {
  return { items: c.expected.map((e) => ({ label: e.keywords[0]!, quote: null })) };
}

function fakeClient<O>(answer: (req: ModelRequest) => O): {
  client: ModelClient;
  sent: ModelRequest[];
} {
  const sent: ModelRequest[] = [];
  return {
    sent,
    client: {
      async complete(req) {
        sent.push(req);
        return {
          model: req.model,
          text: JSON.stringify(answer(req)),
          stop: 'end',
          inputTokens: 100,
          outputTokens: 20,
        };
      },
    },
  };
}

describe('drafter labeled sets', () => {
  it('load and are marked synthetic', async () => {
    const letters = await loadLetterSet(dir('letter-body'));
    const items = await loadItemsSet(dir('required-items'));
    expect(letters.length).toBeGreaterThanOrEqual(3);
    expect(items.length).toBeGreaterThanOrEqual(3);
    expect([...letters, ...items].every((c) => c.synthetic)).toBe(true);
    expect(letters.some((c) => c.input.purpose === 'cover_note')).toBe(true);
    expect(letters.some((c) => c.expect.needsPlaceholder)).toBe(true);
  });
});

describe('numbersIn', () => {
  it('finds figures but skips list markers and placeholders', () => {
    expect(numbersIn('1. Data per 30 November 2026 [nomor 123]\n2. Rp 1.500.000,')).toEqual([
      '30',
      '2026',
      '1.500.000',
    ]);
  });
});

describe('scoreLetter', () => {
  it('passes a draft that follows every rule', async () => {
    for (const c of await loadLetterSet(dir('letter-body'))) {
      expect(scoreLetter(c, goodLetter(c)).pass, c.id).toBe(true);
    }
  });

  it('flags invented numbers, unknown sources, missed asks and forbidden wording', async () => {
    const [c] = (await loadLetterSet(dir('letter-body'))).filter(
      (x) => x.id === 'response-data-request',
    );
    const s = scoreLetter(c!, {
      paragraphs: [
        { text: 'Dengan hormat, data dikirim pada 16 Oktober 2026.', sources: ['A1', 'X9'] },
        { text: 'Kami mengakui ada 1.250 transaksi terlambat.', sources: [] },
      ],
      attachments: ['E1', 'E5'],
      openQuestions: [],
    });
    expect(s.pass).toBe(false);
    expect(s.unsupportedNumbers).toEqual(['1.250']);
    expect(s).toMatchObject({
      citations: 2,
      citationsValid: 1,
      mustCite: 2,
      mustCiteCovered: 1,
      uncitedFactParagraphs: 1,
      forbiddenHits: ['mengakui'],
      frameRepeated: ['dengan hormat'],
    });
    expect(s.attachments).toMatchObject({ truePositive: 1, falsePositive: 1, falseNegative: 0 });
  });

  it('accepts a date written out when the input has it in ISO form', async () => {
    const [c] = (await loadLetterSet(dir('letter-body'))).filter((x) => x.id === 'cover-note-en');
    const s = scoreLetter(c!, {
      ...goodLetter(c!),
      paragraphs: [
        { text: 'We enclose the report due on 15 January 2027.', sources: ['I1', 'I2'] },
      ],
    });
    expect(s.unsupportedNumbers).toEqual([]);
  });

  it('requires a placeholder and an open question when the sources leave a gap', async () => {
    const [c] = (await loadLetterSet(dir('letter-body'))).filter(
      (x) => x.id === 'response-missing-facts',
    );
    const s = scoreLetter(c!, {
      paragraphs: [{ text: 'Jumlah nasabah aktif adalah 4.812 orang.', sources: ['A1', 'A2'] }],
      attachments: [],
      openQuestions: [],
    });
    expect(s.placeholderRight).toBe(false);
    expect(s.unsupportedNumbers).toEqual(['4.812']);
  });
});

describe('scoreItems', () => {
  it('passes the labeled items and flags misses, extras, bad quotes and forbidden items', async () => {
    const cases = await loadItemsSet(dir('required-items'));
    for (const c of cases) expect(scoreItems(c, goodItems(c)).pass, c.id).toBe(true);
    const c = cases.find((x) => x.id === 'monthly-report')!;
    const s = scoreItems(c, {
      items: [
        { label: 'Laporan bulanan', quote: 'wajib menyampaikan laporan bulanan' },
        { label: 'Laporan audit tahunan', quote: 'laporan audit wajib' },
      ],
    });
    expect(s.pass).toBe(false);
    expect(s.missed).toEqual(['neraca percobaan', 'surat pernyataan']);
    expect(s).toMatchObject({ extra: 1, quotes: 2, quotesFound: 1, forbiddenHits: ['audit'] });
  });
});

describe('running the drafter evals', () => {
  it('sends the real prompts and reports without letter text', async () => {
    const letters = await loadLetterSet(dir('letter-body'));
    const { client, sent } = fakeClient((req) =>
      goodLetter(letters.find((c) => req.user.includes(c.input.subject))!),
    );
    const report = await runLetterEval(letters, client, 'test-model', {
      now: new Date('2026-12-17T00:00:00Z'),
    });
    expect(sent).toHaveLength(letters.length);
    expect(sent[0]!.jsonSchema).toBeTruthy();
    expect(report.template.id).toBe('letter_body');
    expect(report.runs.every((r) => r.score?.pass)).toBe(true);
    const text = formatLetterReport(report);
    expect(text).toContain('synthetic sample only');
    expect(text).toContain('Asks answered (cited): 100.0%');
    for (const c of letters) {
      if (c.input.letter) expect(text).not.toContain(c.input.letter.text.slice(0, 40));
    }

    const items = await loadItemsSet(dir('required-items'));
    const fake = fakeClient((req) =>
      goodItems(items.find((c) => req.user.includes(`"${c.input.obligationTitle}"`))!),
    );
    const itemsReport = await runItemsEval(items, fake.client, 'test-model');
    expect(itemsReport.template.id).toBe('required_items');
    expect(formatItemsReport(itemsReport)).toContain('precision 100.0%');
  });

  it('reports a failed call without a score', async () => {
    const letters = (await loadLetterSet(dir('letter-body'))).slice(0, 1);
    const client: ModelClient = {
      complete: () => Promise.reject(new ProviderError('rate_limited', 'slow down')),
    };
    const report = await runLetterEval(letters, client, 'test-model');
    expect(report.runs[0]).toMatchObject({
      status: 'error',
      errorCode: 'rate_limited',
      score: null,
    });
    expect(formatLetterReport(report)).toContain('rate_limited');
  });
});
