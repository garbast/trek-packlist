# Exploratory check — trek-packlist 0.1.0 / trek-packlist-trip 0.1.0

Instance: https://trek.localhost (TREK 5.3.0, SQLite; Postgres covered by the smoke suite),
both plugins deployed with `make deploy`, seeded by the e2e suites. Session 2026-12-12/13.

Logins (no credentials in this file):
- admin: `admin@trek.localhost`, password `ADMIN_PASSWORD` in `dev/test-instance/.env`
- anna: `anna@trek.localhost`, password `ANNA_PASSWORD` in `dev/test-instance/.env`

Settings referenced below live in TREK under Settings → General → Language & region.

## Checklist

| # | Area | Check | Result |
|---|------|-------|--------|
| 1 | Theme | Gear Closet page (closet, list view, shares) in light and dark mode: contrast, borders, inputs, dropdowns | closet and list view seen in both (session screenshots), no finding; shares not looked at |
| 2 | Theme | Trip → Gear tab in light and dark mode: sidebar, progress bars, checkboxes, notices | seen in both (session screenshots), led to F1/F2 |
| 3 | Language | Switch UI to German and back to English: all plugin texts follow, no raw keys | not checked (unit tests cover the German texts) |
| 4 | Units | Switch to imperial: weights in oz/lb on closet, list footer and trip tab; entering weights in the item form | not checked |
| 5 | Currency | admin on EUR, anna on USD: shared list shows prices converted for each viewer, original currency kept in the closet | not checked |
| 6 | Phone width | Both pages at ~390 px width: no horizontal scroll, tables usable, buttons reachable | not checked; at 900 px the closet name column gets narrow (fixed columns ~500 px) |
| 7 | RTL | Switch to an RTL locale (e.g. Arabic) if offered: layout mirrors without broken overlaps | not checked |
| 8 | Import | Import a LighterPack CSV into the closet and directly into a list (items missing in the closet are created) | into the closet: smoke suite (60 rows); into a list: not checked |
| 9 | Sharing | Share by code, redeem as anna, revoke as admin: anna's trip tab shows "list no longer available" | list sharing and revocation: smoke suite; closet sharing: works (F6) |

## Known candidates (from the e2e run)

- List view: each category group was its own table, so the column widths differed
  from group to group. Fixed: all group tables share one fixed column layout.
- Fast ticking hit the host's per-plugin rate limit; the trip member lookup then
  reported "not a member". Fixed: host reads retry on the rate limit (core 43324c7).
- Once, a screenshot run right after a fresh smoke run found the admin session
  invalid (TREK login page); not reproduced in later runs.

## Findings

| # | Finding | Repo | Severity | Status |
|---|---------|------|----------|--------|
| F1 | Trip pack view: category header shows weight and price stacked; must sit side by side in the same column widths as the item rows | trip | minor (UI) | done |
| F2 | Trip pack view: list totals card — Total, Worn, Pack weight values in the weight column, Price in the price column, aligned with the item rows | trip | minor (UI) | done |
| F3 | Gear Closet page: the item list cannot be scrolled; an edited item that re-sorts below the fold is unreachable | core + trip | major (bug) | fixed: no scroll container in fill mode (both plugins) |
| F4 | Closet item rows: use icons for Edit, Archive and Delete (keep accessible labels) | core | minor (UI) | done |
| F5 | Closet item list grouped by category in cards (like the trip pack view) | core | feature | done |
| F6 | Closet sharing works | core | — | ok |
| F7 | List view: category groups as cards | core | minor (UI) | done |
| F8 | Closet: paging per category card instead of one page over all items | core | feature | done |
| F9 | Closet: target column headed "added" | core | minor (UI) | done |
| F10 | Closet: "In lists" shows the number of lists, names on click; narrower column | core | minor (UI) | done |
| F11 | Category headings (closet, list view, Gear tab): margin-block 0 / 0.5rem | core + trip | minor (UI) | done |
| F12 | Closet: Name and Manufacturer / product share the free width 30:70 | core | minor (UI) | done |
