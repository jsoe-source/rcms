/**
 * Builds the evidence pack ZIP (S6.3, ADR 0043):
 *
 *   index.pdf                       what is in the pack, per deadline, with sources and AI decisions
 *   manifest.csv                    every file with its SHA-256, size and who added it
 *   evidence/<OBL-0001_due>/<file>  the evidence files as uploaded
 *   letters/<number>.pdf            final letters (cover notes and responses), never drafts
 *
 * Labels arrive already translated. File contents come through `read`, so
 * tests use in-memory storage and the route uses Supabase Storage. A file
 * that cannot be read is listed as missing rather than failing the pack.
 */
import { createHash } from 'node:crypto';
import {
  deadlineFolder,
  obligationCode,
  toCsv,
  zipSafeName,
  ZipPaths,
  type CivilDate,
} from '@rcms/core';
import JSZip from 'jszip';
import { renderTablesPdf, type PdfTable } from '../reports/pdf';
import type { PackContents } from './service';

export interface PackText {
  title: string;
  /** Lines under the title: period, filter, who generated it and when. */
  meta: string[];
  headings: { deadlines: string; sources: string; ai: string; letters: string; files: string };
  columns: {
    obligation: string;
    due: string;
    status: string;
    pic: string;
    history: string;
    files: string;
    source: string;
    clause: string;
    origin: string;
    kind: string;
    decision: string;
    decidedBy: string;
    number: string;
    date: string;
    subject: string;
    finalizedBy: string;
    path: string;
    size: string;
    sha256: string;
    addedBy: string;
    note: string;
  };
  empty: string;
  missing: string;
  undated: string;
  status: (status: string) => string;
  action: (action: string) => string;
  origin: (origin: string) => string;
  aiKind: (kind: string) => string;
  aiStatus: (status: string) => string;
  dateTime: (d: Date) => string;
  day: (d: CivilDate) => string;
  pageLabel: (page: number, pages: number) => string;
}

export interface PackDeps {
  read: (storageKey: string) => Promise<Uint8Array | null>;
  /** The final letter as PDF, or null when it can no longer be rendered. */
  renderLetter: (letterId: string) => Promise<Uint8Array | null>;
}

/** Longest clause excerpt shown in the index; the full text stays in RCMS. */
const CLAUSE_EXCERPT = 1_200;
/** Files read from storage at the same time. */
const READ_CONCURRENCY = 4;

const kb = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1048576).toFixed(1)} MB`;

const excerpt = (s: string) =>
  s.length > CLAUSE_EXCERPT ? `${s.slice(0, CLAUSE_EXCERPT).trimEnd()} [...]` : s;

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>) {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export async function buildEvidencePack(contents: PackContents, deps: PackDeps, text: PackText) {
  const zip = new JSZip();
  const paths = new ZipPaths();
  paths.take('', 'index.pdf');
  paths.take('', 'manifest.csv');
  const code = new Map(
    contents.deadlines.map((d) => [d.obligationId, obligationCode(d.obligationNumber)]),
  );
  const folderOf = new Map(
    contents.deadlines.map((d) => [
      d.id,
      `evidence/${deadlineFolder(obligationCode(d.obligationNumber), d.dueOn, d.nominalOn)}`,
    ]),
  );

  // Evidence files.
  const fileRows = await mapLimit(contents.files, READ_CONCURRENCY, async (f) => {
    const path = paths.take(folderOf.get(f.occurrenceId)!, zipSafeName(f.fileName));
    const bytes = await deps.read(f.storageKey);
    // A file whose bytes no longer match its recorded hash is not shipped as evidence.
    const intact = bytes !== null && createHash('sha256').update(bytes).digest('hex') === f.sha256;
    if (intact) zip.file(path, bytes, { binary: true, date: f.createdAt });
    return { f, path, intact };
  });
  const missing = fileRows.filter((r) => !r.intact).length;

  // Final letters.
  const letterRows = await mapLimit(contents.letters, READ_CONCURRENCY, async (l) => {
    const name = zipSafeName(`${l.letterNumber ?? l.subject}.pdf`, 'letter.pdf');
    const path = paths.take('letters', name);
    const bytes = await deps.renderLetter(l.id);
    if (bytes) zip.file(path, bytes, { binary: true, date: l.finalizedAt ?? new Date() });
    return { l, path, ok: bytes !== null };
  });

  const c = text.columns;
  const filesPerDeadline = new Map<string, number>();
  for (const r of fileRows) {
    filesPerDeadline.set(r.f.occurrenceId, (filesPerDeadline.get(r.f.occurrenceId) ?? 0) + 1);
  }
  const historyOf = (occurrenceId: string) =>
    contents.flow
      .filter((e) => e.occurrenceId === occurrenceId)
      .map((e) => {
        const note = (e.after as { note?: string | null } | null)?.note;
        return `${text.action(e.action)}: ${e.actorName ?? '-'}, ${text.dateTime(e.occurredAt)}${note ? ` ("${note}")` : ''}`;
      })
      .join('\n');

  const deadlinesTable: PdfTable = {
    heading: text.headings.deadlines,
    columns: [c.obligation, c.due, c.status, c.pic, c.history, c.files],
    widths: [24, 9, 9, 11, 38, 6],
    empty: text.empty,
    rows: contents.deadlines.map((d) => [
      `${obligationCode(d.obligationNumber)} ${d.title}${d.departmentName ? `\n${d.departmentName}` : ''}`,
      d.dueOn ? text.day(d.dueOn) : `${text.undated} (${text.day(d.nominalOn)})`,
      text.status(d.status),
      d.picName ?? '-',
      historyOf(d.id) || '-',
      String(filesPerDeadline.get(d.id) ?? 0),
    ]),
  };

  const originOf = new Map(contents.deadlines.map((d) => [d.obligationId, d.origin]));
  const sourcesTable: PdfTable = {
    heading: text.headings.sources,
    columns: [c.obligation, c.origin, c.source, c.clause],
    widths: [14, 10, 20, 56],
    empty: text.empty,
    rows: [...contents.sources]
      .sort((a, b) =>
        (code.get(a.obligationId) ?? '').localeCompare(code.get(b.obligationId) ?? ''),
      )
      .map((s) => [
        code.get(s.obligationId) ?? '-',
        text.origin(originOf.get(s.obligationId) ?? 'manual'),
        s.documentTitle
          ? `${s.documentTitle}${s.documentReference ? `\n${s.documentReference}` : ''}`
          : '-',
        s.clauseText
          ? `${s.clauseReference}${s.clauseHeading ? ` ${s.clauseHeading}` : ''}\n${excerpt(s.clauseText)}`
          : '-',
      ]),
  };

  const aiTable: PdfTable = {
    heading: text.headings.ai,
    columns: [c.obligation, c.kind, c.decision, c.decidedBy, c.note],
    widths: [14, 18, 12, 30, 26],
    empty: text.empty,
    rows: contents.aiDecisions.map((s) => [
      (s.obligationId && code.get(s.obligationId)) || '-',
      text.aiKind(s.kind),
      text.aiStatus(s.status),
      `${s.decidedByName ?? '-'}${s.decidedAt ? `, ${text.dateTime(s.decidedAt)}` : ''}`,
      s.decisionNote ?? '',
    ]),
  };

  const lettersTable: PdfTable = {
    heading: text.headings.letters,
    columns: [c.number, c.date, c.subject, c.finalizedBy, c.path],
    widths: [18, 10, 30, 20, 22],
    empty: text.empty,
    rows: letterRows.map(({ l, path, ok }) => [
      l.letterNumber ?? '-',
      l.letterDate ? text.day(l.letterDate) : '-',
      l.subject,
      `${l.finalizedByName ?? '-'}${l.finalizedAt ? `, ${text.dateTime(l.finalizedAt)}` : ''}`,
      ok ? path : text.missing,
    ]),
  };

  const filesTable: PdfTable = {
    heading: text.headings.files,
    columns: [c.path, c.size, c.addedBy, c.sha256],
    widths: [36, 7, 22, 35],
    empty: text.empty,
    rows: fileRows.map(({ f, path, intact }) => [
      intact ? path : `${path} (${text.missing})`,
      kb(f.sizeBytes),
      `${f.createdByName ?? '-'}, ${text.dateTime(f.createdAt)}`,
      f.sha256,
    ]),
  };

  const index = await renderTablesPdf({
    title: text.title,
    meta: text.meta,
    note: missing ? `${text.missing}: ${missing}` : null,
    tables: [deadlinesTable, sourcesTable, aiTable, lettersTable, filesTable],
    pageLabel: text.pageLabel,
  });
  zip.file('index.pdf', index, { binary: true });

  const manifest = toCsv([
    [c.path, c.obligation, c.due, c.size, c.sha256, c.addedBy, c.date, c.note],
    ...fileRows.map(({ f, path, intact }) => {
      const d = contents.deadlines.find((x) => x.id === f.occurrenceId)!;
      return [
        path,
        obligationCode(d.obligationNumber),
        d.dueOn ?? '',
        String(f.sizeBytes),
        f.sha256,
        f.createdByName ?? '',
        f.createdAt.toISOString(),
        intact ? (f.description ?? '') : text.missing,
      ];
    }),
    ...letterRows.map(({ l, path, ok }) => [
      path,
      (letterObligation(contents, l) && code.get(letterObligation(contents, l)!)) || '',
      '',
      '',
      '',
      l.finalizedByName ?? '',
      l.finalizedAt?.toISOString() ?? '',
      ok ? l.subject : text.missing,
    ]),
  ]);
  zip.file('manifest.csv', manifest);

  return { zip, missing, letters: letterRows.filter((r) => r.ok).length };
}

function letterObligation(contents: PackContents, l: PackContents['letters'][number]) {
  const d = contents.deadlines.find((x) =>
    l.occurrenceId ? x.id === l.occurrenceId : x.regulatoryEventId === l.regulatoryEventId,
  );
  return d?.obligationId ?? null;
}
