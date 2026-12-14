/** Integration tests for the AI gateway (see packages/db/src/test-db.ts for requirements). */
import {
  AI_CALL_STATUSES,
  AI_FEATURES,
  AI_PROVIDERS,
  AI_SUGGESTION_KINDS,
  AI_SUGGESTION_STATUSES,
} from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, expectDbError, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AiUnavailableError, monthSpendMicroUsd, runAi } from './gateway';
import type { PromptTemplate } from './prompts';
import type { ModelClient, ModelRequest, ModelResponse } from './providers';
import { ProviderError } from './providers';

const { aiCall, aiSuggestion, appUser, tenant } = schema;

describe('AI enums', () => {
  it('match @rcms/core', () => {
    expect(schema.aiProviderEnum.enumValues).toEqual([...AI_PROVIDERS]);
    expect(schema.aiFeatureEnum.enumValues).toEqual([...AI_FEATURES]);
    expect(schema.aiCallStatusEnum.enumValues).toEqual([...AI_CALL_STATUSES]);
    expect(schema.aiSuggestionKindEnum.enumValues).toEqual([...AI_SUGGESTION_KINDS]);
    expect(schema.aiSuggestionStatusEnum.enumValues).toEqual([...AI_SUGGESTION_STATUSES]);
  });
});

/** A fake model that records what it was sent and answers as told. */
function fakeClient(answer: Partial<ModelResponse> | Error) {
  const sent: ModelRequest[] = [];
  const client: ModelClient = {
    async complete(req) {
      sent.push(req);
      if (answer instanceof Error) throw answer;
      return {
        model: req.model,
        text: '{"summary":"ok"}',
        stop: 'end',
        inputTokens: 1000,
        outputTokens: 500,
        ...answer,
      };
    },
  };
  return { client, sent };
}

const summarize: PromptTemplate<{ text: string }, { summary: string }> = {
  id: 'test_summary',
  version: 3,
  feature: 'letter_summary',
  system: 'Summarize.',
  schema: z.object({ summary: z.string() }),
  maxTokens: 500,
  build: ({ text }) => ({
    task: 'Summarize the letter.',
    documents: [{ id: 'letter', title: 'Letter', text }],
  }),
};

describe.skipIf(!testDatabaseUrl)('runAi', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-0000000a1a0a',
    tB: '01970000-0000-7000-8000-0000000a1a0b',
    user: '01970000-0000-7000-8000-0000000a1aa1',
  };
  const opts = { userId: ids.user };

  const configure = (values: Partial<typeof tenant.$inferInsert>) =>
    withSystem(db, (tx) => tx.update(tenant).set(values).where(eq(tenant.id, ids.tA)));
  const calls = (tenantId = ids.tA) =>
    withTenant(db, tenantId, (tx) => tx.select().from(aiCall).orderBy(aiCall.createdAt));

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'AI A', slug: 'ai-a' },
        { id: ids.tB, name: 'AI B', slug: 'ai-b' },
      ]);
      await tx
        .insert(appUser)
        .values({ id: ids.user, email: 'ai-user@example.test', fullName: 'AI User' });
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  beforeEach(async () => {
    await withSystem(db, (tx) => tx.delete(aiSuggestion));
    await withSystem(db, (tx) => tx.delete(aiCall));
    await configure({
      aiEnabled: true,
      aiProvider: 'anthropic',
      aiModel: 'claude-opus-5-5',
      aiFeatures: ['letter_summary'],
      aiMonthlyCapMicroUsd: 10_000_000,
    });
  });

  it('needs AI switched on with a provider, model and cap', async () => {
    await configure({ aiEnabled: false });
    const { client: fake, sent } = fakeClient({});
    await expect(
      runAi(db, ids.tA, summarize, { text: 'x' }, { ...opts, client: fake }),
    ).rejects.toThrow(AiUnavailableError);
    expect(sent).toHaveLength(0);
    expect(await calls()).toHaveLength(0);
  });

  it('needs the purpose’s own feature switched on', async () => {
    await configure({ aiFeatures: ['obligation_extraction'] });
    const { client: fake, sent } = fakeClient({});
    await expect(
      runAi(db, ids.tA, summarize, { text: 'x' }, { ...opts, client: fake }),
    ).rejects.toMatchObject({ reason: 'feature_off' });
    expect(sent).toHaveLength(0);
  });

  it('refuses to turn AI on without provider, model and cap', async () => {
    await expectDbError(
      withSystem(db, (tx) =>
        tx.update(tenant).set({ aiEnabled: true, aiModel: null }).where(eq(tenant.id, ids.tA)),
      ),
      /tenant_ai_settings/,
    );
  });

  it('masks personal data, wraps the document and logs the call without text', async () => {
    const { client: fake, sent } = fakeClient({
      text: '{"summary":"[NAME_1] must reply to [EMAIL_1]"}',
    });
    const result = await runAi(
      db,
      ids.tA,
      summarize,
      { text: 'Dear Siti Rahma, reply to siti@example.co.id. NIK 3174012345678901.' },
      { ...opts, client: fake, names: ['Siti Rahma'] },
    );
    expect(result).toMatchObject({
      status: 'ok',
      data: { summary: 'Siti Rahma must reply to siti@example.co.id' },
    });
    const userMessage = sent[0]!.user;
    expect(userMessage).toContain('<document id="letter" title="Letter">');
    expect(userMessage).not.toMatch(/Siti|siti@|3174012345678901/);
    expect(sent[0]!.jsonSchema).toMatchObject({ type: 'object' });

    const [row] = await calls();
    expect(row).toMatchObject({
      purpose: 'test_summary',
      promptVersion: 3,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      status: 'ok',
      inputTokens: 1000,
      outputTokens: 500,
      costMicroUsd: 14_000,
      maskedItems: 3,
      createdBy: ids.user,
    });
    // The log has no column that could hold the document or the answer.
    expect(Object.keys(row!)).not.toEqual(expect.arrayContaining(['text', 'prompt', 'output']));
  });

  it('throws away an answer that fails the schema', async () => {
    const { client: fake } = fakeClient({ text: '{"wrong":1}' });
    const result = await runAi(db, ids.tA, summarize, { text: 'x' }, { ...opts, client: fake });
    expect(result).toMatchObject({ status: 'invalid_output', errorCode: 'schema' });
    expect((await calls())[0]).toMatchObject({ status: 'invalid_output', costMicroUsd: 14_000 });
  });

  it('records refusals and provider errors', async () => {
    const refused = fakeClient({ stop: 'refusal', text: '' });
    expect(
      await runAi(db, ids.tA, summarize, { text: 'x' }, { ...opts, client: refused.client }),
    ).toMatchObject({ status: 'refused' });
    const failing = fakeClient(new ProviderError('rate_limited', 'slow down'));
    expect(
      await runAi(db, ids.tA, summarize, { text: 'x' }, { ...opts, client: failing.client }),
    ).toMatchObject({ status: 'error', errorCode: 'rate_limited' });
    expect((await calls()).map((c) => c.status)).toEqual(['refused', 'error']);
  });

  it('stops calling the model once the monthly cap is reached', async () => {
    await configure({ aiMonthlyCapMicroUsd: 20_000 });
    const { client: fake, sent } = fakeClient({});
    const now = () => new Date('2026-12-14T08:00:00Z');
    for (let i = 0; i < 3; i++) {
      await runAi(db, ids.tA, summarize, { text: 'x' }, { ...opts, client: fake, now });
    }
    // 14,000 spent after the first call, 28,000 after the second; the third is blocked.
    expect(sent).toHaveLength(2);
    expect((await calls()).map((c) => c.status)).toEqual(['ok', 'ok', 'over_cap']);
    expect(await monthSpendMicroUsd(db, ids.tA, now())).toBe(28_000);
    // A new Jakarta month starts with nothing spent.
    expect(await monthSpendMicroUsd(db, ids.tA, new Date('2026-12-31T17:00:00Z'))).toBe(0);
  });

  it('keeps call logs and suggestions inside their company', async () => {
    const { client: fake } = fakeClient({});
    const result = await runAi(db, ids.tA, summarize, { text: 'x' }, { ...opts, client: fake });
    expect(await calls(ids.tB)).toHaveLength(0);

    await withSystem(db, async (tx) => {
      await tx.update(tenant).set({ name: 'AI A' }).where(eq(tenant.id, ids.tA));
    });
    // A suggestion needs a subject and may only point at its own company's call.
    await expectDbError(
      withTenant(db, ids.tA, (tx) =>
        tx.insert(aiSuggestion).values({
          tenantId: ids.tA,
          kind: 'letter_summary',
          aiCallId: result.callId,
          payload: {},
        }),
      ),
      /ai_suggestion_has_subject/,
    );
    await expectDbError(
      withTenant(db, ids.tB, (tx) =>
        tx.insert(aiCall).values({
          tenantId: ids.tA,
          purpose: 'x',
          promptVersion: 1,
          provider: 'anthropic',
          model: 'm',
          status: 'ok',
        }),
      ),
      /row-level security/,
    );
  });
});
