/**
 * `pnpm --filter @rcms/ai eval` — scores an AI prompt against a labeled set
 * in packages/ai/evals: obligation extraction (S7.4), letter bodies and
 * required items (S8.4). Calls a real model and costs money, so it runs by
 * hand, never in CI. Options:
 *   --eval obligations|letter-body|required-items   (default obligations)
 *   --provider anthropic|openai_compatible   (default anthropic)
 *   --model <id>                             (default claude-opus-5-5)
 *   --set <folder>                           (default: the folder for --eval)
 *   --case <id>                              (run one case; repeatable)
 *   --out <file.json>                        (also write the full report)
 *   --min-recall 0.8 --min-precision 0.8     (obligations: exit 1 below these, clause level)
 *   --min-pass 0.8                           (letter-body, required-items: exit 1 if fewer cases pass every rule)
 * Credentials come from the same environment variables as the app.
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createModelClient, ProviderNotConfiguredError } from '../providers';
import {
  formatItemsReport,
  formatLetterReport,
  loadItemsSet,
  loadLetterSet,
  runItemsEval,
  runLetterEval,
} from './drafter';
import { loadLabeledSet } from './labeled-set';
import { formatReport, runObligationEval } from './run';

const here = dirname(fileURLToPath(import.meta.url));
const SETS = {
  obligations: 'obligation-extraction',
  'letter-body': 'letter-body',
  'required-items': 'required-items',
} as const;

function pick<C extends { id: string }>(cases: C[], ids: string[] | undefined): C[] {
  if (!ids?.length) return cases;
  const wanted = new Set(ids);
  const picked = cases.filter((c) => wanted.has(c.id));
  if (picked.length !== wanted.size) throw new Error('Some --case ids are not in the set');
  return picked;
}

async function main() {
  const { values } = parseArgs({
    options: {
      eval: { type: 'string', default: 'obligations' },
      provider: { type: 'string', default: 'anthropic' },
      model: { type: 'string', default: 'claude-opus-5-5' },
      set: { type: 'string' },
      case: { type: 'string', multiple: true },
      out: { type: 'string' },
      'min-recall': { type: 'string' },
      'min-precision': { type: 'string' },
      'min-pass': { type: 'string' },
    },
  });
  const kind = values.eval as keyof typeof SETS;
  if (!(kind in SETS)) throw new Error('--eval must be obligations, letter-body or required-items');
  const setDir = resolve(values.set ?? join(here, '../../evals', SETS[kind]));
  const provider = values.provider;
  if (provider !== 'anthropic' && provider !== 'openai_compatible') {
    throw new Error('--provider must be anthropic or openai_compatible');
  }
  const client = createModelClient(provider);
  if (kind !== 'obligations') {
    const minPass = values['min-pass'] ? Number(values['min-pass']) : null;
    const onCase = (r: { caseId: string; status: string }) =>
      console.log(`  ${r.caseId}: ${r.status}`);
    let text: string;
    let report: { runs: { score: { pass: boolean } | null }[] };
    if (kind === 'letter-body') {
      const cases = pick(await loadLetterSet(setDir), values.case);
      console.log(`Running ${cases.length} cases with ${provider} / ${values.model}…`);
      const r = await runLetterEval(cases, client, values.model, { onCase });
      text = formatLetterReport(r);
      report = r;
    } else {
      const cases = pick(await loadItemsSet(setDir), values.case);
      console.log(`Running ${cases.length} cases with ${provider} / ${values.model}…`);
      const r = await runItemsEval(cases, client, values.model, { onCase });
      text = formatItemsReport(r);
      report = r;
    }
    console.log('\n' + text);
    if (values.out) {
      await writeFile(resolve(values.out), JSON.stringify(report, null, 2) + '\n');
      console.log(`\nFull report written to ${values.out}`);
    }
    const passed = report.runs.filter((x) => x.score?.pass).length;
    if (minPass !== null && passed / Math.max(1, report.runs.length) < minPass) {
      console.error('\nBelow the minimum pass rate.');
      process.exitCode = 1;
    }
    return;
  }
  const cases = pick(await loadLabeledSet(setDir), values.case);
  console.log(`Running ${cases.length} cases with ${provider} / ${values.model}…`);
  const report = await runObligationEval(cases, client, values.model, {
    onCase: (r) => console.log(`  ${r.caseId}: ${r.status}`),
  });
  console.log('\n' + formatReport(report));
  if (values.out) {
    await writeFile(resolve(values.out), JSON.stringify(report, null, 2) + '\n');
    console.log(`\nFull report written to ${values.out}`);
  }
  const minRecall = values['min-recall'] ? Number(values['min-recall']) : null;
  const minPrecision = values['min-precision'] ? Number(values['min-precision']) : null;
  const { precision, recall } = report.summary.clauseLevel;
  if (
    (minRecall !== null && (recall ?? 0) < minRecall) ||
    (minPrecision !== null && (precision ?? 0) < minPrecision)
  ) {
    console.error('\nBelow the minimum score.');
    process.exitCode = 1;
  }
}

main().catch((error: unknown) => {
  if (error instanceof ProviderNotConfiguredError) {
    console.error(
      `${error.message}. Set ANTHROPIC_API_KEY (or AI_OPENAI_COMPAT_BASE_URL) in .env.local or the shell.`,
    );
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exitCode = 1;
});
