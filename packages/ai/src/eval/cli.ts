/**
 * `pnpm --filter @rcms/ai eval` — scores obligation extraction against the
 * labeled set in packages/ai/evals (S7.4). Calls a real model and costs
 * money, so it runs by hand, never in CI. Options:
 *   --provider anthropic|openai_compatible   (default anthropic)
 *   --model <id>                             (default claude-opus-5-5)
 *   --set <folder>                           (default evals/obligation-extraction)
 *   --case <id>                              (run one case; repeatable)
 *   --out <file.json>                        (also write the full report)
 *   --min-recall 0.8 --min-precision 0.8     (exit 1 below these, clause level)
 * Credentials come from the same environment variables as the app.
 */
import { writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createModelClient, ProviderNotConfiguredError } from '../providers';
import { loadLabeledSet } from './labeled-set';
import { formatReport, runObligationEval } from './run';

const here = dirname(fileURLToPath(import.meta.url));

async function main() {
  const { values } = parseArgs({
    options: {
      provider: { type: 'string', default: 'anthropic' },
      model: { type: 'string', default: 'claude-opus-5-5' },
      set: { type: 'string', default: join(here, '../../evals/obligation-extraction') },
      case: { type: 'string', multiple: true },
      out: { type: 'string' },
      'min-recall': { type: 'string' },
      'min-precision': { type: 'string' },
    },
  });
  const provider = values.provider;
  if (provider !== 'anthropic' && provider !== 'openai_compatible') {
    throw new Error('--provider must be anthropic or openai_compatible');
  }
  let cases = await loadLabeledSet(resolve(values.set));
  if (values.case?.length) {
    const wanted = new Set(values.case);
    cases = cases.filter((c) => wanted.has(c.id));
    if (cases.length !== wanted.size) throw new Error('Some --case ids are not in the set');
  }
  const client = createModelClient(provider);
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
