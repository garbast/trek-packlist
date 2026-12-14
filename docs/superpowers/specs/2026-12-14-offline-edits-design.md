# Offline edits — design

Date: 2026-12-14. Covers both plugins: `trek-packlist` (Gear Closet, this repo) and
`trek-packlist-trip` (trip tab, `../TREK-packlist-trip`). Target release: 0.3.0 for both
(shared version line).

## Intent

On a hut without reception the user still wants to tick items in the trip checklist and
change their pack (put on the longsleeve → worn +1; something got lost or broke → lower the
quantity, archive the item). Today every such action fails with an error as soon as the
network is gone. After this change the edit shows immediately, waits, and is sent on its
own once the connection is back.

## Constraint: plugin-only

Only changes inside the two plugins. No TREK host change, no upstream PR. Findings from the
TREK 5.3.0 source that bound what is possible:

- The host loads the active plugin list only from the network (`pluginStore.loadPlugins`)
  and the service worker excludes `/plugin-frame/` from caching. **A cold start offline
  shows no plugin at all.** TREK must have been open with the plugin view loaded before the
  connection dropped. The user accepted this.
- The frame is sandboxed without `allow-same-origin` (opaque origin): no IndexedDB, no
  localStorage. The only persistence is `trek.session`, which the host keeps in its
  `sessionStorage` (max 32 keys per scope, 1 KB per value, gone when the app closes).
- `trek.invoke` failures carry the HTTP status as numeric `code`; a network failure reaches
  the frame with a non-numeric code (`'error'`) — this is the offline signal.
- Whether TREK keeps or remounts the frame on host navigation (trip tab switch, page change)
  and whether a remount loads offline from the browser HTTP cache is **unverified**; the
  builder checks it on the test instance and documents the result in the README.

## Goals

Offline-capable actions (everything else stays online-only):

| View | Action | Server call |
|---|---|---|
| Trip checklist (trip plugin) | tick / untick | `setPacked { tripId, itemId, packed }` |
| List view ("My lists" > a list) | Qty, Worn | `updateEntry { listId, itemId, quantity?, wornQuantity? }` |
| My closet | archive / unarchive | `setArchived { id, archived }` |

Also: navigation inside the Gear Closet plugin (closet ↔ my lists ↔ a list) keeps working
offline for views that were loaded at least once in this frame.

## Non-goals

- Offline cold start (needs host changes, see constraint).
- Removing a list entry, adding entries (incl. the closet's "in target list" tick and its
  Qty field), item create/edit/delete, categories, list create/rename/duplicate/delete,
  import, assigning a list to a trip.
- Shared closet, Shares, Redeem code: untouched, online-only.
- Surviving an app close: pending edits are lost then (no persistent storage available).

## Anti-goals

- An edit that silently disappears. Every dropped edit is named to the user.
- Errors or spinners that look like a bug while offline; offline is a normal state.
- A queue that replays deltas (`+1`) and double-counts.

## Behaviour (agreed with the user)

1. **Absolute target state.** Every queued edit is the target value, never a delta. Sending
   twice is harmless.
2. **Last edit wins, per entry.** The queue keeps one record per target
   (`setPacked`: tripId+itemId; `updateEntry`: listId+itemId with quantity and worn merged
   into one patch; `setArchived`: itemId). Toggling three times yields one edit. On sync the
   user's edit overwrites the server state (no conflict detection).
3. **Immediate effect.** The UI shows the edit at once, including derived numbers (category
   and pack weights, worn weight, packed counter and progress bar, archived badge/filter).
4. **Automatic sync.** When back online the queue is sent in order, then the view reloads.
5. **Rejected edits** (server answers with an HTTP status: list deleted, access revoked,
   item gone, validation) are dropped and collected. When the flush ends, **one modal** lists all of them together
   (item, view, what was changed, e.g. "Longsleeve – Hut tour – Worn 1"), dismissed as a
   whole with one button. Rejections from a later flush while the modal is open are added
   to it. Network failures are never a rejection. (User decision.)
6. **Status in the docked bar**: "Offline – 3 changes waiting" while offline or while edits
   wait; a short "Saving…" while flushing. The bar already exists in all three views
   (`.gc-progress`).
7. **Online-only controls while offline are disabled, not hidden** (layout must not jump),
   with a hint "Needs a connection" (title/`aria-describedby`; on phones a tap shows the
   hint since there is no hover).

## Calls made by Claude (user may veto)

- **Offline detection:** offline = a call failed with a non-numeric error code, or
  `navigator.onLine === false` / `offline` event. Online again = `online` event, or a
  successful quiet probe (a cheap read: `listClosets` / `assignableLists`) every 30 s while
  offline and the frame is visible. One successful real call also counts.
- **Rejection modal**: Gear Closet reuses `views/Modal.tsx`; the trip plugin has no modal
  yet and gets a minimal one with the same behaviour (focus in, Escape/backdrop/button
  close, focus back), styled like the closet's `.gc-modal`.
- **Disabled-with-hint** instead of hiding (see 7).
- **Persistence:** the queue is mirrored to `trek.session` under one key (`pending`) after
  every change, and restored on mount, so a frame remount inside the same app session does
  not lose edits. If the serialized queue exceeds 1 KB, it stays memory-only and the status
  line adds "not saved if TREK is closed"; no splitting across keys (keys are scarce:
  collapse/hide-packed state uses them).
- **Read cache:** an in-memory cache of the last successful response per read op + input
  (Gear Closet: `getListView`, `getCloset`, `getClosetSummary`, `listClosets`, `myLists`;
  trip: `overview`, `packView`, `assignableLists`). Offline, a read that fails is served from
  it with the queue applied on top; a read with no cached answer shows "Not available
  offline" in the view. Memory only (too large for `trek.session`).
- **Closet search offline** filters the items already loaded in the frame (name, product)
  instead of asking the server; the closet is paged, so the bar notes "Offline: searching
  loaded items only". The target-list `<select>` stays usable (it only picks a list), the
  target ticks and Qty fields are disabled (adding is online-only).
- **Pending edits on another member's view (trip)**: the queue is keyed by trip and item
  only, matching `setPacked`; switching the member chip offline shows that member's cached
  view or "Not available offline".

## Design notes for the builder

- **Shared shape, separate code.** Both plugins get the same small module
  (`src/client/offline.ts`): queue (keyed map of target states, insertion order), status
  store (`online | offline | flushing`, pending count, rejected list), flush loop, read
  cache, session mirror. The plugins share no code today; duplicate it rather than adding a
  package. Keep it framework-light (a store with subscribe + a Preact hook).
- **Trip plugin** already has a desired-state queue in `PackView.tsx` (`desired`,
  `lastSent`, `drain`). Today `drain` clears the queue on any failure and `api.ts` maps
  every throw to `{ ok:false, error:'internal' }`. Change `call` so a network failure is
  distinguishable (e.g. `error: 'offline'`) and route `setPacked` through the shared queue;
  `overlay` already gives the immediate effect.
- **Gear Closet list view** uses `run()` which awaits the call and reloads; for
  `updateEntry` it must instead enqueue, patch the view model locally (recompute line
  weight, group/pack/worn totals client-side from `EntryView` data) and return. Keep the
  `busy` lock for online-only actions only, so fast Qty taps are not blocked.
- **Closet archive** (`ClosetView.tsx` `onArchive`, compact `ItemMenu` and desktop
  `ItemActions`): enqueue and patch the item locally; respect the "show archived" filter
  (an archived item leaves the default view).
- **Server ops stay unchanged**: all three are already idempotent for absolute values
  (`updateEntry` with both fields set is validated `worn <= quantity`; the UI keeps that
  invariant).
- **Flush order**: insertion order of first enqueue per key. Stop the flush on the first
  network failure (back to offline), continue past rejections.
- **i18n**: new keys in both plugins' `i18n.ts` (en/de at least, like the existing keys).
- **Tests**: unit tests for the queue (merge, absolute values, flush stop/continue, session
  mirror incl. >1 KB), each view's offline path with a `trek.invoke` stub that throws a
  network error, and a Playwright smoke test using `context.setOffline(true)` on a loaded
  view (tick, Worn +1, archive), then online → server state checked.
- **README** of both plugins: an "Offline" section stating what works, the "must be open
  before the connection drops" limit and the lost-on-close limit.

## Left to the builder

Exact wording of the texts, styling of the status line and notice, probe interval tuning,
internal API of `offline.ts`.
