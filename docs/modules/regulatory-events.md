# Regulatory events (M9, S5.1 to S5.3)

Decisions: `docs/adr/0027-regulatory-events.md`, `docs/adr/0028-event-response-deadlines.md`, `docs/adr/0029-event-files-and-regulator-calendar.md`.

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

## S5.2 Response deadlines

Decided by Julius Soesantio on 10 December 2026: the response deadline is typed per event from the regulator's letter. Default days per event type in Settings only prefill it. Nothing is built in.

### Screens

- **Settings → Event response times** (`/settings/event-responses`, admins): days after the event date (0 to 365) for each event type. A type without a value shows "Not set" and prefills nothing.
- **Log an event / Edit details** gain:
  - *Response due* (optional). On a new event, while untouched, it follows the event date plus the company default for the chosen type, with a note to check it against the letter. An edit never gains a deadline by itself.
  - *Risk rating of the response*, shown and required once a date is set.
- **Event page**: a *Response deadline* card with the due date, a countdown ("Due in 5 days", "Overdue by 2 days") and a link to the response obligation. A *Next step* card shows prompts (below).
- **Event list**: a *Response* column with the date and countdown, and a *Response* filter (has a deadline, overdue). Closed events show no countdown.
- **Obligation page**: the response obligation links back to its event.

### Rules

- A response deadline needs an internal PIC and a risk rating, and cannot be before the event date.
- Saving an event with a deadline creates a one-off obligation (origin `regulatory_event`, linked through `obligation.regulatory_event_id`): title "Respond: EVT-0001 subject", due on the typed date, weekend rule *keep* (the letter's date stands), PIC = internal PIC. It is active straight away, so reminders, escalation and evidence approval apply as for any obligation.
- Changing the date, PIC or risk updates the obligation; open deadlines move. Clearing the date retires it.
- Closing the event completes the open deadline (note `event_closed`) and retires the obligation. Reopening creates a new one with the last risk rating. Archiving the event retires it.
- Waiting for the regulator does not complete the deadline: the PIC submits the reply letter as evidence through the normal approval.
- Next-step prompts are computed by `followUpPrompts` in `@rcms/core` and change nothing by themselves:
  - a query, examination or letter received with no letter sent under it: "Log the reply letter" (opens a follow-up preset to *Letter sent*);
  - a reply sent and the event still open: suggest *Waiting for regulator*;
  - the regulator answered after the last reply: suggest closing.

Acceptance: `apps/web/src/lib/events/service.test.ts`, `packages/core/src/events.test.ts`.

## S5.3 Files and regulator calendar

Asked by Julius Soesantio on 10 December 2026: each event takes any number of files, such as the letter, the question or an email.

### Screens

- **Log an event** has an optional *Files* field (several files, one optional description), for the letter or other first documents. The event is saved first, then each file is uploaded and recorded on it, and the event page opens. If a file fails, the event stays saved and the form names the failed files, with a button to open the event.
- **Event page → Files**: the event's files, oldest first, with description, who added them, date and size. *Upload* takes several files at once with one optional description; each file is uploaded and checked in turn, and a failed file is named without stopping the others. *Archive* hides a file added by mistake. Downloads go through `/events/files/{id}` (60-second signed link, read rights).
- **Regulator calendar** (`/events/calendar`, linked from the event list): a Monday-first month view with previous and next month and a regulator filter. It shows:
  - events on the day they happened;
  - open response deadlines on their due date (closed events drop off);
  - outstanding deadlines of obligations whose source document was issued by a regulator (or by the chosen issuer when filtered).

### Rules

- Accepted files: the document types (PDF, Word, Excel, PNG, JPEG, text) plus saved emails, `.eml` (`message/rfc822`, checked as text) and `.msg` (`application/vnd.ms-outlook`, checked as an Office binary). Up to 50 MB each. The server re-reads every upload and checks its first bytes and extension, as for documents.
- Files can be added while the event is open or closed, but not to an archived event. Writing needs `obligation.write`.
- Files are archived, never deleted. Adding and archiving are audited with the file name and SHA-256, never the content.
- Storage: the same private bucket as documents. Where the bucket limits file types, it must list the two email types (`docs/setup-supabase-vercel.md`).

Acceptance: `apps/web/src/lib/events/service.test.ts`, `packages/core/src/events.test.ts`, `packages/docs-pipeline/src/file-type.test.ts`.
