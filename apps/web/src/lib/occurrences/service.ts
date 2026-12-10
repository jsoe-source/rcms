/**
 * Occurrences (M1, S2.4): the individual deadlines of active obligations.
 * Dates come from the deadline engine in @rcms/core (ADR 0007); nothing here
 * calls a model. Everything runs inside withTenant() and audits its writes in
 * the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import {
  COLLECTIVE_LEAVE_POLICIES,
  indonesiaCalendar,
  jakartaToday,
  OCCURRENCE_ACTIONS,
  OUTSTANDING_STATUSES,
  planOccurrences,
  recomputeDueOn,
  canApplyAction,
  isSelfApproval,
  MIN_EVIDENCE_TO_SUBMIT,
  type CivilDate,
  type CollectiveLeavePolicy,
  type OccurrenceAction,
  type Role,
} from '@rcms/core';
import { type Db, schema, type Tx, withSystem, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNull, max, ne } from 'drizzle-orm';
import { z } from 'zod';

const { appUser, evidence, obligation, occurrence, tenant } = schema;

type ObligationRow = typeof obligation.$inferSelect;

/** Options for tests: the current date in Asia/Jakarta. */
export interface Clock {
  today?: CivilDate;
}
export const todayOf = (clock: Clock = {}) => clock.today ?? jakartaToday(new Date());

export async function companyPolicy(
  tx: Tx,
  tenantId: string,
): Promise<CollectiveLeavePolicy | null> {
  const [row] = await tx
    .select({ policy: tenant.collectiveLeavePolicy })
    .from(tenant)
    .where(eq(tenant.id, tenantId));
  return row?.policy ?? null;
}

/**
 * Creates the occurrences an active obligation is missing (up to the horizon)
 * and fills in due dates that the holiday list now covers. Safe to run any
 * number of times. `actorUserId` is null when the daily job runs it.
 */
export async function ensureOccurrences(
  tx: Tx,
  o: ObligationRow,
  policy: CollectiveLeavePolicy | null,
  actorUserId: string | null,
  today: CivilDate,
): Promise<{ created: number; dated: number }> {
  if (o.status !== 'active' || !o.firstDueOn || !o.businessDayRule) return { created: 0, dated: 0 };
  const calendar = indonesiaCalendar(policy);
  const spec = {
    frequency: o.frequency,
    firstDueOn: o.firstDueOn,
    businessDayRule: o.businessDayRule,
  };
  const sameSchedule = and(
    eq(occurrence.obligationId, o.id),
    eq(occurrence.scheduleVersion, o.scheduleVersion),
  );

  // Due dates that were unknown when created (holiday list did not cover the year).
  const undated = await tx
    .select({ id: occurrence.id, nominalOn: occurrence.nominalOn })
    .from(occurrence)
    .where(
      and(
        sameSchedule,
        isNull(occurrence.dueOn),
        inArray(occurrence.status, [...OUTSTANDING_STATUSES]),
      ),
    );
  let dated = 0;
  for (const row of undated) {
    const dueOn = recomputeDueOn(row.nominalOn, o.businessDayRule, calendar);
    if (!dueOn) continue;
    await tx.update(occurrence).set({ dueOn }).where(eq(occurrence.id, row.id));
    await recordAudit(tx, {
      tenantId: o.tenantId,
      actorUserId,
      action: 'occurrence.rescheduled',
      entityType: 'occurrence',
      entityId: row.id,
      before: { dueOn: null },
      after: { dueOn, reason: 'holiday_calendar' },
    });
    dated += 1;
  }

  const [last] = await tx
    .select({ seq: max(occurrence.seq) })
    .from(occurrence)
    .where(sameSchedule);
  const planned = planOccurrences(spec, calendar, {
    today,
    startOn: today,
    lastSeq: last?.seq ?? null,
  });
  if (planned.length === 0) return { created: 0, dated };
  const rows = await tx
    .insert(occurrence)
    .values(
      planned.map((p) => ({
        tenantId: o.tenantId,
        obligationId: o.id,
        scheduleVersion: o.scheduleVersion,
        seq: p.seq,
        nominalOn: p.nominalOn,
        dueOn: p.dueOn,
      })),
    )
    .onConflictDoNothing()
    .returning();
  for (const row of rows) {
    await recordAudit(tx, {
      tenantId: o.tenantId,
      actorUserId,
      action: 'occurrence.created',
      entityType: 'occurrence',
      entityId: row.id,
      after: {
        obligationId: o.id,
        seq: row.seq,
        nominalOn: row.nominalOn,
        dueOn: row.dueOn,
        status: row.status,
      },
    });
  }
  return { created: rows.length, dated };
}

/**
 * Cancels occurrences that no longer apply (obligation retired, or schedule
 * replaced). Submitted work is left for approval; `statuses` says which go.
 */
export async function cancelOccurrences(
  tx: Tx,
  o: ObligationRow,
  actorUserId: string,
  reason: 'obligation_retired' | 'schedule_changed',
  statuses: readonly ('open' | 'in_progress')[],
): Promise<number> {
  const rows = await tx
    .update(occurrence)
    .set({
      status: 'cancelled',
      statusNote: reason,
      statusChangedAt: new Date(),
      statusChangedBy: actorUserId,
    })
    .where(and(eq(occurrence.obligationId, o.id), inArray(occurrence.status, [...statuses])))
    .returning({ id: occurrence.id, status: occurrence.status });
  for (const row of rows) {
    await recordAudit(tx, {
      tenantId: o.tenantId,
      actorUserId,
      action: 'occurrence.cancelled',
      entityType: 'occurrence',
      entityId: row.id,
      after: { status: 'cancelled', reason },
    });
  }
  return rows.length;
}

export type OccurrenceProblem =
  | 'not_found'
  | 'transition'
  | 'note_required'
  | 'not_assigned'
  | 'evidence_required' // submit needs at least one evidence file (S3.4)
  | 'self_approval'; // the submitter cannot approve (maker-checker, S3.4)

export class OccurrenceError extends Error {
  constructor(readonly problems: OccurrenceProblem[]) {
    super(`Occurrence rejected: ${problems.join(', ')}`);
    this.name = 'OccurrenceError';
  }
}

const AUDIT_VERB: Record<OccurrenceAction, string> = {
  start: 'occurrence.started',
  submit: 'occurrence.submitted',
  approve: 'occurrence.approved',
  return: 'occurrence.returned',
  waive: 'occurrence.waived',
};

export interface OccurrenceActor {
  tenantId: string;
  userId: string;
  role: Role;
}

/**
 * A person moves an occurrence along. The caller has already checked the
 * action's permission (requirePermission). A user whose role is PIC may only act
 * on obligations where they are the PIC or backup.
 */
export async function transitionOccurrence(
  db: Db,
  actor: OccurrenceActor,
  id: string,
  action: OccurrenceAction,
  rawNote: string | null,
) {
  const note = rawNote?.trim().slice(0, 2000) || null;
  return withTenant(db, actor.tenantId, async (tx) => {
    if (!z.uuid().safeParse(id).success) throw new OccurrenceError(['not_found']);
    const [row] = await tx
      .select({
        occurrence,
        picUserId: obligation.picUserId,
        backupPicUserId: obligation.backupPicUserId,
      })
      .from(occurrence)
      .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
      .where(eq(occurrence.id, id))
      .for('update');
    if (!row) throw new OccurrenceError(['not_found']);
    const current = row.occurrence;
    const rule = OCCURRENCE_ACTIONS[action];
    const problems: OccurrenceProblem[] = [];
    if (!canApplyAction(action, current.status)) problems.push('transition');
    if (rule.noteRequired && !note) problems.push('note_required');
    if (
      actor.role === 'pic' &&
      actor.userId !== row.picUserId &&
      actor.userId !== row.backupPicUserId
    ) {
      problems.push('not_assigned');
    }
    if (isSelfApproval(action, current.statusChangedBy, actor.userId)) {
      problems.push('self_approval');
    }
    // Submitting or approving records the evidence as it stands (S3.4).
    const files =
      action === 'submit' || action === 'approve'
        ? await tx
            .select({ id: evidence.id, fileName: evidence.fileName, sha256: evidence.sha256 })
            .from(evidence)
            .where(and(eq(evidence.occurrenceId, id), isNull(evidence.archivedAt)))
            .orderBy(asc(evidence.createdAt), asc(evidence.id))
        : null;
    if (action === 'submit' && files!.length < MIN_EVIDENCE_TO_SUBMIT) {
      problems.push('evidence_required');
    }
    if (problems.length) throw new OccurrenceError(problems);

    const [updated] = await tx
      .update(occurrence)
      .set({
        status: rule.to,
        statusNote: note,
        statusChangedAt: new Date(),
        statusChangedBy: actor.userId,
      })
      .where(eq(occurrence.id, id))
      .returning();
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: AUDIT_VERB[action],
      entityType: 'occurrence',
      entityId: id,
      before: { status: current.status },
      after: { status: rule.to, note, ...(files ? { evidence: files } : {}) },
    });
    return updated!;
  });
}

/** The occurrences of one obligation, earliest first (cancelled ones left out). */
export async function listOccurrences(db: Db, tenantId: string, obligationId: string) {
  if (!z.uuid().safeParse(obligationId).success) return [];
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: occurrence.id,
        seq: occurrence.seq,
        nominalOn: occurrence.nominalOn,
        dueOn: occurrence.dueOn,
        status: occurrence.status,
        statusNote: occurrence.statusNote,
        statusChangedAt: occurrence.statusChangedAt,
        statusChangedBy: occurrence.statusChangedBy,
        statusChangedByName: appUser.fullName,
      })
      .from(occurrence)
      .leftJoin(appUser, eq(appUser.id, occurrence.statusChangedBy))
      .where(and(eq(occurrence.obligationId, obligationId), ne(occurrence.status, 'cancelled')))
      .orderBy(asc(occurrence.nominalOn), asc(occurrence.seq)),
  );
}

/** Company settings that affect deadlines. */
export async function getCompanySettings(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => ({
    collectiveLeavePolicy: await companyPolicy(tx, tenantId),
  }));
}

export const collectiveLeavePolicyInput = z.enum(COLLECTIVE_LEAVE_POLICIES);

/**
 * Sets the company's cuti bersama choice and moves the due dates of outstanding
 * occurrences that a business-day rule depends on.
 */
export async function setCollectiveLeavePolicy(
  db: Db,
  actor: { tenantId: string; userId: string },
  rawPolicy: unknown,
  clock: Clock = {},
) {
  const policy = collectiveLeavePolicyInput.parse(rawPolicy);
  return withTenant(db, actor.tenantId, async (tx) => {
    // Serialize with other writers of this company's settings.
    const [current] = await tx
      .select({ policy: tenant.collectiveLeavePolicy })
      .from(tenant)
      .where(eq(tenant.id, actor.tenantId))
      .for('update');
    const before = current?.policy ?? null;
    if (before === policy) return { rescheduled: 0 };
    await tx
      .update(tenant)
      .set({ collectiveLeavePolicy: policy })
      .where(eq(tenant.id, actor.tenantId));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'tenant.settings_updated',
      entityType: 'tenant',
      entityId: actor.tenantId,
      before: { collectiveLeavePolicy: before },
      after: { collectiveLeavePolicy: policy },
    });

    const calendar = indonesiaCalendar(policy);
    const rows = await tx
      .select({
        id: occurrence.id,
        nominalOn: occurrence.nominalOn,
        dueOn: occurrence.dueOn,
        rule: obligation.businessDayRule,
      })
      .from(occurrence)
      .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
      .where(
        and(
          inArray(occurrence.status, [...OUTSTANDING_STATUSES]),
          ne(obligation.businessDayRule, 'keep'),
        ),
      );
    let rescheduled = 0;
    for (const row of rows) {
      if (!row.rule) continue;
      const dueOn = recomputeDueOn(row.nominalOn, row.rule, calendar);
      if (dueOn === row.dueOn) continue;
      await tx.update(occurrence).set({ dueOn }).where(eq(occurrence.id, row.id));
      await recordAudit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.userId,
        action: 'occurrence.rescheduled',
        entityType: 'occurrence',
        entityId: row.id,
        before: { dueOn: row.dueOn },
        after: { dueOn, reason: 'collective_leave_policy' },
      });
      rescheduled += 1;
    }

    // Obligations activated before the choice only had "keep"-style dates; fill any gaps.
    const active = await tx
      .select()
      .from(obligation)
      .where(and(eq(obligation.status, 'active'), isNull(obligation.archivedAt)));
    for (const o of active) await ensureOccurrences(tx, o, policy, actor.userId, todayOf(clock));
    return { rescheduled };
  });
}

/**
 * The daily job (via /api/jobs/tick): extends every active obligation's
 * occurrences to the horizon and fills in newly covered due dates.
 */
export async function runOccurrenceJob(db: Db, clock: Clock = {}) {
  const today = todayOf(clock);
  // withSystem: listing tenant ids is cross-tenant by nature; all work per
  // tenant then runs inside withTenant() under RLS.
  const tenants = await withSystem(db, (tx) =>
    tx.select({ id: tenant.id }).from(tenant).where(isNull(tenant.archivedAt)),
  );
  let created = 0;
  let dated = 0;
  for (const t of tenants) {
    await withTenant(db, t.id, async (tx) => {
      const policy = await companyPolicy(tx, t.id);
      const active = await tx
        .select()
        .from(obligation)
        .where(and(eq(obligation.status, 'active'), isNull(obligation.archivedAt)))
        .for('update');
      for (const o of active) {
        const r = await ensureOccurrences(tx, o, policy, null, today);
        created += r.created;
        dated += r.dated;
      }
    });
  }
  return { tenants: tenants.length, created, dated };
}
