# Reading clauses from a document's file (S7.2)

Decision record: ADR 0033. Builds on the document repository (`document-repository.md`) and the AI gateway (`ai-gateway.md`).

## User journey

1. On a PDF, Word or text document, the Clauses section shows **Read clauses from the file** to people with `obligation.write`.
2. The page `/documents/[id]/read` offers **Read the file**. RCMS extracts the text (no AI) and stores it.
   - Password-protected or broken files show why they failed and can be retried.
   - Scanned PDFs show that OCR is not available yet; partly scanned PDFs list the pages that were skipped.
3. RCMS proposes clauses from the document's numbering and says how well it recognized the structure, with any issues (articles out of order, long articles cut into parts, an amending regulation).
4. Every proposal shows its reference, headings, page and text. All are ticked by default except those whose reference already exists on the document. **Add ticked clauses** adds them after the existing clauses.
5. When the structure was not recognized well and the company has switched on AI clause splitting (Settings → AI features), a person with `ai.review` sees **Ask AI to propose clauses**. Otherwise the page says the feature is off.
6. AI proposals appear as a separate list. **Add ticked clauses, reject the rest** accepts the ticked ones as clauses and rejects the others. Asking AI again replaces proposals nobody has decided on.

## Rules

- Clause references follow Indonesian citation style: `Pasal 5`, `Pasal 5 ayat (2)`, `Pasal I angka 3`, `Penjelasan Pasal 5`; English documents use `Article 4(1)`.
- Headings combine chapter, part and article titles, for example `BAB II KEWAJIBAN PELAPORAN › Bagian Kesatu Laporan Bulanan`.
- Preambles (Menimbang, Mengingat), signature blocks and "Cukup jelas" elucidations are not proposed.
- Nothing is added without a person ticking it. Existing clauses are never changed.

## Data

- `document_text`: one row per document; method (`pdf_text`, `docx`, `plain_text`), status (`ok`, `partial_scan`, `needs_ocr`, `empty`, `failed`), pages, scanned page numbers, error code. RLS per tenant.
- AI proposals: `ai_suggestion` with kind `clause_boundary` and payload `{reference, heading, text, page}`.

## Audit events

- `source_document.text_extracted` (status, method, page counts; no text)
- `clause.created` with `source: rule_split` (and `splitterVersion`) or `source: ai_suggestion` (and `aiSuggestionId`)
- `source_document.ai_clauses_proposed` (call id, number proposed and not found)
- `ai_suggestion.accepted` / `ai_suggestion.rejected`

## Not yet

- OCR for scanned pages (S7.2b, in the worker).
- Editing a proposal before adding it; edit the clause after adding instead.
