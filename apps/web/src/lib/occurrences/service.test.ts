/** Integration tests for occurrences (see packages/db/src/test-db.ts for requirements). */
import { verifyAuditChain } from '@rcms/audit';
import { COLLECTIVE_LEAVE_POLICIES, OCCURRENCE_STATUSES } from '@rcms/core';
import { schema, withSystem, withTenant } from '@rcms/db';
import { createTestDb, testDatabaseUrl } from '@rcms/db/testing';
import { and, asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  changeObligationStatus,
  createObligation,
  ObligationError,
  updateObligation,
} from '../obligations/service';
import {
  getCompanySettings,
  listOccurrences,
  OccurrenceError,
  runOccurrenceJob,
  setCollectiveLeavePolicy,
  transitionOccurrence,
} from './service';
import { giveEvidence } from './test-evidence';

const { appUser, auditEvent, legalEntity, membership, occurrence, tenant } = schema;

const failure = (p: Promise<unknown>) =>
  p.then(
    () => [],
    (e: unknown) =>
      e instanceof OccurrenceError || e instanceof ObligationError ? e.problems : [String(e)],
  );

describe('occurrence enums', () => {
  it('match between @rcms/core and the database', () => {
    expect(schema.occurrenceStatusEnum.enumValues).toEqual([...OCCURRENCE_STATUSES]);
    expect(schema.collectiveLeavePolicyEnum.enumValues).toEqual([...COLLECTIVE_LEAVE_POLICIES]);
  });
});

describe.skipIf(!testDatabaseUrl)('occurrences', () => {
  let db: Awaited<ReturnType<typeof createTestDb>>['db'];
  let client: Awaited<ReturnType<typeof createTestDb>>['sql'];
  const ids = {
    tA: '01970000-0000-7000-8000-00000000f00a',
    tB: '01970000-0000-7000-8000-00000000f00b',
    entA: '01970000-0000-7000-8000-00000000f0ea',
    entB: '01970000-0000-7000-8000-00000000f0eb',
    admin: '01970000-0000-7000-8000-00000000f0a1',
    pic: '01970000-0000-7000-8000-00000000f0a2',
    otherPic: '01970000-0000-7000-8000-00000000f0a3',
    outsider: '01970000-0000-7000-8000-00000000f0b1',
  };
  const admin = { tenantId: ids.tA, userId: ids.admin, role: 'admin' as const };
  const pic = { tenantId: ids.tA, userId: ids.pic, role: 'pic' as const };
  const otherPic = { tenantId: ids.tA, userId: ids.otherPic, role: 'pic' as const };
  const today = '2026-12-07';
  const monthly = {
    title: 'Monthly report (placeholder)',
    frequency: 'monthly' as const,
    riskRating: 'high' as const,
    picUserId: ids.pic,
    firstDueOn: '2026-01-31',
    businessDayRule: 'next_business_day' as const,
  };

  const rows = (obligationId: string) =>
    withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(occurrence)
        .where(eq(occurrence.obligationId, obligationId))
        .orderBy(asc(occurrence.scheduleVersion), asc(occurrence.seq)),
    );
  const audits = (action: string) =>
    withTenant(db, ids.tA, (tx) =>
      tx
        .select()
        .from(auditEvent)
        .where(and(eq(auditEvent.tenantId, ids.tA), eq(auditEvent.action, action))),
    );

  beforeAll(async () => {
    ({ db, sql: client } = await createTestDb());
    // withSystem: test fixtures.
    await withSystem(db, async (tx) => {
      await tx.insert(tenant).values([
        { id: ids.tA, name: 'Occ A', slug: 'occ-a' },
        { id: ids.tB, name: 'Occ B', slug: 'occ-b' },
      ]);
      await tx.insert(appUser).values([
        { id: ids.admin, email: 'qa@example.test', fullName: 'Admin A' },
        { id: ids.pic, email: 'qp@example.test', fullName: 'Pic A' },
        { id: ids.otherPic, email: 'qo@example.test', fullName: 'Other Pic A' },
        { id: ids.outsider, email: 'qx@example.test', fullName: 'Outsider B' },
      ]);
      await tx.insert(legalEntity).values([
        { id: ids.entA, tenantId: ids.tA, name: 'Entity A', sector: 'multifinance' },
        { id: ids.entB, tenantId: ids.tB, name: 'Entity B', sector: 'insurance' },
      ]);
      await tx.insert(membership).values([
        { tenantId: ids.tA, userId: ids.admin, role: 'admin' },
        { tenantId: ids.tA, userId: ids.pic, role: 'pic' },
        { tenantId: ids.tA, userId: ids.otherPic, role: 'pic' },
        { tenantId: ids.tB, userId: ids.outsider, role: 'admin' },
      ]);
    });
  });

  afterAll(async () => {
    await client.end();
  });

  let monthlyId: string;

  it('needs the company cuti bersama choice before a moving rule can be activated', async () => {
    const o = await createObligation(db, admin, monthly);
    monthlyId = o.id;
    expect(await getCompanySettings(db, ids.tA)).toEqual({ collectiveLeavePolicy: null });
    expect(await failure(changeObligationStatus(db, admin, o.id, 'active', { today }))).toEqual([
      'collective_leave_policy',
    ]);
    // "keep" does not depend on holidays, so it can be activated without the choice.
    const keep = await createObligation(db, admin, { ...monthly, businessDayRule: 'keep' });
    const active = await changeObligationStatus(db, admin, keep.id, 'active', { today });
    expect(active.status).toBe('active');
    expect((await rows(keep.id)).map((r) => r.dueOn)[0]).toBe('2026-12-31');
  });

  it('records the choice with an audit event', async () => {
    await setCollectiveLeavePolicy(db, admin, 'non_business_day', { today });
    expect(await getCompanySettings(db, ids.tA)).toEqual({
      collectiveLeavePolicy: 'non_business_day',
    });
    const [event] = await audits('tenant.settings_updated');
    expect(event).toMatchObject({
      actorUserId: ids.admin,
      before: { collectiveLeavePolicy: null },
      after: { collectiveLeavePolicy: 'non_business_day' },
    });
    await expect(setCollectiveLeavePolicy(db, admin, 'sometimes')).rejects.toThrow();
  });

  it('creates 12 months of deadlines on activation, from the next one onward', async () => {
    await changeObligationStatus(db, admin, monthlyId, 'active', { today });
    const created = await rows(monthlyId);
    expect(created.map((r) => [r.seq, r.nominalOn, r.dueOn])).toEqual([
      [11, '2026-12-31', '2026-12-31'],
      [12, '2027-01-31', '2027-02-01'], // Sunday → Monday
      [13, '2027-02-28', '2027-03-01'], // Sunday → Monday
      [14, '2027-03-31', '2027-03-31'],
      [15, '2027-04-30', '2027-04-30'],
      [16, '2027-05-31', '2027-05-31'],
      [17, '2027-06-30', '2027-06-30'],
      [18, '2027-07-31', '2027-08-02'], // Saturday → Monday
      [19, '2027-08-31', '2027-08-31'],
      [20, '2027-09-30', '2027-09-30'],
      [21, '2027-10-31', '2027-11-01'], // Sunday → Monday
      [22, '2027-11-30', '2027-11-30'],
    ]);
    expect(created.every((r) => r.status === 'open' && r.scheduleVersion === 1)).toBe(true);
    const events = await audits('occurrence.created');
    expect(events.filter((e) => created.some((r) => r.id === e.entityId))).toHaveLength(12);
  });

  it('extends daily, without duplicates, and leaves uncovered years undated', async () => {
    expect(await runOccurrenceJob(db, { today })).toMatchObject({ created: 0, dated: 0 });
    const later = await runOccurrenceJob(db, { today: '2027-01-31' });
    expect(later.created).toBeGreaterThanOrEqual(2);
    const all = await rows(monthlyId);
    expect(all.slice(-3).map((r) => [r.nominalOn, r.dueOn])).toEqual([
      ['2027-11-30', '2027-11-30'],
      ['2027-12-31', '2027-12-31'],
      ['2028-01-31', null], // 2028 holidays are not published: no guessed date
    ]);
    // Job-created rows have no human actor.
    const [jobEvent] = (await audits('occurrence.created')).filter(
      (e) => e.entityId === all.at(-1)!.id,
    );
    expect(jobEvent?.actorUserId).toBeNull();
    // Tenant B was processed under its own RLS context and has nothing.
    expect(await withTenant(db, ids.tB, (tx) => tx.select().from(occurrence))).toEqual([]);
  });

  it('moves outstanding due dates when the cuti bersama choice changes', async () => {
    // 12 Mar 2027 is cuti bersama (Fri); 13–14 weekend; 15 cuti bersama → Tue 16 Mar.
    const o = await createObligation(db, admin, {
      ...monthly,
      title: 'Quarterly (placeholder)',
      frequency: 'quarterly',
      firstDueOn: '2027-03-12',
    });
    await changeObligationStatus(db, admin, o.id, 'active', { today });
    expect((await rows(o.id))[0]).toMatchObject({ nominalOn: '2027-03-12', dueOn: '2027-03-16' });

    const result = await setCollectiveLeavePolicy(db, admin, 'business_day', { today });
    expect(result.rescheduled).toBeGreaterThanOrEqual(1);
    expect((await rows(o.id))[0]).toMatchObject({ dueOn: '2027-03-12' });
    const firstId = (await rows(o.id))[0]!.id;
    const moved = (await audits('occurrence.rescheduled')).find((e) => e.entityId === firstId);
    expect(moved).toMatchObject({
      before: { dueOn: '2027-03-16' },
      after: { dueOn: '2027-03-12', reason: 'collective_leave_policy' },
    });
    await setCollectiveLeavePolicy(db, admin, 'non_business_day', { today });
    expect((await rows(o.id))[0]).toMatchObject({ dueOn: '2027-03-16' });
  });

  it('lets the assigned PIC work and Compliance approve, return or waive', async () => {
    const [first, second, third] = await rows(monthlyId);
    // Only the PIC or backup may act when their role is PIC.
    expect(await failure(transitionOccurrence(db, otherPic, first!.id, 'start', null))).toEqual([
      'not_assigned',
    ]);
    await transitionOccurrence(db, pic, first!.id, 'start', null);
    // Submitting needs evidence (S3.4).
    expect(
      await failure(transitionOccurrence(db, pic, first!.id, 'submit', 'Sent via portal')),
    ).toEqual(['evidence_required']);
    await giveEvidence(db, ids.tA, first!.id);
    await transitionOccurrence(db, pic, first!.id, 'submit', 'Sent via portal');
    expect(await failure(transitionOccurrence(db, admin, first!.id, 'submit', null))).toEqual([
      'transition',
    ]);
    expect(await failure(transitionOccurrence(db, admin, first!.id, 'return', '  '))).toEqual([
      'note_required',
    ]);
    const returned = await transitionOccurrence(db, admin, first!.id, 'return', 'Wrong period');
    expect(returned).toMatchObject({ status: 'in_progress', statusNote: 'Wrong period' });
    await transitionOccurrence(db, pic, first!.id, 'submit', null);
    const approved = await transitionOccurrence(db, admin, first!.id, 'approve', null);
    expect(approved).toMatchObject({ status: 'completed', statusChangedBy: ids.admin });
    expect(await failure(transitionOccurrence(db, admin, first!.id, 'waive', 'x'))).toEqual([
      'transition',
    ]);

    expect(await failure(transitionOccurrence(db, admin, second!.id, 'waive', null))).toEqual([
      'note_required',
    ]);
    await transitionOccurrence(db, admin, second!.id, 'waive', 'Not required this month');
    await transitionOccurrence(db, pic, third!.id, 'start', null);

    expect(await failure(transitionOccurrence(db, admin, 'nope', 'start', null))).toEqual([
      'not_found',
    ]);
    // Another company cannot see or touch it.
    const outsider = { tenantId: ids.tB, userId: ids.outsider, role: 'admin' as const };
    expect(await failure(transitionOccurrence(db, outsider, third!.id, 'submit', null))).toEqual([
      'not_found',
    ]);
    expect(await listOccurrences(db, ids.tB, monthlyId)).toEqual([]);

    const actions = (await audits('occurrence.submitted')).concat(
      await audits('occurrence.approved'),
      await audits('occurrence.returned'),
      await audits('occurrence.waived'),
      await audits('occurrence.started'),
    );
    expect(actions.filter((e) => e.entityId === first!.id)).toHaveLength(5);
  });

  it('replaces deadlines not yet started when the schedule changes', async () => {
    const before = await rows(monthlyId);
    const started = before.find((r) => r.status === 'in_progress')!;
    await updateObligation(
      db,
      admin,
      monthlyId,
      { ...monthly, firstDueOn: '2026-01-15' },
      { today },
    );
    const after = await rows(monthlyId);
    const old = after.filter((r) => r.scheduleVersion === 1);
    const fresh = after.filter((r) => r.scheduleVersion === 2);
    // Open ones are cancelled; started, completed and waived work is kept.
    expect(old.filter((r) => r.status === 'open')).toEqual([]);
    expect(old.find((r) => r.id === started.id)?.status).toBe('in_progress');
    expect(old.filter((r) => r.status === 'cancelled').length).toBeGreaterThan(0);
    expect(fresh[0]).toMatchObject({
      nominalOn: '2026-12-15',
      dueOn: '2026-12-15',
      status: 'open',
    });
    // The list hides cancelled rows.
    const listed = await listOccurrences(db, ids.tA, monthlyId);
    expect(listed.some((r) => r.status === 'cancelled')).toBe(false);
    // Editing something else does not touch deadlines.
    await updateObligation(
      db,
      admin,
      monthlyId,
      { ...monthly, firstDueOn: '2026-01-15', title: 'Renamed (placeholder)' },
      { today },
    );
    expect((await rows(monthlyId)).length).toBe(after.length);
  });

  it('cancels open work on retirement but keeps submitted work for approval', async () => {
    const current = (await rows(monthlyId)).filter((r) => r.scheduleVersion === 2);
    await giveEvidence(db, ids.tA, current[0]!.id);
    await transitionOccurrence(db, pic, current[0]!.id, 'submit', null);
    await changeObligationStatus(db, admin, monthlyId, 'retired', { today });
    const after = await rows(monthlyId);
    expect(after.find((r) => r.id === current[0]!.id)?.status).toBe('submitted');
    expect(after.filter((r) => r.status === 'open' || r.status === 'in_progress')).toEqual([]);
    // The daily job does nothing for retired obligations.
    const n = after.length;
    await runOccurrenceJob(db, { today: '2027-06-01' });
    expect((await rows(monthlyId)).length).toBe(n);
    // Submitted work can still be approved.
    await transitionOccurrence(db, admin, current[0]!.id, 'approve', null);
  });

  it('keeps the audit chain intact', async () => {
    await withTenant(db, ids.tA, async (tx) => {
      expect((await verifyAuditChain(tx, ids.tA)).ok).toBe(true);
    });
  });
});
