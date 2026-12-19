import { jakartaToday, obligationCode, toCsv } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { getDb } from '@/lib/db';
import { obligationFormOptions } from '@/lib/obligations/service';
import { renderReportPdf } from '@/lib/reports/pdf';
import {
  getReport,
  parseReportParams,
  recordReportExport,
  REPORT_EXPORT_LIMIT,
} from '@/lib/reports/service';

export const dynamic = 'force-dynamic';

/**
 * Downloads an overdue or upcoming report as CSV or PDF (S6.2). Needs
 * `report.export`; every download is recorded in the audit trail.
 */
export async function GET(request: Request) {
  const session = await requirePermission('report.export');
  const search = Object.fromEntries(new URL(request.url).searchParams);
  const format = search.format === 'pdf' ? 'pdf' : 'csv';
  const p = parseReportParams(search);
  const today = jakartaToday(new Date());
  const db = getDb();
  const [t, tObl, fmt, report, options] = await Promise.all([
    getTranslations('reports'),
    getTranslations('obligations'),
    getFormatter(),
    getReport(db, session.tenantId, p, today, REPORT_EXPORT_LIMIT),
    obligationFormOptions(db, session.tenantId),
  ]);
  await recordReportExport(
    db,
    { tenantId: session.tenantId, userId: session.user.id },
    p,
    format,
    report.rows.length,
    report.truncated,
  );

  const columns = [
    t('columns.number'),
    t('columns.obligation'),
    t('columns.department'),
    t('columns.pic'),
    t('columns.risk'),
    t('columns.due'),
    t('columns.days'),
    t('columns.status'),
  ];
  const base = `${p.kind}-${p.kind === 'upcoming' ? `${p.window}d-` : ''}${today}`;

  if (format === 'csv') {
    // Raw values for spreadsheets: ISO dates and a signed day count.
    const csv = toCsv([
      columns,
      ...report.rows.map((r) => [
        obligationCode(r.number),
        r.title,
        r.departmentName ?? '',
        r.picName ?? '',
        tObl(`risks.${r.riskRating}`),
        r.dueOn ?? '',
        r.daysUntil ?? '',
        tObl(`occurrences.statuses.${r.status}`),
      ]),
    ]);
    return new NextResponse(csv, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${base}.csv"`,
        'Cache-Control': 'no-store',
      },
    });
  }

  const day = (d: string) =>
    fmt.dateTime(new Date(`${d}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const department =
    p.departmentId === 'none'
      ? t('noDepartment')
      : options.departments.find((d) => d.id === p.departmentId)?.name;
  const pic = options.members.find((m) => m.id === p.picUserId)?.name;
  const filters = [
    department ? `${t('filters.department')}: ${department}` : null,
    pic ? `${t('filters.pic')}: ${pic}` : null,
    p.risk ? `${t('filters.risk')}: ${tObl(`risks.${p.risk}`)}` : null,
  ].filter(Boolean);
  const now = fmt.dateTime(new Date(), {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Jakarta',
  });
  const bytes = await renderReportPdf({
    title: `${session.tenantName}: ${t(`kinds.${p.kind}`)}`,
    meta: [
      `${t('asOf', { date: day(today) })} · ${
        report.range.from
          ? t('range', { from: day(report.range.from), to: day(report.range.to) })
          : t('rangeOverdue', { date: day(today) })
      } · ${t('total', { count: report.rows.length })}`,
      t('pdf.filters', { filters: filters.length ? filters.join(', ') : t('pdf.none') }),
      t('pdf.generated', { date: `${now} WIB`, name: session.user.fullName ?? session.user.email }),
    ],
    note: report.truncated ? t('pdf.truncated', { limit: REPORT_EXPORT_LIMIT }) : null,
    columns,
    widths: [9, 34, 14, 14, 7, 10, 10, 12],
    rows: report.rows.map((r) => [
      obligationCode(r.number),
      r.title,
      r.departmentName ?? t('noDepartment'),
      r.picName ?? t('noPic'),
      tObl(`risks.${r.riskRating}`),
      r.dueOn ? day(r.dueOn) : '—',
      r.daysUntil === null
        ? '—'
        : r.daysUntil < 0
          ? t('daysOverdue', { days: -r.daysUntil })
          : t('daysLeft', { days: r.daysUntil }),
      tObl(`occurrences.statuses.${r.status}`),
    ]),
    pageLabel: (page, pages) => t('pdf.page', { page, pages }),
  });
  return new NextResponse(bytes as BodyInit, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${base}.pdf"`,
      'Cache-Control': 'no-store',
    },
  });
}
