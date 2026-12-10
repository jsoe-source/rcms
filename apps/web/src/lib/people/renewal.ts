/**
 * Renewal obligations for staff licenses with an expiry date (S4.2,
 * docs/modules/licensed-people.md, ADR 0025). The same pattern as document
 * renewals (R8.2, ADR 0016): a person's save creates a one-off obligation
 * with a named PIC, due a set number of days before expiry. Deterministic,
 * never created by a job; every write is audited in the same transaction.
 */
import { recordAudit } from '@rcms/audit';
import {
  activationProblems,
  OUTSTANDING_STATUSES,
  renewalDueOn,
  renewalProblems,
} from '@rcms/core';
import { type Db, schema, type Tx, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNull, ne } from 'drizzle-orm';
import { z } from 'zod';
import {
  asRenewalError,
  finishRenewalInTx,
  type ObligationRow,
  type ParsedRenewal,
  RenewalError,
  renewalInput,
} from '../documents/renewal';
import {
  activateInTx,
  insertObligations,
  type ParsedInput,
  retireInTx,
  updateObligationInTx,
  validate,
} from '../obligations/service';
import { type Clock, companyPolicy, todayOf } from '../occurrences/service';

const { appUser, certificationType, obligation, occurrence, person, staffLicense } = schema;

export interface Actor {
  tenantId: string;
  userId: string;
}

/** Words for a new renewal obligation, in the language of the person saving it. */
export interface StaffRenewalText {
  title: (personName: string, typeName: string) => string;
  evidence: string;
}

/** Parses the renewal fields of a staff license form. */
export function parseStaffRenewal(input: unknown): ParsedRenewal {
  const parsed = renewalInput.safeParse(input ?? {});
  if (!parsed.success) throw new RenewalError(['lead_days']);
  return parsed.data;
}

async function liveStaffRenewal(tx: Tx, licenseId: string): Promise<ObligationRow | undefined> {
  const [row] = await tx
    .select()
    .from(obligation)
    .where(
      and(
        eq(obligation.renewalStaffLicenseId, licenseId),
        ne(obligation.status, 'retired'),
        isNull(obligation.archivedAt),
      ),
    )
    .for('update');
  return row;
}

/**
 * Applies a staff license's renewal decision inside an open transaction:
 * stores it on the license and creates, updates or retires the renewal
 * obligation. A license with an expiry date must have a decision.
 */
export async function syncStaffRenewalInTx(
  tx: Tx,
  actor: Actor,
  licenseId: string,
  choice: ParsedRenewal,
  text: StaffRenewalText,
  clock: Clock = {},
) {
  const [lic] = await tx
    .select({
      license: staffLicense,
      personName: person.fullName,
      legalEntityId: person.legalEntityId,
      typeName: certificationType.name,
    })
    .from(staffLicense)
    .innerJoin(person, eq(person.id, staffLicense.personId))
    .innerJoin(certificationType, eq(certificationType.id, staffLicense.certificationTypeId))
    .where(eq(staffLicense.id, licenseId))
    .for('update');
  if (!lic || lic.license.archivedAt) throw new RenewalError(['not_found']);
  const l = lic.license;
  const live = await liveStaffRenewal(tx, l.id);

  // Every staff license with an expiry date is renewed or marked as not
  // requiring renewal, like a license document.
  const problems = renewalProblems({ kind: 'license', expiresOn: l.expiresOn }, choice);
  if (problems.length) throw new RenewalError(problems);

  const next = {
    renewalPlan: choice.plan,
    renewalLeadDays: choice.plan === 'renew' ? choice.leadDays : null,
    noRenewalReason: choice.plan === 'not_renewed' ? choice.reason : null,
  };
  const changed = (Object.keys(next) as (keyof typeof next)[]).filter(
    (k) => (l[k] ?? null) !== (next[k] ?? null),
  );
  if (changed.length) {
    await tx.update(staffLicense).set(next).where(eq(staffLicense.id, l.id));
    await recordAudit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.userId,
      action: 'staff_license.renewal_updated',
      entityType: 'staff_license',
      entityId: l.id,
      before: Object.fromEntries(changed.map((k) => [k, l[k] ?? null])),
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
    title: live?.title ?? text.title(lic.personName, lic.typeName),
    description: live?.description ?? null,
    legalEntityId: live?.legalEntityId ?? lic.legalEntityId ?? null,
    sourceDocumentId: null,
    sourceClauseId: null,
    sourceAttachmentId: null,
    departmentId: choice.departmentId,
    picUserId: choice.picUserId,
    backupPicUserId: choice.backupPicUserId,
    frequency: 'once',
    firstDueOn: renewalDueOn(l.expiresOn!, choice.leadDays!),
    businessDayRule: choice.businessDayRule,
    riskRating: choice.riskRating!,
    evidenceRequired: live?.evidenceRequired ?? text.evidence,
  };
  try {
    const validated = await validate(tx, data);
    if (live) return await updateObligationInTx(tx, actor, live, validated, clock);
    const [row] = await insertObligations(
      tx,
      actor,
      [{ data: validated, audit: { renewalStaffLicenseId: l.id } }],
      'staff_license_renewal',
    );
    const [linked] = await tx
      .update(obligation)
      .set({ renewalStaffLicenseId: l.id })
      .where(eq(obligation.id, row!.id))
      .returning();
    // Active straight away when complete; otherwise it stays a draft and the
    // person page says so (for example until the company's cuti bersama choice).
    const policy = await companyPolicy(tx, actor.tenantId);
    if (activationProblems(linked!, { collectiveLeavePolicy: policy }).length) return linked!;
    return await activateInTx(tx, actor, linked!, policy, todayOf(clock));
  } catch (e) {
    throw asRenewalError(e);
  }
}

/**
 * A new license replaces an older one of the same person and type: the old
 * license's renewal deadline is completed with the new license as evidence,
 * its obligation retired, and the old license archived.
 */
export async function replaceStaffLicenseInTx(
  tx: Tx,
  actor: Actor,
  old: typeof staffLicense.$inferSelect,
  newLicenseId: string,
) {
  const live = await liveStaffRenewal(tx, old.id);
  if (live) {
    await finishRenewalInTx(tx, actor, live, 'renewed_by_new_license', {
      evidenceStaffLicenseId: newLicenseId,
    });
  }
  await tx.update(staffLicense).set({ archivedAt: new Date() }).where(eq(staffLicense.id, old.id));
  await recordAudit(tx, {
    tenantId: actor.tenantId,
    actorUserId: actor.userId,
    action: 'staff_license.archived',
    entityType: 'staff_license',
    entityId: old.id,
    before: {
      personId: old.personId,
      certificationTypeId: old.certificationTypeId,
      licenseNumber: old.licenseNumber,
      expiresOn: old.expiresOn,
    },
    after: { reason: 'replaced', replacedBy: newLicenseId },
  });
}

/** An archived staff license no longer needs renewing. */
export async function retireStaffRenewalInTx(tx: Tx, actor: Actor, licenseId: string) {
  const live = await liveStaffRenewal(tx, licenseId);
  if (live) await retireInTx(tx, actor, live, 'license_archived');
}

/** Saves a staff license's renewal decision from the person page. */
export async function saveStaffRenewal(
  db: Db,
  actor: Actor,
  licenseId: string,
  input: Record<string, unknown>,
  text: StaffRenewalText,
  clock: Clock = {},
) {
  if (!z.uuid().safeParse(licenseId).success) throw new RenewalError(['not_found']);
  const choice = parseStaffRenewal(input);
  return withTenant(db, actor.tenantId, (tx) =>
    syncStaffRenewalInTx(tx, actor, licenseId, choice, text, clock),
  );
}

export interface StaffRenewalSummary {
  obligationId: string;
  number: number;
  status: string;
  picUserId: string | null;
  backupPicUserId: string | null;
  departmentId: string | null;
  riskRating: string;
  businessDayRule: string | null;
  picName: string | null;
  dueOn: string | null;
}

/** The live renewal obligation of each license, with its next open deadline. */
export async function staffRenewalsInTx(tx: Tx, licenseIds: string[]) {
  const result = new Map<string, StaffRenewalSummary>();
  if (licenseIds.length === 0) return result;
  const rows = await tx
    .select({
      licenseId: obligation.renewalStaffLicenseId,
      obligationId: obligation.id,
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
        inArray(obligation.renewalStaffLicenseId, licenseIds),
        ne(obligation.status, 'retired'),
        isNull(obligation.archivedAt),
      ),
    );
  const ids = rows.map((r) => r.obligationId);
  const due = ids.length
    ? await tx
        .select({ obligationId: occurrence.obligationId, dueOn: occurrence.dueOn })
        .from(occurrence)
        .where(
          and(
            inArray(occurrence.obligationId, ids),
            inArray(occurrence.status, [...OUTSTANDING_STATUSES]),
          ),
        )
        .orderBy(asc(occurrence.nominalOn))
    : [];
  for (const r of rows) {
    const next = due.find((d) => d.obligationId === r.obligationId);
    const { licenseId, firstDueOn, ...rest } = r;
    result.set(licenseId!, { ...rest, dueOn: next?.dueOn ?? firstDueOn });
  }
  return result;
}
