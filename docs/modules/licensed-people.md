# Licensed people (M7, S4.2)

Decisions: `docs/adr/0024-licensed-people.md`, `docs/adr/0025-staff-license-renewals.md` (renewals), `docs/adr/0026-licensed-roles.md` (licensed roles, S4.3).

## Screens

- **Licensed people** (`/people`, main navigation):
  - One row per active person: name, position, staff number, entity, department, licenses with expiry dates (expired ones in red), and what needs attention (expired licenses, licenses with no renewal owner).
  - Filters: words (name, staff number, position), legal entity, department, holds (certification type), needs attention (expired license / no renewal owner), license expires within 30/60/90/180 days.
  - "Add a person" (write rights): full name, staff number, position, RCMS login (optional), legal entity, department.
- **Person page** (`/people/{id}`):
  - *Licenses and certificates:* type and issuer, number, optional copy (download), expiry with "Expired" badge or "Does not expire". Add (with optional file) and remove (archive).
  - *Renewal* under each license with an expiry date: who renews it and when it is due (with a link to the obligation), or "not required" with the reason, or "No renewal owner yet". *Change renewal* edits the decision.
  - *Add a license* asks for the renewal decision once an expiry date is entered: *Track renewal* (PIC, backup, department, risk, days before expiry, weekend rule; days and rule are prefilled from the certification type) or *Renewal not required* (reason). *Replaces* (shown when the person already holds that type) marks the new license as the renewal of an old one.
  - *Edit details* and *Archive person* (for someone who left; records stay).
- **Settings → Certification types** (admin): name, optional issuer, optional renewal defaults (days before expiry, weekend and holiday rule). Add, edit, archive.

## Licensed roles (S4.3)

- **Settings → Licensed roles** (admin): name, legal entity (or all), required certification types (all must be valid). Edit, archive (only when nobody holds it).
- **Person page → Licensed roles:** current and past assignments, each checked today ("Holds every required license" or "Missing a valid license: …"). *Assign a licensed role* (role, start date). When a required license is missing, a warning lists it and *Assign anyway* needs a tick and a reason. *End* closes a current assignment on a date.
- **People at risk** (`/people/at-risk`, linked from the people list): holders without a valid required license, holders whose required license expires within 30/60/90/180 days (90 by default), and roles nobody holds.

## Not included

- Training records and CPD hours were removed on 10 December 2026 (Julius: not needed yet). See the amendment in ADR 0024.

## Rules

- A person needs no login. A login can be linked only to a member of the company, and to one active person.
- Staff numbers are unique among active people, ignoring case.
- A license is valid through its expiry date and expired from the next day (Jakarta date).
- A license with an expiry date needs a renewal decision. Tracking creates a one-off obligation due the given number of days before expiry, in the person's legal entity.
- Replacing a license completes the old renewal deadline, retires its obligation and archives the old license, in one save.
- Choosing "not required" or archiving a license retires its renewal obligation.
- Nothing is deleted; every change is audited.

Acceptance: `apps/web/src/lib/people/service.test.ts`, `packages/core/src/people.test.ts`.
