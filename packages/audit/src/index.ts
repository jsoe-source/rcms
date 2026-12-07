/**
 * @rcms/audit: append-only audit trail with one hash chain per tenant.
 * Design: docs/adr/0004. Every create, update, approval and AI review calls
 * recordAudit() in the same transaction as the change (CLAUDE.md rule 4).
 */
export {
  canonicalJson,
  GENESIS_HASH,
  hashAuditEvent,
  HASH_VERSION,
  toJson,
  type Json,
} from './hash';
export { recordAudit, type AuditEvent, type AuditInput } from './record';
export {
  ChainVerifier,
  verifyAuditChain,
  verifyChain,
  type ChainBreak,
  type ChainResult,
  type ChainRow,
} from './verify';
