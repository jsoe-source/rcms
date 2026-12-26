import { Readable } from 'node:stream';
import { EVIDENCE_PACK_MAX_DAYS } from '@rcms/core';
import { getFormatter, getTranslations } from 'next-intl/server';
import { NextResponse } from 'next/server';
import { requirePermission } from '@/lib/authorize';
import { NO_DEPARTMENT } from '@/lib/dashboard/service';
import { getDb } from '@/lib/db';
import { createSupabaseStorage } from '@/lib/documents/supabase-storage';
import {
  getPackContents,
  packLimitLabel,
  parsePackParams,
  recordPackExport,
} from '@/lib/evidence-pack/service';
import { buildEvidencePack, type PackText } from '@/lib/evidence-pack/zip';
import { renderPdf } from '@/lib/letters/export';
import { getLetter } from '@/lib/letters/outgoing';
import { obligationFormOptions } from '@/lib/obligations/service';

export const dynamic = 'force-dynamic';
/** Reading files from storage and zipping them can take a while for a big pack. */
export const maxDuration = 300;

/**
 * Downloads the evidence pack ZIP (S6.3, ADR 0043). Needs `report.export`.
 * The ZIP is streamed, so the hosting response size limit for buffered
 * responses does not apply; the pack's own size limits keep one run short.
 * Every download is recorded in the audit trail before the stream starts.
 */
export async function GET(request: Request) {
  const session = await requirePermission('report.export');
  const search = Object.fromEntries(new URL(request.url).searchParams);
  const p = parsePackParams(search);
  const t = await getTranslations('evidencePack');
  if (!p.period.ok) {
    return new NextResponse(
      t(`periodProblems.${p.period.problem}`, { days: EVIDENCE_PACK_MAX_DAYS }),
      {
        status: 400,
      },
    );
  }
  const db = getDb();
  const range = { from: p.period.from, to: p.period.to, departmentId: p.departmentId };
  const [contents, tObl, fmt, options] = await Promise.all([
    getPackContents(db, session.tenantId, range),
    getTranslations('obligations'),
    getFormatter(),
    obligationFormOptions(db, session.tenantId),
  ]);
  if (contents.problem) {
    return new NextResponse(
      t(`sizeProblems.${contents.problem}`, { limit: packLimitLabel(contents.problem) }),
      { status: 413 },
    );
  }

  const day = (d: string) =>
    fmt.dateTime(new Date(`${d}T00:00:00Z`), { dateStyle: 'medium', timeZone: 'UTC' });
  const dateTime = (d: Date) =>
    `${fmt.dateTime(d, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' })} WIB`;
  const department =
    p.departmentId === NO_DEPARTMENT
      ? t('filters.noDepartment')
      : (options.departments.find((d) => d.id === p.departmentId)?.name ?? null);
  const text: PackText = {
    title: `${session.tenantName}: ${t('pdf.title')}`,
    meta: [
      t('pdf.period', { from: day(range.from), to: day(range.to) }),
      department ? t('pdf.department', { name: department }) : t('pdf.allDepartments'),
      t('pdf.generated', {
        date: dateTime(new Date()),
        name: session.user.fullName ?? session.user.email,
      }),
    ],
    headings: {
      deadlines: t('headings.deadlines'),
      sources: t('headings.sources'),
      ai: t('headings.ai'),
      letters: t('headings.letters'),
      files: t('headings.files'),
    },
    columns: Object.fromEntries(
      (
        [
          'obligation',
          'due',
          'status',
          'pic',
          'history',
          'files',
          'source',
          'clause',
          'origin',
          'kind',
          'decision',
          'decidedBy',
          'number',
          'date',
          'subject',
          'finalizedBy',
          'path',
          'size',
          'sha256',
          'addedBy',
          'note',
        ] as const
      ).map((k) => [k, t(`columns.${k}`)]),
    ) as PackText['columns'],
    empty: t('pdf.empty'),
    missing: t('pdf.missing'),
    undated: t('pdf.undated'),
    status: (s) => tObl(`occurrences.statuses.${s}` as 'occurrences.statuses.open'),
    action: (a) => t(`flow.${a.replace('.', '__')}` as 'flow.occurrence__started'),
    origin: (o) => tObl(`origins.${o}` as 'origins.manual'),
    aiKind: (k) => t(`aiKinds.${k}` as 'aiKinds.obligation'),
    aiStatus: (s) => t(`aiStatuses.${s}` as 'aiStatuses.accepted'),
    dateTime,
    day,
    pageLabel: (page, pages) => t('pdf.page', { page, pages }),
  };

  const storage = createSupabaseStorage();
  const pack = await buildEvidencePack(
    contents,
    {
      read: (key) => storage.read(key),
      renderLetter: async (id) => {
        const found = await getLetter(db, session.tenantId, id);
        if (!found?.layout || !found.template || found.letter.status !== 'final') return null;
        return renderPdf(found.layout, { draft: false, logo: found.template.logo });
      },
    },
    text,
  );
  await recordPackExport(db, { tenantId: session.tenantId, userId: session.user.id }, range, {
    ...contents.totals,
    missing: pack.missing,
  });

  // JSZip emits an old-style stream; wrap() turns it into a Node Readable for toWeb().
  const stream = pack.zip.generateNodeStream({
    type: 'nodebuffer',
    streamFiles: true,
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  return new NextResponse(Readable.toWeb(new Readable().wrap(stream)) as ReadableStream, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="evidence-pack-${range.from}-to-${range.to}.zip"`,
      'Cache-Control': 'no-store',
    },
  });
}
