# ADR 0012: Document issuers, document search and a dark theme

- Status: accepted (8 December 2026, requested by Julius after S2.5)

## Decision

- **Issuers are records, not free text.** A new `issuer` table holds each company's regulators, government bodies, counterparties, vendors and other parties. Each has a name, an optional short name (for example OJK) and a kind. It has RLS like every table.
  - A document points to an issuer through `source_document.issuer_id`. A same-tenant foreign key stops it from pointing to another company's issuer.
  - Admins (`tenant.manage`) keep the list under Settings → Issuers. Names are unique per company, ignoring case.
  - Archiving an issuer hides it from the pickers. Documents that already point to it keep it. Nothing is deleted. Every change is audited (`issuer.created`, `.updated`, `.archived`).
- **Existing text is migrated, not dropped.** Migration 0008 turns each distinct free-text "issued by" value into an issuer of kind "other" and links its documents. The old `issuer` column stays, read-only, so nothing is lost. An admin can later change the kind or merge names by editing the documents. The backfill writes no audit events, because a migration has no actor. It only links existing values.
- **Document details can be edited** (title, type, reference, issuer, dates, legal entity). The file and its fingerprint cannot. The change is audited as `source_document.updated`, with only the fields that changed.
- **Document search runs in the database, inside RLS.**
  - Each word must match the title, reference, file name, issuer name, issuer short name or the old text. So "ojk 2023" narrows the list.
  - Filters cover type, issuer, issuer kind and upload date range. Upload dates are Jakarta calendar days.
- **The dark theme remaps colors instead of adding `dark:` classes everywhere.** `globals.css` overrides the Tailwind color variables the app uses: slate is reversed, and the red, amber, emerald and sky tints flip. Every existing and future screen gets a dark version with no per-component work.
  - The choice (light, dark, same as device) is saved in a cookie, like the language. The server renders the `<html>` class from it, so the page does not flash.
  - The limitation: a screen that uses a color outside that set will not be remapped, and should use one of them or extend the list.
