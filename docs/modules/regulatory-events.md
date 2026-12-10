# Regulatory events (M9, S5.1 to S5.3)

Decisions: `docs/adr/0027-regulatory-events.md`.

## S5.1 Event log

### Screens

- **Regulatory events** (`/events`, main navigation):
  - Newest first. Each row shows the EVT number, subject, reference number, type, regulator, date, internal PIC and status.
  - Filters: words (subject, reference number, EVT number), type, status (including "not closed"), regulator, legal entity (shown when there is more than one), internal PIC, and a date range.
  - *Log an event* (write rights).
- **Log an event** (`/events/new`, `?parent=` for a follow-up). Fields:
  - type: query, examination or audit, letter received, letter sent, or meeting;
  - regulator, from Settings → Issuers, with regulators listed first;
  - subject, reference number (optional) and date;
  - legal entity, only when the company has more than one;
  - internal PIC, regulator contact and "follow-up of" (all optional);
  - notes.
- **Event page** (`/events/{id}`):
  - Facts, notes and related events (the parent and follow-ups), with *Log a follow-up*.
  - *Edit details*.
  - Status: open, waiting for regulator or closed. Closing needs a date.
  - *Archive event*, for an event logged by mistake.

### Rules

- Numbers run per company (EVT-0001) and are never reused.
- The regulator must be an active issuer of the company. The internal PIC must be a member of the company.
- A follow-up must point to another active event of the company, and the chain cannot loop.
- Closing needs a closing date on or after the event date. Reopening clears it.
- Writing needs `obligation.write` (admin and compliance). Everyone with `obligation.read` can see the log.
- The regulator contact is personal data, so the audit trail records only that it was set or changed, never the name. The same goes for the notes.
- Nothing is deleted; every change is audited.

Acceptance: `apps/web/src/lib/events/service.test.ts`, `packages/core/src/events.test.ts`.
