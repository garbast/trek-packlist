# Gear Closet — TREK plugin design

Date: 2026-12-11, revised 2026-12-12
Status: draft for review (revision 3)

## Intent

TREK's built-in packing lists are too shallow for gear-heavy trips (hiking, trekking). The
user currently keeps a gear inventory in a self-hosted Packstack instance and is unhappy with
it. This project brings a LighterPack-style gear manager into TREK:

- every user keeps a **closet** of gear items with full detail (manufacturer, product, weight,
  price, link, description),
- builds reusable **lists** from that closet, independent of any trip,
- and in a trip, **each participant picks one list** and ticks items off as packed.

Closet and list management is trip-independent work and belongs on its own page in TREK's main
navigation. Packing belongs to the trip, in the trip's tab bar next to Transports, Bookings and
Lists.

The packing list is finished before the trip starts. Online-only use is fine; the user does
not use a TREK mobile app and needs no offline support.

## Goals

1. Closet of gear items per user, with LighterPack CSV import into the closet.
2. Lists built from closet items, grouped by category, with per-category and total weight and
   price, and a worn-weight split (LighterPack semantics). LighterPack CSV import directly into a
   list, creating missing items in the closet.
3. Closet and list management on a page in TREK's main navigation.
4. A trip tab where each trip member assigns one of their lists and ticks items as packed.
5. Sharing of a closet and/or a list with selected people, with edit rights while shared.
6. Prices entered in the user's own currency and shown converted into each viewer's currency.
7. No change to TREK core. Both plugins listed in TREK's plugin registry (Discover), signed.

## Non-goals

- Offline support, sync with TREK's Dexie/mutation queue, realtime push to other viewers.
- Integration with Packstack, LighterPack or any external service. Exchange rates come from
  TREK's own rate cache (`ctx.rates`), not from the plugin.
- Replacing or touching TREK's own Lists tab (`listen`); it stays as it is.
- Stock tracking: the closet does not count how many of an item the user owns.
- Consumables and a separate consumable weight.
- Multiple lists per participant per trip.
- Import formats other than LighterPack CSV in v1 (Packstack, Hikt, … can be added later; the
  importer is built so a format is a parser plus a column mapping).
- CSV export in v1 (plugin iframes are sandboxed without `allow-downloads`; see Open points).

## Anti-goals (would be a failure even if it works)

- A list in a trip that silently diverges from the list the user edits: trips always show the
  live list.
- Someone losing edit access but still being able to change data, or a revoked share leaving
  data that nobody can edit (the owner always can).
- Weights shown wrong after unit conversion (rounding drift when editing in oz and back).
- A price shown with the wrong currency symbol (a EUR amount displayed as USD without
  conversion).

## Architecture: two plugins, two repositories

A plugin manifest has exactly one `type` (`plugin-sdk/src/manifest.ts`): `page` gives an entry
in the main navigation, `trip-page` gives a tab in the trip planner. One plugin cannot do both,
and the user excluded a core change. The work is therefore split into two plugins:

| Plugin | Type | Repository | Local path | Role |
|---|---|---|---|---|
| `trek-packlist` | `page` | `trek-packlist` | `/mnt/data/projects/TREK-packlist` | closet, lists, categories, sharing, import; **owns all data**, including trip assignments and packed state |
| `trek-packlist-trip` | `trip-page` | `trek-packlist-trip` | `/mnt/data/projects/TREK-packlist-trip` | trip tab: members, pack view, list picker; **owns no data** |

(Plugin ids are a builder call; they must match the registry's id rules and the repo
convention below.)

How they talk:

- `trek-packlist-trip` declares `trek-packlist` in `pluginDependencies` (semver range on the
  core's version). The trip plugin's iframe calls its **own** routes (`trek.invoke`); those
  routes call the core through `ctx.plugins.call('trek-packlist', fn, args)`. No permission is
  needed for the call itself; the dependency declaration authorizes it.
- **Caller identity (verified gap).** An export receives only `(args, ctx)`
  (`server/src/nest/plugins/runtime/plugin-host-entry.ts:260`); there is no `req.user` and no
  caller id. The host binds the acting user only to user-scoped `ctx` reads (trips, users), so
  trip access checks inside an export still bind to the real user, but the core **cannot learn
  the user's id** and must take it from `args`. Any plugin that declares `trek-packlist` as a
  dependency could therefore pass an arbitrary user id.
- **Caller trust: shared secret (user decision).** Both manifests declare an instance-scope,
  secret settings field (e.g. `bridgeSecret`). The admin enters the same high-entropy value in
  both plugins' instance settings (README → Setup explains it; the core may offer an
  instance-scope action that generates a value to copy). The trip plugin sends
  `{ secret, userId, … }` with every export call; `userId` comes from its own authenticated
  route (`req.user.id`), never from the iframe. The core compares the secret in constant time
  and refuses every export when its own secret is unset or does not match. The trip tab shows a
  setup notice (admin: configure the secret) instead of failing. Additionally, an upstream TREK
  issue/PR is filed asking for the acting user id and caller plugin id in the export context;
  once available, the secret can be dropped in a later major version.
- The core lists the callable functions in `capabilities.provides` and implements them in
  `exports`. Exports have a **5 s** timeout. Candidate set (builder refines): `tripOverview`
  (members with assignment and progress), `packView` (list grouped with packed state),
  `assignableLists`, `assignList`, `setPacked`.
- All data in one plugin keeps cross-cutting rules (deleting a list removes its trip
  assignments, revocation, user erasure, trip deletion) inside one database and one transaction
  scope. The reverse direction (core calling the trip plugin) is not possible, which is why the
  trip plugin holds no state.
- Invocation scheduling: a plugin that calls another plugin's exports runs invocations of one
  identity at a time (SDK README, "Invocations"). Keep exports short; no long jobs in the trip
  plugin.

Why the core holds trip data: the delete-list confirmation must name affected trips, and
`trip:deleted` cleanup and `deleteUserData` must reach assignments. Both are trivial when the
data sits next to the lists and impossible across a one-way dependency.

## Constraints (verified in the TREK 5.3.0 and SDK 1.10.2 source)

Target: TREK **5.3.0** (user's fork at `/mnt/data/projects/TREK`), `trek-plugin-sdk` **1.10.2**
(`/mnt/data/projects/TREK/plugin-sdk`). Manifest `trek` range starts at `>=5.3.0`.

- **Navigation entry.** `page` plugins appear in the main navigation
  (`client/src/components/Layout/navItems.ts`, `'plugin:<id>'`) with the manifest `icon`.
- **Tab position.** `capabilities.tripPage.position` is a fixed index into a tab list whose
  length depends on the enabled addons (`plan`, `tour-planner` when the tours addon is on,
  `transports`, `buchungen`, `roadtrip` on phone, `listen` with the packing addon, …;
  `client/src/pages/tripPlanner/useTripPlanner.ts`). "Directly after Lists" cannot be
  guaranteed. Builder call: pick the index that lands after `listen` with the packing addon on
  and no tours addon; it may sit one slot off elsewhere. `replaces` is not used.
- **UI** is a sandboxed opaque-origin iframe (`sandbox="allow-scripts allow-forms"`) using the
  SDK design kit (`<!-- trek:ui -->`) and the `window.trek` bridge (`trek.invoke`,
  `trek.onContext`, `trek.notify`, `trek.confirm`). The context provides `userId`, `user.name`,
  `locale`, `dir`, `formats.distanceUnit`, `formats.currency`, and `tripId` on the trip page.
  `formats.currency` is the user setting **Settings → General → Language & region → currency**
  (`default_currency`, falling back to the trip currency, then EUR;
  `client/src/components/Plugins/PluginFrame.tsx`). It exists only in the frontend context;
  routes that need it receive it as a request parameter from the iframe.
- **No navigation between plugins and no URL parameters reach a plugin.** The trip tab cannot
  deep-link into the page plugin; it tells the user where to edit ("edit this list on the Gear
  page"). Share links are impossible; sharing uses a **redeemable code** (see Sharing).
- **User discovery.** A plugin cannot list or search all TREK users. It can read the members of
  a trip the acting user belongs to (`ctx.trips.members(tripId)`, `db:read:trips`). That list
  **excludes the trip owner** (no `trip_members` row) and **includes guests** (users without login,
  not distinguishable in the row); the owner comes from `ctx.trips.getById(tripId).user_id` and a single
  user by id (`ctx.users.getById`, `db:read:users`). The share code removes the need to pick
  users from a directory.
- **User visibility.** `ctx.users.getById` only returns the acting user or someone sharing a
  trip with them (`server/src/nest/plugins/host/rpc/host-surface.rpc.ts:65`); `display_name`
  is available there and in `ctx.trips.members`. The core therefore keeps its own **user name
  cache** `(user_id, username, display_name, updated_at)`: written from `req.user.username` on
  every authenticated request and from `display_name` whenever a members/getById read returns
  it. Badges and grantee lists show `display_name` if known, else `username`. (Builder call;
  covered by `deleteUserData`/`exportUserData`.)
- **No member-removed event.** Plugins cannot subscribe to trip member removal (no `member`
  family in `EVENT_FAMILIES`). Assignments and packed rows of a removed member stay stored but
  are **filtered out on read** (only current members are shown); on re-joining they reappear.
  (Builder call.)
- **Authorization is the plugin's job.** Routes declared `auth: true` receive
  `req.user = { id, username, isAdmin }`. Every route and export must check ownership/share
  grants against the core's tables, and every trip-scoped call must check trip access: the
  acting user is the trip owner (`ctx.trips.getById`) or in `ctx.trips.members(tripId)`. Both
  reads are membership-checked by the host and fail for outsiders. The trip plugin passes
  `tripId` through; the **core** performs the check, never trusting the caller.
- **Own database** via `db:own`: SQLite file on a default TREK, a Postgres schema when TREK runs
  on Postgres. SQL must be written for both (`ctx.db.engine()`), with `?` vs `$n` placeholders,
  no transaction control (use `ctx.db.tx([...])`), 2 s budget per call.
- **Exchange rates** via `ctx.rates.get(base)` (`rates:read`): TREK's Frankfurter-backed cache
  (6 h TTL, `server/src/nest/budget/exchange-rates.service.ts`), the same rates TREK's budget
  uses. Returns `null` on upstream failure. No `http:outbound` needed.
- **Online only**, no realtime: other viewers see changes on reload or on the plugin's own
  refresh (see What is left to the builder).
- RTL: the TREK context passes `dir`; the UI uses logical CSS properties.
- i18n: both plugins ship at least German and English strings, chosen from `context.locale`.
- **Registry** (`wiki/Plugin-Publishing.md`): each plugin lives in its own **public GitHub
  repository**, with `README.md` at the repo root containing the sections *What it does /
  Screenshots / Permissions / Setup*, ≥ 400 characters of prose, every declared permission named,
  and `docs/screenshot.png` (1600×900, `trek-plugin shot`). Releases are GitHub releases with
  the packed artifact attached; the registry pins commit and sha256. One repository can hold
  only one plugin.

## Domain model

All ids are plugin-local. `user_id` values are TREK user ids. All tables live in the core
plugin.

### Closet

One closet per user, created on first use. Owner = that user.

### Category

Belongs to a closet. Free name chosen by the user (e.g. "Innen", "Deckel", "Getragen"),
user-defined sort order. Items without category show under a fixed "Uncategorized" group.

### Item (closet item)

Belongs to a closet. Fields:

| Field | Type | Notes |
|---|---|---|
| name | text, required | |
| manufacturer | text | |
| product | text | product designation |
| category_id | nullable | |
| weight_g | decimal grams, 2 decimals | canonical storage, see Units |
| price | decimal, nullable | see Price |
| price_currency | ISO 4217 code, nullable | set together with price, see Price |
| url | text | must be http(s) |
| description | long text | free text, multiline |
| archived | bool | hidden from closet view and from "add to list", still shown in lists that contain it |

No quantity on the item.

### List

Owned by a user. Name, optional description. Contains entries.

### List entry

| Field | Notes |
|---|---|
| list_id | |
| item_id | may reference an item from **another user's closet** (see Foreign items) |
| quantity | integer ≥ 1, default 1 |
| worn_quantity | integer 0..quantity, default 0: how many of this entry are worn on the body (3 pairs of socks, 1 worn). Per entry, not per item, so the same jacket can be worn in one list and packed in another |

An item appears at most once per list.

### Trip assignment

| Field | Notes |
|---|---|
| trip_id | TREK trip id |
| user_id | the trip member this assignment belongs to |
| list_id | a list the member owns or has edit access to |

At most one assignment per (trip, user).

### Packed state

`(trip_id, user_id, item_id) → packed`. Stored per trip and participant, keyed by item, not by
list entry, so re-adding an item or reordering keeps the tick. One tick covers the whole
quantity ("2× gas canister" is one checkbox). Removing an entry from the list removes it from
the trip view; its stale packed row is ignored (and may be garbage-collected).

## Calculations

Per list, grouped by category in category sort order:

- entry weight = `weight_g × quantity`; entry price = `price × quantity` (converted, see Price)
- per category: sum of weight and sum of price
- footer: **total**, **worn** (sum of `weight_g × worn_quantity`), **pack weight**
  (total − worn), and **total price**

Price sums treat a missing price as 0 and say so nowhere special. Categories of foreign items
(see Sharing) are resolved through the item's own closet: the list groups by category **name**,
so "Innen" from two closets forms one group. Group order follows the list owner's category order;
unknown names append alphabetically.

## Units

- Storage: grams with two decimals (0.01 g). No integer rounding, so oz → g → oz round-trips
  cleanly to 0.1 oz.
- Input: number plus unit selector g / kg / oz / lb, converted on save.
- Display follows TREK's `formats.distanceUnit`: metric → g, and kg with two decimals
  from 1000 g; imperial → oz, and lb + oz from 16 oz.
- CSV import reads the `unit` column (see Import).

## Price

- **Storage:** a decimal amount plus the ISO currency it was entered in. The item form and the
  import preview have a **currency selector preselected with** the user's `formats.currency`
  (Settings → General → Language & region). Reason: when `default_currency` is unset,
  `formats.currency` falls back to the currency of the last opened trip
  (`PluginFrame.tsx:332`), so stamping it silently could store the same amount once as EUR and
  once as USD. The visible, preselected selector keeps the user's setting as the default
  without that risk. (Builder call.)
- **Display:** every amount and every sum is shown in the **viewer's** `formats.currency`,
  converted with `ctx.rates.get` (TREK's own rates). The original amount and currency appear on
  hover / in the item form ("131.00 EUR"). Conversion happens in the core at read time; rates
  are never stored with the item.
- **No rates available** (`ctx.rates.get` returns `null`, or a currency is missing from the
  rate map): no conversion; amounts are shown in their own currency and sums are split into one
  sum per currency. No silent mixing.
- TREK itself converts the same way in its budget, so this matches the host's behaviour.

## UI

Both plugins use the SDK design kit and look like TREK. Layout: left sidebar, right content.
Tab and page names and lucide icons are builder calls (working name "Gear").

### Page plugin (`trek-packlist`, main navigation)

Sidebar: My lists · Closet (my closet, closets shared with me) · Shares · Redeem code.

#### Closet view

- Table: name, manufacturer / product, category, weight, price, in which lists (only lists the
  viewer can see).
- Toolbar: "+ item", search, **target list dropdown**, import (LighterPack CSV into this closet).
- When a target list is selected, every row gets a checkbox showing whether the item is in that
  list. Ticking adds the item with quantity 1, unticking removes the entry. Without a target list
  there are no checkboxes.
- Clicking a row opens the item form (all fields, URL, description, unit selector, price with
  currency shown).
- Category management: rename, reorder (drag & drop), delete (items fall back to
  Uncategorized).

#### List view

- Header: name, share state, "+ from closet" (jumps to closet view with this list preselected),
  "share", import (LighterPack CSV into this list).
- Grouped entries with inline quantity edit, worn count (0..quantity, one click sets 1 for the
  common case), remove (✕). Footer: total, worn, pack weight, total price.
- List actions: rename, duplicate, delete.

### Trip plugin (`trek-packlist-trip`, trip tab)

Sidebar **In this trip**: every trip member with their packing progress (`6/15`) or "no list
yet".

Pack view (a member selected):

- Header: assigned list name, "change list" (only for that member: choose from own lists and
  lists shared with them), progress bar, hint where the list is edited (the Gear page).
- Entries grouped by category, per category weight and price; each row: checkbox, quantity,
  name, manufacturer · product, weight; owner badge on foreign items; worn marker ("1 worn").
- Footer: total, worn, pack weight, total price.
- Only the member the assignment belongs to can tick. Everyone else sees it read-only.
- A member without assignment shows "no list yet" (and, for the member themself, the picker).
- Trip guests (no login) appear like members and stay at "no list yet"; nobody assigns or ticks
  on their behalf.
- An assignment whose list the member can no longer access shows "list no longer available"
  and the picker.
- If the core plugin is missing or disabled, the tab shows a notice naming the required plugin
  instead of failing.

## Sharing

The user wants to share a closet and/or a list with **selected people**, granting **edit**
rights while shared. Revoking leaves only the owner able to edit.

Mechanism (no core change possible for links):

1. The owner opens "share" on a list or closet and creates a **share code** (random, high
   entropy, **single-use, valid 7 days**).
2. The owner sends the code out of band.
3. The recipient opens "Redeem code" on the Gear page and pastes it. The plugin records a grant
   `(resource, grantee_user_id)` and invalidates the code.
4. The owner sees grantees by name (stored at redemption from `req.user.username`) and can
   revoke any grant at any time.

Rights:

| Grant | Grantee can |
|---|---|
| List | view and edit the list (entries, quantity, worn count, name), add items from the **list owner's closet** (which they can therefore view) and from **their own closet**, assign the list to their own trip participation |
| Closet | view and edit all items and categories of that closet, create new items in it, **archive** items. Only the owner can **delete** an item |

- Items in a shared list from the owner's closet can only be edited (weight, price …) by someone
  with a closet grant; a list grant alone allows adding/removing/quantity, not editing the item.
- Only the owner can delete the list or closet, create share codes and revoke.
- Importing into a shared list is allowed for list grantees; missing items are created in the
  **importing user's own** closet (never in someone else's).

### Foreign items

A list may contain items from another user's closet (e.g. the user's wife adds her tent to the
shared list). Such entries carry an **owner badge** with that user's name. They stay in the list
after a share is revoked. The **item fields** (weight, price …) become read-only for the list
owner; the **entry** (quantity, worn count, removing it from the list) stays fully editable by
anyone who can edit the list. Only the item's closet owner (or their closet grantees) can edit
the item itself. If the item's owner deletes it, the entry disappears from the list.

### Revocation and deletion effects

- Revoking a list grant: the grantee loses access. A trip assignment of the grantee pointing at
  that list is **kept but shown as "list no longer available"** and the grantee must pick
  another (packed state is not lost by accident).
- Revoking a closet grant: no effect on list contents.
- Deleting a list that is assigned in trips: the confirmation names the affected trips the
  **owner can see** (trip title read live, membership-checked) and counts the rest ("also used
  in 2 trips of other people"), because a grantee may have assigned the list in a trip the
  owner is not part of and `ctx.trips.getById` refuses outsiders. No trip titles are
  snapshotted. The assignments and their packed state are deleted with the list. (Builder call.)

## Import (LighterPack CSV)

LighterPack's CSV export is the supported format:

```
Item Name,Category,desc,qty,weight,unit,url,price,worn,consumable
```

(Builder: verify the exact header, unit spellings and worn/consumable values against a current
LighterPack export before writing the parser; accept `g`/`gram`, `kg`/`kilogram`, `oz`/`ounce`,
`lb`/`pound`, case-insensitive, empty = g. `worn`/`consumable` are truthy when non-empty and not
`0`/`false`.)

Mapping to an item: `Item Name` → name; `Category` → category by name in the importer's closet
(created on demand, empty → Uncategorized); `desc` → description; `weight` + `unit` →
`weight_g`; `url` → url (non-http(s) dropped with a row warning); `price` → price (`.` decimal
separator, `0` kept as 0) stamped with the importer's currency. LighterPack has no
manufacturer/product columns; those stay empty. `consumable` is ignored.

Two targets, same parser:

1. **Into the closet** (closet view): creates one item per row. `qty` and `worn` are ignored.
   No duplicate detection; if the closet is not empty, the preview warns that items may be
   duplicated.
2. **Into a list** (list view): for each row, find a matching item in the importer's closet,
   otherwise create it; then add it as a list entry with `quantity` = `qty` (min 1) and
   `worn_quantity` = `qty` if `worn` is truthy, else 0. Matching: same name (case-insensitive,
   trimmed) and same category name; first match wins, archived items are not matched. An item
   already in the list gets its quantity and worn count overwritten. (Builder call.)

Flow: the file is read in the iframe (`<input type="file">` works under
`allow-forms`/`allow-scripts`), parsed client-side, previewed (row count, categories, items to
be created vs. matched, rows with errors) and sent in batches to an import route that is
idempotent per batch.

Test fixture: `Tests/Fixtures/inventory.csv` is the user's real Packstack export (60 items,
free to use). It is converted to LighterPack format once: `name` → `Item Name`, `category` →
`Category`, `manufacturer` + `product` + `notes` → `desc` (joined with " · " / newline),
`weight`/`unit`/`price` 1:1, `product_url` → `url`, `quantity` → `qty`, `worn` empty,
`consumable` 1:1. (Builder call.)

## Permissions (manifests)

`trek-packlist` (core):

- `db:own` — all plugin data
- `db:read:trips` — `ctx.trips.getById` / `ctx.trips.members` for trip access checks and the
  member overview served to the trip plugin
- `db:read:users` — display names of trip members and people sharing a trip (see User
  visibility; everyone else comes from the name cache)
- `rates:read` — currency conversion
- `hook:user-data` — `deleteUserData` / `exportUserData`; without it TREK never runs the erasure
- `events:subscribe` — `trip:deleted` to clean up assignments and packed state

`trek-packlist-trip`: no permissions beyond what the SDK requires for a trip page; it reaches
data only through `pluginDependencies` → `trek-packlist`. (Builder: confirm against the
manifest validator; add the minimum if a route needs one.)

Neither plugin declares `http:outbound`.

## Data lifecycle

- **User deleted in TREK:** the core implements `deleteUserData` (runs without user context and
  is retried until it succeeds, so it must be idempotent): delete that user's closet, items,
  lists, grants, assignments and packed rows; entries in other users' lists that point at the
  deleted user's items disappear.
- **Trip deleted:** the core subscribes to `trip:deleted` and deletes that trip's assignments
  and packed rows.
- **Plugin backup:** TREK's plugin backup covers `db:own` (`plugin-backup.ts`); nothing extra.
- **Uninstalling the trip plugin** leaves all data in the core; reinstalling shows it again.

## Development and testing

- **Unit/integration tests** with Vitest and the SDK mock host (`createMockHost` from
  `trek-plugin-sdk/testing`), in both repos. The trip plugin's tests mock
  `ctx.plugins.call`; the core's tests cover authorization, sharing, revocation, import,
  conversion and both SQL dialects where the mock allows.
- **Local test instance**: TREK 5.3.0 via Docker Compose behind a local **Traefik** reverse
  proxy with a **mkcert** certificate, reachable at **`https://trek.localhost`**. Both plugins
  are packed (`trek-plugin pack`) and sideloaded for end-to-end checks. Where the compose setup
  lives (core repo vs. a separate folder) and whether the image is built from the fork or pulled
  as the 5.3.0 tag are builder calls.
- `trek-plugin dev` for fast iteration on a single plugin.

## Publishing

- Target: both plugins listed in the TREK-Plugins registry (Discover), **signed**
  (`trek-plugin publish --sign`, Ed25519 key created by the SDK). The core is published first;
  the trip plugin's `pluginDependencies` range points at a published core version.
- Requirements per repo: public GitHub repository, README with the required sections and every
  permission explained, `docs/screenshot.png`, GitHub release with the packed artifact, registry
  PR via `trek-plugin publish`.
- The signing key is kept out of both repositories.
- **Hosting (user decision):** Forgejo stays the primary remote
  (`ssh://git@forgejo.fischer.im/sebastian/trek-packlist.git`, `…/trek-packlist-trip.git`) with
  a **push mirror** to the public GitHub repos `https://github.com/garbast/trek-packlist` and
  `https://github.com/garbast/trek-packlist-trip`; `--repo garbast/<name>` for `publish`.
  Setting up the two push mirrors is part of the plan.
- **Mirror vs. release tags (builder must handle):** a Forgejo push mirror overwrites GitHub
  refs and can prune a tag that exists only on GitHub. Release tags are therefore created and
  pushed on Forgejo first and mirrored before `publish` runs against the existing tag; the plan
  verifies how `publish` behaves with a pre-existing tag.

## What is left to the builder

- Exact table and route design, export signatures, pagination (60 items now; design for a few
  thousand).
- Plugin ids, page/tab names and icons (lucide names), German and English wording.
- Whether to refresh the pack view periodically so two people packing at once see each other.
- Exact location and shape of the Traefik/mkcert/Compose setup.

## Open points

- CSV export (would need a copy-to-clipboard or a "show as text" fallback, since downloads are
  blocked in the sandbox).
- Further import formats (Packstack, Hikt).
