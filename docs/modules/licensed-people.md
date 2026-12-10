# Licensed people (M7, S4.2)

Decisions: `docs/adr/0024-licensed-people.md`.

## Screens

- **Licensed people** (`/people`, main navigation):
  - One row per active person: name, position, staff number, entity, department, licenses with expiry dates (expired ones in red), and what needs attention (expired licenses, certifications short of CPD hours).
  - Filters: words (name, staff number, position), legal entity, department, holds (certification type), needs attention (expired license / CPD hours short), license expires within 30/60/90/180 days.
  - "Add a person" (write rights): full name, staff number, position, RCMS login (optional), legal entity, department.
- **Person page** (`/people/{id}`):
  - *Licenses and certificates:* type and issuer, number, optional copy (download), expiry with "Expired" badge or "Does not expire". Add (with optional file) and remove (archive).
  - *Training and CPD:* course, provider, date, hours, the certification it counts toward. Add and remove (archive).
  - *CPD this year:* per certification held, hours done against the yearly target, and hours short.
  - *Edit details* and *Archive person* (for someone who left; records stay).
- **Settings → Certification types** (admin): name, optional issuer, optional CPD hours per year. Add, edit, archive.

## Rules

- A person needs no login. A login can be linked only to a member of the company, and to one active person.
- Staff numbers are unique among active people, ignoring case.
- A license is valid through its expiry date and expired from the next day (Jakarta date).
- Hours accept one decimal ("1.5" or "1,5"), up to 1000.
- CPD counts training completed in the current calendar year that is marked as counting toward the certification (assumption, see ADR 0024).
- Nothing is deleted; every change is audited.

Acceptance: `apps/web/src/lib/people/service.test.ts`, `packages/core/src/people.test.ts`.
