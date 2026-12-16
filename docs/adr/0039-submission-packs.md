# ADR 0039: Submission packs

- Status: accepted (16 December 2026). S8.3 of the plan.
- Decided by: Julius Soesantio approved S8.3 on 16 December 2026.
- Builds on: ADR 0021/0022 (deadlines, evidence and maker-checker), ADR 0032 (AI gateway), ADR 0037 (letter templates), ADR 0038 (response letters).
- Spec: `docs/modules/submission-pack.md`.

## Decision

- **Required items belong to the obligation.** Table `required_item` lists what every submission for an obligation must include (label, order). A person with `obligation.write` adds or removes items (removing archives the row). At most 30 live items per obligation.
- **Each deadline gets its own checklist.** Table `submission_check` records that one item is ready for one deadline, optionally pointing to an evidence file of that same deadline and a short note. Ticking uses the same rights as evidence: `obligation.submit`, a PIC-role user only on obligations assigned to them, and only while the deadline can still change evidence. Unticking archives the row, so who ticked what stays in history. A partial unique index allows one live tick per item and deadline.
- **The checklist does not block submission.** It shows progress ("3 of 5 ready"). The submit gate stays as in ADR 0022 (at least one evidence file, maker-checker). Blocking on an incomplete checklist can be added as a company setting later if wanted.
- **AI may suggest items, a person picks.** The `required_items` prompt (feature `submission_pack`) reads the source clause and the evidence description, both delimited as untrusted data, and returns items with an optional quote. Code checks each quote against the clause text and flags quotes it cannot find. The answer is an `ai_suggestion` of kind `required_items` tied to the obligation (new column `ai_suggestion.obligation_id`); nothing is added until a person ticks, rewords and accepts, or discards it.
- **The cover note is an outgoing letter.** `outgoing_letter` now answers either a regulatory event or a deadline (`occurrence_id`; a check allows exactly one). Code fills the subject ("Penyampaian …"), the addressee (the issuer of the obligation's source document, else of its regulatory event, else a placeholder), the attachment line ("3 (tiga) berkas") and a body listing the required items. Editing, AI body drafts (`letter_body` with purpose `cover_note`, sources I… items, E… evidence on the deadline, O1 the obligation; no letter file), numbering on finalize and DOCX/PDF export are the same as ADR 0038. RCMS never sends it.
- **No ZIP download.** The pack page links each evidence file and the cover note's PDF/DOCX. A single ZIP of all files would hit hosting response limits (Vercel 4.5 MB) and duplicate the S6.3 evidence pack.

## Consequences

- The evidence pack (S6.3) can show, per deadline, which items were ready, who ticked them and the final cover note.
- The drafter eval (S8.4) can score `required_items` against labeled clauses as well as `letter_body`.
