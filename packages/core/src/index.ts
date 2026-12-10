/**
 * @rcms/core: pure domain logic (deadline engine, recurrence, escalation rules,
 * licensed-role check, permissions). No I/O, database, framework or AI imports;
 * ESLint enforces this.
 */
export { APP_TIME_ZONE } from './time-zone';
export {
  assertCan,
  can,
  isRole,
  PERMISSIONS,
  PermissionDeniedError,
  permissionsFor,
  ROLES,
  type Permission,
  type Role,
} from './permissions';
export { chooseActiveTenant, safeNextPath, type MembershipSummary } from './session';
export {
  activationProblems,
  BUSINESS_DAY_RULES,
  canTransition,
  FREQUENCIES,
  isEditable,
  OBLIGATION_ORIGINS,
  OBLIGATION_STATUSES,
  documentCode,
  obligationCode,
  parseDocumentCode,
  RISK_RATINGS,
  type ActivationProblem,
  type BusinessDayRule,
  type Frequency,
  type ObligationOrigin,
  type ObligationStatus,
  type RiskRating,
} from './obligation';
export * from './deadlines';
export {
  actionsFor,
  canApplyAction,
  canChangeEvidence,
  HORIZON_MONTHS,
  isSelfApproval,
  MIN_EVIDENCE_TO_SUBMIT,
  isOccurrenceAction,
  isOccurrenceOverdue,
  isOutstanding,
  OCCURRENCE_ACTION_NAMES,
  OCCURRENCE_ACTIONS,
  OCCURRENCE_STATUSES,
  OUTSTANDING_STATUSES,
  planOccurrences,
  recomputeDueOn,
  type OccurrenceAction,
  type OccurrenceStatus,
  type PlannedOccurrence,
} from './occurrence';
export {
  addToCounts,
  DEADLINE_BUCKETS,
  DEADLINE_VIEWS,
  deadlineBucket,
  DUE_MONTH_DAYS,
  DUE_SOON_DAYS,
  emptyCounts,
  inDeadlineView,
  isDeadlineView,
  summarizeDeadlines,
  type DeadlineBucket,
  type DeadlineCounts,
  type DeadlineView,
  type GroupCounts,
} from './dashboard';
export { csvField, CsvError, detectDelimiter, parseCsv, type CsvDelimiter } from './csv';
export {
  IMPORT_COLUMNS,
  IMPORT_MAX_BYTES,
  IMPORT_MAX_ROWS,
  IMPORT_TEMPLATE_ROWS,
  mapHeader,
  parseBusinessDayRule,
  parseFrequency,
  parseImportDate,
  parseRiskRating,
  readImportRow,
  REQUIRED_COLUMNS,
  type HeaderProblem,
  type ImportColumn,
  type ImportRow,
  type RowProblem,
} from './obligation-import';
export {
  DOCUMENT_RELATION_KINDS,
  DOCUMENT_STATUSES,
  moveObligationsByDefault,
  relationDirection,
  renewalDate,
  standaloneStatus,
  versionLinkProblems,
  versionStatuses,
  type DocumentRelationKind,
  type DocumentStatus,
  type LinkableDocument,
  type VersionDates,
  type VersionLinkProblem,
} from './document-versions';
export {
  MAX_RENEWAL_LEAD_DAYS,
  RENEWAL_DECISION_KINDS,
  RENEWAL_PLANS,
  renewalDecisionRequired,
  renewalDueOn,
  renewalProblems,
  type RenewalChoice,
  type RenewalPlan,
  type RenewalProblem,
} from './renewal';
export { missingAttachmentTypes, type ExpectableAttachmentType } from './attachments';
export {
  ESCALATION_STEPS,
  escalationEnabled,
  escalationsDueToday,
  type EscalationPolicy,
  type EscalationStep,
  formatReminderDays,
  MAX_REMINDER_DAYS,
  MAX_REMINDERS,
  parseReminderDays,
  reminderDueToday,
  resolveReminderDays,
} from './reminders';
export {
  checkRoleLicenses,
  STAFF_LICENSE_STATUSES,
  staffLicenseStatus,
  type HeldLicense,
  type RoleLicenseCheck,
  type StaffLicenseStatus,
} from './people';
export {
  canLinkParent,
  EVENT_KINDS,
  EVENT_STATUSES,
  eventCode,
  parseEventCode,
  type EventKind,
  type EventStatus,
} from './events';
