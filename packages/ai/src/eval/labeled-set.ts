import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FREQUENCIES } from '@rcms/core';
import { z } from 'zod';

/**
 * A labeled case for the obligation-extraction eval (S7.4): one document's
 * clauses, each labeled by a person with the obligations it creates for the
 * company. A clause with `expected: []` creates none.
 */
export const labeledCaseSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    /** True for made-up sample text; real labeled documents set it to false. */
    synthetic: z.boolean(),
    title: z.string().min(1),
    documentKind: z.string().min(1),
    company: z.object({ sectors: z.array(z.string()), regulators: z.array(z.string()) }),
    clauses: z
      .array(
        z.object({
          reference: z.string().min(1),
          heading: z.string().nullable().default(null),
          text: z.string().min(1),
          /** Why the label is what it is, for the next person who labels. */
          note: z.string().optional(),
          expected: z.array(
            z.object({
              /** How often, as the person labeled it; null for one-off or event-triggered duties. */
              frequency: z.enum(FREQUENCIES).nullable(),
              /** Words that must appear in the clause and should appear in the model's quote. */
              keyPhrase: z.string().min(3),
              note: z.string().optional(),
            }),
          ),
        }),
      )
      .min(1),
  })
  .superRefine((value, ctx) => {
    value.clauses.forEach((clause, i) => {
      clause.expected.forEach((e, j) => {
        const text = clause.text.replace(/\s+/g, ' ').toLowerCase();
        if (!text.includes(e.keyPhrase.replace(/\s+/g, ' ').toLowerCase())) {
          ctx.addIssue({
            code: 'custom',
            path: ['clauses', i, 'expected', j, 'keyPhrase'],
            message: 'keyPhrase is not in the clause text',
          });
        }
      });
    });
  });
export type LabeledCase = z.infer<typeof labeledCaseSchema>;

/** Reads and validates every `*.json` case in a folder, sorted by file name. */
export async function loadLabeledSet(dir: string): Promise<LabeledCase[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  const cases: LabeledCase[] = [];
  for (const file of files) {
    const parsed = labeledCaseSchema.safeParse(JSON.parse(await readFile(join(dir, file), 'utf8')));
    if (!parsed.success) {
      throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
    }
    cases.push(parsed.data);
  }
  const ids = new Set<string>();
  for (const c of cases) {
    if (ids.has(c.id)) throw new Error(`Duplicate case id "${c.id}"`);
    ids.add(c.id);
  }
  return cases;
}
