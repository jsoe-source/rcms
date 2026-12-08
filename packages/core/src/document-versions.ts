/**
 * Document versions and links (R8.1, docs/modules/document-repository.md).
 * Pure rules: which version is in force on a given Jakarta day, which date
 * renewals count from, and whether two documents may be linked.
 */
import type { CivilDate } from './deadlines/civil-date';

export const DOCUMENT_STATUSES = ['upcoming', 'current', 'superseded', 'expired'] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const DOCUMENT_RELATION_KINDS = ['amends', 'supplements', 'relates_to'] as const;
export type DocumentRelationKind = (typeof DOCUMENT_RELATION_KINDS)[number];

export interface VersionDates {
  id: string;
  /** 1, 2, 3, … in the family; a standalone document counts as version 1 of 1. */
  versionNo: number;
  effectiveOn: CivilDate | null;
  expiresOn: CivilDate | null;
}

/** In effect on `today`: no effective date, or one that is not after today. ISO dates compare as strings. */
const inEffect = (v: VersionDates, today: CivilDate) => !v.effectiveOn || v.effectiveOn <= today;

/**
 * The status of every version of one family (or of one standalone document)
 * on `today`. The newest version in effect is current (or expired, if its
 * expiry date has passed); older ones are superseded; versions that take
 * effect later are upcoming.
 */
export function versionStatuses(
  versions: readonly VersionDates[],
  today: CivilDate,
): Map<string, DocumentStatus> {
  const sorted = [...versions].sort((a, b) => a.versionNo - b.versionNo);
  let open: VersionDates | undefined;
  for (const v of sorted) if (inEffect(v, today)) open = v;
  const result = new Map<string, DocumentStatus>();
  for (const v of sorted) {
    if (!inEffect(v, today)) result.set(v.id, 'upcoming');
    else if (v !== open) result.set(v.id, 'superseded');
    else result.set(v.id, v.expiresOn && v.expiresOn < today ? 'expired' : 'current');
  }
  return result;
}

/** Status of a standalone document: current, upcoming or expired. */
export function standaloneStatus(
  doc: Omit<VersionDates, 'id' | 'versionNo'>,
  today: CivilDate,
): DocumentStatus {
  return versionStatuses([{ ...doc, id: '', versionNo: 1 }], today).get('')!;
}

/**
 * The date renewal reminders count from: the newest version's expiry date
 * (R8.1.4). Once a renewal is recorded, even ahead of its effective date, the
 * old expiry no longer matters. Null when the newest version has no expiry.
 */
export function renewalDate(versions: readonly VersionDates[]): CivilDate | null {
  let newest: VersionDates | undefined;
  for (const v of versions) if (!newest || v.versionNo > newest.versionNo) newest = v;
  return newest?.expiresOn ?? null;
}

export interface LinkableDocument {
  id: string;
  kind: string;
  archived: boolean;
  effectiveOn: CivilDate | null;
  /** Null when standalone. */
  familyId: string | null;
  /** True when a later version already supersedes it. */
  hasSuccessor: boolean;
}

export type VersionLinkProblem =
  | 'same' // a document cannot be its own version
  | 'archived' // both must be active
  | 'kind' // a renewal has the same type as what it replaces
  | 'notLatest' // the previous document already has a later version
  | 'alreadyVersioned' // the new version is already in a version history
  | 'order'; // the new version takes effect before the one it replaces

/** Why `next` cannot be recorded as the version after `previous` (empty when it can). */
export function versionLinkProblems(
  previous: LinkableDocument,
  next: LinkableDocument,
): VersionLinkProblem[] {
  if (previous.id === next.id) return ['same'];
  const problems: VersionLinkProblem[] = [];
  if (previous.archived || next.archived) problems.push('archived');
  if (previous.kind !== next.kind) problems.push('kind');
  if (previous.hasSuccessor) problems.push('notLatest');
  if (next.familyId !== null) problems.push('alreadyVersioned');
  if (previous.effectiveOn && next.effectiveOn && next.effectiveOn < previous.effectiveOn) {
    problems.push('order');
  }
  return problems;
}

/** How a relation reads from the other document's side ("amends" → "amended by"). */
export function relationDirection(
  relation: { documentId: string; relatedDocumentId: string },
  viewedFrom: string,
): 'outgoing' | 'incoming' {
  return relation.documentId === viewedFrom ? 'outgoing' : 'incoming';
}

/**
 * Whether "Move its obligations to the new clause" starts ticked when clauses
 * are carried into a version (R8.1.6, decided 8 December 2026): only when that
 * version is already in effect, so obligations never follow a renewal that
 * has not started yet.
 */
export function moveObligationsByDefault(targetStatus: DocumentStatus): boolean {
  return targetStatus === 'current' || targetStatus === 'expired';
}
