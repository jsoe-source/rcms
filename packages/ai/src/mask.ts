/**
 * Personal-data masking (CLAUDE.md rule 5, UU No. 27/2022). Everything sent to
 * a model goes through mask() first. Each distinct value gets a stable token,
 * such as [NIK_1], so the model can still tell two people apart; unmask()
 * restores the values in the model's answer, inside our own systems only.
 *
 * Patterns cover Indonesian identifiers: NIK (16 digits), NPWP (15 digits,
 * usually written 99.999.999.9-999.999, or the 16-digit form from 2024 that
 * equals the NIK), phone numbers, email addresses and bank account numbers.
 * Names cannot be found by pattern, so callers pass the names they know
 * (users, staff, regulator contacts) in `names`.
 */

export type MaskKind = 'EMAIL' | 'NPWP' | 'NIK' | 'PHONE' | 'ACCOUNT' | 'NAME';

export interface MaskOptions {
  /** Known personal names to replace, such as staff and contacts. */
  names?: readonly string[];
}

export interface Masked {
  text: string;
  /** Token → original value. Keep it server-side; never log or send it. */
  replacements: ReadonlyMap<string, string>;
  /** Number of places replaced (for the call log). */
  count: number;
}

/** Order matters: longer or more specific patterns run first. */
const PATTERNS: readonly [MaskKind, RegExp][] = [
  ['EMAIL', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g],
  // NPWP as usually written: 99.999.999.9-999.999
  ['NPWP', /\b\d{2}\.\d{3}\.\d{3}\.\d-\d{3}\.\d{3}\b/g],
  // NIK, and the 16-digit NPWP that equals it
  ['NIK', /(?<!\d|\d\.)\d{16}(?!\d|\.\d)/g],
  // Indonesian phone numbers: +62 / 62 / 0, then 8 to 13 more digits, spaces,
  // dots or dashes allowed between groups; landlines in brackets: (021) 2960 0000
  ['PHONE', /(?:\+62|\b62|\b0)[\s.-]?8\d{1,3}(?:[\s.-]?\d{2,4}){2,3}\b/g],
  ['PHONE', /(?:\+62[\s.-]?\(?0?\d{1,3}\)?|\(0\d{1,3}\))[\s.-]?\d{3,4}[\s.-]?\d{3,5}\b/g],
  // Bank accounts: 10 to 15 digits, or grouped like 123-456-7890
  ['ACCOUNT', /(?<!\d|\d\.)\d{10,15}(?!\d|\.\d)/g],
  ['ACCOUNT', /\b\d{3,4}[-\s]\d{3,4}[-\s]\d{3,6}\b/g],
];

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function mask(text: string, options: MaskOptions = {}): Masked {
  const replacements = new Map<string, string>();
  const tokenFor = new Map<string, string>();
  const counters = new Map<MaskKind, number>();
  let count = 0;

  const replace = (kind: MaskKind, value: string) => {
    count += 1;
    const key = `${kind}:${kind === 'NAME' || kind === 'EMAIL' ? value.toLowerCase() : value}`;
    const existing = tokenFor.get(key);
    if (existing) return existing;
    const n = (counters.get(kind) ?? 0) + 1;
    counters.set(kind, n);
    const token = `[${kind}_${n}]`;
    tokenFor.set(key, token);
    replacements.set(token, value);
    return token;
  };

  let out = text;
  for (const [kind, pattern] of PATTERNS) {
    out = out.replace(pattern, (value) => replace(kind, value));
  }

  const names = [
    ...new Set((options.names ?? []).map((n) => n.trim()).filter((n) => n.length >= 3)),
  ]
    // Longest first, so "Budi Santoso" is replaced before "Budi".
    .sort((a, b) => b.length - a.length);
  for (const name of names) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`, 'giu');
    out = out.replace(pattern, (value) => replace('NAME', value));
  }

  return { text: out, replacements, count };
}

const TOKEN = /\[(?:EMAIL|NPWP|NIK|PHONE|ACCOUNT|NAME)_\d+\]/g;

/** Puts the original values back into text the model returned. Unknown tokens stay as they are. */
export function unmask(text: string, replacements: ReadonlyMap<string, string>): string {
  return text.replace(TOKEN, (token) => replacements.get(token) ?? token);
}

/** unmask() applied to every string inside a parsed answer. */
export function unmaskDeep<T>(value: T, replacements: ReadonlyMap<string, string>): T {
  if (typeof value === 'string') return unmask(value, replacements) as T;
  if (Array.isArray(value)) return value.map((v) => unmaskDeep(v, replacements)) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, unmaskDeep(v, replacements)]),
    ) as T;
  }
  return value;
}
