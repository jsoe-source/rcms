/**
 * Obligations (M1, S2.2): create, edit, activate and retire. Callers check
 * permissions first (requirePermission); everything here runs inside
 * withTenant() and audits its writes in the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import {
  activationProblems,
  BUSINESS_DAY_RULES,
  canTransition,
  FREQUENCIES,
  isEditable,
  parseReminderDays,
  type ActivationProblem,
  type CivilDate,
  type CollectiveLeavePolicy,
  type ObligationOrigin,
  type ObligationStatus,
  RISK_RATINGS,
  type RiskRating,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import {
  aliasedTable,
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  max,
  or,
  sql,
} from 'drizzle-orm';
import { z } from 'zod';
import {
  cancelOccurrences,
  type Clock,
  companyPolicy,
  ensureOccurrences,
  todayOf,
} from '../occurrences/service';

const {
  appUser,
  auditEvent,
  attachmentType,
  clause,
  documentAttachment,
  department,
  legalEntity,
  membership,
  obligation,
  occurrence,
  reminderPolicy,
  sourceDocument,
  staffLicense,
  person,
  certificationType,
  regulatoryEvent,
} = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type ObligationProblem =
  | 'not_found'
  | 'not_editable'
  | 'transition'
  | 'pic_not_member'
  | 'backup_same_as_pic'
  | 'entity_required'
  | 'conflict' // a linked document, clause or attachment does not fit
  | ActivationProblem;

export class ObligationError extends Error {
  constructor(readonly problems: ObligationProblem[]) {
    super(`Obligation rejected: ${problems.join(', ')}`);
    this.name = 'ObligationError';
  }
}

const optionalId = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => v || null);

const baseInput = z.object({
  title: z.string().trim().min(1).max(300),
  description: optionalText(5000),
  legalEntityId: optionalId,
  sourceDocumentId: optionalId,
  sourceClauseId: optionalId,
  /** Optional attachment of the source document, such as a report template (R8.3). */
  sourceAttachmentId: optionalId,
  departmentId: optionalId,
  picUserId: optionalId,
  backupPicUserId: optionalId,
  frequency: z.enum(FREQUENCIES),
  firstDueOn: z
    .union([z.iso.date(), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
  businessDayRule: z
    .union([z.enum(BUSINESS_DAY_RULES), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
  riskRating: z.enum(RISK_RATINGS),
  evidenceRequired: optionalText(2000),
  /**
   * Reminder schedule (S3.1): "default" follows the company schedule for the
   * risk rating, "none" sends no reminders, "custom" uses reminderDays
   * ("30, 7, 1"). Left out, the obligation keeps what it has.
   */
  reminderMode: z.enum(['default', 'custom', 'none']).optional(),
  reminderDays: z.string().max(200).optional(),
});
type BaseOutput = Omit<z.output<typeof baseInput>, 'reminderMode' | 'reminderDays'>;

export const obligationInput = baseInput.transform(
  (
    { reminderMode, reminderDays, ...rest },
    ctx,
  ): BaseOutput & { reminderDays?: number[] | null } => {
    if (reminderMode === 'default') return { ...rest, reminderDays: null };
    if (reminderMode === 'none') return { ...rest, reminderDays: [] };
    if (reminderMode === 'custom') {
      const days = parseReminderDays(reminderDays ?? '');
      if (!days?.length) {
        ctx.addIssue({ code: 'custom', message: 'reminder_days', path: ['reminderDays'] });
        return z.NEVER;
      }
      return { ...rest, reminderDays: days };
    }
    return rest;
  },
);
export type ObligationInput = z.input<typeof obligationInput>;
export type ParsedInput = z.output<typeof obligationInput>;
type ObligationRow = typeof obligation.$inferSelect;

/** Fields compared for "updated" audit events, in display order. */
const TRACKED = [
  'title',
  'description',
  'legalEntityId',
  'sourceDocumentId',
  'sourceClauseId',
  'sourceAttachmentId',
  'departmentId',
  'picUserId',
  'backupPicUserId',
  'frequency',
  'firstDueOn',
  'businessDayRule',
  'riskRating',
  'evidenceRequired',
  'reminderDays',
] as const;

/** Checks that only make sense against this tenant's data. */
export async function validate(tx: Tx, input: ParsedInput): Promise<ParsedInput> {
  const problems: ObligationProblem[] = [];
  if (input.backupPicUserId && input.backupPicUserId === input.picUserId) {
    problems.push('backup_same_as_pic');
  }
  const people = [input.picUserId, input.backupPicUserId].filter((v): v is string => !!v);
  if (people.length) {
    const members = await tx
      .select({ userId: membership.userId })
      .from(membership)
      .where(and(inArray(membership.userId, people), isNull(membership.archivedAt)));
    const found = new Set(members.map((m) => m.userId));
    if (people.some((p) => !found.has(p))) problems.push('pic_not_member');
  }
  let legalEntityId = input.legalEntityId;
  if (!legalEntityId) {
    // A company with exactly one legal entity does not need to choose.
    const entities = await tx
      .select({ id: legalEntity.id })
      .from(legalEntity)
      .where(isNull(legalEntity.archivedAt))
      .limit(2);
    if (entities.length === 1) legalEntityId = entities[0]!.id;
    else problems.push('entity_required');
  }
  // A clause implies its document.
  let sourceDocumentId = input.sourceDocumentId;
  if (input.sourceClauseId && !sourceDocumentId) {
    const [c] = await tx
      .select({ documentId: clause.documentId })
      .from(clause)
      .where(eq(clause.id, input.sourceClauseId));
    sourceDocumentId = c?.documentId ?? null;
  }
  // So does an attachment.
  if (input.sourceAttachmentId && !sourceDocumentId) {
    const [a] = await tx
      .select({ documentId: documentAttachment.documentId })
      .from(documentAttachment)
      .where(eq(documentAttachment.id, input.sourceAttachmentId));
    sourceDocumentId = a?.documentId ?? null;
  } else if (input.sourceAttachmentId) {
    // It must belong to the chosen document (the database checks this too).
    const [a] = await tx
      .select({ documentId: documentAttachment.documentId })
      .from(documentAttachment)
      .where(eq(documentAttachment.id, input.sourceAttachmentId));
    if (a?.documentId !== sourceDocumentId) problems.push('conflict');
  }
  if (problems.length) throw new ObligationError(problems);
  return { ...input, legalEntityId, sourceDocumentId };
}

const snapshot = (o: Record<(typeof TRACKED)[number], unknown>) =>
  Object.fromEntries(TRACKED.map((k) => [k, o[k] ?? null]));

/** Next per-company running number. Holds a lock until the transaction ends. */
export async function lockNextNumber(tx: Tx, tenantId: string): Promise<number> {
  // Per-tenant numbering: one writer at a time, released at commit.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${'rcms.obligation.number:' + tenantId}, 0))`,
  );
  const [last] = await tx.select({ n: max(obligation.number) }).from(obligation);
  return (last?.n ?? 0) + 1;
}

/**
 * Inserts a draft obligation from validated input and audits it. Shared by the
 * form (origin "manual") and the spreadsheet import (origin "import").
 */
export async function insertObligation(
  tx: Tx,
  actor: Actor,
  data: ParsedInput,
  opts: { number: number; origin: ObligationOrigin; audit?: Record<string, unknown> },
) {
  const [row] = await tx
    .insert(obligation)
    .values({
      ...data,
      legalEntityId: data.legalEntityId!,
      tenantId: actor.tenantId,
      number: opts.number,
      status: 'draft',
      origin: opts.origin,
      createdBy: actor.userId,
    })
    .returning();
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: 'obligation.created',
    entityType: 'obligation',
    entityId: row!.id,
    after: {
      number: row!.number,
      status: row!.status,
      ...(opts.origin === 'manual' ? {} : { origin: opts.origin }),
      ...snapshot(row!),
      ...opts.audit,
    },
  });
  return row!;
}

export async function createObligation(db: Db, actor: Actor, input: ObligationInput) {
  const parsed = obligationInput.parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const data = await validate(tx, parsed);
    const number = await lockNextNumber(tx, actor.tenantId);
    return insertObligation(tx, actor, data, { number, origin: 'manual' });
  });
}

/** Many obligations in one transaction, numbered in order (used by the import). */
export async function insertObligations(
  tx: Tx,
  actor: Actor,
  items: { data: ParsedInput; audit?: Record<string, unknown> }[],
  origin: ObligationOrigin,
) {
  let number = await lockNextNumber(tx, actor.tenantId);
  const rows = [];
  for (const item of items) {
    rows.push(
      await insertObligation(tx, actor, item.data, { number: number++, origin, audit: item.audit }),
    );
  }
  return rows;
}

/**
 * Makes a draft active and creates its deadlines. The caller has checked
 * activationProblems; the database check enforces it as well.
 */
export async function activateInTx(
  tx: Tx,
  actor: Actor,
  current: ObligationRow,
  policy: CollectiveLeavePolicy | null,
  today: CivilDate,
) {
  const [row] = await tx
    .update(obligation)
    .set({ status: 'active' })
    .where(eq(obligation.id, current.id))
    .returning();
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: 'obligation.activated',
    entityType: 'obligation',
    entityId: current.id,
    before: { status: current.status },
    after: { status: 'active' },
  });
  await ensureOccurrences(tx, row!, policy, actor.userId, today);
  return row!;
}

async function load(tx: Tx, id: string) {
  if (!z.uuid().safeParse(id).success) throw new ObligationError(['not_found']);
  const [row] = await tx
    .select()
    .from(obligation)
    .where(and(eq(obligation.id, id), isNull(obligation.archivedAt)))
    .for('update');
  if (!row) throw new ObligationError(['not_found']);
  return row;
}

/** Fields that define an obligation's deadlines. */
const SCHEDULE_FIELDS = ['frequency', 'firstDueOn', 'businessDayRule'] as const;

export async function updateObligation(
  db: Db,
  actor: Actor,
  id: string,
  input: ObligationInput,
  clock: Clock = {},
) {
  const parsed = obligationInput.parse(input);
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await load(tx, id);
    return updateObligationInTx(tx, actor, current, await validate(tx, parsed), clock);
  });
}

/**
 * Applies validated changes to an obligation inside an open transaction:
 * audits what changed and replaces unstarted deadlines when the schedule of an
 * active obligation changes. Shared by the form and document renewals.
 */
export async function updateObligationInTx(
  tx: Tx,
  actor: Actor,
  current: ObligationRow,
  data: ParsedInput,
  clock: Clock = {},
) {
  if (!isEditable(current.status)) throw new ObligationError(['not_editable']);
  const policy = await companyPolicy(tx, actor.tenantId);
  if (current.status === 'active') {
    const missing = activationProblems(data, { collectiveLeavePolicy: policy });
    if (missing.length) throw new ObligationError(missing);
  }
  const before = snapshot(current);
  const after = snapshot({ ...current, ...data });
  // JSON comparison: reminderDays is a list.
  const changed = TRACKED.filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
  if (changed.length === 0) return current;
  // A new schedule for an active obligation replaces its deadlines that have not been started.
  const reschedule =
    current.status === 'active' &&
    changed.some((k) => (SCHEDULE_FIELDS as readonly string[]).includes(k));

  const [row] = await tx
    .update(obligation)
    .set({
      ...data,
      legalEntityId: data.legalEntityId!,
      scheduleVersion: reschedule ? current.scheduleVersion + 1 : current.scheduleVersion,
    })
    .where(eq(obligation.id, current.id))
    .returning();
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: 'obligation.updated',
    entityType: 'obligation',
    entityId: current.id,
    before: Object.fromEntries(changed.map((k) => [k, before[k]])),
    after: Object.fromEntries(changed.map((k) => [k, after[k]])),
  });
  if (reschedule) {
    await cancelOccurrences(tx, current, actor.userId, 'schedule_changed', ['open']);
    await ensureOccurrences(tx, row!, policy, actor.userId, todayOf(clock));
  }
  return row!;
}

export async function changeObligationStatus(
  db: Db,
  actor: Actor,
  id: string,
  to: Exclude<ObligationStatus, 'draft'>,
  clock: Clock = {},
) {
  return withTenant(db, actor.tenantId, async (tx) => {
    const current = await load(tx, id);
    if (!canTransition(current.status, to)) throw new ObligationError(['transition']);
    const policy = await companyPolicy(tx, actor.tenantId);
    if (to === 'active') {
      const missing = activationProblems(current, { collectiveLeavePolicy: policy });
      if (missing.length) throw new ObligationError(missing);
      return activateInTx(tx, actor, current, policy, todayOf(clock));
    }
    return retireInTx(tx, actor, current);
  });
}

/** Retires an obligation and cancels its unstarted deadlines, inside an open transaction. */
export async function retireInTx(tx: Tx, actor: Actor, current: ObligationRow, reason?: string) {
  const [row] = await tx
    .update(obligation)
    .set({ status: 'retired' })
    .where(eq(obligation.id, current.id))
    .returning();
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: 'obligation.retired',
    entityType: 'obligation',
    entityId: current.id,
    before: { status: current.status },
    after: reason ? { status: 'retired', reason } : { status: 'retired' },
  });
  // Submitted work stays so it can still be approved or returned.
  await cancelOccurrences(tx, current, actor.userId, 'obligation_retired', ['open', 'in_progress']);
  return row!;
}

const pic = aliasedTable(appUser, 'pic');
const backup = aliasedTable(appUser, 'backup');

export interface ObligationFilters {
  status?: ObligationStatus;
  q?: string;
  picUserId?: string;
  departmentId?: string;
  /** Only obligations drawn from this source document. */
  documentId?: string;
}

export async function listObligations(db: Db, tenantId: string, filters: ObligationFilters = {}) {
  const conditions = [isNull(obligation.archivedAt)];
  if (filters.status) conditions.push(eq(obligation.status, filters.status));
  if (filters.picUserId && z.uuid().safeParse(filters.picUserId).success) {
    conditions.push(eq(obligation.picUserId, filters.picUserId));
  }
  if (filters.departmentId && z.uuid().safeParse(filters.departmentId).success) {
    conditions.push(eq(obligation.departmentId, filters.departmentId));
  }
  if (filters.documentId && z.uuid().safeParse(filters.documentId).success) {
    conditions.push(eq(obligation.sourceDocumentId, filters.documentId));
  }
  const q = filters.q?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conditions.push(or(ilike(obligation.title, like), ilike(obligation.description, like))!);
  }
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: obligation.id,
        number: obligation.number,
        title: obligation.title,
        status: obligation.status,
        frequency: obligation.frequency,
        firstDueOn: obligation.firstDueOn,
        riskRating: obligation.riskRating,
        picName: pic.fullName,
        departmentName: department.name,
      })
      .from(obligation)
      .leftJoin(pic, eq(pic.id, obligation.picUserId))
      .leftJoin(department, eq(department.id, obligation.departmentId))
      .where(and(...conditions))
      .orderBy(desc(obligation.number)),
  );
}

/**
 * Counts of the obligations drawn from one document and its next open
 * deadline, for the document page's side card.
 */
export async function documentObligationSummary(db: Db, tenantId: string, documentId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const counts = await tx
      .select({ status: obligation.status, n: sql<number>`count(*)::int` })
      .from(obligation)
      .where(and(eq(obligation.sourceDocumentId, documentId), isNull(obligation.archivedAt)))
      .groupBy(obligation.status);
    const [next] = await tx
      .select({ dueOn: sql<string | null>`min(${occurrence.dueOn})::text` })
      .from(occurrence)
      .innerJoin(obligation, eq(obligation.id, occurrence.obligationId))
      .where(
        and(
          eq(obligation.sourceDocumentId, documentId),
          isNull(obligation.archivedAt),
          eq(obligation.status, 'active'),
          inArray(occurrence.status, ['open', 'in_progress', 'submitted']),
        ),
      );
    const by = (s: ObligationStatus) => counts.find((c) => c.status === s)?.n ?? 0;
    return {
      active: by('active'),
      draft: by('draft'),
      retired: by('retired'),
      total: counts.reduce((sum, c) => sum + c.n, 0),
      nextDueOn: next?.dueOn ?? null,
    };
  });
}

export async function getObligation(db: Db, tenantId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return null;
  return withTenant(db, tenantId, async (tx) => {
    const [row] = await tx
      .select({
        obligation,
        picName: pic.fullName,
        backupPicName: backup.fullName,
        departmentName: department.name,
        legalEntityName: legalEntity.name,
        documentTitle: sourceDocument.title,
        documentNumber: sourceDocument.number,
        clauseReference: clause.reference,
        clauseText: clause.text,
        attachmentTitle: documentAttachment.title,
        attachmentFileName: documentAttachment.fileName,
        attachmentTypeName: attachmentType.name,
        staffLicensePersonId: person.id,
        staffLicensePersonName: person.fullName,
        staffLicenseTypeName: certificationType.name,
        eventNumber: regulatoryEvent.number,
        eventTitle: regulatoryEvent.title,
      })
      .from(obligation)
      .leftJoin(pic, eq(pic.id, obligation.picUserId))
      .leftJoin(backup, eq(backup.id, obligation.backupPicUserId))
      .leftJoin(department, eq(department.id, obligation.departmentId))
      .leftJoin(legalEntity, eq(legalEntity.id, obligation.legalEntityId))
      .leftJoin(sourceDocument, eq(sourceDocument.id, obligation.sourceDocumentId))
      .leftJoin(clause, eq(clause.id, obligation.sourceClauseId))
      .leftJoin(documentAttachment, eq(documentAttachment.id, obligation.sourceAttachmentId))
      .leftJoin(attachmentType, eq(attachmentType.id, documentAttachment.attachmentTypeId))
      .leftJoin(staffLicense, eq(staffLicense.id, obligation.renewalStaffLicenseId))
      .leftJoin(person, eq(person.id, staffLicense.personId))
      .leftJoin(certificationType, eq(certificationType.id, staffLicense.certificationTypeId))
      .leftJoin(regulatoryEvent, eq(regulatoryEvent.id, obligation.regulatoryEventId))
      .where(and(eq(obligation.id, id), isNull(obligation.archivedAt)));
    if (!row) return null;
    const { obligation: o, ...names } = row;
    return { ...o, ...names };
  });
}

/** Audit trail entries for one obligation, newest first (shown to audit.read roles). */
export async function obligationHistory(db: Db, tenantId: string, id: string) {
  if (!z.uuid().safeParse(id).success) return [];
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: auditEvent.id,
        occurredAt: auditEvent.occurredAt,
        action: auditEvent.action,
        before: auditEvent.before,
        after: auditEvent.after,
        actorName: appUser.fullName,
      })
      .from(auditEvent)
      .leftJoin(appUser, eq(appUser.id, auditEvent.actorUserId))
      .where(and(eq(auditEvent.entityType, 'obligation'), eq(auditEvent.entityId, id)))
      .orderBy(desc(auditEvent.seq)),
  );
}

/** Choices for the obligation form, all from the active tenant. */
export async function obligationFormOptions(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [entities, departments, members, documents, clauses, attachments] = await Promise.all([
      tx
        .select({ id: legalEntity.id, name: legalEntity.name })
        .from(legalEntity)
        .where(isNull(legalEntity.archivedAt))
        .orderBy(asc(legalEntity.name)),
      tx
        .select({ id: department.id, name: department.name })
        .from(department)
        .where(isNull(department.archivedAt))
        .orderBy(asc(department.name)),
      tx
        .select({ id: appUser.id, name: appUser.fullName })
        .from(membership)
        .innerJoin(appUser, eq(appUser.id, membership.userId))
        .where(and(isNull(membership.archivedAt), isNull(appUser.archivedAt)))
        .orderBy(asc(appUser.fullName)),
      tx
        .select({ id: sourceDocument.id, title: sourceDocument.title })
        .from(sourceDocument)
        .where(isNull(sourceDocument.archivedAt))
        .orderBy(asc(sourceDocument.title)),
      tx
        .select({
          id: clause.id,
          documentId: clause.documentId,
          reference: clause.reference,
          heading: clause.heading,
        })
        .from(clause)
        .innerJoin(sourceDocument, eq(sourceDocument.id, clause.documentId))
        .where(and(isNull(clause.archivedAt), isNull(sourceDocument.archivedAt)))
        .orderBy(asc(clause.position)),
      tx
        .select({
          id: documentAttachment.id,
          documentId: documentAttachment.documentId,
          typeName: attachmentType.name,
          title: documentAttachment.title,
          fileName: documentAttachment.fileName,
        })
        .from(documentAttachment)
        .innerJoin(attachmentType, eq(attachmentType.id, documentAttachment.attachmentTypeId))
        .where(isNull(documentAttachment.archivedAt))
        .orderBy(asc(documentAttachment.createdAt)),
    ]);
    const policies = await tx
      .select({ riskRating: reminderPolicy.riskRating, daysBefore: reminderPolicy.daysBefore })
      .from(reminderPolicy);
    return {
      reminderDefaults: Object.fromEntries(
        policies.map((p) => [p.riskRating, p.daysBefore]),
      ) as Partial<Record<RiskRating, number[]>>,
      entities,
      departments,
      members,
      documents,
      clauses,
      attachments: attachments.map((a) => ({
        id: a.id,
        documentId: a.documentId,
        label: `${a.typeName}: ${a.title ?? a.fileName}`,
      })),
    };
  });
}
