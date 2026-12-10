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
import { listResponseDefaults, setResponseDefault } from './response';
import { calendarEntries } from './calendar';
import { prepareUpload, UploadError } from '../documents/service';
import { MemoryStorage } from '../documents/storage';
import {
  addEventFile,
  archiveEventFile,
  EventFileError,
  eventFileDownloadUrl,
  listEventFiles,
} from './files';

const { appUser, auditEvent, issuer, legalEntity, membership, obligation, occurrence, tenant } =
  schema;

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
  const text = {
    title: (code: string, title: string) => `Respond: ${code} ${title}`,
    evidence: 'Reply letter',
  };
  type Db = typeof db;
  type A = typeof admin;
  const create = (d: Db, a: A, i: unknown) => createEvent(d, a, i, text, clock);
  const update = (d: Db, a: A, id: string, i: unknown) => updateEvent(d, a, id, i, text, clock);
  const setStatus = (d: Db, a: A, id: string, i: unknown) =>
    setEventStatus(d, a, id, i, text, clock);
  const clock = { today: '2027-02-11' };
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
    const q = await create(db, admin, {
      ...base,
      internalPicUserId: ids.admin,
      regulatorContact: 'Supervisor name (placeholder)',
    });
    query = q.id;
    expect(q).toMatchObject({ number: 1, status: 'open', legalEntityId: ids.entA });
    const r = await create(db, admin, {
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
    expect(await problem(create(db, admin, { ...base, issuerId: ids.tB }))).toBe('issuer');
    expect(await problem(create(db, admin, { ...base, internalPicUserId: ids.outsider }))).toBe(
      'pic',
    );
    expect(await problem(create(db, admin, { ...base, kind: 'party' }))).toBe('invalid');
    // Another company cannot see the regulator, or link to an event.
    expect(await problem(create(db, adminB, base))).toBe('issuer');
    // A second legal entity makes the choice required.
    await withSystem(db, (tx) =>
      tx
        .insert(legalEntity)
        .values({ id: ids.entA2, tenantId: ids.tA, name: 'Entity A2', sector: 'multifinance' }),
    );
    expect(await problem(create(db, admin, base))).toBe('entity_required');
  });

  it('links follow-ups without loops', async () => {
    expect(
      await problem(
        update(db, admin, query, { ...base, legalEntityId: ids.entA, parentId: reply }),
      ),
    ).toBe('parent');
    expect(
      await problem(
        update(db, admin, query, { ...base, legalEntityId: ids.entA, parentId: query }),
      ),
    ).toBe('parent');
    const page = await getEvent(db, ids.tA, query);
    expect(page!.children.map((c) => c.number)).toEqual([2]);
    expect((await getEvent(db, ids.tA, reply))!.parent).toMatchObject({ number: 1 });
    expect(await getEvent(db, ids.tB, query)).toBeNull();
  });

  it('edits details and audits only what changed', async () => {
    await update(db, admin, query, {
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
    await setStatus(db, admin, query, { status: 'waiting_regulator' });
    expect(await problem(setStatus(db, admin, query, { status: 'closed' }))).toBe('invalid');
    expect(
      await problem(setStatus(db, admin, query, { status: 'closed', closedOn: '2027-01-01' })),
    ).toBe('closed_on');
    await setStatus(db, admin, query, { status: 'closed', closedOn: '2027-02-25' });
    expect((await getEvent(db, ids.tA, query))!).toMatchObject({
      status: 'closed',
      closedOn: '2027-02-25',
    });
    await setStatus(db, admin, query, { status: 'open' });
    expect((await getEvent(db, ids.tA, query))!.closedOn).toBeNull();
    expect(await problem(setStatus(db, adminB, query, { status: 'open' }))).toBe('not_found');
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

  it('turns a response deadline into an obligation that follows the event', async () => {
    const withDeadline = {
      ...base,
      legalEntityId: ids.entA,
      title: 'Examination findings (placeholder)',
      kind: 'examination',
      respondByOn: '2027-02-24',
    };
    expect(await problem(create(db, admin, { ...withDeadline, responseRisk: 'high' }))).toBe(
      'response_pic',
    );
    expect(
      await problem(create(db, admin, { ...withDeadline, internalPicUserId: ids.admin })),
    ).toBe('response_risk');
    expect(
      await problem(
        create(db, admin, {
          ...withDeadline,
          internalPicUserId: ids.admin,
          responseRisk: 'high',
          respondByOn: '2027-02-01',
        }),
      ),
    ).toBe('respond_by');

    const full = { ...withDeadline, internalPicUserId: ids.admin, responseRisk: 'high' };
    const ev = await create(db, admin, full);
    const state = () =>
      withSystem(db, async (tx) => {
        const obls = await tx
          .select()
          .from(obligation)
          .where(eq(obligation.regulatoryEventId, ev.id));
        const occs = await tx.select().from(occurrence).where(eq(occurrence.tenantId, ids.tA));
        return {
          live: obls.filter((o) => o.status !== 'retired'),
          all: obls,
          occs: occs.filter((o) => obls.some((b) => b.id === o.obligationId)),
        };
      });
    let s = await state();
    expect(s.live).toHaveLength(1);
    expect(s.live[0]).toMatchObject({
      origin: 'regulatory_event',
      status: 'active',
      picUserId: ids.admin,
      riskRating: 'high',
      businessDayRule: 'keep',
      title: 'Respond: EVT-0003 Examination findings (placeholder)',
    });
    expect(s.occs.map((o) => [o.dueOn, o.status])).toEqual([['2027-02-24', 'open']]);

    // A new date from the letter moves the deadline.
    await update(db, admin, ev.id, { ...full, respondByOn: '2027-02-26' });
    s = await state();
    expect(s.occs.filter((o) => o.status === 'open').map((o) => o.dueOn)).toEqual(['2027-02-26']);

    // The countdown filter finds it once the date has passed.
    const overdue = await listEvents(
      db,
      ids.tA,
      parseEventFilters({ response: 'overdue' }),
      '2027-03-01',
    );
    expect(overdue.map((e) => e.id)).toEqual([ev.id]);

    // Closing completes the deadline and retires the obligation.
    await setStatus(db, admin, ev.id, { status: 'closed', closedOn: '2027-02-25' });
    s = await state();
    expect(s.live).toHaveLength(0);
    expect(s.occs.find((o) => o.dueOn === '2027-02-26')).toMatchObject({
      status: 'completed',
      statusNote: 'event_closed',
    });

    // Reopening brings the deadline back with the same risk rating.
    await setStatus(db, admin, ev.id, { status: 'open' });
    s = await state();
    expect(s.live).toHaveLength(1);
    expect(s.live[0]!.riskRating).toBe('high');

    // Clearing the date retires it.
    await update(db, admin, ev.id, { ...full, respondByOn: '', responseRisk: '' });
    s = await state();
    expect(s.live).toHaveLength(0);
    expect(s.all.length).toBe(2);
  });

  it('keeps default response days per event type, only for prefilling', async () => {
    expect(await listResponseDefaults(db, ids.tA)).toEqual({});
    expect((await setResponseDefault(db, admin, { kind: 'query', days: '400' })).ok).toBe(false);
    await setResponseDefault(db, admin, { kind: 'query', days: '14' });
    await setResponseDefault(db, admin, { kind: 'query', days: '10' });
    expect(await listResponseDefaults(db, ids.tA)).toEqual({ query: 10 });
    expect(await listResponseDefaults(db, ids.tB)).toEqual({});
  });

  it('keeps any number of files per event (letters, emails)', async () => {
    const storage = new MemoryStorage();
    const stage = async (a: typeof admin, name: string, mimeType: string, body: Uint8Array) => {
      const { path } = await prepareUpload(storage, a, { fileName: name, size: 20, mimeType });
      storage.objects.set(path, body);
      return { key: path, fileName: name, mimeType };
    };
    const fileProblem = async (p: Promise<unknown>) => {
      try {
        await p;
      } catch (e) {
        if (e instanceof EventFileError || e instanceof UploadError) return e.problem;
        throw e;
      }
      return 'ok';
    };
    const enc = (t: string) => new TextEncoder().encode(t);
    const letter = await stage(admin, 'letter.pdf', 'application/pdf', enc('%PDF-1.7\nletter'));
    await addEventFile(db, storage, admin, query, { ...letter, description: 'Regulator letter' });
    const email = await stage(admin, 'question.eml', 'message/rfc822', enc('Subject: question'));
    await addEventFile(db, storage, admin, query, email);
    let files = await listEventFiles(db, ids.tA, query);
    expect(files.map((f) => f.fileName)).toEqual(['letter.pdf', 'question.eml']);
    expect(files[0]!.description).toBe('Regulator letter');

    // The same upload cannot be recorded twice; a file whose bytes lie is refused.
    expect(await fileProblem(addEventFile(db, storage, admin, query, letter))).toBe('missing');
    const fake = await stage(admin, 'fake.pdf', 'application/pdf', enc('not a pdf'));
    expect(await fileProblem(addEventFile(db, storage, admin, query, fake))).toBe('content');
    // Another company sees nothing and cannot add.
    expect(await listEventFiles(db, ids.tB, query)).toEqual([]);
    const theirs = await stage(adminB, 'b.pdf', 'application/pdf', enc('%PDF-1.7\nb'));
    expect(await fileProblem(addEventFile(db, storage, adminB, query, theirs))).toBe('not_found');

    await archiveEventFile(db, admin, files[1]!.id);
    files = await listEventFiles(db, ids.tA, query);
    expect(files.map((f) => f.fileName)).toEqual(['letter.pdf']);
    expect(await eventFileDownloadUrl(db, storage, ids.tA, files[0]!.id)).toContain('letter.pdf');
    expect(await eventFileDownloadUrl(db, storage, ids.tB, files[0]!.id)).toBeNull();
  });

  it('shows events and open response deadlines on the regulator calendar', async () => {
    const ev = await create(db, admin, {
      ...base,
      legalEntityId: ids.entA,
      title: 'Calendar query (placeholder)',
      occurredOn: '2027-03-02',
      internalPicUserId: ids.admin,
      respondByOn: '2027-03-16',
      responseRisk: 'medium',
    });
    const march = await calendarEntries(db, ids.tA, '2027-03-01', '2027-03-31');
    expect(march.filter((e) => e.id === ev.id).map((e) => [e.type, e.date])).toEqual([
      ['event', '2027-03-02'],
      ['response', '2027-03-16'],
    ]);
    expect(march.every((e) => e.regulator === 'REG')).toBe(true);
    expect(await calendarEntries(db, ids.tA, '2027-03-01', '2027-03-31', ids.tB)).toEqual([]);
    expect(await calendarEntries(db, ids.tB, '2027-03-01', '2027-03-31')).toEqual([]);
    // A closed event keeps its date but no longer shows a deadline.
    await setStatus(db, admin, ev.id, { status: 'closed', closedOn: '2027-03-05' });
    const after = await calendarEntries(db, ids.tA, '2027-03-01', '2027-03-31');
    expect(after.filter((e) => e.id === ev.id).map((e) => e.type)).toEqual(['event']);
  });

  it('archives instead of deleting', async () => {
    await archiveEvent(db, admin, reply);
    expect(await problem(archiveEvent(db, admin, reply))).toBe('not_found');
    expect((await getEvent(db, ids.tA, query))!.children).toEqual([]);
    const result = await withSystem(db, (tx) => verifyAuditChain(tx, ids.tA));
    expect(result.ok).toBe(true);
  });
});
