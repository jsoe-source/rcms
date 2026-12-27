# ADR 0044: Navy look, menu groups and icons

- Status: accepted
- Date: 2026-12-27

## Context

The app shell was plain: a white text-only menu and a text heading on each page. Julius asked for a
more polished look with icons on every menu item and page header, eye-catching but professional, and
picked "Navy" from three mockups.

## Decision

- **Icons:** `lucide-react` (ISC license). `apps/web/src/components/icons.ts` maps each menu item and
  settings tab to one icon. The page header reuses the icon of the menu item the page belongs to.
- **Menu groups:** items carry an optional `group` in `NAV_ITEMS`; the order did not change. A group
  with no item the role can use is not shown.
- **Page header:** every signed-in page starts with `PageHeader` (icon, title, intro, back link,
  badges, actions). Settings pages share one header above the tabs and use `SettingsHeading`.
- **Colors:** `nav-*` tokens stay the same in both themes. `brand` is for primary buttons and
  accents and has a dark-theme value, like the remapped scales of ADR 0012. Red and amber stay
  reserved for status, violet for AI features.
- **Font:** Inter, bundled through `@fontsource-variable/inter`, so neither the browser nor the build
  calls a font service (this also works on-premises).

## Consequences

- A new menu item needs an icon (the type check fails without one) and, if grouped, an existing group.
- A new page uses `PageHeader` as its first element instead of `PageHeading`.
