# ADR 0005: UI language from a cookie, not from the URL

- Status: accepted (7 December 2026, task S1.4)

## Decision

- **next-intl without i18n routing.** URLs carry no `/en` or `/id` prefix. The language comes from the `NEXT_LOCALE` cookie set by the EN/ID switcher, then the browser's `Accept-Language`, then English (`resolveLocale` in `@rcms/ui`).
- **Messages stay in `packages/ui/messages/{en,id}.json`**, typed from the English file. A test keeps the two catalogs' keys identical, and another checks that every navigation item and permission has a label. Keys cannot contain dots, so permission labels use `obligation_read` for the permission `obligation.read`.
- **Formatting time zone is `Asia/Jakarta`**, matching deadline computation.
- **App shell.** Signed-in pages live in the `(app)` route group. Its layout checks the session and renders a sidebar that is filtered by role, using `navFor()`, which is backed by the core permission matrix. Modules not yet built appear as "Soon" and are not links.

## Why

RCMS is a signed-in, per-user tool: nothing is indexed by search engines, and links are shared between colleagues who may prefer different languages. A URL prefix would add routing complexity and break shared links without benefit.

## Consequences

- The chosen language follows the browser, not the account. If users later want it on every device, store it on `app_user` and seed the cookie at sign-in.
- Emails, such as reminders, will need the recipient's language from the account, not the cookie. Decide in S3.3.
