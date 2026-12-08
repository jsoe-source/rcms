/**
 * Spreadsheet import of obligations (M1, S2.6). The same function builds the
 * preview and, inside the import transaction, checks the file again, so what
 * gets saved is exactly what the preview showed for the data at that moment.
 * Deterministic: no model is involved. Each created obligation is audited
 * (origin "import", with its line in the file).
 */
import {
  activationProblems,
  CsvError,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  indonesiaCalendar,
  mapHeader,
  nextOccurrence,
  parseCsv,
  readImportRow,
  type BusinessDayRule,
  type CivilDate,
  type CollectiveLeavePolicy,
  type Frequency,
  type HeaderProblem,
  type ImportRow,
  type RiskRating,
  type RowProblem,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { eq, isNull } from 'drizzle-orm';
import { type Clock, companyPolicy, todayOf } from '../occurrences/service';
import {
  activateInTx,
  type Actor,
  insertObligations,
  obligationInput,
  type ParsedInput,
} from './service';

const { appUser, department, legalEntity, membership, obligation } = schema;

export type ImportFileProblem =
  | { code: 'empty' }
  | { code: 'too_large'; limit: number }
  | { code: 'too_many_rows'; limit: number }
  | { code: 'unclosed_quote' }
  | HeaderProblem;

export type ImportRowError =
  | RowProblem
  | 'entity_unknown'
  | 'entity_required'
  | 'department_unknown'
  | 'department_ambiguous'
  | 'pic_unknown'
  | 'backup_unknown'
  | 'backup_same_as_pic';

export type ImportRowWarning =
  /** The same title appears earlier in the file. */
  | 'duplicate_in_file'
  /** An obligation with this title already exists. */
  | 'duplicate_existing'
  /** Activation was asked for, but the row lacks a PIC, date or rule, or the cuti bersama setting. */
  | 'stays_draft'
  /** A one-off obligation whose date has passed: it will have no upcoming deadline. */
  | 'no_upcoming_due';

export type NextDue =
  | { kind: 'date'; dueOn: CivilDate; nominalOn: CivilDate }
  /** The holiday list does not cover that year yet. */
  | { kind: 'pending_calendar'; year: string }
  /** A moving business-day rule needs the company's cuti bersama choice first. */
  | { kind: 'needs_policy' }
  /** The schedule has ended (a one-off date in the past). */
  | { kind: 'none' }
  /** No first due date or business-day rule yet. */
  | { kind: 'incomplete' };

export interface ImportPreviewRow {
  line: number;
  title: string;
  legalEntityName: string | null;
  departmentName: string | null;
  picName: string | null;
  backupPicName: string | null;
  frequency: Frequency | null;
  firstDueOn: CivilDate | null;
  businessDayRule: BusinessDayRule | null;
  riskRating: RiskRating | null;
  nextDue: NextDue;
  errors: ImportRowError[];
  warnings: ImportRowWarning[];
  willActivate: boolean;
}

export interface ImportPreview {
  fileProblems: ImportFileProblem[];
  ignoredColumns: string[];
  rows: ImportPreviewRow[];
  counts: { total: number; valid: number; invalid: number; activate: number };
  /** Whether the company still has to choose its cuti bersama treatment. */
  needsPolicy: boolean;
}

interface CheckedRow {
  preview: ImportPreviewRow;
  data: ParsedInput | null;
}

const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** The company's records that rows refer to, loaded once per check. */
async function lookups(tx: Tx) {
  const [entities, departments, members, existing] = await Promise.all([
    tx
      .select({ id: legalEntity.id, name: legalEntity.name })
      .from(legalEntity)
      .where(isNull(legalEntity.archivedAt)),
    tx
      .select({ id: department.id, name: department.name, legalEntityId: department.legalEntityId })
      .from(department)
      .where(isNull(department.archivedAt)),
    tx
      .select({ id: appUser.id, email: appUser.email, name: appUser.fullName })
      .from(membership)
      .innerJoin(appUser, eq(appUser.id, membership.userId))
      .where(isNull(membership.archivedAt)),
    tx.select({ title: obligation.title }).from(obligation).where(isNull(obligation.archivedAt)),
  ]);
  return {
    entities,
    departments,
    membersByEmail: new Map(members.map((m) => [m.email.toLowerCase(), m])),
    existingTitles: new Set(existing.map((o) => key(o.title))),
  };
}

function nextDueOf(
  row: Pick<ImportRow, 'frequency' | 'firstDueOn' | 'businessDayRule'>,
  policy: CollectiveLeavePolicy | null,
  today: CivilDate,
): NextDue {
  if (!row.frequency || !row.firstDueOn || !row.businessDayRule) return { kind: 'incomplete' };
  if (row.businessDayRule !== 'keep' && !policy) return { kind: 'needs_policy' };
  const next = nextOccurrence(
    { frequency: row.frequency, firstDueOn: row.firstDueOn, businessDayRule: row.businessDayRule },
    today,
    indonesiaCalendar(policy),
  );
  if (!next) return { kind: 'none' };
  if (!next.dueOn) return { kind: 'pending_calendar', year: next.nominalOn.slice(0, 4) };
  return { kind: 'date', dueOn: next.dueOn, nominalOn: next.nominalOn };
}

async function check(
  tx: Tx,
  tenantId: string,
  text: string,
  opts: { activate: boolean; today: CivilDate },
): Promise<{ preview: ImportPreview; checked: CheckedRow[] }> {
  const policy = await companyPolicy(tx, tenantId);
  const empty = (fileProblems: ImportFileProblem[], ignoredColumns: string[] = []) => ({
    preview: {
      fileProblems,
      ignoredColumns,
      rows: [],
      counts: { total: 0, valid: 0, invalid: 0, activate: 0 },
      needsPolicy: !policy,
    },
    checked: [],
  });
  if (new TextEncoder().encode(text).length > IMPORT_MAX_BYTES) {
    return empty([{ code: 'too_large', limit: IMPORT_MAX_BYTES }]);
  }
  let parsed;
  try {
    parsed = parseCsv(text);
  } catch (e) {
    if (e instanceof CsvError) return empty([{ code: 'unclosed_quote' }]);
    throw e;
  }
  const [header, ...body] = parsed;
  if (!header || body.length === 0) return empty([{ code: 'empty' }]);
  if (body.length > IMPORT_MAX_ROWS)
    return empty([{ code: 'too_many_rows', limit: IMPORT_MAX_ROWS }]);
  const { columns, ignored, problems } = mapHeader(header.fields);
  if (problems.length) return empty(problems, ignored);

  const data = await lookups(tx);
  const seenTitles = new Set<string>();
  const checked: CheckedRow[] = body.map(({ line, fields }) => {
    const { row, problems: cellProblems } = readImportRow(fields, columns);
    const errors: ImportRowError[] = [...cellProblems];
    const warnings: ImportRowWarning[] = [];

    // Legal entity: by name, or the only one the company has.
    let entity: { id: string; name: string } | undefined;
    if (row.legalEntity) {
      entity = data.entities.find((e) => key(e.name) === key(row.legalEntity!));
      if (!entity) errors.push('entity_unknown');
    } else if (data.entities.length === 1) {
      entity = data.entities[0];
    } else {
      errors.push('entity_required');
    }

    // Department: by name, within the row's legal entity when one is known.
    let dept: { id: string; name: string } | undefined;
    if (row.department) {
      const matches = data.departments.filter(
        (d) => key(d.name) === key(row.department!) && (!entity || d.legalEntityId === entity.id),
      );
      if (matches.length === 1) dept = matches[0];
      else errors.push(matches.length ? 'department_ambiguous' : 'department_unknown');
    }

    const pic = row.picEmail ? data.membersByEmail.get(row.picEmail) : undefined;
    if (row.picEmail && !pic && !cellProblems.includes('email_invalid')) errors.push('pic_unknown');
    const backup = row.backupPicEmail ? data.membersByEmail.get(row.backupPicEmail) : undefined;
    if (row.backupPicEmail && !backup && !cellProblems.includes('email_invalid')) {
      errors.push('backup_unknown');
    }
    if (pic && backup && pic.id === backup.id) errors.push('backup_same_as_pic');

    const titleKey = key(row.title);
    if (row.title) {
      if (seenTitles.has(titleKey)) warnings.push('duplicate_in_file');
      if (data.existingTitles.has(titleKey)) warnings.push('duplicate_existing');
      seenTitles.add(titleKey);
    }

    const nextDue = nextDueOf(row, policy, opts.today);
    if (nextDue.kind === 'none') warnings.push('no_upcoming_due');

    let parsedInput: ParsedInput | null = null;
    if (errors.length === 0) {
      parsedInput = obligationInput.parse({
        title: row.title,
        description: row.description,
        legalEntityId: entity!.id,
        departmentId: dept?.id ?? null,
        picUserId: pic?.id ?? null,
        backupPicUserId: backup?.id ?? null,
        frequency: row.frequency!,
        firstDueOn: row.firstDueOn,
        businessDayRule: row.businessDayRule,
        riskRating: row.riskRating!,
        evidenceRequired: row.evidenceRequired,
      });
    }
    let willActivate = false;
    if (opts.activate && parsedInput) {
      const missing = activationProblems(parsedInput, { collectiveLeavePolicy: policy });
      willActivate = missing.length === 0;
      if (!willActivate) warnings.push('stays_draft');
    }

    return {
      data: parsedInput,
      preview: {
        line,
        title: row.title,
        legalEntityName: entity?.name ?? row.legalEntity,
        departmentName: dept?.name ?? row.department,
        picName: pic?.name ?? row.picEmail,
        backupPicName: backup?.name ?? row.backupPicEmail,
        frequency: row.frequency,
        firstDueOn: row.firstDueOn,
        businessDayRule: row.businessDayRule,
        riskRating: row.riskRating,
        nextDue,
        errors,
        warnings,
        willActivate,
      },
    };
  });

  const valid = checked.filter((c) => c.data).length;
  return {
    preview: {
      fileProblems: [],
      ignoredColumns: ignored,
      rows: checked.map((c) => c.preview),
      counts: {
        total: checked.length,
        valid,
        invalid: checked.length - valid,
        activate: checked.filter((c) => c.preview.willActivate).length,
      },
      needsPolicy: !policy,
    },
    checked,
  };
}

/** Reads and checks a file without saving anything. */
export async function previewImport(
  db: Db,
  tenantId: string,
  text: string,
  opts: { activate: boolean },
  clock: Clock = {},
): Promise<ImportPreview> {
  return withTenant(db, tenantId, async (tx) => {
    const { preview } = await check(tx, tenantId, text, { ...opts, today: todayOf(clock) });
    return preview;
  });
}

export class ImportError extends Error {
  constructor(readonly preview: ImportPreview) {
    super('Import rejected');
    this.name = 'ImportError';
  }
}

/**
 * Saves the rows without errors, in one transaction, and activates the ones
 * the preview marked. Rows with errors are skipped. Throws ImportError when
 * the file itself cannot be used or no row is valid.
 */
export async function importObligations(
  db: Db,
  actor: Actor,
  text: string,
  opts: { activate: boolean },
  clock: Clock = {},
) {
  const today = todayOf(clock);
  return withTenant(db, actor.tenantId, async (tx) => {
    const { preview, checked } = await check(tx, actor.tenantId, text, { ...opts, today });
    if (preview.fileProblems.length || preview.counts.valid === 0) throw new ImportError(preview);
    const toCreate = checked.filter((c) => c.data);
    const rows = await insertObligations(
      tx,
      actor,
      toCreate.map((c) => ({ data: c.data!, audit: { importLine: c.preview.line } })),
      'import',
    );
    const policy = await companyPolicy(tx, actor.tenantId);
    let activated = 0;
    for (const [i, row] of rows.entries()) {
      if (!toCreate[i]!.preview.willActivate) continue;
      await activateInTx(tx, actor, row, policy, today);
      activated++;
    }
    return {
      created: rows.length,
      activated,
      skipped: preview.counts.invalid,
      firstNumber: rows[0]?.number ?? null,
      lastNumber: rows.at(-1)?.number ?? null,
    };
  });
}
