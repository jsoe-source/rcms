/**
 * Dashboards and the deadline list (M1, S2.5). Read-only: everything runs
 * inside withTenant(), so RLS keeps it to the active company. Which group a
 * deadline is in comes from @rcms/core (deadlineBucket), the same rule the
 * obligation page uses for "Overdue".
 */
import {
  addDays,
  DUE_MONTH_DAYS,
  DUE_SOON_DAYS,
  inDeadlineView,
  isCivilDate,
  isDeadlineView,
  OCCURRENCE_STATUSES,
  OUTSTANDING_STATUSES,
  RISK_RATINGS,
  summarizeDeadlines,
  type CivilDate,
  type DeadlineView,
  type OccurrenceStatus,
  type RiskRating,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import {
  aliasedTable,
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lte,
  or,
  type SQL,
} from 'drizzle-orm';
import { z } from 'zod';

const { appUser, department, membership, obligation, occurrence } = schema;
const pic = aliasedTable(appUser, 'pic');

/** Most rows the deadline list shows at once. */
export const DEADLINE_LIST_LIMIT = 500;
/** Rows in the "needs attention" lists on a dashboard. */
const ATTENTION_LIMIT = 10;

/** `none` filters deadlines whose obligation has no department. */
export const NO_DEPARTMENT = 'none';

export interface DeadlineFilters {
  view?: DeadlineView;
  status?: OccurrenceStatus;
  /** A department id, or NO_DEPARTMENT. */
  departmentId?: string;
  picUserId?: string;
  /** Matches the PIC or the backup PIC (used for "my deadlines"). */
  assigneeUserId?: string;
  risk?: RiskRating;
  from?: CivilDate;
  to?: CivilDate;
}

const isUuid = (v: string | undefined): v is string => !!v && z.uuid().safeParse(v).success;

/** Turns raw search params into filters, dropping anything invalid. */
export function parseDeadlineFilters(params: Record<string, string | undefined>): DeadlineFilters {
  const f: DeadlineFilters = {};
  if (isDeadlineView(params.view)) f.view = params.view;
  if ((OCCURRENCE_STATUSES as readonly string[]).includes(params.status ?? '')) {
    f.status = params.status as OccurrenceStatus;
  }
  if (params.department === NO_DEPARTMENT || isUuid(params.department)) {
    f.departmentId = params.department;
  }
  if (isUuid(params.pic)) f.picUserId = params.pic;
  if ((RISK_RATINGS as readonly string[]).includes(params.risk ?? '')) {
    f.risk = params.risk as RiskRating;
  }
  if (params.from && isCivilDate(params.from)) f.from = params.from;
  if (params.to && isCivilDate(params.to)) f.to = params.to;
  return f;
}

/** Statuses a view can contain; the date part is checked with inDeadlineView. */
const VIEW_STATUSES: Record<DeadlineView, readonly OccurrenceStatus[]> = {
  outstanding: OUTSTANDING_STATUSES,
  overdue: ['open', 'in_progress'],
  within7: ['open', 'in_progress'],
  within30: ['open', 'in_progress'],
  awaiting_approval: ['submitted'],
  undated: ['open', 'in_progress'],
  closed: ['completed', 'not_applicable'],
};

export type DeadlineRow = Awaited<ReturnType<typeof selectDeadlines>>[number];

function selectDeadlines(tx: Tx, conditions: SQL[], newestFirst: boolean, limit?: number) {
  const query = tx
    .select({
      id: occurrence.id,
      obligationId: obligation.id,
      number: obligation.number,
      title: obligation.title,
      riskRating: obligation.riskRating,
      dueOn: occurrence.dueOn,
      nominalOn: occurrence.nominalOn,
      status: occurrence.status,
      departmentId: obligation.departmentId,
      departmentName: department.name,
      picUserId: obligation.picUserId,
      backupPicUserId: obligation.backupPicUserId,
      picName: pic.fullName,
    })
    .from(occurrence)
    .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
    .leftJoin(department, eq(department.id, obligation.departmentId))
    .leftJoin(pic, eq(pic.id, obligation.picUserId))
    .where(and(isNull(obligation.archivedAt), ...conditions))
    .orderBy(
      newestFirst ? desc(occurrence.dueOn) : asc(occurrence.dueOn),
      asc(occurrence.nominalOn),
      asc(obligation.number),
    );
  return limit ? query.limit(limit) : query;
}

function filterConditions(f: DeadlineFilters, statuses: readonly OccurrenceStatus[]): SQL[] {
  const c: SQL[] = [inArray(occurrence.status, [...statuses])];
  if (f.departmentId === NO_DEPARTMENT) c.push(isNull(obligation.departmentId));
  else if (f.departmentId) c.push(eq(obligation.departmentId, f.departmentId));
  if (f.picUserId) c.push(eq(obligation.picUserId, f.picUserId));
  if (f.assigneeUserId) {
    c.push(
      or(
        eq(obligation.picUserId, f.assigneeUserId),
        eq(obligation.backupPicUserId, f.assigneeUserId),
      )!,
    );
  }
  if (f.risk) c.push(eq(obligation.riskRating, f.risk));
  if (f.from) c.push(gte(occurrence.dueOn, f.from));
  if (f.to) c.push(lte(occurrence.dueOn, f.to));
  return c;
}

/**
 * The deadline list. Outstanding views run earliest first; closed deadlines
 * newest first. Returns at most `limit` rows (DEADLINE_LIST_LIMIT by default) and says if there were
 * more.
 */
export async function listDeadlines(
  db: Db,
  tenantId: string,
  filters: DeadlineFilters,
  today: CivilDate,
  /** Most rows to return; reports export more than the list shows (S6.2). */
  limit: number = DEADLINE_LIST_LIMIT,
) {
  // Picking a closed status without a view means "show closed ones", not "nothing".
  const closedStatus = filters.status === 'completed' || filters.status === 'not_applicable';
  const view = filters.view ?? (closedStatus ? 'closed' : 'outstanding');
  const statuses = filters.status
    ? VIEW_STATUSES[view].filter((s) => s === filters.status)
    : VIEW_STATUSES[view];
  if (statuses.length === 0) return { rows: [], truncated: false };
  return withTenant(db, tenantId, async (tx) => {
    const conditions = filterConditions(filters, statuses);
    // Narrow by date in SQL where the view allows it; inDeadlineView has the final say.
    if (view === 'overdue') conditions.push(lte(occurrence.dueOn, addDays(today, -1)));
    if (view === 'within7') {
      conditions.push(
        gte(occurrence.dueOn, today),
        lte(occurrence.dueOn, addDays(today, DUE_SOON_DAYS)),
      );
    }
    if (view === 'within30') {
      conditions.push(
        gte(occurrence.dueOn, today),
        lte(occurrence.dueOn, addDays(today, DUE_MONTH_DAYS)),
      );
    }
    if (view === 'undated') conditions.push(isNull(occurrence.dueOn));
    const fetched = await selectDeadlines(tx, conditions, view === 'closed', limit + 1);
    const rows = fetched.filter((r) => inDeadlineView(r, view, today));
    return {
      rows: rows.slice(0, limit),
      truncated: rows.length > limit,
    };
  });
}

/** Overdue first, then the next ones due; at most ATTENTION_LIMIT rows. */
function needingAttention(rows: DeadlineRow[], today: CivilDate) {
  return rows
    .filter((r) => inDeadlineView(r, 'overdue', today) || inDeadlineView(r, 'within7', today))
    .slice(0, ATTENTION_LIMIT);
}

/** Draft obligations that cannot be activated yet because a PIC or a date is missing. */
async function incompleteObligations(tx: Tx) {
  const where = and(
    isNull(obligation.archivedAt),
    eq(obligation.status, 'draft'),
    or(
      isNull(obligation.picUserId),
      isNull(obligation.firstDueOn),
      isNull(obligation.businessDayRule),
    ),
  );
  return tx
    .select({
      id: obligation.id,
      number: obligation.number,
      title: obligation.title,
      missingPic: isNull(obligation.picUserId).mapWith(Boolean),
      missingDate: or(isNull(obligation.firstDueOn), isNull(obligation.businessDayRule))!.mapWith(
        Boolean,
      ),
    })
    .from(obligation)
    .where(where)
    .orderBy(asc(obligation.number));
}

/** Company-wide view for Compliance, admins, auditors and viewers. */
export async function getComplianceDashboard(db: Db, tenantId: string, today: CivilDate) {
  return withTenant(db, tenantId, async (tx) => {
    const [rows, incomplete] = await Promise.all([
      selectDeadlines(tx, filterConditions({}, OUTSTANDING_STATUSES), false),
      incompleteObligations(tx),
    ]);
    const byDepartment = summarizeDeadlines(rows, today, (r) => ({
      key: r.departmentId,
      label: r.departmentName,
    }));
    const byPic = summarizeDeadlines(rows, today, (r) => ({ key: r.picUserId, label: r.picName }));
    return {
      total: byDepartment.total,
      byDepartment: byDepartment.groups,
      byPic: byPic.groups,
      attention: needingAttention(rows, today),
      incomplete: {
        count: incomplete.length,
        missingPic: incomplete.filter((o) => o.missingPic).length,
        missingDate: incomplete.filter((o) => o.missingDate).length,
        rows: incomplete.slice(0, ATTENTION_LIMIT),
      },
    };
  });
}

/**
 * A person's own deadlines (as PIC or backup PIC) and a summary of their
 * department, if their membership names one.
 */
export async function getMyDashboard(db: Db, tenantId: string, userId: string, today: CivilDate) {
  return withTenant(db, tenantId, async (tx) => {
    const [mine, [member]] = await Promise.all([
      selectDeadlines(
        tx,
        filterConditions({ assigneeUserId: userId }, OUTSTANDING_STATUSES),
        false,
      ),
      tx
        .select({ departmentId: membership.departmentId, departmentName: department.name })
        .from(membership)
        .leftJoin(department, eq(department.id, membership.departmentId))
        .where(and(eq(membership.userId, userId), isNull(membership.archivedAt))),
    ]);
    const my = summarizeDeadlines(mine, today);
    let departmentSummary = null;
    if (member?.departmentId) {
      const rows = await selectDeadlines(
        tx,
        filterConditions({ departmentId: member.departmentId }, OUTSTANDING_STATUSES),
        false,
      );
      const summary = summarizeDeadlines(rows, today, (r) => ({
        key: r.picUserId,
        label: r.picName,
      }));
      departmentSummary = {
        id: member.departmentId,
        name: member.departmentName,
        total: summary.total,
        byPic: summary.groups,
      };
    }
    return { total: my.total, rows: mine.slice(0, 50), department: departmentSummary };
  });
}
