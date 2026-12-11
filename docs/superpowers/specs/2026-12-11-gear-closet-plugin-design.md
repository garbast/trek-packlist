# Gear Closet — TREK plugin design

Date: 2026-12-11
Status: draft for review

## Intent

TREK's built-in packing lists are too shallow for gear-heavy trips (hiking, trekking). The
user currently keeps a gear inventory in a self-hosted Packstack instance and is unhappy with
it. This plugin brings a LighterPack-style gear manager into TREK:

- every user keeps a **closet** of gear items with full detail (manufacturer, product, weight,
  price, link, description),
- builds reusable **lists** from that closet, independent of any trip,
- and in a trip, **each participant picks one list** and ticks items off as packed.

The packing list is finished before the trip starts. Online-only use is fine; the user does
not use a TREK mobile app and needs no offline support.

## Goals

1. Closet of gear items per user, with CSV import of the existing Packstack inventory.
2. Lists built from closet items, grouped by category, with per-category and total weight and
   price, and a worn-weight split (LighterPack semantics).
3. A trip tab where each trip member assigns one of their lists and ticks items as packed.
4. Sharing of a closet and/or a list with selected people, with edit rights while shared.
5. No change to TREK core. Everything ships as one plugin built on `trek-plugin-sdk`.

## Non-goals

- Offline support, sync with TREK's Dexie/mutation queue, realtime push to other viewers.
- Integration with Packstack or any external service (no egress).
- Replacing or touching TREK's own Lists tab (`listen`); it stays as it is.
- Stock tracking: the closet does not count how many of an item the user owns.
- Consumables and a separate consumable weight.
- Multiple lists per participant per trip.
- CSV export in v1 (the plugin iframe is sandboxed without `allow-downloads`; see Open points).

## Anti-goals (would be a failure even if it works)

- A list in a trip that silently diverges from the list the user edits: trips always show the
  live list.
- Someone losing edit access but still being able to change data, or a revoked share leaving
  data that nobody can edit (the owner always can).
- Weights shown wrong after unit conversion (rounding drift when editing in oz and back).

## Constraints (verified in the TREK and SDK source)

- **One plugin type.** A plugin manifest has exactly one `type` (`plugin-sdk/src/manifest.ts`).
  `trip-page` gives a tab inside the trip planner but no entry in the main navigation; `page`
  gives a navigation entry but no trip tab. The user chose **no core change**, so the plugin is
  a `trip-page` and closet and list management live inside the trip tab. The data is
  nevertheless trip-independent: the same closet and lists appear in every trip.
- **Tab position.** `capabilities.tripPage.position` is a fixed index into a tab list whose
  length depends on the enabled addons (`tour-planner`, `roadtrip` on phone, `listen` only with
  the packing addon; `client/src/pages/tripPlanner/useTripPlanner.ts`). "Directly after Lists"
  cannot be guaranteed. Builder call: pick the index that lands after `listen` with the packing
  addon on and no tours addon; it may sit one slot off elsewhere. `replaces` is not used.
- **UI** is a sandboxed opaque-origin iframe (`sandbox="allow-scripts allow-forms"`) using the
  SDK design kit (`<!-- trek:ui -->`) and the `window.trek` bridge (`trek.invoke`,
  `trek.onContext`, `trek.notify`, `trek.confirm` via the bridge). The context provides
  `tripId`, `userId`, `user.name`, `formats.distanceUnit`, `formats.currency`, `locale`, `dir`.
- **No URL parameters reach the plugin**, so share links are impossible without core change.
  Sharing uses a **redeemable code** instead (see Sharing).
- **User discovery.** A plugin cannot list or search all TREK users. It can read the members of
  a trip the acting user belongs to (`ctx.trips.members(tripId)`, `db:read:trips`). That list
  **excludes the trip owner** (no `trip_members` row) and **includes guests** (users without login,
  not distinguishable in the row); the owner comes from `ctx.trips.getById(tripId).user_id` and a single
  user by id (`ctx.users.getById`, `db:read:users`). The share code removes the need to pick
  users from a directory.
- **Authorization is the plugin's job.** Routes declared `auth: true` receive
  `req.user = { id, username, isAdmin }`. Every route must check ownership/share grants against
  its own tables, and every trip-scoped route must check trip access: the acting user is the trip
  owner (`ctx.trips.getById`) or in `ctx.trips.members(tripId)`. Both reads are
  membership-checked by the host and fail for outsiders.
- **Own database** via `db:own`: SQLite file on a default TREK, a Postgres schema when TREK runs
  on Postgres. SQL must be written for both (`ctx.db.engine()`), with `?` vs `$n` placeholders,
  no transaction control (use `ctx.db.tx([...])`), 2 s budget per call.
- **Online only**, no realtime: other viewers see changes on reload or on the plugin's own
  refresh (see Open points).
- RTL: the TREK context passes `dir`; the UI uses logical CSS properties.
- i18n: the plugin ships at least German and English strings, chosen from `context.locale`.

## Domain model

All ids are plugin-local. `user_id` values are TREK user ids.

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
| weight_g | number (decimal grams) | canonical storage, see Units |
| price | decimal, nullable | single currency per instance, see Price |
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

- entry weight = `weight_g × quantity`; entry price = `price × quantity`
- per category: sum of weight and sum of price
- footer: **total**, **worn** (sum of `weight_g × worn_quantity`), **pack weight**
  (total − worn), and **total price**

Price sums treat a missing price as 0 and say so nowhere special. Categories of foreign items
(see below) are resolved through the item's own closet: the list groups by category **name**,
so "Innen" from two closets forms one group. Group order follows the list owner's category order;
unknown names append alphabetically.

## Units

- Storage: grams, decimal (no integer rounding, so oz → g → oz round-trips cleanly to 0.1 oz).
- Input: number plus unit selector g / kg / oz / lb, converted on save.
- Display follows TREK's `formats.distanceUnit`: metric → g, and kg with two decimals
  from 1000 g; imperial → oz, and lb + oz from 16 oz.
- CSV import reads the `unit` column (g, kg, oz, lb; empty = g).

## Price

A plain decimal plus **one currency per closet** (ISO code, set by the closet owner, default EUR).
Items are shown in their closet's currency. TREK's `formats.currency` is **not** used: it is the
viewer's display currency and would show the wrong symbol to a share partner. A list mixing
currencies (foreign items from a closet in another currency) shows one price sum per currency;
no conversion. (Builder call; the user has only stated EUR usage.)

## UI (variant B, chosen by the user)

One trip tab "Gear" (name open) placed after TREK's Lists tab. Left sidebar, right content.

Sidebar:

- **In this trip**: every trip member with their packing progress (`6/15`) or "no list yet".
- **Manage**: My lists · Closet (with sub-entries: my closet, closets shared with me) ·
  Shares · Redeem code.

### Pack view (a member selected)

- Header: assigned list name, "change list" (only for that member: choose from own lists and
  lists shared with them), progress bar.
- Entries grouped by category, per category weight and price; each row: checkbox, quantity,
  name, manufacturer · product, weight; owner badge on foreign items; worn marker ("1 worn").
- Footer: total, worn, pack weight, total price.
- Only the member the assignment belongs to can tick. Everyone else sees it read-only.
- A member without assignment shows "no list yet" (and, for the member themself, the picker).
- Trip guests (no login) appear like members and stay at "no list yet"; nobody assigns or ticks
  on their behalf. (Builder call.)

### Closet view

- Table: name, manufacturer / product, category, weight, price, in which lists (only lists the
  viewer can see).
- Toolbar: "+ item", search, **target list dropdown**, CSV import.
- When a target list is selected, every row gets a checkbox showing whether the item is in that
  list. Ticking adds the item with quantity 1, unticking removes the entry. Without a target list
  there are no checkboxes.
- Clicking a row opens the item form (all fields, URL, description, unit selector).
- Category management: rename, reorder (drag & drop), delete (items fall back to
  Uncategorized).

### List view

- Header: name, share state, "+ from closet" (jumps to closet view with this list preselected),
  "share".
- Grouped entries with inline quantity edit, worn count (0..quantity, one click sets 1 for the
  common case), remove (✕). Same footer as pack view.
- List actions: rename, duplicate, delete.

## Sharing

The user wants to share a closet and/or a list with **selected people**, granting **edit**
rights while shared. Revoking leaves only the owner able to edit.

Mechanism (no core change possible for links):

1. The owner opens "share" on a list or closet and creates a **share code** (random, high
   entropy, single-use, expires after e.g. 7 days).
2. The owner sends the code out of band.
3. The recipient opens "Redeem code" in the plugin and pastes it. The plugin records a grant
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

### Foreign items

A list may contain items from another user's closet (e.g. the user's wife adds her tent to the
shared list). Such entries carry an **owner badge** with that user's name. They stay in the list
after a share is revoked. The **item fields** (weight, price …) become read-only for the list
owner; the **entry** (quantity, worn count, removing it from the list) stays fully editable by
anyone who can edit the list. Only the item's closet owner (or their closet grantees) can edit
the item itself. (Builder call.) If the item's owner deletes it, the entry
disappears from the list.

### Revocation effects (builder calls)

- Revoking a list grant: the grantee loses access. A trip assignment of the grantee pointing at
  that list is **kept but shown as "list no longer available"** and the grantee must pick
  another. (Alternative: silently remove the assignment — decided against so packed state
  is not lost by accident.)
- Revoking a closet grant: no effect on list contents.
- Deleting a list that is assigned in trips: the confirmation names the affected trips and
  participants; the assignments and their packed state are deleted with the list. (Builder call;
  delete is an explicit owner action, revocation is not.)

## CSV import

Format of the existing Packstack export (`inventory.csv`, 60 items):

```
name,manufacturer,product,category,weight,unit,price,quantity,consumable,product_url,notes
```

Mapping: `name, manufacturer, product` 1:1; `category` → category by name (created on demand,
empty → Uncategorized); `weight` + `unit` → `weight_g`; `price` → price (`.` decimal separator,
`0` kept as 0); `product_url` → url; `notes` → description (multiline, quoted CSV fields).
`quantity` and `consumable` are **ignored**.

Import is into the user's own closet only. The file is read in the iframe (`<input type="file">`
works under `allow-forms`/`allow-scripts`), parsed client-side, previewed (row count,
categories, rows with errors) and sent in batches to an import route. Duplicate detection:
none in v1; the import is meant to run once (builder call: warn if the closet is not empty).

## Permissions (manifest)

- `db:own` — all plugin data
- `db:read:trips` — `ctx.trips.getById` / `ctx.trips.members` for access checks and the sidebar
- `db:read:users` — resolve display names / avatars of item owners and grantees, if needed
- `hook:user-data` — `deleteUserData` / `exportUserData`; without it TREK never runs the erasure
- `events:subscribe` — `trip:deleted` to clean up assignments and packed state

No `http:outbound`.

## Data lifecycle

- **User deleted in TREK:** the plugin implements `deleteUserData` (needs `hook:user-data`;
  runs without user context and is retried until it succeeds, so it must be idempotent): delete that user's closet,
  items, lists, grants and assignments; entries in other users' lists that point at the deleted
  user's items disappear.
- **Trip deleted:** subscribe to `trip:deleted` and delete that trip's assignments and packed rows.
- **Plugin backup:** TREK's plugin backup covers `db:own` (`plugin-backup.ts`); nothing extra.

## What is left to the builder

- Exact table and route design, pagination (60 items now; design for a few thousand).
- Tab name and icon (lucide name), German and English wording.
- Whether to refresh the pack view periodically so two people packing at once see each other.
- Testing approach with the SDK mock host; the plugin ships with tests.
- Repository location and publishing (private use vs. TREK plugin registry, signing).

## Open points

- CSV export (would need a copy-to-clipboard or a "show as text" fallback, since downloads are
  blocked in the sandbox).
- Share code lifetime and whether a code can be multi-use.
