# RCMS prototype build plan

Full plan with rationale, architecture diagram and open decisions: [RCMS prototype and Claude Code build plan](https://claude.ai/artifact/9e5ibsSgtStNhz1yjcPPah) (drafted 7 December 2026). This file holds what each Claude Code session needs: scope, data model and the task list.

## Scope

In the prototype (Phase 1 MVP):

- **M1 Obligation Register**: source, PIC, backup PIC, department, frequency, due date, risk rating, status, evidence; recurring occurrences; dashboards; CSV import.
- **M5 Reminders and escalation**: reminder schedules per type (example 90/60/30 days), escalation PIC → manager → Compliance, email and in-app notifications, completion with evidence and approval.
- **M7 People Licensing (R5.1)**: licensed roles, holders, license number, issuer, expiry, recurring CPD, evidence, unlicensed-assignment warning.
- **M9 Regulatory Events (R7.1)**: queries, examinations, letters in/out, meetings; reference number, regulator, PIC, SLA countdown, follow-ups, calendar; AI letter summary and AI response letter drafts (S8).
- **M4 License inventory**: corporate licenses and permits with expiry and renewal obligations.
- **M8 basic (R6.1)**: audit trail viewer, overdue/upcoming reports, evidence pack export (ZIP + PDF index), read-only auditor role.
- **M3 extraction only**: AI extracts candidate obligations with source clause into a review queue; a person accepts, edits or rejects.

Out: M2 content (regulatory watch and version compare come after the pilot, S10), M3 playbook redline/three-way match/covenants, M6 assistant and DLP, HRIS/ERP integrations, OSS integration.

Defaults until decided: seed data uses a fictional multifinance company; no real personal data until hosting and data-processing terms are settled.

Hosting (decided 7 December 2026, ADR 0001): Supabase (Postgres, Auth, Storage) in Singapore and Vercel for the web app, so the prototype is reachable from the internet. Supabase Auth replaces Auth.js; Supabase Storage replaces MinIO; Supabase Cron triggers scheduled jobs.

## Data model

Every table has `tenant_id`, `created_at`, `created_by` and an RLS policy. No hard deletes; changes go to `audit_event`.

| Entity | Key fields | Notes |
| --- | --- | --- |
| `tenant` | name, plan, data_region | One customer organization |
| `legal_entity` | tenant, name, sector, regulators | A group can hold several licensed entities |
| `department` | entity, name, head_user | Legal, Compliance, CorSec, HR, Finance, Procurement, Sales, IT |
| `user`, `membership` | email, name, department, role (admin, compliance, pic, viewer, auditor) | Auditor is read-only |
| `source_document` | number (DOC-0001), type (regulation, contract, deed, license, policy, regulator_letter), title, reference_no, effective_date, expires_on, file; optional family_id, version_no, supersedes_id | Shared repository; standalone unless linked (R8.1, `docs/modules/document-repository.md`) |
| `document_family` | title | Version history of a renewed or replaced document (R8.1) |
| `document_relation` | document, related_document, kind (amends, supplements, relates_to) | Optional typed links between documents (R8.1) |
| `renewal_default` | document_kind, lead_days, business_day_rule | Company default renewal lead time per document type; documents with an expiry date get a renewal obligation (R8.2) |
| `attachment_type`, `document_attachment` | type name, expected_for document types; document, type, title, reference, date, file | Files that belong to a document (lampiran, templates, a deed's AHU legalization); missing expected ones are flagged (R8.3) |
| `source_clause` | document, article/clause ref, text | Link back to the exact source |
| `obligation` | entity, title, description, source_clause, department, pic, backup_pic, frequency (one-off or RRULE), due_rule, risk_rating, evidence_required, reminder_policy, status (draft, active, retired), origin (manual, import, ai_confirmed) | M1 unit of control |
| `obligation_occurrence` | obligation, due_date, status (upcoming, due, overdue, submitted, approved), completed_by, approved_by, completed_at | One row per deadline |
| `evidence` | occurrence, file_key, sha256, uploaded_by, note | Immutable once approved |
| `reminder_policy` | name, offsets_days, escalation_chain, channels | Per obligation or license type |
| `notification` | user, occurrence, channel, sent_at, read_at | Delivery record |
| `corporate_license` | entity, type, number, issuer, issued_on, expires_on, renewal_obligation | M4 |
| `licensed_role` | entity, name, required_license_types | |
| `person` | user (optional), employee_no, name, department | Personal data; masked before AI |
| `staff_license` | person, license_type, number, issuer, expires_on, renewal_obligation | M7 |
| `cpd_requirement`, `training_record` | license_type, hours_per_period / person, hours, date, evidence | |
| `role_assignment` | person, licensed_role, from, to | Flag when no valid license |
| `regulatory_event` | entity, type (query, examination, letter_in, letter_out, meeting), regulator, reference_no, received_on, sla_due, internal_pic, regulator_contact, status, parent_event | M9; SLA creates an occurrence |
| `ai_suggestion` | kind (obligation, summary), source_document, source_clause, payload, model, prompt_version, status (pending, accepted, edited, rejected), reviewed_by | Review queue |
| `ai_call_log` | purpose, model, tokens, cost, masked_input_hash, latency | Spend cap and AI audit |
| `audit_event` | actor, action, entity_type, entity_id, before, after, at, prev_hash, hash | Append-only hash chain |

## Tasks

Each task = one Claude Code session = one PR with passing tests. Start a session with, for example: "Do task S2.3 from docs/plan.md; read docs/modules/m1-obligations.md first."

| Stage | Tasks | Done when |
| --- | --- | --- |
| S0 Setup | S0.1 Scaffold pnpm monorepo (apps/web Next.js, apps/worker, packages/*), lint, typecheck. S0.2 Supabase and Vercel setup (ADR 0001), env handling, health check, GitHub Actions CI. S0.3 First ADRs, module spec templates | `pnpm dev` and CI pass on an empty app |
| S1 Foundation | S1.1 Tenant, legal entity, department, user, membership schema with RLS and `withTenant`. S1.2 Supabase Auth magic-link login, tenant switcher, role permissions in `core`. S1.3 Append-only audit writer with hash chain, verifier, tests. S1.4 App shell, navigation, en/id i18n, seed script (fictional multifinance) | Tenant A can never read tenant B data (tested); every write leaves an audit event |
| S2 M1 Register | S2.1 Source document and clause schema, upload with hash. S2.2 Obligation schema and CRUD screens. S2.3 Recurrence and deadline engine in `core` (RRULE, Asia/Jakarta, holiday rule), exhaustive tests. S2.4 Occurrence generation and status transitions. S2.5 Department and Compliance dashboards. S2.6 CSV import with validation preview | Design partner zero's spreadsheet imports with correct next due dates |
| S3 M5 Reminders | S3.1 Reminder policies and worker jobs (document expiry reminders count from the newest version's expiry date, R8.1.4). S3.2 Escalation chain on overdue. S3.3 Email and in-app notifications with delivery records. S3.4 Evidence upload, submit, approve/return, lock after approval | Simulated 12-month clock fires every reminder and escalation exactly once |
| S4 M4 + M7 | S4.1 Corporate license inventory with renewal obligations. S4.2 Person, licensed role, staff license, CPD, training records. S4.3 Licensed-role check on assignment, people-at-risk dashboard | Unlicensed assignment is flagged and audited |
| S5 M9 Events | S5.1 Event schema, log screen, reference numbers, parent/child events. S5.2 SLA countdown creating occurrences, follow-up prompts. S5.3 Regulator calendar, letter attachments | An OJK query logged today shows SLA countdown and reminders |
| S7 AI reader | S7.1 AI gateway in `packages/ai`: company main switch and per-feature switches, provider adapter (Anthropic API, self-hosted; Bedrock and Vertex when needed), masking, Zod-validated output, call log, monthly spend cap, `ai_suggestion` table (ADR 0014, ADR 0032). S7.2 PDF/DOCX text extraction; rule-based clause splitting for Indonesian regulations (BAB, Pasal, Ayat), AI-proposed clauses only as a confirmed fallback (ADR 0033). S7.2b OCR for scanned PDFs in the worker. S7.2c Rule-based splitting for numbered documents (contracts, deeds and English regulations: 1. / 1.1 / Section / Clause / Schedule), picked automatically when it fits better (done: ADR 0041). S7.3 Obligation highlighting: clauses that create obligations highlighted with what, who, frequency and deadline pre-filled; accept/edit/reject creates an audited obligation. S7.4 Eval script (precision/recall) on a labeled set: `pnpm --filter @rcms/ai eval`, synthetic sample set until real labels arrive (ADR 0035). S7.5 Regulator letter reader: draft summary, asks and deadline wording on an M9 event; RCMS counts the days, the person applies (ADR 0036) | A public POJK is split and its obligations highlighted; scores reported; nothing AI-made saved without a person |
| S8 AI drafter | S8.1 Company letter templates (letterhead, numbering, addressee, signatory, ID or EN) filled by code (done: ADR 0037, Settings → Letter templates). S8.2 Response letter draft from an M9 event, its evidence and linked obligations, with cited statements and marked placeholders; DOCX/PDF export, never sent by RCMS (done: ADR 0038). S8.3 Submission pack: cover note draft and required-items checklist for an occurrence (done: ADR 0039, `/deadlines/[id]/pack`). S8.4 Drafter eval rubric (done: ADR 0040, `--eval letter-body` / `--eval required-items`) | A PIC turns an OJK query into an edited response letter; the sent letter is logged by a person as a child event |
| S6 M8 basic | S6.1 Audit trail viewer with hash-chain status and AI event labels (done: ADR 0031). S6.2 Overdue/upcoming reports, CSV and PDF export (done: ADR 0042). S6.3 Evidence pack ZIP + PDF index, including source clauses, who accepted AI suggestions and final sent letters (done: ADR 0043). S6.4 Read-only auditor workspace (done: ADR 0045) | Auditor exports an evidence pack and can change nothing |
| S9 Pilot readiness | S9.1 OIDC login (Entra ID or Google) behind the auth adapter, working with or without Supabase (ADR 0013). S9.2 Staging Supabase project and Vercel production, backups and secrets; decide whether the pilot needs an Indonesian region. S9.3 Security review, dependency scan, RLS tests, fixes. S9.4 Packaging for dedicated and on-premises installs: Docker images, Compose file, install and upgrade guide (ADR 0013) | Design partner zero users run the demo storyline on staging |
| S10 Regulatory change (after pilot) | S10.1 Version compare of an amended regulation, affected obligations sent to PICs. S10.2 Ask your documents, answers citing clauses. S10.3 Regulatory watch inbox (content source decision open). S10.4 Gap analysis against company policies with policy/SOP change drafts | An amended regulation shows which obligations it changes and each PIC has decided |
| S11 Insight and board reporting (after pilot) | S11.1 Department health score in `core` (no model). S11.2 Monthly board report: code-computed figures, model-drafted commentary approved by Compliance. S11.3 Sanction exposure list from confirmed sanction clauses, amounts typed by a person | Board report exports only after approval; every figure traces to records |

Build order (decided 14 December 2026): S5, then S7, S8, S6, S9; S10 and S11 after the pilot. Every AI feature is off until a company admin turns it on (ADR 0032).

Note: S0.3's CLAUDE.md and `docs/context` are already added in the first PR.
