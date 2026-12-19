/**
 * Overdue and upcoming reports (M8, S6.2, docs/modules/reports.md, ADR 0042).
 * Read-only views over the deadline list, with CSV and PDF export. Each export
 * is audited (who, which report, which filters, how many rows); the file
 * itself is not kept.
 */
import { recordAudit } from '@rcms/audit';
import {
  type CivilDate,
  daysUntil,
  groupByDepartment,
  isReportKind,
  parseUpcomingWindow,
  type ReportKind,
  reportRange,
  type UpcomingWindow,
} from '@rcms/core';
import { type Db, withTenant } from '@rcms/db';
import { type DeadlineFilters, listDeadlines, parseDeadlineFilters } from '../dashboard/service';

/** Most rows a report shows on screen. */
export const REPORT_SCREEN_LIMIT = 500;
/** Most rows an export holds. */
export const REPORT_EXPORT_LIMIT = 5_000;

export interface ReportParams {
  kind: ReportKind;
  window: UpcomingWindow;
  departmentId?: string;
  picUserId?: string;
  risk?: DeadlineFilters['risk'];
}

export interface Actor {
  tenantId: string;
  userId: string;
}

/** Turns raw search params into report parameters, dropping anything invalid. */
export function parseReportParams(params: Record<string, string | undefined>): ReportParams {
  const f = parseDeadlineFilters({
    department: params.department,
    pic: params.pic,
    risk: params.risk,
  });
  return {
    kind: isReportKind(params.report) ? params.report : 'overdue',
    window: parseUpcomingWindow(params.window),
    ...(f.departmentId ? { departmentId: f.departmentId } : {}),
    ...(f.picUserId ? { picUserId: f.picUserId } : {}),
    ...(f.risk ? { risk: f.risk } : {}),
  };
}

/** The report's rows (earliest due first), counts per department, and whether rows were cut. */
export async function getReport(
  db: Db,
  tenantId: string,
  p: ReportParams,
  today: CivilDate,
  limit = REPORT_SCREEN_LIMIT,
) {
  const range = reportRange(p.kind, today, p.window);
  const filters: DeadlineFilters = {
    view: p.kind === 'overdue' ? 'overdue' : 'outstanding',
    departmentId: p.departmentId,
    picUserId: p.picUserId,
    risk: p.risk,
    ...(range.from ? { from: range.from } : {}),
    to: range.to,
  };
  const { rows, truncated } = await listDeadlines(db, tenantId, filters, today, limit);
  const withDays = rows.map((r) => ({
    ...r,
    daysUntil: r.dueOn ? daysUntil(r.dueOn, today) : null,
  }));
  return { range, rows: withDays, truncated, groups: groupByDepartment(rows) };
}

export type ReportRow = Awaited<ReturnType<typeof getReport>>['rows'][number];

/** Records that someone exported a report. */
export async function recordReportExport(
  db: Db,
  actor: Actor,
  p: ReportParams,
  format: 'csv' | 'pdf',
  rowCount: number,
  truncated: boolean,
) {
  await withTenant(db, actor.tenantId, (tx) =>
    recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'report.exported',
      entityType: 'tenant',
      entityId: actor.tenantId,
      after: {
        report: p.kind,
        ...(p.kind === 'upcoming' ? { window: p.window } : {}),
        filters: {
          departmentId: p.departmentId ?? null,
          picUserId: p.picUserId ?? null,
          risk: p.risk ?? null,
        },
        format,
        rows: rowCount,
        truncated,
      },
    }),
  );
}
