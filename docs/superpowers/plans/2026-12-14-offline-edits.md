# Offline Edits Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ticks (trip), Qty/Worn (list view) and archive (my closet) keep working without a connection: shown at once, queued as absolute target states, sent automatically when the connection is back.

**Architecture:** One framework-light module `src/client/offline.ts` per plugin (identical copy) holds a keyed queue of target states, the connection state, the flush loop, the `trek.session` mirror and the rejected list. `call()` in each plugin's `api.ts` maps network failures to an `offline` error, feeds the module and serves reads from an in-memory cache. Views enqueue instead of awaiting, and apply pending edits on top of the (cached) server model. All edits — online too — go through the queue, so there is one code path.

**Tech Stack:** Preact 11, TypeScript, Vitest + jsdom + @testing-library/preact, Playwright e2e on https://trek.localhost.

**Spec:** `docs/superpowers/specs/2026-12-14-offline-edits-design.md` (read it first).

**Repos:** Gear Closet = `/mnt/data/projects/TREK-packlist` (Tasks 1–4, 6), trip plugin = `/mnt/data/projects/TREK-packlist-trip` (Task 5). Never `git -C`; run git from the repo root.

## Global Constraints

- Plugin-only: no change under `/mnt/data/projects/TREK`.
- Offline-capable ops exactly: `setPacked` (trip), `updateEntry` (Qty/Worn only; list view), `setArchived` (closet, not in the "Shared closets" picker view). Everything else online-only.
- Queue holds absolute target states, one record per key; later edits to the same key merge (shallow) into it and keep the key's original position. Server ops are not changed.
- Network failure = `trek.invoke` rejects with a non-numeric `code`. A rejection with a numeric HTTP status (Gear Closet) or an envelope `{ ok:false }` (trip) is a server rejection: drop the edit, collect it for the modal, continue the flush. A network failure stops the flush and switches to offline.
- Session mirror: one key `pending`; written only if `new TextEncoder().encode(JSON.stringify(value)).length <= 1024`, otherwise the key is removed and `persisted = false`.
- Probe every 30 000 ms while offline and `document.visibilityState === 'visible'`; also try a flush on the window `online` event.
- Rejections are shown together in one modal, dismissed as a whole with one button; new rejections while it is open are appended.
- Online-only controls while offline: `aria-disabled="true"`, class `gc-offline-disabled`, `title` = "Needs a connection"; activating one shows the same hint in the status line for 3000 ms instead of acting. Text inputs become `readOnly`. Nothing is hidden.
- Copy (en; add de in the same task): `offline.offline` "Offline", `offline.waiting` "Offline – {count} changes waiting", `offline.saving` "Saving…", `offline.notPersisted` "not kept if TREK is closed", `offline.needsConnection` "Needs a connection", `offline.unavailable` "Not available offline", `offline.searchLoaded` "Offline: searching loaded items only", `offline.rejectedTitle` "Some changes could not be saved", `offline.rejectedOk` "OK". German: "Offline", "Offline – {count} Änderungen warten", "Speichere…", "geht verloren, wenn TREK geschlossen wird", "Braucht Verbindung", "Offline nicht verfügbar", "Offline: nur geladene Items durchsucht", "Einige Änderungen konnten nicht gespeichert werden", "OK".
- Commits: `[TASK|FEATURE|BUGFIX|CHORE] Title` + body, no co-author lines. Each task ends green on `npm run lint && npm run typecheck && npm test` in its repo.

## Review Focus

1. **Edit while its own send is in flight** (tap Worn twice fast, or untick while the tick is being sent): the newer value must survive; the completed send must not delete it. → Task 1 test `keeps an edit changed during its send`.
2. **Qty lowered below Worn** offline (Qty 2/Worn 2 → Qty 1): the merged patch must satisfy `worn <= quantity` or the server rejects it. → Task 3 test `lowering qty below worn lowers worn in the same patch`.
3. **Reload landing while edits wait** (refresh token, member switch back, `online` before flush): the view must still show the queued values, not snap back to the server state. → Task 3 `cached reload keeps queued worn`, Task 5 `reload keeps queued tick`.
4. **Frame remount in the same app session** (switch trip tab away and back): queue restored from `trek.session`, status still shows the count, flush still happens. → Task 1 `restore`, Task 6 manual check.
5. **Trip sidebar chip vs. docked bar** offline: the own member's chip progress comes from the cached overview; it must use the same overlay so chip and bar agree. → Task 5 test `own chip counts queued ticks`.

---

### Task 1: Gear Closet offline core

**Files:**
- Create: `src/client/offline.ts`
- Modify: `src/client/api.ts`
- Test: `Tests/client/offline.test.ts`, `Tests/client/api.test.ts`

**Interfaces:**
- Produces (`src/client/offline.ts`):
  ```ts
  export type Connection = 'online' | 'offline' | 'flushing';
  export interface PendingEdit { key: string; op: string; input: Record<string, unknown>; label: string }
  export type SendResult = 'ok' | 'offline' | 'rejected';
  export interface OfflineState { connection: Connection; pending: number; persisted: boolean; rejected: string[]; hint: string | null }
  export interface OfflineStore {
    state(): OfflineState;
    subscribe(listener: () => void): () => void;
    enqueue(edit: PendingEdit): void;          // merge by key, then flush() if online
    pending(op?: string): readonly PendingEdit[];
    markOffline(): void;
    markOnline(): void;                         // then flush()
    flush(): Promise<void>;
    restore(): Promise<void>;                   // read `pending` from trek.session, merge under in-memory edits
    dismissRejected(): void;
    showHint(text: string): void;               // hint for 3000 ms
    onFlushed(listener: () => void): () => void; // after a flush that sent >= 1 edit or rejected >= 1
  }
  export function createOffline(opts: { send(edit: PendingEdit): Promise<SendResult>; probe(): Promise<boolean>; sessionKey?: string }): OfflineStore;
  export const offline: OfflineStore;           // the app instance, wired to api.ts send/probe
  export function useOffline(): OfflineState;   // Preact hook over subscribe
  ```
- Produces (`src/client/api.ts`): `ApiError` code `'offline'`; `isOffline(err: unknown): boolean`; `call()` calls `offline.markOffline()` on a network failure and `offline.markOnline()` after any success while offline; reads in `READ_CACHE = ['getListView','getCloset','getClosetSummary','listClosets','myLists']` are cached by `` `${op}:${JSON.stringify(input)}` `` and served from the cache on a network failure (`ApiError('offline')` when absent).

- [ ] **Step 1: Write failing tests** in `Tests/client/offline.test.ts` (use `createOffline` with a stub `send`, fake timers, a `trek.session` stub):
  - `merges edits with the same key and keeps the first position`: enqueue `a{qty:2}`, `b`, `a{worn:1}` while offline → `pending()` = `[a{qty:2,worn:1}, b]`.
  - `flushes in order and empties the queue`.
  - `stops on offline and keeps the rest`: send returns `'offline'` for the 2nd edit → 2 edits left, `connection === 'offline'`.
  - `drops rejected edits and continues`: 2nd returns `'rejected'` → queue empty, `rejected` = [label of 2nd]; a later flush appends, `dismissRejected()` clears.
  - `keeps an edit changed during its send`: send of `a` resolves after `enqueue(a{worn:2})` → `a{worn:2}` still pending, sent in the same flush.
  - `mirrors to the session and drops the mirror over 1 KB`: `session.set('pending', …)` after enqueue; with labels making the JSON 1025 bytes → `session.remove('pending')`, `persisted === false`.
  - `restore`: session holds 2 edits → after `restore()` `pending` = 2, flush sends them once online.
  - `probes every 30 s while offline and visible`: probe → true triggers flush; hidden document → no probe.
  - `online event flushes`.
  - `onFlushed fires once per flush that sent something`.
- [ ] **Step 2: Run** `npx vitest run Tests/client/offline.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement `src/client/offline.ts`.** Queue = `Map<string, { edit: PendingEdit; version: number }>` (Map keeps insertion order; merging updates the value in place). Flush takes the first entry, remembers its version, sends, and deletes only if the version is unchanged. One flush at a time (a flag; a call during a flush is a no-op, the running loop picks up new entries). `connection` is `'flushing'` while sending. Session errors are swallowed like `collapsed.ts`.
- [ ] **Step 4: Run** the offline tests → PASS.
- [ ] **Step 5: Write failing api tests** in `Tests/client/api.test.ts`: `invoke` rejecting `{ code: 'error' }` → `ApiError('offline')` and `offline.state().connection === 'offline'`; `{ code: 403 }` stays `forbidden`; a cached `getListView` answers offline with the last success; uncached read offline → `ApiError('offline')`; a success while offline → `markOnline`.
- [ ] **Step 6: Implement** in `api.ts`: `toApiError` maps a non-numeric `code` without `body.error` to `'offline'` (message `t('offline.offline')`); wire `offline` with `send = edit → call(edit.op, edit.input)` mapped to `SendResult` and `probe` = a raw `trek.invoke('/listClosets', …)` that bypasses the read cache (a cached answer must never count as online), resolved to boolean. Test: `probe ignores the cache`. Add the copy keys from Global Constraints (en + de) to `i18n.ts`.
- [ ] **Step 7: Run** `npm run lint && npm run typecheck && npm test` → all PASS.
- [ ] **Step 8: Commit** `[FEATURE] Add an offline edit queue and read cache`.

### Task 2: Gear Closet status line, rejection modal, online-only guard

**Files:**
- Create: `src/client/views/OfflineStatus.tsx`
- Modify: `src/client/app.tsx`, `src/client/index.html` (CSS), `src/client/i18n.ts` if needed
- Test: `Tests/client/OfflineStatus.test.tsx`

**Interfaces:**
- Consumes: `offline`, `useOffline` (Task 1), `Modal` (`views/Modal.tsx`).
- Produces:
  ```ts
  export function OfflineStatus(): JSX.Element | null;   // inline, placed inside each view's .gc-progress bar
  export function RejectedModal(): JSX.Element | null;    // mounted once in app.tsx
  export function useOnlineOnly(): (action?: () => void) => { 'aria-disabled'?: 'true'; class?: string; title?: string; onClick(e: Event): void };
  ```
  `useOnlineOnly()(fn)` returns props: online → `{ onClick: fn }`; offline → disabled props whose `onClick` calls `preventDefault()` and `offline.showHint(t('offline.needsConnection'))`.
- [ ] **Step 1: Failing tests:** status renders nothing when online and empty; "Offline" when offline and empty; "Offline – 3 changes waiting" with 3 pending; adds "not kept if TREK is closed" when `persisted` is false; "Saving…" while flushing; shows the hint text for 3000 ms; `RejectedModal` lists all rejected labels in one dialog, one "OK" button clears them, a rejection arriving while open is appended; `useOnlineOnly` offline → button has `aria-disabled="true"`, click does not call the action and sets the hint. Status element has `role="status"`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** CSS: `.gc-offline-status` (muted, `font-size: 0.87em`, no wrap, shrinks), `.gc-offline-disabled { opacity: 0.5; cursor: not-allowed; }`. Mount `RejectedModal` in `app.tsx`; call `offline.restore()` once on app mount.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `[FEATURE] Show the offline state and rejected edits`.

### Task 3: List view — Qty and Worn offline

**Files:**
- Create: `src/client/listPatch.ts`
- Modify: `src/client/views/ListView.tsx`
- Test: `Tests/client/listPatch.test.ts`, `Tests/client/ListView.test.tsx`

**Interfaces:**
- Consumes: `offline`, `useOffline`, `OfflineStatus`, `useOnlineOnly`, `isOffline`.
- Produces:
  ```ts
  export type EntryPatch = { quantity?: number; wornQuantity?: number };
  export function entryKey(listId: string, itemId: string): string;            // `entry:${listId}:${itemId}`
  export function applyEntryPatches(view: ListView, patches: ReadonlyMap<string, EntryPatch>): ListView; // keyed by itemId
  ```
  `applyEntryPatches` sets quantity/wornQuantity, recomputes `lineWeightCg`, each group's `weightCg` and `price`, and `totals` (`weightCg`, `wornCg`, `packCg`, `price`). Price per line = unit × quantity; `perCurrency` sums originals per currency sorted by code; `converted` = sum of `price.converted.cents × quantity`, `null` if any priced line has `converted === null` (mirrors `RateTable.total`; rounding may differ by a cent until the server answers — accepted).
- [ ] **Step 1: Failing tests** (`listPatch.test.ts`): worn 0→1 moves the line weight from pack to worn; qty 2→3 updates line, group and totals weight and both price sums; mixed currency keeps `perCurrency` sorted; a `converted: null` entry makes `converted` null; unknown itemId is ignored; input object is not mutated.
- [ ] **Step 2: Run** → FAIL; **Step 3: implement**; **Step 4: run** → PASS.
- [ ] **Step 5: Failing ListView tests:** offline (`invoke` rejects `{code:'error'}` for `updateEntry`), Worn +1 → row and "Pack weight" update at once, status shows "Offline – 1 changes waiting", no error text; `cached reload keeps queued worn` (re-render with a fresh cached `getListView` → still shows the queued Worn); `lowering qty below worn lowers worn in the same patch` (enqueued input `{quantity:1, wornQuantity:1}`); back online → `updateEntry` sent once with the merged values, then `getListView` reloaded; offline → "+ from closet", trash, "Edit list" (compact) and rename/description fields (desktop, `readOnly`) are online-only; the docked bar contains the status.
- [ ] **Step 6: Run** → FAIL.
- [ ] **Step 7: Implement.** `update(entry, patch)` enqueues `{ key: entryKey(listId, entry.itemId), op: 'updateEntry', input: { listId, itemId, quantity, wornQuantity }, label: `${entry.name} – ${view.name}` }` with both fields always set (current merged values, worn clamped to quantity). Render `applyEntryPatches(view, patchesFromQueue)` where the patches come from `offline.pending('updateEntry')` filtered to this `listId`. Reload on `offline.onFlushed`. A failed `getListView` with `isOffline` and no cache shows `offline.unavailable` instead of the error. Drop the `busy` lock from Qty/Worn; keep it for online-only actions. Online-only controls get `useOnlineOnly`.
- [ ] **Step 8: Run** `npm run lint && npm run typecheck && npm test` → PASS.
- [ ] **Step 9: Commit** `[FEATURE] Queue quantity and worn edits in the list view while offline`.

### Task 4: My closet — archive offline, offline search

**Files:**
- Modify: `src/client/views/ClosetView.tsx`, `src/client/views/closet/ItemTable.tsx`
- Test: `Tests/client/ClosetView.test.tsx`, `Tests/client/ItemTable.test.tsx`

**Interfaces:**
- Consumes: Task 1/2 interfaces.
- Produces (in `ClosetView.tsx`, exported for tests):
  ```ts
  export function applyArchived(data: ClosetData, archived: ReadonlyMap<string, boolean>, showArchived: boolean): ClosetData;
  export function filterLoaded(data: ClosetData, search: string): ClosetData;
  ```
  `applyArchived` sets `item.archived`; with `showArchived === false` removes archived items and lowers that group's `total` by the number removed. `filterLoaded` keeps items whose name or product contains `search` (case-insensitive), sets `total` to the kept count, drops empty groups.
- [ ] **Step 1: Failing tests:** both pure functions (incl. unarchive with `showArchived` true, input not mutated); offline archive via the ⋯ menu (compact) and `ItemActions` (desktop) → the item leaves the default view at once, status "Offline – 1 changes waiting", `setArchived` sent once when online, then reload; archive in the shared-closets picker view (`closetId === 'shared'`) is not offered offline (online-only guard); offline search shows "Offline: searching loaded items only" and filters loaded items without calling `getCloset`; offline the target ticks, Qty fields, add item, import, edit, delete and category manager are online-only; the target `<select>` stays enabled.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `onArchive(item)` enqueues `{ key: `archived:${item.id}`, op: 'setArchived', input: { id, archived: !item.archived }, label: item.name }`. Render `filterLoaded` (offline + search) over `applyArchived(data, pendingArchives, showArchived)`; reload on `offline.onFlushed`. Put `OfflineStatus` into `.gc-closet-bar`.
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test` → PASS.
- [ ] **Step 5: Commit** `[FEATURE] Archive closet items while offline`.

### Task 5: Trip plugin — ticks offline

Repo `/mnt/data/projects/TREK-packlist-trip`.

**Files:**
- Create: `src/client/offline.ts` (copy of Gear Closet's, `sessionKey` default `pending`), `src/client/views/OfflineStatus.tsx` (port of Task 2 incl. a minimal modal with the closet `Modal` behaviour: focus in, Escape/backdrop/button close, focus back), `Tests/client/offline.test.ts` (copy)
- Modify: `src/client/api.ts`, `src/client/views/PackView.tsx`, `src/client/views/MemberSidebar.tsx`, `src/client/views/ListPicker.tsx`, `src/client/app.tsx`, `src/client/i18n.ts`, `src/client/index.html`
- Test: `Tests/client/api.test.ts`, `Tests/client/PackView.test.tsx`, `Tests/client/MemberSidebar.test.tsx`, `Tests/client/ListPicker.test.tsx`

**Interfaces:**
- Produces (`api.ts`): `call()` returns `Envelope<T> | { ok: false; error: 'offline' }`; a non-numeric `code` rejection → `{ ok:false, error:'offline' }` + `offline.markOffline()`; `READ_CACHE = ['overview','packView','assignableLists']` cached like Task 1; probe = a raw `trek.invoke('/assignableLists', …)` bypassing the read cache. `send` maps `{ok:true}` → `'ok'`, `'offline'` → `'offline'`, any other envelope error → `'rejected'`.
- Produces (`PackView.tsx`): `export function packedKey(tripId: number, itemId: string): string` → `` `packed:${tripId}:${itemId}` ``.
- [ ] **Step 1: Failing tests:** the copied offline tests; api mapping; PackView offline tick → checkbox checked, progress bar counts it, status "Offline – 1 changes waiting", no `tickError` notice; `reload keeps queued tick` (refresh token bump answered from cache); online → `setPacked` sent once, then `onChanged`; an envelope `forbidden` for `setPacked` lands in the modal (not the old notice); undo hint still works offline; `own chip counts queued ticks` (MemberSidebar progress for the viewer adds queued ticks from `offline.pending('setPacked')`); "Change list"/"Assign" are online-only; uncached `packView` offline shows "Not available offline".
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Replace `desired`/`lastSent`/`drain` with `offline.enqueue({ key: packedKey(tripId, itemId), op: 'setPacked', input: { tripId, itemId, packed }, label: `${entry.name}` })`; `overlay` = pending `setPacked` for this trip; `onFlushed` → `onChanged()`. Remove `tickError` for ticks. Status in `.gc-progress`, `RejectedModal` + `offline.restore()` in `app.tsx`.
- [ ] **Step 4: Run** `npm run lint && npm run typecheck && npm test` → PASS.
- [ ] **Step 5: Commit** `[FEATURE] Queue trip ticks while offline`.

### Task 6: End-to-end, remount check, docs

**Files:**
- Modify: `e2e/smoke.spec.ts` (Gear Closet repo), `README.md` (both repos)

- [ ] **Step 1: Add Playwright test** `edits wait offline and are sent when back online` after `assigns the list in the trip and ticks an item`: in the trip tab `page.context().setOffline(true)`, tick an unticked item → status "Offline – 1 changes waiting"; `setOffline(false)` → status gone; reload → still ticked. Same pattern in the list view (Worn +1 on an entry, pack weight changes) and in my closet (archive an item, it leaves the view; after reload it shows only with "Show archived").
- [ ] **Step 2: Build, deploy, reset, run:** `make deploy && make reset YES=1 && npm run e2e` → all smoke tests PASS.
- [ ] **Step 3: Manual remount check** on https://trek.localhost with DevTools offline, record the result: (a) trip: tick offline, switch to another trip tab and back — does the frame reload, does it load, is the queue restored? (b) Gear Closet page → trip page offline. (c) closet ↔ my lists ↔ list inside the plugin offline after visiting each once.
- [ ] **Step 4: README "Offline" section** in both repos: what works offline (per spec Goals), TREK must be open with the view loaded before the connection drops, edits are lost when TREK is closed while still waiting, result of Step 3.
- [ ] **Step 5: Run** lint, typecheck, unit tests in both repos → PASS.
- [ ] **Step 6: Commit** in each repo `[TASK] Document offline edits and cover them end to end`.
