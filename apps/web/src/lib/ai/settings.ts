/**
 * Company AI settings (S7.1, ADR 0032, docs/modules/ai-gateway.md): the main
 * switch, one switch per feature, provider, model and monthly cap. Admin only.
 * Provider credentials are server environment variables and never appear here.
 */
import {
  AI_FEATURES,
  type AiFeature,
  type AiProvider,
  isAiFeature,
  isAiProvider,
  isAllowedModel,
  parseUsd,
} from '@rcms/core';
import {
  AiUnavailableError,
  connectionTest,
  getAiSettings,
  monthSpendMicroUsd,
  providerConfigured,
  runAi,
} from '@rcms/ai';
import { recordAudit } from '@rcms/audit';
import { type Db, schema, withTenant } from '@rcms/db';
import { desc, eq } from 'drizzle-orm';

const { aiCall, tenant } = schema;

interface Actor {
  tenantId: string;
  userId: string;
}

export class AiSettingsError extends Error {
  constructor(readonly problem: 'invalid' | 'incomplete' | 'model') {
    super(`AI settings rejected: ${problem}`);
    this.name = 'AiSettingsError';
  }
}

export async function getAiOverview(db: Db, tenantId: string) {
  const [settings, spent, recent] = await Promise.all([
    getAiSettings(db, tenantId),
    monthSpendMicroUsd(db, tenantId),
    withTenant(db, tenantId, (tx) =>
      tx
        .select({
          id: aiCall.id,
          createdAt: aiCall.createdAt,
          purpose: aiCall.purpose,
          model: aiCall.model,
          status: aiCall.status,
          errorCode: aiCall.errorCode,
          inputTokens: aiCall.inputTokens,
          outputTokens: aiCall.outputTokens,
          costMicroUsd: aiCall.costMicroUsd,
        })
        .from(aiCall)
        .orderBy(desc(aiCall.createdAt))
        .limit(20),
    ),
  ]);
  return {
    settings,
    spentMicroUsd: spent,
    recent,
    configured: {
      anthropic: providerConfigured('anthropic'),
      openai_compatible: providerConfigured('openai_compatible'),
    } satisfies Record<AiProvider, boolean>,
  };
}

export interface AiSettingsInput {
  enabled: boolean;
  provider: string;
  model: string;
  capUsd: string;
  features: string[];
}

/** Saves the AI settings. Turning AI on needs a provider, an allowed model and a cap. */
export async function setAiSettings(db: Db, actor: Actor, input: AiSettingsInput) {
  const provider = input.provider.trim() || null;
  const model = input.model.trim() || null;
  const capText = input.capUsd.trim();
  const cap = capText ? parseUsd(capText) : null;
  if (provider !== null && !isAiProvider(provider)) throw new AiSettingsError('invalid');
  if (capText && cap === null) throw new AiSettingsError('invalid');
  if (!input.features.every(isAiFeature)) throw new AiSettingsError('invalid');
  if (provider && model && !isAllowedModel(provider, model)) throw new AiSettingsError('model');
  if (input.enabled && (!provider || !model || cap === null)) {
    throw new AiSettingsError('incomplete');
  }
  // Keep the stored order stable whatever order the form sent.
  const features = AI_FEATURES.filter((f) => input.features.includes(f)) as AiFeature[];

  const next = {
    aiEnabled: input.enabled,
    aiProvider: provider as AiProvider | null,
    aiModel: model,
    aiMonthlyCapMicroUsd: cap,
    aiFeatures: features,
  };
  await withTenant(db, actor.tenantId, async (tx) => {
    const [before] = await tx
      .select({
        aiEnabled: tenant.aiEnabled,
        aiProvider: tenant.aiProvider,
        aiModel: tenant.aiModel,
        aiMonthlyCapMicroUsd: tenant.aiMonthlyCapMicroUsd,
        aiFeatures: tenant.aiFeatures,
      })
      .from(tenant)
      .where(eq(tenant.id, actor.tenantId));
    if (before && JSON.stringify(before) === JSON.stringify(next)) return;
    await tx.update(tenant).set(next).where(eq(tenant.id, actor.tenantId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'tenant.ai_settings_updated',
      entityType: 'tenant',
      entityId: actor.tenantId,
      before: before ?? null,
      after: next,
    });
  });
}

export type ConnectionTestResult = { ok: true; model: string } | { ok: false; reason: string };

/** Sends the fixed connection-test prompt (no company data) and reports the outcome. */
export async function testAiConnection(db: Db, actor: Actor): Promise<ConnectionTestResult> {
  try {
    const result = await runAi(db, actor.tenantId, connectionTest, undefined, {
      userId: actor.userId,
    });
    if (result.status === 'ok') return { ok: true, model: result.model };
    return { ok: false, reason: result.errorCode ?? result.status };
  } catch (error) {
    if (error instanceof AiUnavailableError) return { ok: false, reason: error.reason };
    throw error;
  }
}
