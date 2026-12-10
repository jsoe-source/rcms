/** Integration tests for regulatory events (S5.1, ADR 0027). */
import { verifyAuditChain } from '@rcms/audit';
import { EVENT_KINDS, EVENT_STATUSES } from '@rcms/core';
import { schema, withSystem } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  archiveEvent,
  createEvent,
  EventError,
  getEvent,
  listEvents,
  parseEventFilters,
  setEventStatus,
  updateEvent,
} from './service';

const { appUser, auditEvent, issuer, legalEntity, membership, tenant } = schema;

describe('regulatory event enums', () => {
  it('match between @rcms/core and the database', () => {
    expect(schema.regulatoryEventKindEnum.enumValues).toEqual([...EVENT_KINDS]);
    expect(schema.regulatoryEventStatusEnum.enumValues).toEqual([...EVENT_STATUSES]);
  });
});

describe.skipIf(!testDatabaseUrl)('regulatory events', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000e80a',
    tB: '01970000-0000-7000-8000-00000000e80b',
    entA: '01970000-0000-7000-8000-00000000e8ea',
    entA2: '01970000-0000-7000-8000-00000000e8eb',
    admin: '01970000-0000-7000-8000-00000000e8a1',
    adminB: '01970000-0000-7000-8000-00000000e8b1',
    outsider: '01970000-0000-7000-8000-00000000e8c1',
    ojk: '01970000-0000-7000-8000-00000000e8d1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin };
  const adminB = { tenantId: ids.tB, userId: ids.adminB };
  let query: string;
  let reply: string;

  const problem = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      if (e instanceof EventError) return e.problem;
      throw e;
    }
    return 'ok';
  };
  const base = {
    kind: 'query',
    issuerId: ids.ojk,
    title: 'Request for data on complaints (placeholder)',
    referenceNo: 'S-000/PLACEHOLDER/2027',
    occurredOn: '2027-02-10',
  };

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Events A', slug: 'events-a' },
        { id: ids.tB, name: 'Events B', slug: 'events-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'ev-admin@example.test', fullName: 'Events Admin' },
        { id: ids.adminB, email: 'ev-b@example.test', fullName: 'Events B' },
        { id: ids.outsider, email: 'ev-out@example.test', fullName: 'Outsider' },
      ]);
      await tx
        .insert(legalEntity)
        .values({ id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' });
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tB, userId: ids.adminB, role: 'admin' },
      ]);
      await tx.insert(issuer).values({
        id: ids.ojk,
        tenantId: ids.tA,
        name: 'Regulator (placeholder)',
        shortName: 'REG',
        kind: 'regulator',
      });
    });
  });

  afterAll(async () => {
    await client.end();
  });

  it('logs events with a running number, filling the only legal entity', async () => {
    const q = await createEvent(db, admin, {
      ...base,
      internalPicUserId: ids.admin,
      regulatorContact: 'Supervisor name (placeholder)',
    });
    query = q.id;
    expect(q).toMatchObject({ number: 1, status: 'open', legalEntityId: ids.entA });
    const r = await createEvent(db, admin, {
      ...base,
      kind: 'letter_out',
      title: 'Reply with complaint data (placeholder)',
      referenceNo: '',
      occurredOn: '2027-02-20',
      parentId: query,
    });
    reply = r.id;
    expect(r.number).toBe(2);
    // The regulator contact stays out of the audit trail.
    const [audit] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(and(eq(auditEvent.entityType, 'regulatory_event'), eq(auditEvent.entityId, query))),
    );
    expect(audit!.after).toMatchObject({ regulatorContact: '(set)' });
    expect(JSON.stringify(audit!.after)).not.toContain('Supervisor name');
  });

  it('refuses bad references', async () => {
    expect(await problem(createEvent(db, admin, { ...base, issuerId: ids.tB }))).toBe('issuer');
    expect(
      await problem(createEvent(db, admin, { ...base, internalPicUserId: ids.outsider })),
    ).toBe('pic');
    expect(await problem(createEvent(db, admin, { ...base, kind: 'party' }))).toBe('invalid');
    // Another company cannot see the regulator, or link to an event.
    expect(await problem(createEvent(db, adminB, base))).toBe('issuer');
    // A second legal entity makes the choice required.
    await withSystem(db, (tx) =>
      tx
        .insert(legalEntity)
        .values({ id: ids.entA2, tenantId: ids.tA, name: 'Entity A2', sector: 'multifinance' }),
    );
    expect(await problem(createEvent(db, admin, base))).toBe('entity_required');
  });

  it('links follow-ups without loops', async () => {
    expect(
      await problem(
        updateEvent(db, admin, query, { ...base, legalEntityId: ids.entA, parentId: reply }),
      ),
    ).toBe('parent');
    expect(
      await problem(
        updateEvent(db, admin, query, { ...base, legalEntityId: ids.entA, parentId: query }),
      ),
    ).toBe('parent');
    const page = await getEvent(db, ids.tA, query);
    expect(page!.children.map((c) => c.number)).toEqual([2]);
    expect((await getEvent(db, ids.tA, reply))!.parent).toMatchObject({ number: 1 });
    expect(await getEvent(db, ids.tB, query)).toBeNull();
  });

  it('edits details and audits only what changed', async () => {
    await updateEvent(db, admin, query, {
      ...base,
      legalEntityId: ids.entA,
      title: 'Request for complaint data (placeholder)',
      internalPicUserId: ids.admin,
      regulatorContact: 'Supervisor name (placeholder)',
    });
    const [updated] = await withSystem(db, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(
          and(eq(auditEvent.entityId, query), eq(auditEvent.action, 'regulatory_event.updated')),
        ),
    );
    expect(Object.keys(updated!.after as object)).toEqual(['title']);
  });

  it('moves through statuses; closing needs a date on or after the event', async () => {
    await setEventStatus(db, admin, query, { status: 'waiting_regulator' });
    expect(await problem(setEventStatus(db, admin, query, { status: 'closed' }))).toBe('invalid');
    expect(
      await problem(setEventStatus(db, admin, query, { status: 'closed', closedOn: '2027-01-01' })),
    ).toBe('closed_on');
    await setEventStatus(db, admin, query, { status: 'closed', closedOn: '2027-02-25' });
    expect((await getEvent(db, ids.tA, query))!).toMatchObject({
      status: 'closed',
      closedOn: '2027-02-25',
    });
    await setEventStatus(db, admin, query, { status: 'open' });
    expect((await getEvent(db, ids.tA, query))!.closedOn).toBeNull();
    expect(await problem(setEventStatus(db, adminB, query, { status: 'open' }))).toBe('not_found');
  });

  it('lists with filters', async () => {
    const numbers = async (q: Record<string, string>) =>
      (await listEvents(db, ids.tA, parseEventFilters(q))).map((e) => e.number);
    expect(await numbers({})).toEqual([2, 1]);
    expect(await numbers({ kind: 'letter_out' })).toEqual([2]);
    expect(await numbers({ q: 'complaint' })).toEqual([2, 1]);
    expect(await numbers({ q: 'EVT-0001' })).toEqual([1]);
    expect(await numbers({ q: 'S-000' })).toEqual([1]);
    expect(await numbers({ pic: ids.admin })).toEqual([1]);
    expect(await numbers({ from: '2027-02-15' })).toEqual([2]);
    expect(await numbers({ status: 'not_closed' })).toEqual([2, 1]);
    expect(await listEvents(db, ids.tB, parseEventFilters({}))).toEqual([]);
  });

  it('archives instead of deleting', async () => {
    await archiveEvent(db, admin, reply);
    expect(await problem(archiveEvent(db, admin, reply))).toBe('not_found');
    expect((await getEvent(db, ids.tA, query))!.children).toEqual([]);
    const result = await withSystem(db, (tx) => verifyAuditChain(tx, ids.tA));
    expect(result.ok).toBe(true);
  });
});
