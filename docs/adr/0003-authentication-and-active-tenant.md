# ADR 0003: Magic-link sign-in, invite-only access and the active tenant

- Status: accepted (7 December 2026, task S1.2)

## Decision

- **Supabase Auth email magic links** (no passwords) for the prototype; Microsoft Entra ID / Google OIDC through Supabase Auth before the pilot (S8.1).
- **Invite-only.** The login form sends a link only when an active `rcms.app_user` exists for the email, and shows the same message either way so it does not reveal who has an account. Users are created by an admin (`pnpm db:provision` now, an invite screen later).
- **Linking.** On first sign-in, `resolveIdentity()` links `app_user.auth_user_id` to the Supabase user by verified email. An email already linked to a different auth account is never re-linked.
- **Active tenant.** Stored in an httpOnly cookie `rcms_tenant` as a preference only. Every request re-checks it against the user's memberships (`chooseActiveTenant` in `@rcms/core`); a user with one membership never sees the picker.
- **Permissions.** A fixed role-to-permission matrix in `@rcms/core/permissions` (admin, compliance, pic, viewer, auditor). Server actions call `requirePermission()` and then query through `withTenant(db, session.tenantId, …)`.
- **Session refresh** happens in `src/proxy.ts` (Next.js 16's replacement for middleware) with `@supabase/ssr`; signed-out visitors are redirected to `/login` except for `/login`, `/auth/*`, `/api/health` and `/api/jobs/*`.

## Consequences

- Identity lookup uses `withSystem` (before a tenant is chosen) and reads only the signed-in user's own rows.
- Supabase's built-in email sender is rate-limited and meant for testing; configure custom SMTP before design-partner users sign in.
- Audit events for sign-in linking and provisioning arrive with the audit writer in S1.3.
