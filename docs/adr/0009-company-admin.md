# ADR 0009: Company admin screens and adding members by email

- Status: accepted (8 December 2026, task S2.4b, added before S2.5 at Julius's request)

## Decision

- **Settings has five tabs, all for administrators:** General (company name, cuti bersama), Legal entities, Departments, Members and Roles. Departments, legal entities and company settings need `tenant.manage`; members and roles need `members.manage`. Every change is audited, and nothing is deleted.
- **Legal entities** hold a name, a sector and a free-text list of regulators. The app does not invent a list of regulators.
  - An entity can be archived only when no active department or open obligation uses it.
  - At least one entity must remain.
- **Departments** belong to one legal entity, and names are unique per entity.
  - The entity is picked automatically when the company has only one.
  - A department can be archived only when no draft or active obligation uses it.
- **Members** are added by email with a role and an optional department. Removing a member archives the membership; the user account stays for the audit trail.
  - The company must keep at least one administrator. A lock serializes concurrent role changes.
  - A person who is PIC or backup on an open obligation cannot be removed until they are reassigned.
  - Adding the same email again restores an archived membership.
- **No invitation email is sent.** A login link is only sent to a provisioned email (S1.2), so after being added, a person signs in with the normal magic link.
- **The fixed role matrix is shown read-only.** Custom roles are out of scope for now.
- **Finding an existing user across companies goes through one database function.** `app_user` is global, and RLS hides people who are not yet in the current company.
  - `rcms.ensure_app_user(id, email, full_name)` is `SECURITY DEFINER` with an empty search path. It works only inside `withTenant()`.
  - It returns the id of the user with that email, creating the user if needed. It never returns or changes another company's data, and it keeps the existing name.
  - This keeps `withSystem()` out of request handlers (CLAUDE.md).

## Consequences

- Adding an email shows whether an account already exists elsewhere only indirectly: the person's name does not change. This is acceptable for admin-only use.
- When OIDC arrives (S8.1), an invitation email or an SSO domain rule may replace "sign in with this email".
- Custom roles or per-department admins would need a new ADR and changes to the permission matrix in `@rcms/core`.
