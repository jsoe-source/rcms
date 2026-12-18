# ADR 0041: Rule-based splitting for numbered documents

- Status: accepted (18 December 2026). S7.2c of the plan.
- Decided by: Julius Soesantio asked on 16 December 2026 how contracts, deeds and English regulations are split, and chose to add S7.2c after S8. He said go on 18 December 2026.
- Builds on: ADR 0033 (text extraction and the Pasal/Article splitter), ADR 0014 (rules first, AI as fallback).
- Spec: `docs/modules/clause-reading.md`.

## Context

The S7.2 splitter reads BAB, Pasal/Article and ayat. Contracts, deeds, internal policies and many English regulations are numbered instead: `1.` / `1.1` / `1.1.1`, sometimes `Section 4` or `Clause 4`, with schedules (Schedule, Annex, Appendix, Lampiran) after the signatures. Those documents came back with confidence `none` and could only be split by hand or by AI.

## Decision

- **A second rule set in `@rcms/core`** (`splitNumbered`, in `clause-split-numbered.ts`). It is plain code like the first and only proposes clauses.
- **Picked automatically.** `splitIntoClauses` keeps the Pasal/Article reading when its confidence is `high`. Otherwise it also runs the numbered rules and keeps whichever result has the higher confidence (on a tie, the Pasal/Article reading). The result says which was used (`structure: articles | numbered`), and the page shows it as an issue line. Both runs are deterministic, so the stale-list fingerprint check is unchanged. `CLAUSE_SPLITTER_VERSION` is now 2, and the added clauses' audit event also records the structure.
- **One clause per numbered unit at any depth** (`Clause 2.1`, `Clause 2.2.1`). Numbers must follow on from the last accepted one (2.1 -> 2.2, 2.2 -> 2.2.1, 2.2.1 -> 3), so cross-references and list items do not start clauses; a skipped number stays as text and lowers confidence.
- **Titles become headings.** A unit whose text is a capitals title, or a short title followed by its sub-clauses, becomes the heading of the clauses under it (`SERVICES › Service Levels`) and is not proposed as a clause itself.
- **References follow the document.** `Section` or `Clause` when the document uses that word; otherwise `Clause` for English and `Angka` for Indonesian, chosen by counting common words. Schedule paragraphs are `Schedule 1 paragraph 2` (Indonesian `Lampiran I angka 2`); a schedule without numbering is one clause, `Schedule 2`.
- **What is skipped:** a table of contents (dot-leader lines, or a run of headings with no text followed by a second `1.`), the parties and recitals before clause 1, and the signature block (`IN WITNESS WHEREOF`, `Signed for and on behalf`, `Demikian…`) up to the next schedule.
- **In a body with decimal numbering, a plain `2.` line starts clause 2 only when it reads like a heading** (or is followed by `2.1`). This stops definition lists (`1. … 2. …`) inside a clause from being read as top-level clauses. Documents with only `1.`, `2.`, `3.` are split at each number.

## Consequences

- Contracts and policies uploaded to the document repository now get proposals without AI. The AI fallback still appears when both readings are `low` or `none`.
- Unnumbered documents (letters, memos) still report `none`.
- The rules will need tuning on real contracts and deeds from the design partner. Notarial deeds that use `Pasal` keep using the first rule set.
