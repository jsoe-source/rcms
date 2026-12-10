/**
 * Company license inventory (M4, S4.1, docs/adr/0023). A license is a source
 * document of type "license"; the register shows the newest version of each,
 * with its license details, expiry and renewal owner. Renewal deadlines,
 * reminders and evidence come from the document's renewal obligation (R8.2).
 */
import {
  addDays,
  type CivilDate,
  OUTSTANDING_STATUSES,
  standaloneStatus,
  type DocumentStatus,
} from '@rcms/core';
import { type Db, schema, withTenant } from '@rcms/db';
import { and, asc, eq, inArray, isNull, ne, sql } from 'drizzle-orm';
import { z } from 'zod';

const { appUser, issuer, legalEntity, licenseType, obligation, occurrence, sourceDocument } =
  schema;

/** Expiry windows offered as filters, in days. A filter, not a rule. */
export const EXPIRY_WINDOWS = [30, 60, 90, 180] as const;

export const licenseFilters = z.object({
  q: z.string().trim().max(200).optional().catch(undefined),
  entity: z.uuid().optional().catch(undefined),
  type: z.uuid().optional().catch(undefined),
  status: z.enum(['current', 'upcoming', 'expired']).optional().catch(undefined),
  within: z.coerce
    .number()
    .refine((n) => (EXPIRY_WINDOWS as readonly number[]).includes(n))
    .optional()
    .catch(undefined),
  renewal: z.enum(['tracked', 'not_renewed', 'undecided']).optional().catch(undefined),
});
export type LicenseFilters = z.output<typeof licenseFilters>;

export function parseLicenseFilters(p: Record<string, string | undefined>): LicenseFilters {
  const clean = Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v || undefined]));
  return licenseFilters.parse(clean);
}

export interface LicenseRow {
  id: string;
  number: number;
  title: string;
  reference: string | null;
  licenseTypeName: string | null;
  licenseScope: string | null;
  legalEntityName: string | null;
  issuerName: string | null;
  issuerShortName: string | null;
  issuedOn: CivilDate | null;
  effectiveOn: CivilDate | null;
  expiresOn: CivilDate | null;
  versionNo: number | null;
  status: DocumentStatus;
  renewal:
    | {
        state: 'tracked';
        obligationId: string;
        obligationNumber: number;
        picName: string | null;
        dueOn: CivilDate | null;
      }
    | { state: 'not_renewed'; reason: string | null }
    | { state: 'undecided' }
    | { state: 'none' }; // no expiry date
}

/**
 * The newest active version of every license in the company, soonest expiry
 * first (licenses without an expiry date last), with optional filters.
 */
export async function listLicenses(
  db: Db,
  tenantId: string,
  filters: LicenseFilters,
  today: CivilDate,
): Promise<LicenseRow[]> {
  const rows = await withTenant(db, tenantId, async (tx) => {
    const docs = await tx
      .select({
        id: sourceDocument.id,
        number: sourceDocument.number,
        title: sourceDocument.title,
        reference: sourceDocument.reference,
        licenseTypeId: sourceDocument.licenseTypeId,
        licenseTypeName: licenseType.name,
        licenseScope: sourceDocument.licenseScope,
        legalEntityId: sourceDocument.legalEntityId,
        legalEntityName: legalEntity.name,
        issuerName: issuer.name,
        issuerShortName: issuer.shortName,
        issuedOn: sourceDocument.issuedOn,
        effectiveOn: sourceDocument.effectiveOn,
        expiresOn: sourceDocument.expiresOn,
        versionNo: sourceDocument.versionNo,
        renewalPlan: sourceDocument.renewalPlan,
        noRenewalReason: sourceDocument.noRenewalReason,
      })
      .from(sourceDocument)
      .leftJoin(licenseType, eq(licenseType.id, sourceDocument.licenseTypeId))
      .leftJoin(legalEntity, eq(legalEntity.id, sourceDocument.legalEntityId))
      .leftJoin(issuer, eq(issuer.id, sourceDocument.issuerId))
      .where(
        and(
          eq(sourceDocument.kind, 'license'),
          isNull(sourceDocument.archivedAt),
          // Only the newest version: no active version replaces it.
          sql`not exists (select 1 from rcms.source_document s where s.supersedes_id = ${sourceDocument.id} and s.archived_at is null)`,
          filters.entity ? eq(sourceDocument.legalEntityId, filters.entity) : undefined,
          filters.type ? eq(sourceDocument.licenseTypeId, filters.type) : undefined,
          filters.q
            ? sql`(${sourceDocument.title} ilike ${'%' + filters.q + '%'} or ${sourceDocument.reference} ilike ${'%' + filters.q + '%'} or ${sourceDocument.licenseScope} ilike ${'%' + filters.q + '%'})`
            : undefined,
        ),
      )
      .orderBy(asc(sourceDocument.expiresOn), asc(sourceDocument.number));
    const ids = docs.map((d) => d.id);
    const renewals = ids.length
      ? await tx
          .select({
            documentId: obligation.renewalDocumentId,
            id: obligation.id,
            number: obligation.number,
            firstDueOn: obligation.firstDueOn,
            picName: appUser.fullName,
            dueOn: sql<CivilDate | null>`(select min(${occurrence.dueOn}) from ${occurrence} where ${occurrence.obligationId} = ${obligation.id} and ${occurrence.status} in (${sql.join(
              OUTSTANDING_STATUSES.map((st) => sql`${st}`),
              sql`, `,
            )}))`,
          })
          .from(obligation)
          .leftJoin(appUser, eq(appUser.id, obligation.picUserId))
          .where(
            and(
              inArray(obligation.renewalDocumentId, ids),
              ne(obligation.status, 'retired'),
              isNull(obligation.archivedAt),
            ),
          )
      : [];
    return { docs, renewals: new Map(renewals.map((r) => [r.documentId!, r])) };
  });

  const result: LicenseRow[] = rows.docs.map((d) => {
    const o = rows.renewals.get(d.id);
    const renewal: LicenseRow['renewal'] = o
      ? {
          state: 'tracked',
          obligationId: o.id,
          obligationNumber: o.number,
          picName: o.picName,
          dueOn: o.dueOn ?? o.firstDueOn,
        }
      : d.renewalPlan === 'not_renewed'
        ? { state: 'not_renewed', reason: d.noRenewalReason }
        : d.expiresOn
          ? { state: 'undecided' }
          : { state: 'none' };
    return {
      id: d.id,
      number: d.number,
      title: d.title,
      reference: d.reference,
      licenseTypeName: d.licenseTypeName,
      licenseScope: d.licenseScope,
      legalEntityName: d.legalEntityName,
      issuerName: d.issuerName,
      issuerShortName: d.issuerShortName,
      issuedOn: d.issuedOn,
      effectiveOn: d.effectiveOn,
      expiresOn: d.expiresOn,
      versionNo: d.versionNo,
      status: standaloneStatus(d, today),
      renewal,
    };
  });
  const until = filters.within ? addDays(today, filters.within) : null;
  return result
    .filter((r) => !filters.status || r.status === filters.status)
    .filter(
      (r) => !until || (r.expiresOn !== null && r.expiresOn <= until && r.status !== 'expired'),
    )
    .filter((r) => !filters.renewal || r.renewal.state === filters.renewal)
    .sort((a, b) =>
      a.expiresOn === b.expiresOn
        ? a.number - b.number
        : a.expiresOn === null
          ? 1
          : b.expiresOn === null
            ? -1
            : a.expiresOn < b.expiresOn
              ? -1
              : 1,
    );
}

/** Active license types and legal entities, for the register's filters. */
export async function licenseFilterOptions(db: Db, tenantId: string) {
  return withTenant(db, tenantId, async (tx) => {
    const [types, entities] = await Promise.all([
      tx
        .select({ id: licenseType.id, name: licenseType.name })
        .from(licenseType)
        .where(isNull(licenseType.archivedAt))
        .orderBy(asc(licenseType.name)),
      tx
        .select({ id: legalEntity.id, name: legalEntity.name })
        .from(legalEntity)
        .where(isNull(legalEntity.archivedAt))
        .orderBy(asc(legalEntity.name)),
    ]);
    return { types, entities };
  });
}
