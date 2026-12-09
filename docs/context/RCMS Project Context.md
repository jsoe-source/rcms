# RCMS Project Context

Regulatory Compliance Management System (RCMS) — project brief and source of truth
Last updated: 8 December 2026

## 1. Purpose

The RCMS is a platform for a regulated Indonesian company to see, track and meet every obligation it carries, from regulations, contracts, deeds, licenses, internal policies and regulator interactions, across all departments. It turns obligations hidden in documents into tracked items with an owner, a deadline, a status and evidence, and uses AI to read, summarize and draft under human approval.

Main outcomes sought:

- No missed renewal, covenant, staff-license or regulator deadline.
- No unlicensed person in a licensed role.
- Faster contract turnaround.
- Regulatory changes mapped to internal policy quickly.
- Audit-ready reports and evidence produced on demand, with a full trail of who knew what, who approved what, and when.
- No regulator query, letter or examination missed or answered late.

## 2. Source of requirements

The original requirements came from a spreadsheet (RM-Requirements.xlsx, in Bahasa Indonesia) written as a value-proposition canvas: for each department, the job, pain, pain reliever, gain and gain creator. It is headed by two governing principles for any AI feature: **data privacy** and **human-in-the-loop**.

Departments covered and their key pains:

| Department | Key pains from the requirements |
| --- | --- |
| Corporate Legal | Long negotiation over changing drafts; drafting from scratch; urgent requests from other divisions; manual archiving; clause search across documents; follow-up reminders; uncontrolled distribution of documents needing response |
| Compliance | Fast-changing external rules and their impact on internal rules; rules open to multiple readings; divisions repeatedly breaching rules; no early warning; detecting external, internal and cross-conflicts (internal policy vs. regulator rule) |
| Corporate Secretary / Government Relations | Online licensing problems; document requirements changing mid-process; unpredictable licensing SLAs; drafting correspondence |
| Sales & Marketing | Special terms (discounts, warranties) promised and forgotten, especially near contract expiry; terms harmful to the company |
| Procurement & Supply Chain (incl. customs) | Many interlinked vendor, freight and customs contracts, some missed; rule changes affecting existing contracts |
| Human Resources | Fixed-term and probation contracts not monitored; labour-law changes not socialized to employees |
| Finance, Accounting & Tax | Missed debt-ratio covenants and deadlines causing penalties; tax-rule interpretation; wrong withholding-tax rates |
| IT & Information Security | Internal data leakage (email, WhatsApp); software licenses near expiry |

Requirements added later in the project (beyond the spreadsheet):

- **People licensing:** track licensed staff, license validity, mandatory and recurring training, renewals, with reminders before deadlines (R5.1, module M7).
- **Audit readiness:** produce reports and evidence quickly for regulator and internal audits (R6.1, module M8).
- **Regulatory events:** track regulator queries, formal audits, and formal letters to and from regulators such as OJK, with PICs, SLAs and follow-ups (R7.1, module M9).
- **Document versions and links:** link a renewed or replaced document to the version it supersedes, so one version is current and renewal dates come from the newest one; link related documents (amends, supplements, relates to); documents such as deeds and regulations stay standalone with no linkage required (R8.1, shared document repository; spec in `docs/modules/document-repository.md`).
- **Document renewals:** a document with an expiry date gets a renewal decision; tracking it creates a one-off obligation with a named PIC, due a set number of days before expiry, completed when the next version is uploaded; contracts and licenses must either track renewal or mark it as not required with a reason (R8.2).
- **Document attachments:** files that belong to a document, such as a regulation's lampiran or report template or a deed's AHU legalization, uploaded with it or later; attachment types are kept per company and can be expected for some document types, and documents missing one are flagged; an obligation can point to an attachment (R8.3).

## 3. Root-cause pains

| ID | Pain |
| --- | --- |
| P1 | Obligations hidden inside documents |
| P2 | Regulatory change outpaces internal policy |
| P3 | No reliable owner, deadline or reminder |
| P4 | Documents scattered and hard to search |
| P5 | Inconsistent interpretation |
| P6 | Slow, repetitive drafting |
| P7 | Weak first-line control |

Executive-summary pain list (eight): obligations buried in documents; regulation changing faster than the company can absorb; no one owning follow-up; documents hard to find and compare; inconsistent interpretation; licensed people lapsing unnoticed; audits slow and disruptive; regulator interactions scattered.

## 4. Modules

| Module | Scope |
| --- | --- |
| M1 Obligation Register | Central register of obligations from all sources; owner, due date, frequency, status, evidence, risk rating; department dashboards |
| M2 Regulatory Intelligence | Monitor new laws, PPs and regulator rules; summarize; map to affected policies, SOPs and contracts; gap analysis; versioned interpretation library; conflict detection |
| M3 Contract & Document Intelligence | AI first drafts from templates; comparison against previous versions and playbook; deviation flags; obligation extraction; cross-document search; three-way match (contract, PO, invoice); auto-archiving; covenant monitoring |
| M4 License, Permit & Correspondence | Corporate license and permit inventory; application checklists that log requirement changes; licensing SLA tracking; AI draft letters (uses M9 for correspondence history) |
| M5 Workflow, Reminders & Distribution | Request intake; routing to PIC; reminders and escalation; controlled distribution; notifications in dashboards and inboxes |
| M6 Compliance Assistant & Monitoring | Q&A assistant over regulations, policies and contracts with citations; socialization drafts; rule reminders; process monitoring and breach warnings; data-leak detection |
| M7 People Licensing & Certification | Licensed roles and holders; license number, issuer, expiry; mandatory and recurring training or CPD; reminders before expiry and each recurring deadline; evidence upload; check that no one unlicensed is assigned to a licensed role |
| M8 Audit & Reporting | Report catalogue; one-click evidence packs; point-in-time view; tamper-evident audit trail; read-only auditor workspace; audit request (document request list) tracker; findings tracker |
| M9 Regulatory Events & Correspondence | Single log of all regulator interactions: queries, formal audits and examinations, outgoing and incoming formal letters, meetings; reference number, regulator PIC, internal PIC, SLA countdown, follow-up prompts, regulator calendar, AI summaries and draft replies |

All modules share one document repository, one identity and access layer, one AI service layer and one audit trail.

## 5. Design principles

1. Obligation as the unit of control.
2. Human-in-the-loop: AI drafts and warns; people confirm, approve and send.
3. Privacy by design, aligned with UU No. 27/2022 (Personal Data Protection).
4. Single source of truth with links back to the source clause or article.
5. Assist the first line (business divisions) with self-service tools.
6. Explainable AI: every answer cites its source.

## 6. Architecture (summary)

Five layers:

1. **People and channels:** department dashboards, email and chat alerts, assistant (Q&A).
2. **Core modules:** M1 to M9.
3. **AI services:** extract and classify; draft and compare; search and Q&A with citations. Personal data masked before any model call; every output cited; people approve.
4. **Data and security:** document repository, obligation and rule store, access control and audit log.
5. **Integrations:** ERP and finance, HRIS and attendance, email and chat, DLP, e-signature, regulator sources.

AI design (from the design note):

- AI runs as a shared service layer behind one internal AI gateway (masking, model choice, prompt templates, logging, cost limits).
- Building blocks: document pipeline (text extraction, OCR, clause splitting), knowledge store (database plus vector index, e.g. PostgreSQL with pgvector), AI gateway, workflow and rules engine (deterministic), review queue.
- Five AI patterns: extraction, question answering with sources, comparison, drafting, monitoring and summarizing.
- Every AI output is a draft until a person confirms it. Corrections are logged as a test set.
- Permission-aware retrieval (filter vector search by role); treat uploaded documents as untrusted (prompt injection).

## 7. Roadmap (current)

| Phase | Focus | Gate |
| --- | --- | --- |
| 1 Foundation | Repository and access, Obligation Register, reminders and escalation, license inventory, licensed staff tracker, regulatory events log | Register live |
| 2 Contracts | AI drafting and templates, redline vs. playbook, obligation extraction, three-way match, covenant monitor | Contract pilot signed off |
| 3 Regulations | Regulatory radar, impact and gap analysis, interpretation library, Q&A assistant, socialization drafts | Rules mapped to policy |
| 4 Monitoring | Breach early warning, data-leak detection, audit and reporting, HR system integration | All departments live |

A discovery step comes before Phase 1. Phase durations and KPI targets are not yet set; they depend on discovery baselines. Open suggestion: move basic audit reports and immutable history into Phase 1.

## 8. Glossary

| Term | Meaning |
| --- | --- |
| PIC | Person in charge (owner of a task, obligation or event) |
| OJK | Otoritas Jasa Keuangan, Indonesia's Financial Services Authority |
| BI | Bank Indonesia |
| UU | Undang-Undang (law) |
| PP | Peraturan Pemerintah (government regulation) |
| POJK / SEOJK | OJK regulation / OJK circular letter |
| OSS | Online Single Submission, Indonesia's online business licensing system |
| UU PDP | UU No. 27/2022 on Personal Data Protection |
| DJP | Directorate General of Taxes |
| CorSec | Corporate Secretary |
| DPA | Data processing agreement |
| DLP | Data loss prevention |
| CPD | Continuing professional development (recurring training hours) |
| Three-way match | Matching master contract terms, purchase order and invoice before payment |
| Cross-conflict | An internal policy that contradicts a regulator rule |

## 9. Conventions and decisions

- Documents use US English spelling (license, organization, minimization).
- Module numbers M1 to M9 and requirement IDs (R1.x to R7.x) are fixed; new items take the next number.
- Phase durations, KPI targets and reminder schedules are left open until discovery; example reminder schedule for licenses is 90, 60 and 30 days, set per license type.
- Regulatory references used so far (UU PDP, OJK, OSS) come from general knowledge and should be confirmed for the company's specific sector.

## 10. Related documents

- RCMS whitepaper (Claude Doc): https://claude.ai/artifact/GNqiyWehUPbcyGt4Si4hCX
- Embedding AI in the RCMS — design note (Claude Doc): https://claude.ai/artifact/9AqvkYi4ELY1g997ML8ddr
- RM-Requirements.xlsx (original requirements, Bahasa Indonesia)

## 11. Open questions

- Which sector and regulators apply exactly (bank, securities, insurance, multifinance, public company)? This drives the regulation sources, license types and SLAs.
- Hosting and AI model approach under data-residency rules.
- Pilot departments for Phase 1 and KPI baselines.
- Integrations available (ERP, HRIS, email platform, DLP, e-signature).
