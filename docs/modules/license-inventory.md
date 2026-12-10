# License inventory (M4, S4.1)

Decisions: `docs/adr/0023-license-inventory-on-documents.md`.

## Screens

- **Licenses & permits** (`/licenses`, main navigation; everyone with read access):
  - One row per license: title, DOC number, license number, version, scope, license type, legal entity, issuer, expiry date with its status (upcoming, current, expired), and renewal.
  - Renewal shows the renewal obligation (OBL number, PIC, next due date), "Will not be renewed" with the reason, or "No renewal owner" in red.
  - Sorted by expiry date, soonest first; licenses without an expiry date last.
  - Filters: words (title, license number, scope), legal entity (when there are several), license type, status, expires within 30/60/90/180 days, renewal state.
  - "Add a license" opens the upload form with the type set to License.
- **Settings → License types** (admin): add, rename and archive the company's license types. No built-in list. Each type links to its licenses in the register.
- **Upload and document edit:** when the document type is License, the form shows *License type* and *Scope*. The license number goes in *Reference*. A new version starts with the previous version's type and scope.

## Rules

- Only the newest active version of each license is listed.
- License type and scope exist only on license documents; they are cleared if the document type changes.
- A license type from another company, or an archived one, cannot be chosen (an archived type stays on a license that already has it).
- Every change is audited, as for any document.

Acceptance: `apps/web/src/lib/licenses/service.test.ts`.
