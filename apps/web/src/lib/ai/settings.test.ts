/** Integration tests for company AI settings (see packages/db/src/test-db.ts for requirements). */
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiSettingsError, getAiOverview, setAiSettings, testAiConnection } from './settings';

const { appUser, auditEvent, membership, tenant } = schema;

describe.skipIf(!testDatabaseUrl)('AI settings', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    t: '01970000-0000-7000-8000-0000000a15e0',
    admin: '01970000-0000-7000-8000-0000000a15e1',
  };
  const admin = { tenantId: ids.t, userId: ids.admin };
  const base = { enabled: false, provider: '', model: '', capUsd: '', features: [] as string[] };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values({ id: ids.t, name: 'AI Co', slug: 'ai-co' });
      await tx
        .insert(appUser)
        .values({ id: ids.admin, email: 'ai-admin@example.test', fullName: 'AI Admin' });
      await tx.insert(membership).values({ tenantId: ids.t, userId: ids.admin, role: 'admin' });
    });
  });

  afterAll(async () => {
    await client?.end();
  });

  it('starts with AI off and nothing chosen', async () => {
    const { settings, spentMicroUsd, recent } = await getAiOverview(db, ids.t);
    expect(settings).toEqual({
      enabled: false,
      provider: null,
      model: null,
      features: [],
      monthlyCapMicroUsd: null,
    });
    expect(spentMicroUsd).toBe(0);
    expect(recent).toEqual([]);
  });

  it('will not turn AI on without provider, model and cap', async () => {
    await expect(
      setAiSettings(db, admin, { ...base, enabled: true, provider: 'anthropic' }),
    ).rejects.toMatchObject({ problem: 'incomplete' });
  });

  it('rejects unknown models, providers, features and amounts', async () => {
    for (const bad of [
      { provider: 'anthropic', model: 'gpt-x' },
      { provider: 'other' },
      { features: ['send_letters'] },
      { capUsd: '-5' },
    ]) {
      await expect(setAiSettings(db, admin, { ...base, ...bad })).rejects.toBeInstanceOf(
        AiSettingsError,
      );
    }
  });

  it('saves the switches, model and cap, and audits the change', async () => {
    await setAiSettings(db, admin, {
      enabled: true,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      capUsd: '50',
      features: ['letter_summary', 'clause_splitting'],
    });
    const { settings } = await getAiOverview(db, ids.t);
    expect(settings).toEqual({
      enabled: true,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      features: ['clause_splitting', 'letter_summary'],
      monthlyCapMicroUsd: 50_000_000,
    });
    const events = await withTenant(db, ids.t, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.action, 'tenant.ai_settings_updated')),
    );
    expect(events).toHaveLength(1);
    expect(events[0]!.after).toMatchObject({ aiEnabled: true, aiModel: 'claude-opus-5-5' });

    // Saving the same values again writes nothing new.
    await setAiSettings(db, admin, {
      enabled: true,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      capUsd: '50.00',
      features: ['clause_splitting', 'letter_summary'],
    });
    const again = await withTenant(db, ids.t, (tx) =>
      tx.select().from(auditEvent).where(eq(auditEvent.action, 'tenant.ai_settings_updated')),
    );
    expect(again).toHaveLength(1);
  });

  it('reports a missing server key instead of calling out', async () => {
    const saved = process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    try {
      expect(await testAiConnection(db, admin)).toEqual({ ok: false, reason: 'not_configured' });
    } finally {
      if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
    }
  });

  it('turning AI off keeps the choices for next time', async () => {
    await setAiSettings(db, admin, {
      enabled: false,
      provider: 'anthropic',
      model: 'claude-opus-5-5',
      capUsd: '50',
      features: ['letter_summary'],
    });
    const { settings } = await getAiOverview(db, ids.t);
    expect(settings.enabled).toBe(false);
    expect(settings.model).toBe('claude-opus-5-5');
    expect(await testAiConnection(db, admin)).toEqual({ ok: false, reason: 'ai_off' });
  });
});
