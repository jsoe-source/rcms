# ADR 0024: Licensed people as staff records

- Status: accepted (10 December 2026). Julius Soesantio chose "Staff records, optionally linked" in the project thread.
- Spec: `docs/modules/licensed-people.md` (S4.2, module M7).
- Amended 10 December 2026: training records and CPD removed (see the end of this ADR).

## Context

The company must track every licensed or certified member of staff (directors, representatives, marketing agents, branch heads), their license validity and their training. Most of these people never use RCMS.

## Decision

- **`person`** is a staff record of its own: name, staff number, position, legal entity, department. It is linked to an `app_user` (`user_id`) only when the person also signs in, and only to a member of the same company. Staff number and linked user are unique among active records.
- **`certification_type`** is a per-company list in Settings (no built-in values), with an optional issuer from Settings → Issuers and an optional yearly CPD target in hours. No target is assumed.
- **`staff_license`** is one license or certificate a person holds: type, number, issue and expiry dates (expiry optional), and an optional copy of the file. The copy uses the same upload checks as documents (type, size, magic bytes, SHA-256). A license is valid through its expiry date (`staffLicenseStatus` in `@rcms/core`).
- **`training_record`** is one completed course or CPD activity: title, provider, date, hours, and optionally the certification it counts toward. Hours are stored in tenths so sums are exact.
- **CPD progress** is hours completed in the current calendar year toward each certification the person holds, against the type's target (`cpdProgress` in `@rcms/core`). *Assumption to confirm:* the CPD period is the calendar year. Some regulators count per license year; if so, the period becomes a setting on the certification type.
- Everything is archived, never deleted, and every write is audited.

## Not in this step

- Reminders before a staff license expires. The plan is to reuse the renewal obligation pattern (R8.2), which needs a choice of who receives them when the holder has no login.
- The licensed-role check on assignment and the people-at-risk dashboard (S4.3).

## Consequences

- Migration 0018 adds the four tables, each with tenant RLS (forced) and same-tenant foreign keys.
- `/people` lists people with filters (holds type, expired license, CPD short, expiring within 30/60/90/180 days). `/people/{id}` shows licenses, training and CPD.

## Amendment (10 December 2026): CPD removed

Julius Soesantio asked to remove CPD for now ("dont think we need CPD yet"). Migration 0019 drops `training_record` and `certification_type.cpd_hours_per_year` (both were empty in rcms-dev), and the training and CPD screens, filters and core helpers are gone. The `training_record` and CPD bullets above describe what migration 0018 added and are no longer in effect. If CPD comes back, it gets a new ADR, which also settles the calendar-year question.
