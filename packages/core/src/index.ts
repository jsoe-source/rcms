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
