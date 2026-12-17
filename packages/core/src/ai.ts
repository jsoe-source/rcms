/**
 * Deterministic rules for AI use (S7.1, ADR 0032): which providers and models a
 * company can pick, what a call costs, whether the monthly cap allows another
 * call, and how a suggestion may be decided. No model is ever asked any of this
 * (CLAUDE.md rule 2).
 */

export const AI_PROVIDERS = ['anthropic', 'openai_compatible'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value);
}

/**
 * AI features, each with its own switch in Settings → AI. The reader features
 * come with S7, the drafter features with S8. A feature runs only when AI is
 * on for the company and that feature is switched on too.
 */
export const AI_FEATURES = [
  'clause_splitting',
  'obligation_extraction',
  'letter_summary',
  'letter_drafting',
  'submission_pack',
] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

export function isAiFeature(value: unknown): value is AiFeature {
  return typeof value === 'string' && (AI_FEATURES as readonly string[]).includes(value);
}

/** Which group a feature belongs to on the settings page. */
export const AI_FEATURE_GROUP: Readonly<Record<AiFeature, 'reader' | 'drafter'>> = {
  clause_splitting: 'reader',
  obligation_extraction: 'reader',
  letter_summary: 'reader',
  letter_drafting: 'drafter',
  submission_pack: 'drafter',
};

export interface AiSwitches {
  enabled: boolean;
  features: readonly AiFeature[];
}

/** Whether a feature may run (and its buttons show) for a company. */
export function aiFeatureOn(settings: AiSwitches, feature: AiFeature): boolean {
  return settings.enabled && settings.features.includes(feature);
}

export const AI_CALL_STATUSES = ['ok', 'refused', 'invalid_output', 'error', 'over_cap'] as const;
export type AiCallStatus = (typeof AI_CALL_STATUSES)[number];

export const AI_SUGGESTION_KINDS = [
  'clause_boundary',
  'obligation',
  'letter_summary',
  'letter_body',
  'required_items',
] as const;
export type AiSuggestionKind = (typeof AI_SUGGESTION_KINDS)[number];

export const AI_SUGGESTION_STATUSES = ['pending', 'accepted', 'rejected'] as const;
export type AiSuggestionStatus = (typeof AI_SUGGESTION_STATUSES)[number];

/** Price in millionths of a US dollar per million tokens (= US dollars per token). */
export interface ModelPrice {
  input: number;
  output: number;
}

/**
 * Anthropic list prices (US$ per million tokens, Claude API, as of
 * December 2026). Update when Anthropic changes them; the cap relies on them.
 * The older models are here because a refusal fallback can answer with them.
 */
export const ANTHROPIC_PRICES: Readonly<Record<string, ModelPrice>> = {
  'claude-opus-5-5': { input: 4_000_000, output: 20_000_000 },
  'claude-sonnet-5-5': { input: 2_000_000, output: 10_000_000 },
  'claude-haiku-5-5': { input: 100_000, output: 500_000 },
  'claude-opus-5': { input: 5_000_000, output: 25_000_000 },
  'claude-opus-4-8': { input: 5_000_000, output: 25_000_000 },
  'claude-sonnet-5': { input: 2_000_000, output: 10_000_000 },
};

/** Models an admin can pick for the Anthropic API, most capable first. */
export const ANTHROPIC_MODELS = [
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5',
] as const;

/** Used for a model missing from the price list, so the cap still errs on the safe side. */
const HIGHEST_PRICE: ModelPrice = Object.values(ANTHROPIC_PRICES).reduce((a, b) => ({
  input: Math.max(a.input, b.input),
  output: Math.max(a.output, b.output),
}));

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

/**
 * Cost of one call in millionths of a US dollar, rounded up. A self-hosted
 * model (openai_compatible) costs nothing per call.
 */
export function aiCallCostMicroUsd(provider: AiProvider, model: string, usage: TokenUsage): number {
  if (provider === 'openai_compatible') return 0;
  const price = ANTHROPIC_PRICES[model] ?? HIGHEST_PRICE;
  const cost = usage.inputTokens * price.input + usage.outputTokens * price.output;
  return Math.ceil(cost / 1_000_000);
}

/** Whether a model can be chosen for a provider. Self-hosted model names are free text. */
export function isAllowedModel(provider: AiProvider, model: string): boolean {
  if (provider === 'anthropic') return (ANTHROPIC_MODELS as readonly string[]).includes(model);
  return /^[A-Za-z0-9._:/-]{1,100}$/.test(model);
}

/** True while this month's spend is below the cap. A cap of 0 stops every paid call. */
export function underSpendCap(spentMicroUsd: number, capMicroUsd: number): boolean {
  return spentMicroUsd < capMicroUsd;
}

const JAKARTA_OFFSET_MS = 7 * 60 * 60 * 1000; // UTC+7, no daylight saving

/**
 * The instant the current calendar month began in Asia/Jakarta, and the
 * instant the next one begins. Spending caps reset on the first of the month.
 */
export function jakartaMonthWindow(now: Date): { start: Date; end: Date } {
  const local = new Date(now.getTime() + JAKARTA_OFFSET_MS);
  const y = local.getUTCFullYear();
  const m = local.getUTCMonth();
  return {
    start: new Date(Date.UTC(y, m, 1) - JAKARTA_OFFSET_MS),
    end: new Date(Date.UTC(y, m + 1, 1) - JAKARTA_OFFSET_MS),
  };
}

/** Parses a US dollar amount typed by an admin ("25", "25.5", "1,000.00") into micro-dollars. */
export function parseUsd(text: string): number | null {
  const clean = text.trim().replace(/,/g, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, cents = ''] = clean.split('.');
  return Number(whole) * 1_000_000 + Number(cents.padEnd(2, '0')) * 10_000;
}

/** Formats micro-dollars as "US$ 1,234.56" (rounded up to the cent, so spend is never understated). */
export function formatUsd(microUsd: number): string {
  const cents = Math.ceil(microUsd / 10_000);
  const dollars = Math.floor(cents / 100).toLocaleString('en-US');
  return `US$ ${dollars}.${String(cents % 100).padStart(2, '0')}`;
}

export type SuggestionDecision = 'accept' | 'reject';

/**
 * Only a pending suggestion can be decided, once. Accepting or rejecting is a
 * person's action; there is no automatic path (CLAUDE.md rule 1).
 */
export function canDecideSuggestion(status: AiSuggestionStatus): boolean {
  return status === 'pending';
}

export function decidedStatus(decision: SuggestionDecision): AiSuggestionStatus {
  return decision === 'accept' ? 'accepted' : 'rejected';
}
