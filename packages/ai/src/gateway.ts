/**
 * The AI gateway (S7.1, ADR 0032). Every model call in RCMS goes through
 * runAi(), which:
 *
 * 1. checks that AI and the purpose's feature are switched on for the company;
 * 2. checks this month's spend against the company's cap (deterministic);
 * 3. masks personal data and wraps documents as untrusted data;
 * 4. calls the chosen provider;
 * 5. validates the answer with the purpose's Zod schema;
 * 6. logs the call in ai_call (purpose, model, tokens, cost; never the text).
 *
 * It returns a draft. Nothing here creates or changes a business record:
 * callers store the result as an ai_suggestion for a person to accept or
 * reject (CLAUDE.md rule 1).
 */
import {
  aiCallCostMicroUsd,
  aiFeatureOn,
  type AiCallStatus,
  type AiFeature,
  type AiProvider,
  jakartaMonthWindow,
  underSpendCap,
} from '@rcms/core';
import { type Db, schema, withTenant } from '@rcms/db';
import { and, eq, gte, lt, sum } from 'drizzle-orm';
import { z } from 'zod';
import { mask, unmaskDeep } from './mask';
import { renderUserMessage, type PromptTemplate } from './prompts';
import { createModelClient, type ModelClient, ProviderError } from './providers';

const { aiCall, tenant } = schema;

export interface AiSettings {
  enabled: boolean;
  provider: AiProvider | null;
  model: string | null;
  features: AiFeature[];
  monthlyCapMicroUsd: number | null;
}

export async function getAiSettings(db: Db, tenantId: string): Promise<AiSettings> {
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select({
        enabled: tenant.aiEnabled,
        provider: tenant.aiProvider,
        model: tenant.aiModel,
        features: tenant.aiFeatures,
        monthlyCapMicroUsd: tenant.aiMonthlyCapMicroUsd,
      })
      .from(tenant)
      .where(eq(tenant.id, tenantId));
    return (
      row ?? { enabled: false, provider: null, model: null, features: [], monthlyCapMicroUsd: null }
    );
  });
}

/** Whether a feature's buttons should show for a company. */
export async function isAiFeatureOn(db: Db, tenantId: string, feature: AiFeature) {
  const s = await getAiSettings(db, tenantId);
  return aiFeatureOn(s, feature);
}

/** AI spend in the current Jakarta calendar month, in micro-dollars. */
export async function monthSpendMicroUsd(db: Db, tenantId: string, now = new Date()) {
  const { start, end } = jakartaMonthWindow(now);
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select({ total: sum(aiCall.costMicroUsd) })
      .from(aiCall)
      .where(
        and(eq(aiCall.tenantId, tenantId), gte(aiCall.createdAt, start), lt(aiCall.createdAt, end)),
      );
    return Number(row?.total ?? 0);
  });
}

/** Why runAi() would not call a model at all. */
export type AiUnavailableReason = 'ai_off' | 'feature_off' | 'not_configured';

export class AiUnavailableError extends Error {
  constructor(readonly reason: AiUnavailableReason) {
    super(`AI is not available: ${reason}`);
    this.name = 'AiUnavailableError';
  }
}

export type AiResult<Output> =
  | { status: 'ok'; callId: string; model: string; data: Output }
  | { status: Exclude<AiCallStatus, 'ok'>; callId: string; errorCode?: string };

export interface RunAiOptions {
  /** Who asked; null for scheduled jobs. */
  userId: string | null;
  /** Personal names known to appear in the input, to be masked. */
  names?: readonly string[];
  /** For tests: a fake model client instead of the configured provider. */
  client?: ModelClient;
  now?: () => Date;
}

export async function runAi<Input, Output>(
  db: Db,
  tenantId: string,
  template: PromptTemplate<Input, Output>,
  input: Input,
  options: RunAiOptions,
): Promise<AiResult<Output>> {
  const now = options.now ?? (() => new Date());
  const settings = await getAiSettings(db, tenantId);
  if (!settings.enabled || !settings.provider || !settings.model) {
    throw new AiUnavailableError('ai_off');
  }
  if (template.feature && !aiFeatureOn(settings, template.feature)) {
    throw new AiUnavailableError('feature_off');
  }
  const { provider, model } = settings;

  const log = (entry: {
    status: AiCallStatus;
    model?: string;
    errorCode?: string;
    inputTokens?: number;
    outputTokens?: number;
    maskedItems?: number;
    durationMs?: number;
  }) =>
    withTenant(db, tenantId, async (tx) => {
      const inputTokens = entry.inputTokens ?? 0;
      const outputTokens = entry.outputTokens ?? 0;
      const answeredBy = entry.model ?? model;
      const [row] = await tx
        .insert(aiCall)
        .values({
          tenantId,
          purpose: template.id,
          promptVersion: template.version,
          provider,
          model: answeredBy,
          status: entry.status,
          errorCode: entry.errorCode ?? null,
          inputTokens,
          outputTokens,
          costMicroUsd: aiCallCostMicroUsd(provider, answeredBy, { inputTokens, outputTokens }),
          maskedItems: entry.maskedItems ?? 0,
          durationMs: entry.durationMs ?? 0,
          createdBy: options.userId,
          createdAt: now(),
        })
        .returning({ id: aiCall.id });
      return row!.id;
    });

  const spent = await monthSpendMicroUsd(db, tenantId, now());
  if (!underSpendCap(spent, settings.monthlyCapMicroUsd ?? 0)) {
    return { status: 'over_cap', callId: await log({ status: 'over_cap' }) };
  }

  let client: ModelClient;
  try {
    client = options.client ?? createModelClient(provider);
  } catch {
    throw new AiUnavailableError('not_configured');
  }

  const built = template.build(input);
  const masked = mask(renderUserMessage(built), { names: options.names });
  const started = Date.now();
  let response;
  try {
    response = await client.complete({
      model,
      system: template.system,
      user: masked.text,
      jsonSchema: z.toJSONSchema(template.schema, { target: 'draft-2020-12' }) as Record<
        string,
        unknown
      >,
      maxTokens: template.maxTokens,
      effort: template.effort,
    });
  } catch (error) {
    const code = error instanceof ProviderError ? error.code : 'unknown';
    return {
      status: 'error',
      errorCode: code,
      callId: await log({
        status: 'error',
        errorCode: code,
        maskedItems: masked.count,
        durationMs: Date.now() - started,
      }),
    };
  }

  const usage = {
    model: response.model,
    inputTokens: response.inputTokens,
    outputTokens: response.outputTokens,
    maskedItems: masked.count,
    durationMs: Date.now() - started,
  };
  if (response.stop === 'refusal') {
    return { status: 'refused', callId: await log({ status: 'refused', ...usage }) };
  }

  const parsed = template.schema.safeParse(parseJson(response.text));
  if (!parsed.success) {
    const errorCode = response.stop === 'max_tokens' ? 'truncated' : 'schema';
    return {
      status: 'invalid_output',
      errorCode,
      callId: await log({ status: 'invalid_output', errorCode, ...usage }),
    };
  }
  return {
    status: 'ok',
    model: response.model,
    data: unmaskDeep(parsed.data, masked.replacements),
    callId: await log({ status: 'ok', ...usage }),
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
