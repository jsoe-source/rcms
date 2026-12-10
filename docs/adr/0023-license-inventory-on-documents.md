# ADR 0023: License inventory built on license documents

- Status: accepted (10 December 2026). Proposed to Julius Soesantio in the project thread, who replied "go".
- Spec: `docs/modules/license-inventory.md` (S4.1, module M4).

## Context

The company needs one register of its licenses and permits: what it holds, for which entity, from which issuer, until when, and who renews it. Licenses are already uploaded as source documents of type "license", and those documents already have versions (R8.1), renewal obligations with a named PIC (R8.2), reminders, escalation and evidence (S3).

## Decision

- **No separate license table.** A license is a `source_document` with `kind = 'license'`. The register (`/licenses`) lists the newest active version of each license (no active version supersedes it).
- **License details** are two new columns on `source_document`: `license_type_id` (a company list in Settings → License types) and `license_scope` (free text: what the license covers). A check constraint keeps both null on other document types, and the service clears them when a license's type changes.
- **License types** are a per-company list with no built-in values, since they depend on the sector and regulator. Archived types stay on the licenses that use them.
- **License number** is the document's existing reference field; issuer, legal entity and dates are the document's own.
- **Status** comes from `standaloneStatus()` in `@rcms/core` (upcoming, current, expired). Renewal shows the live renewal obligation (OBL number, PIC, next due date), "Will not be renewed" with its reason, or "No renewal owner".
- **Expiry window filter** offers 30, 60, 90 and 180 days. These are filter choices for the person searching, not rules; reminder timing stays with the renewal obligation.

## Consequences

- Migration 0017 adds `license_type` (tenant RLS, forced) and the two columns with a same-tenant FK and the check constraint.
- Every renewal feature for documents applies to licenses with no extra code. License-specific items that may come later (application checklists, licensing SLAs from M4) can hang off the same document.
- Existing license documents show "Type not set" until someone picks a type.
