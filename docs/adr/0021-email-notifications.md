# ADR 0021: Email notifications with delivery records

- Status: accepted (9 December 2026). Built for S3.3 at Julius Soesantio's request in the project thread.
- Spec: `docs/modules/reminders.md` (S3.3). Builds on ADR 0019 and ADR 0020. Email sits behind an adapter, as ADR 0013 requires.

## Context

Reminders and escalations (S3.1, S3.2) are in-app only. People need them by email, and the company needs a record of what was sent, to whom and whether it failed.

## Decision

- **Adapter:** `apps/web/src/lib/email/mailer.ts`. SMTP via nodemailer from `SMTP_URL` and `EMAIL_FROM` works with hosted providers and a client's own mail relay (dedicated and on-prem tiers). Without these settings a mailer that sends nothing is used.
- **Company switch:** `tenant.email_notifications`, off by default, in Settings → Reminders. Changing it is audited.
- **Queue:** the daily job creates one `notification_delivery` row (channel `email`, status `pending`) for each notification it creates in that run, when the company has email on. Notifications from before email was turned on are never emailed, so turning it on does not send a backlog.
- **Send:** after the company's transaction commits, pending deliveries are sent one by one outside any transaction. Each outcome is written and audited in its own transaction (`notification.email_sent`, `_failed`, `_skipped`; system actor).
- **Retries:** a failed delivery is retried on later runs, up to 3 attempts in total, then stays `failed`.
- **Skipped:** no SMTP configured (`smtp_not_configured`), or the recipient is archived or no longer a member (`recipient_inactive`). Skipped deliveries are not retried.
- **Personal data:** the delivery row stores only a short error code (error class, SMTP code), never the address or message text. The email holds the obligation number and title, due date and a link (`APP_URL`), in English then Indonesian.
- **At-least-once:** a crash between sending and recording can send one email twice. This is accepted over losing a reminder.
- **Visibility:** each notification on the Notifications page shows its email status.

## Consequences

- Migration 0015 adds `tenant.email_notifications`, the two enums and `notification_delivery` (tenant RLS, same-tenant FK to `notification`, unique per notification and channel).
- Hosted environments need `SMTP_URL`, `EMAIL_FROM` and `APP_URL` set; until then, deliveries are recorded as skipped.
- Sending runs inside the daily tick request. If volume grows past what one request can send, sending moves to the worker.
