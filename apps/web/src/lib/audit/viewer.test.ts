/** Integration tests for the audit trail viewer (S6.1, ADR 0031). */
import { recordAudit } from '@rcms/audit';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  auditChainStatus,
  auditFilterOptions,
  entityHref,
  listAuditEvents,
  parseAuditFilters,
} from './viewer';

const { appUser, membership, tenant } = schema;

describe('entityHref', () => {
  it('links records that have a page', () => {
    expect(entityHref('obligation', 'x')).toBe('/obligations/x');
    expect(entityHref('regulatory_event', 'x')).toBe('/events/x');
    expect(entityHref('occurrence', 'x')).toBeNull();
  });
});

describe('parseAuditFilters', () => {
  it('drops values that are not valid', () => {
    expect(
      parseAuditFilters({ action: 'obligation.', type: 'DROP TABLE', actor: 'system' }),
    ).toEqual({ action: 'obligation.', actor: 'system' });
  });
});

describe.skipIf(!testDatabaseUrl)('audit trail viewer', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000f10a',
    tB: '01970000-0000-7000-8000-00000000f10b',
    admin: '01970000-0000-7000-8000-00000000f1a1',
    other: '01970000-0000-7000-8000-00000000f1a2',
    obl: '01970000-0000-7000-8000-00000000f1c1',
    doc: '01970000-0000-7000-8000-00000000f1c2',
  };
  const all = { offset: 0, size: 100 };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Audit A', slug: 'audit-a' },
        { id: ids.tB, name: 'Audit B', slug: 'audit-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'au-admin@example.test', fullName: 'Audit Admin' },
        { id: ids.other, email: 'au-other@example.test', fullName: 'Other Person' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        // A former member still shows by name in the history.
        { tenantId: ids.tA, userId: ids.other, role: 'pic', archivedAt: new Date() },
      ]);
    });
    const write = (actor: string | null, action: string, type: string, entity: string) =>
      withTenant(db, ids.tA, (tx) =>
        recordAudit(tx, {
          tenantId: ids.tA,
          actorUserId: actor,
          action,
          entityType: type,
          entityId: entity,
          after: { note: action },
        }),
      );
    await write(ids.admin, 'obligation.created', 'obligation', ids.obl);
    await write(ids.other, 'obligation.updated', 'obligation', ids.obl);
    await write(ids.admin, 'source_document.uploaded', 'source_document', ids.doc);
    await write(null, 'occurrence.generated', 'occurrence', ids.obl);
  });

  afterAll(async () => {
    await client.end();
  });

  it('lists newest first with names, and filters', async () => {
    const list = (q: Record<string, string>, page = all) =>
      listAuditEvents(db, ids.tA, parseAuditFilters(q), page);
    const everything = await list({});
    expect(everything.total).toBe(4);
    expect(everything.rows.map((r) => r.seq)).toEqual([4, 3, 2, 1]);
    expect(everything.rows[1]!.actorName).toBe('Audit Admin');
    expect((await list({ actor: ids.other })).rows.map((r) => r.action)).toEqual([
      'obligation.updated',
    ]);
    expect((await list({ actor: 'system' })).rows.map((r) => r.seq)).toEqual([4]);
    expect((await list({ type: 'obligation' })).total).toBe(2);
    expect((await list({ action: 'obligation.' })).total).toBe(2);
    expect((await list({ action: 'obligation.updated' })).total).toBe(1);
    expect((await list({ entity: ids.doc })).rows.map((r) => r.seq)).toEqual([3]);
    // Paged in SQL; the total stays the full count.
    const second = await list({}, { offset: 2, size: 2 });
    expect(second).toMatchObject({ total: 4 });
    expect(second.rows.map((r) => r.seq)).toEqual([2, 1]);
    // Dates are Jakarta days; today's events fall inside today.
    const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
    expect((await list({ from: today, to: today })).total).toBe(4);
    expect((await list({ to: '2020-01-01' })).total).toBe(0);
  });

  it('offers filter choices and keeps companies apart', async () => {
    const options = await auditFilterOptions(db, ids.tA);
    expect(options.actors.map((a) => a.name)).toEqual(['Audit Admin', 'Other Person']);
    expect(options.types).toEqual(['obligation', 'occurrence', 'source_document']);
    expect(await listAuditEvents(db, ids.tB, {}, all)).toEqual({ total: 0, rows: [] });
  });

  it('reports the chain status and where it breaks', async () => {
    expect(await auditChainStatus(db, ids.tA)).toMatchObject({ ok: true, checked: 4 });
    // Simulates someone with DDL rights editing history around the trigger.
    await client.unsafe(`
      alter table rcms.audit_event disable trigger audit_event_no_update_delete;
      update rcms.audit_event set after = '{"note":"changed"}'
        where tenant_id = '${ids.tA}' and seq = 2;
      alter table rcms.audit_event enable trigger audit_event_no_update_delete;
    `);
    expect(await auditChainStatus(db, ids.tA)).toMatchObject({
      ok: false,
      checked: 1,
      seq: 2,
      reason: 'hash_mismatch',
    });
    expect(await auditChainStatus(db, ids.tB)).toMatchObject({ ok: true, checked: 0 });
  });
});
