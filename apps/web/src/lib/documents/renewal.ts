/**
 * Renewal obligations for documents with an expiry date (R8.2,
 * docs/modules/document-repository.md, ADR 0016). Saving a document's renewal
 * decision creates or updates a one-off obligation that goes through the usual
 * deadlines and dashboards. Deterministic, triggered only by a person's save;
 * every write is audited in the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import {
  activationProblems,
  BUSINESS_DAY_RULES,
  OUTSTANDING_STATUSES,
  RENEWAL_DECISION_KINDS,
  RENEWAL_PLANS,
  renewalDueOn,
  renewalProblems,
  RISK_RATINGS,
  type BusinessDayRule,
  type RenewalProblem,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  activateInTx,
  insertObligations,
  ObligationError,
  type ObligationProblem,
  type ParsedInput,
  retireInTx,
  updateObligationInTx,
  validate,
} from '../obligations/service';
import { type Clock, companyPolicy, todayOf } from '../occurrences/service';

const { appUser, department, membership, obligation, occurrence, renewalDefault, sourceDocument } =
  schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

export type RenewalErrorCode = RenewalProblem | ObligationProblem;

export class RenewalError extends Error {
  constructor(readonly problems: RenewalErrorCode[]) {
    super(`Renewal rejected: ${problems.join(', ')}`);
    this.name = 'RenewalError';
  }
}

const optionalId = z
  .union([z.uuid(), z.literal('')])
  .optional()
  .nullable()
  .transform((v) => v || null);

/** The renewal section of the upload form and the document page. */
export const renewalInput = z.object({
  plan: z
    .union([z.enum(RENEWAL_PLANS), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
  picUserId: optionalId,
  backupPicUserId: optionalId,
  departmentId: optionalId,
  leadDays: z
    .union([z.string(), z.number()])
    .optional()
    .nullable()
    .transform((v) => (v === '' || v === null || v === undefined ? null : Number(v))),
  businessDayRule: z
    .union([z.enum(BUSINESS_DAY_RULES), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
  riskRating: z
    .union([z.enum(RISK_RATINGS), z.literal('')])
    .optional()
    .nullable()
    .transform((v) => v || null),
  reason: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => v || null),
});
export type RenewalInput = z.input<typeof renewalInput>;
export type ParsedRenewal = z.output<typeof renewalInput>;

/** Words for a new renewal obligation, in the language of the person saving it. */
export interface RenewalText {
  title: (documentTitle: string) => string;
  evidence: string;
}

export type ObligationRow = typeof obligation.$inferSelect;

async function liveRenewal(tx: Tx, documentId: string): Promise<ObligationRow | undefined> {
  const [row] = await tx
    .select()
    .from(obligation)
    .where(
      and(
        eq(obligation.renewalDocumentId, documentId),
        ne(obligation.status, 'retired'),
        isNull(obligation.archivedAt),
      ),
    )
    .for('update');
  return row;
}

/** The obligation form's fields, from an existing row. */
export function inputOf(o: ObligationRow): ParsedInput {
  return {
    title: o.title,
    description: o.description,
    legalEntityId: o.legalEntityId,
    sourceDocumentId: o.sourceDocumentId,
    sourceClauseId: o.sourceClauseId,
    sourceAttachmentId: o.sourceAttachmentId,
    departmentId: o.departmentId,
    picUserId: o.picUserId,
    backupPicUserId: o.backupPicUserId,
    frequency: o.frequency,
    firstDueOn: o.firstDueOn,
    businessDayRule: o.businessDayRule,
    riskRating: o.riskRating,
    evidenceRequired: o.evidenceRequired,
  };
}

export const asRenewalError = (error: unknown) =>
  error instanceof ObligationError ? new RenewalError(error.problems) : error;

/**
 * Applies a document's renewal decision inside an open transaction.
 *
 * - `choice` given (upload or the renewal form): validates it, stores it on the
 *   document and creates, updates or retires the renewal obligation.
 * - `choice` null (another edit, such as a new expiry date): keeps the
 *   existing renewal obligation in step with the document.
 */
export async function syncRenewalInTx(
  tx: Tx,
  actor: Actor,
  documentId: string,
  choice: ParsedRenewal | null,
  text?: RenewalText,
  clock: Clock = {},
) {
  const [doc] = await tx
    .select()
    .from(sourceDocument)
    .where(eq(sourceDocument.id, documentId))
    .for('update');
  if (!doc) throw new RenewalError(['not_found']);
  const live = await liveRenewal(tx, doc.id);

  if (choice === null) {
    if (!live) return null;
    if (!doc.expiresOn) return retireInTx(tx, actor, live, 'expiry_removed');
    const firstDueOn = renewalDueOn(doc.expiresOn, doc.renewalLeadDays ?? 0);
    if (firstDueOn === live.firstDueOn) return live;
    return updateObligationInTx(tx, actor, live, { ...inputOf(live), firstDueOn }, clock).catch(
      (e: unknown) => {
        throw asRenewalError(e);
      },
    );
  }

  const problems = renewalProblems(doc, choice);
  if (problems.length) throw new RenewalError(problems);

  const next = {
    renewalPlan: choice.plan,
    renewalLeadDays: choice.plan === 'renew' ? choice.leadDays : null,
    noRenewalReason: choice.plan === 'not_renewed' ? choice.reason : null,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (k) => (doc[k] ?? null) !== (next[k] ?? null),
  );
  if (changed.length) {
    await tx.update(sourceDocument).set(next).where(eq(sourceDocument.id, doc.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'source_document.renewal_updated',
      entityType: 'source_document',
      entityId: doc.id,
      before: Object.fromEntries(changed.map((k) => [k, doc[k] ?? null])),
      after: Object.fromEntries(changed.map((k) => [k, next[k] ?? null])),
    });
  }

  if (choice.plan !== 'renew') {
    if (live) {
      await retireInTx(
        tx,
        actor,
        live,
        choice.plan === 'not_renewed' ? 'renewal_not_required' : 'renewal_not_tracked',
      );
    }
    return null;
  }

  const data: ParsedInput = {
    title: live?.title ?? (text ? text.title(doc.title) : doc.title),
    description: live?.description ?? null,
    legalEntityId: doc.legalEntityId ?? live?.legalEntityId ?? null,
    sourceDocumentId: doc.id,
    sourceClauseId: live?.sourceClauseId ?? null,
    sourceAttachmentId: live?.sourceAttachmentId ?? null,
    departmentId: choice.departmentId,
    picUserId: choice.picUserId,
    backupPicUserId: choice.backupPicUserId,
    frequency: 'once',
    firstDueOn: renewalDueOn(doc.expiresOn!, choice.leadDays!),
    businessDayRule: choice.businessDayRule,
    riskRating: choice.riskRating!,
    evidenceRequired: live?.evidenceRequired ?? text?.evidence ?? null,
  };
  try {
    const validated = await validate(tx, data);
    if (live) return await updateObligationInTx(tx, actor, live, validated, clock);
    const [row] = await insertObligations(
      tx,
      actor,
      [{ data: validated, audit: { renewalDocumentId: doc.id } }],
      'document_renewal',
    );
    const [linked] = await tx
      .update(obligation)
      .set({ renewalDocumentId: doc.id })
      .where(eq(obligation.id, row!.id))
      .returning();
    // Active straight away when complete; otherwise it stays a draft and the
    // document page says what is missing (for example the company's cuti bersama choice).
    const policy = await companyPolicy(tx, actor.tenantId);
    if (activationProblems(linked!, { collectiveLeavePolicy: policy }).length) return linked!;
    return await activateInTx(tx, actor, linked!, policy, todayOf(clock));
  } catch (e) {
    throw asRenewalError(e);
  }
}

/** Saves a document's renewal decision from its page. */
export async function saveRenewal(
  db: Db,
  actor: Actor,
  documentId: string,
  /** Raw form fields; parsed here. */
  input: Record<string, unknown>,
  text: RenewalText,
  clock: Clock = {},
) {
  if (!z.uuid().safeParse(documentId).success) throw new RenewalError(['not_found']);
  const parsed = renewalInput.safeParse(input);
  if (!parsed.success) throw new RenewalError(['lead_days']);
  return withTenant(db, actor.tenantId, async (tx) => {
    const [doc] = await tx
      .select({ archivedAt: sourceDocument.archivedAt })
      .from(sourceDocument)
      .where(eq(sourceDocument.id, documentId));
    if (!doc || doc.archivedAt) throw new RenewalError(['not_found']);
    return syncRenewalInTx(tx, actor, documentId, parsed.data, text, clock);
  });
}

/**
 * A new version arrived: the previous version's renewal is done. Its open
 * deadline is completed with the new version as evidence, and the obligation
 * is retired. The new version's own renewal is set on its renewal section.
 */
export async function completeRenewalInTx(
  tx: Tx,
  actor: Actor,
  previousId: string,
  newVersionId: string,
) {
  const live = await liveRenewal(tx, previousId);
  if (!live) return;
  await finishRenewalInTx(tx, actor, live, 'renewed_by_new_version', {
    evidenceDocumentId: newVersionId,
  });
}

/**
 * The thing was renewed: open deadlines of the renewal obligation are
 * completed with `evidence` in their audit events, and the obligation retired.
 * Shared with staff license renewals (S4.2).
 */
export async function finishRenewalInTx(
  tx: Tx,
  actor: Actor,
  live: ObligationRow,
  note: string,
  evidence: Record<string, string>,
  reason = 'renewed',
) {
  const done = await tx
    .update(occurrence)
    .set({
      status: 'completed',
      statusNote: note,
      statusChangedAt: new Date(),
      statusChangedBy: actor.userId,
    })
    .where(
      and(
        eq(occurrence.obligationId, live.id),
        inArray(occurrence.status, [...OUTSTANDING_STATUSES]),
      ),
    )
    .returning({ id: occurrence.id });
  for (const o of done) {
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'occurrence.completed',
      entityType: 'occurrence',
      entityId: o.id,
      after: { status: 'completed', reason, ...evidence },
    });
  }
  await retireInTx(tx, actor, live, reason);
}

/** An archived document no longer needs renewing. */
export async function retireRenewalInTx(tx: Tx, actor: Actor, documentId: string) {
  const live = await liveRenewal(tx, documentId);
  if (live) await retireInTx(tx, actor, live, 'document_archived');
}

/** The renewal section of a document page. */
export async function getRenewal(db: Db, tenantId: string, documentId: string) {
  if (!z.uuid().safeParse(documentId).success) return null;
  return withTenant(db, tenantId, async (tx) => {
    const [doc] = await tx
      .select({
        kind: sourceDocument.kind,
        expiresOn: sourceDocument.expiresOn,
        plan: sourceDocument.renewalPlan,
        leadDays: sourceDocument.renewalLeadDays,
        reason: sourceDocument.noRenewalReason,
      })
      .from(sourceDocument)
      .where(eq(sourceDocument.id, documentId));
    if (!doc) return null;
    const [o] = await tx
      .select({
        id: obligation.id,
        number: obligation.number,
        status: obligation.status,
        picUserId: obligation.picUserId,
        backupPicUserId: obligation.backupPicUserId,
        departmentId: obligation.departmentId,
        riskRating: obligation.riskRating,
        businessDayRule: obligation.businessDayRule,
        firstDueOn: obligation.firstDueOn,
        picName: appUser.fullName,
      })
      .from(obligation)
      .leftJoin(appUser, eq(appUser.id, obligation.picUserId))
      .where(
        and(
          eq(obligation.renewalDocumentId, documentId),
          ne(obligation.status, 'retired'),
          isNull(obligation.archivedAt),
        ),
      );
    const [due] = o
      ? await tx
          .select({ dueOn: occurrence.dueOn, nominalOn: occurrence.nominalOn })
          .from(occurrence)
          .where(
            and(
              eq(occurrence.obligationId, o.id),
              inArray(occurrence.status, [...OUTSTANDING_STATUSES]),
            ),
          )
          .orderBy(asc(occurrence.nominalOn))
          .limit(1)
      : [];
    const [defaults] = await tx
      .select({
        leadDays: renewalDefault.leadDays,
        businessDayRule: renewalDefault.businessDayRule,
      })
      .from(renewalDefault)
      .where(eq(renewalDefault.documentKind, doc.kind));
    return {
      ...doc,
      required: (RENEWAL_DECISION_KINDS as readonly string[]).includes(doc.kind),
      obligation: o ? { ...o, dueOn: due?.dueOn ?? o.firstDueOn } : null,
      defaults: defaults ?? null,
    };
  });
}

/** People, departments and company defaults for the renewal section. */
export async function renewalFormOptions(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [members, departments, defaults] = await Promise.all([
      tx
        .select({ id: appUser.id, name: appUser.fullName })
        .from(membership)
        .innerJoin(appUser, eq(appUser.id, membership.userId))
        .where(and(isNull(membership.archivedAt), isNull(appUser.archivedAt)))
        .orderBy(asc(appUser.fullName)),
      tx
        .select({ id: department.id, name: department.name })
        .from(department)
        .where(isNull(department.archivedAt))
        .orderBy(asc(department.name)),
      tx
        .select({
          documentKind: renewalDefault.documentKind,
          leadDays: renewalDefault.leadDays,
          businessDayRule: renewalDefault.businessDayRule,
        })
        .from(renewalDefault),
    ]);
    return { members, departments, defaults };
  });
}

/**
 * Expiring documents that nobody owns the renewal of: contracts and licenses
 * with an expiry date and no decision, and any document whose renewal is
 * tracked but has no live obligation. Superseded versions are left out.
 */
export async function listRenewalGaps(db: Db, tenantId: string) {
  return withTenant(db, tenantId, (tx) =>
    tx
      .select({
        id: sourceDocument.id,
        title: sourceDocument.title,
        kind: sourceDocument.kind,
        expiresOn: sourceDocument.expiresOn,
      })
      .from(sourceDocument)
      .where(
        and(
          isNull(sourceDocument.archivedAt),
          isNotNull(sourceDocument.expiresOn),
          sql`not exists (select 1 from rcms.source_document s where s.supersedes_id = ${sourceDocument.id})`,
          or(
            and(
              isNull(sourceDocument.renewalPlan),
              inArray(sourceDocument.kind, [...RENEWAL_DECISION_KINDS]),
            ),
            and(
              eq(sourceDocument.renewalPlan, 'renew'),
              sql`not exists (select 1 from rcms.obligation o where o.renewal_document_id = ${sourceDocument.id} and o.status <> 'retired' and o.archived_at is null)`,
            ),
          ),
        ),
      )
      .orderBy(asc(sourceDocument.expiresOn)),
  );
}

export const renewalDefaultInput = z.object({
  documentKind: z.enum(schema.sourceDocumentKindEnum.enumValues),
  leadDays: z.coerce.number().int().min(0).max(3650),
  businessDayRule: z.enum(BUSINESS_DAY_RULES),
});

/** Sets the company's renewal default for one document type (admin, audited). */
export async function setRenewalDefault(
  db: Db,
  actor: Actor,
  input: z.input<typeof renewalDefaultInput>,
) {
  const parsed = renewalDefaultInput.safeParse(input);
  if (!parsed.success) throw new RenewalError(['lead_days']);
  const d = parsed.data;
  return withTenant(db, actor.tenantId, async (tx) => {
    const [current] = await tx
      .select()
      .from(renewalDefault)
      .where(eq(renewalDefault.documentKind, d.documentKind))
      .for('update');
    let id = current?.id;
    if (current) {
      if (current.leadDays === d.leadDays && current.businessDayRule === d.businessDayRule) return;
      await tx
        .update(renewalDefault)
        .set({ leadDays: d.leadDays, businessDayRule: d.businessDayRule as BusinessDayRule })
        .where(eq(renewalDefault.id, current.id));
    } else {
      const [row] = await tx
        .insert(renewalDefault)
        .values({
          tenantId: actor.tenantId,
          documentKind: d.documentKind,
          leadDays: d.leadDays,
          businessDayRule: d.businessDayRule,
          createdBy: actor.userId,
        })
        .returning({ id: renewalDefault.id });
      id = row!.id;
    }
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'renewal_default.set',
      entityType: 'renewal_default',
      entityId: id!,
      before: current
        ? { leadDays: current.leadDays, businessDayRule: current.businessDayRule }
        : undefined,
      after: {
        documentKind: d.documentKind,
        leadDays: d.leadDays,
        businessDayRule: d.businessDayRule,
      },
    });
  });
}
