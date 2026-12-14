# ADR 0033: Text extraction and rule-based clause splitting

- Status: accepted (14 December 2026). S7.2 of the plan.
- Decided by: Julius Soesantio started S7.2 on 14 December 2026 after approving the AI reader roadmap.
- Builds on: ADR 0014 (rules first, AI as fallback), ADR 0032 (AI gateway and switches).
- Spec: `docs/modules/clause-reading.md`.

## Decision

- **Extraction without AI.** `@rcms/docs-pipeline` reads PDF (unpdf, a serverless build of PDF.js), Word .docx (mammoth) and plain text files. Text is kept one string per page in `document_text`, read once per document. A file's bytes never change, so the text never needs refreshing; only a failed read is tried again. The audit event `source_document.text_extracted` records status, method and page counts, never text.
- **Scanned pages are reported, not guessed.** A page with almost no text that is mostly covered by images counts as scanned. A fully scanned PDF gets status `needs_ocr`, a partly scanned one `partial_scan` with the page numbers listed. OCR is deferred to S7.2b: OCR engines (Tesseract) plus page rendering are heavy for a serverless function and slow per page, so they belong in the worker. Sending page images to a model instead is not allowed, because images cannot pass through `mask()` (CLAUDE.md rule 5).
- **Rule-based splitter in `@rcms/core`** (`splitIntoClauses`). It recognizes BAB, Bagian, Paragraf, Pasal/Article and ayat, the signature block (`Ditetapkan di`) and the elucidation (`PENJELASAN`, skipping "Cukup jelas"). One clause per ayat when an article has numbered paragraphs, otherwise one per article. Article and ayat numbers must follow in sequence (5, 5A, 5B, 6), which stops cross-references such as "sebagaimana dimaksud dalam Pasal 7" that wrap onto their own line from starting a new article. Amending regulations (Pasal I, Pasal II) are split by their numbered changes (`Pasal I angka 3`). Articles longer than a clause may hold (20,000 characters) are cut into numbered parts. The result has a confidence (`high`, `low`, `none`) and a list of issues shown to the user.
- **Proposals are recomputed, not stored.** The splitter is deterministic, so the page recomputes proposals from the stored text. The form carries a fingerprint of the list; if the list changed in the meantime the add is refused as stale.
- **A person picks.** Nothing becomes a clause until someone with `obligation.write` ticks it. Proposals whose reference already exists on the document are shown but cannot be ticked: existing clauses are never overwritten or duplicated. Each added clause is audited as `clause.created` with `source: rule_split` and the splitter version.
- **AI fallback only marks where clauses start.** When the rules find little (`low` or `none`) and the company has switched `clause_splitting` on, a person with `ai.review` can ask AI. The model returns references, headings and the opening words of each clause; `cutAtAnchors` cuts the document's own text at those points, so the model never writes clause text and cannot invent wording. Openings that cannot be found in order are dropped and counted. Proposals are `ai_suggestion` rows (`clause_boundary`); a new run replaces undecided ones. The person ticks which to accept: accepted ones become clauses (`source: ai_suggestion`), the rest are rejected, each decision audited. Names of the company's members and staff are masked before the text leaves.

## Consequences

- S7.3 (obligation highlighting) reads clauses created here, and can rely on `document_text` for documents whose clauses were entered by hand.
- S7.2b adds OCR in the worker for `needs_ocr` and `partial_scan` documents; the page then offers the same review.
- The splitter's rules will need tuning on real POJK and contract files from the design partner; each change bumps `CLAUSE_SPLITTER_VERSION`.
