# trek-packlist (core plugin) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the `trek-packlist` TREK `page` plugin: closet, categories, items, lists, sharing,
LighterPack import, currency conversion, trip assignments/packed state and the secret-guarded
exports the trip plugin will call.

**Architecture:** TypeScript sources in `src/`, bundled by esbuild into the two files TREK packs:
`server/index.js` (CommonJS, `definePlugin`) and `client/index.html` (Preact UI inlined into one
HTML file with the `<!-- trek:ui -->` marker). The server is an operation table: every operation
is one exact-path `POST` route with a zod-validated body, run against an `Actor` (the TREK user)
and a dialect-aware SQL layer over `ctx.db`. Exports for the trip plugin reuse the same services
behind a shared-secret check.

**Tech Stack:** Node 22+ (dev on 26), TypeScript 5 (strict), esbuild, Preact, zod, papaparse,
Vitest, ESLint (typescript-eslint flat config), `trek-plugin-sdk@^1.10.0` (npm; local source
1.10.2 at `/mnt/data/projects/TREK/plugin-sdk` for reference), `node:sqlite` and optional `pg`
in tests.

**Spec:** `docs/superpowers/specs/2026-12-11-gear-closet-plugin-design.md` (revision 3). Read it
before any task. This is plan 1 of 3; plan 2 is the trip plugin (`trek-packlist-trip`), plan 3 is
the local test instance (Traefik/mkcert, `trek.localhost`), the Forgejo→GitHub mirrors and the
signed registry release.

## Global Constraints

- Manifest: `"id": "trek-packlist"`, `"type": "page"`, `"trek": ">=5.3.0 <6.0.0"`, `"apiVersion": 1`, `"nativeModules": false`, `"license": "MIT"`, `"homepage": "https://github.com/garbast/trek-packlist"`, `"icon": "Backpack"`, `"name": "Gear Closet"`.
- Permissions exactly: `db:own`, `db:read:trips`, `db:read:users`, `rates:read`, `hook:user-data`, `events:subscribe`. No `http:outbound`, no `egress`.
- `capabilities.provides`: `tripOverview`, `packView`, `assignableLists`, `assignList`, `setPacked`.
- No transaction control in SQL; atomic batches only via `ctx.db.tx([...])`, **≤ 100 statements per tx**; every call ≤ 2 s; no `PRAGMA`, no `WITH RECURSIVE`. SQLite foreign keys are therefore not enforced: cascades are explicit statements in the same `tx`.
- Every SQL statement must run on SQLite **and** Postgres: write SQL through the `sql` tag (Task 2), never hand-written placeholders. Use only functions both engines share (`lower`, `coalesce`, `count`, `sum`).
- All entity ids are app-generated `crypto.randomUUID()` text; timestamps are epoch milliseconds (integer).
- Weight stored as integer **centigrams** (`weight_cg`, 0.01 g). Price stored as integer **cents** (`price_cent`, amount × 100) plus `price_currency` (ISO 4217, `^[A-Z]{3}$`).
- Conversion factors: 1 kg = 1000 g, 1 oz = 28.349523125 g, 1 lb = 453.59237 g.
- Share codes: 20 Crockford-base32 characters (100 bits), shown as `XXXXX-XXXXX-XXXXX-XXXXX`, single use, valid **7 days** (604 800 000 ms); only the SHA-256 hash is stored.
- UI strings in English and German, chosen from `context.locale` (prefix `de` → German, else English). Everything in the repo is English.
- Built files `server/index.js` and `client/index.html` are generated, unminified and committed (the registry packs the tree at the pinned commit); `npm run build && git diff --exit-code server client` must be clean before each commit that touches `src/`.
- Commit messages: `[FEATURE|TASK|BUGFIX|CHORE] Title` + blank line + description; never co-author lines; never `git -C`.
- Tests live in `Tests/` (the user's fixture is `Tests/Fixtures/inventory.csv`).

## Review Focus

1. **German decimal input** ("12,5" g, "131,90" €) in item form and CSV must parse as 12.5 / 131.90, never as 125 or NaN → pinned in Task 6 (`parseDecimal`).
2. **Double submit** (double-click "add to list", retried import batch after a timeout) must not error or duplicate → pinned in Task 9 (`addEntry` twice) and Task 14 (same `importId`/`batchNo` twice).
3. **Share code typed loosely** (lowercase, spaces, missing dashes, `O`/`0` and `I`/`L`/`1` confusion) must redeem; an expired, used or unknown code must say so without revealing which → pinned in Task 11.
4. **Item deleted or archived while assigned/packed** in someone's trip: progress counts only current entries; archived items stay visible in lists → pinned in Task 12 (`progress ignores deleted items`) and Task 9 (`shows archived entries flagged archived`).
5. **Rates missing for one currency** (e.g. `ratesResult` lacks `CHF`): that amount is not converted and totals split per currency instead of silently mixing → pinned in Task 7.

---

## File Structure

```
trek-plugin.json  package.json  tsconfig.json  eslint.config.js  vitest.config.ts
.gitignore  .gitattributes  LICENSE  README.md  docs/screenshot.png
scripts/build.mjs                      esbuild: server bundle + client inline
scripts/convert-packstack-fixture.mjs  one-off fixture conversion (Task 14)
server/index.js  client/index.html     GENERATED, committed
src/shared/units.ts                    weight parse/convert/format
src/shared/money.ts                    decimal parse, cents, money format
src/shared/types.ts                    view models + export contract (copied to plan 2)
src/shared/lighterpack.ts              CSV → ImportRow[] (runs in the browser)
src/server/index.ts                    definePlugin wiring only
src/server/db/sql.ts                   sql tag + Db wrapper
src/server/db/migrations.ts            schema for both dialects
src/server/http/ops.ts                 op table → routes, zod, error mapping
src/server/http/errors.ts              AppError + codes
src/server/actor.ts                    Actor, user name cache
src/server/access.ts                   all permission rules
src/server/closet/closetService.ts     closets, categories, items
src/server/lists/listService.ts        lists, entries
src/server/view/listView.ts            ListView builder (grouping, totals, conversion)
src/server/money/rates.ts              RateTable from ctx.rates
src/server/sharing/sharingService.ts   codes, grants
src/server/trips/tripService.ts        trip access, assignments, packed, overview
src/server/trips/bridge.ts             secret check + export functions
src/server/lifecycle.ts                deleteUserData, exportUserData, trip:deleted
src/server/import/importService.ts     closet/list import batches
src/server/ops/*.ts                    op definitions per area
src/client/main.tsx  api.ts  i18n.ts  format.ts  app.tsx
src/client/views/{ClosetView,ItemForm,ListsView,ListView,SharesView,RedeemView,ImportDialog}.tsx
Tests/Support/{sqliteDb.ts,pgDb.ts,harness.ts}
Tests/**.test.ts
```

---

### Task 1: Repository scaffold and build pipeline

**Files:**
- Create: `trek-plugin.json`, `package.json`, `tsconfig.json`, `eslint.config.js`, `vitest.config.ts`, `.gitignore` (`node_modules/`, `*.zip`, `.env`), `.gitattributes` (copy the SDK scaffold's: `* text=auto eol=lf`, `*.png binary`, `*.zip binary`), `LICENSE` (MIT, "Sebastian Fischer"), `scripts/build.mjs`, `src/server/index.ts`, `src/client/main.tsx`, `src/client/index.html` (template)
- Test: `Tests/build.test.ts`

**Interfaces:**
- Produces: `npm run build` → `server/index.js`, `client/index.html`; `npm test`, `npm run lint`, `npm run typecheck`.

- [ ] **Step 1: Write `package.json`** with `"type": "commonjs"`, scripts `build` (`node scripts/build.mjs`), `test` (`vitest run`), `lint` (`eslint .`), `typecheck` (`tsc --noEmit`), `dev` (`npm run build && npx trek-plugin-sdk dev`), `pack` (`npm run build && npx trek-plugin-sdk pack`); dependencies `preact`, `zod`, `papaparse`; devDependencies `trek-plugin-sdk@^1.10.0`, `typescript`, `esbuild`, `vitest`, `eslint`, `typescript-eslint`, `@types/papaparse`, `@types/node`, `pg`, `@types/pg`. Run `npm install`.
- [ ] **Step 2: Write `trek-plugin.json`** with the values from Global Constraints, `"description"` (one sentence from the spec intent), `"author": "Sebastian Fischer"`, `"requiredAddons": []`, `"pluginDependencies": []`, `capabilities.provides` as listed, plus the settings field and action used in Task 12:
  `"settings": [{ "key": "bridgeSecret", "label": "Bridge secret (same value in trek-packlist-trip)", "input_type": "password", "secret": true, "hint": "Generate one with the button below and paste it into both plugins." }]`,
  `"actions": [{ "key": "generateBridgeSecret", "label": "Generate bridge secret", "scope": "instance" }]`.
- [ ] **Step 3: Write `scripts/build.mjs`**: esbuild `src/server/index.ts` → `server/index.js` (`platform: node`, `format: cjs`, `bundle: true`, `external: ['trek-plugin-sdk']`, `target: node22`, no minify); esbuild `src/client/main.tsx` (`jsx: automatic`, `jsxImportSource: preact`, `format: iife`, `bundle`, no minify) into memory, then write `client/index.html` = `src/client/index.html` with `<!-- app:script -->` replaced by `<script>…</script>` (escape `</script` in the bundle). The template's `<head>` contains `<!-- trek:ui -->`.
- [ ] **Step 4: Write the failing test** `Tests/build.test.ts`:
  - `it('builds a loadable plugin definition')`: after `execSync('npm run build')`, `require('../server/index.js')` has `routes` (array) and `exports` (object).
  - `it('inlines the client and keeps the trek:ui marker')`: `client/index.html` contains `<!-- trek:ui -->` and no `<!-- app:script -->`.
  - `it('has a valid manifest')`: `validateManifest(require('../trek-plugin.json')).ok === true` (import from `trek-plugin-sdk`).
- [ ] **Step 5: Run** `npx vitest run Tests/build.test.ts` → FAIL (no sources).
- [ ] **Step 6: Implement** a minimal `src/server/index.ts` (`definePlugin({ routes: [], exports: {} })`) and `src/client/main.tsx` (renders "Gear Closet" into `#app`).
- [ ] **Step 7: Run** `npm test && npm run lint && npm run typecheck` → PASS.
- [ ] **Step 8: Commit** `[TASK] Scaffold plugin repository and build pipeline`.

---

### Task 2: SQL layer and test databases

**Files:**
- Create: `src/server/db/sql.ts`, `Tests/Support/sqliteDb.ts`, `Tests/Support/pgDb.ts`, `Tests/Support/harness.ts`
- Test: `Tests/server/db/sql.test.ts`

**Interfaces:**
- Produces:
  - `type Dialect = 'sqlite' | 'postgres'`
  - `interface Stmt { text: string; args: unknown[] }` built lazily per dialect
  - `sql(strings: TemplateStringsArray, ...values: unknown[]): SqlFragment` — values become placeholders; `SqlFragment` values nest; `sql.join(fragments: SqlFragment[], sep?: string)`; `sql.in(values: unknown[])` → `(p1, p2, …)` (empty array → `(NULL)`)
  - `class Db { static async from(ctxDb: PluginContext['db']): Promise<Db>; readonly dialect: Dialect; all<T>(f: SqlFragment): Promise<T[]>; one<T>(f): Promise<T | null>; run(f): Promise<number /*changes*/>; tx(fs: SqlFragment[]): Promise<void> /* throws if fs.length > 100 */; migrate(id: string, f: { sqlite: string; postgres: string }): Promise<void> }`
  - Test support: `sqliteCtxDb(): PluginContext['db']` (node:sqlite `DatabaseSync(':memory:')`, `tx` wraps `BEGIN/COMMIT/ROLLBACK` internally, booleans as 0/1), `pgCtxDb(url: string): Promise<PluginContext['db'] & { close(): Promise<void> }>` (fresh schema per call, `search_path` set), and `engines(): Array<{ name: Dialect; make(): Promise<PluginContext['db']> }>` returning the Postgres engine only when `process.env.PG_URL` is set.
  - `makeHarness(opts?: MockHostOptions & { engine?: Dialect }): Promise<{ ctx: PluginContext; db: Db; host: MockHost }>` — `ctx = { ...createMockHost(opts).ctx, db: <engine ctx db> }`, migrations applied (Task 3).

- [ ] **Step 1: Write the failing tests**: `renders ? placeholders on sqlite` (`sql\`a = ${1} AND b = ${'x'}\`` → `{ text: 'a = ? AND b = ?', args: [1, 'x'] }`), `renders $n placeholders on postgres` (`'a = $1 AND b = $2'`), `numbers nested fragments in order on postgres` (`sql\`x ${sql\`= ${1}\`} y ${2}\`` → `'x = $1 y $2'`), `expands sql.in` (`[1,2]` → `(?, ?)`; `[]` → `(NULL)`), `tx rejects more than 100 statements`, and per engine from `engines()`: `round-trips a row through all/one/run/tx`.
- [ ] **Step 2: Run** `npx vitest run Tests/server/db` → FAIL.
- [ ] **Step 3: Implement** `src/server/db/sql.ts` and the three support files. `Db.from` reads `ctxDb.engine()` once. Placeholder numbering happens at render time per dialect.
- [ ] **Step 4: Run** → PASS (and with `PG_URL=postgres://… npx vitest run Tests/server/db` when a Postgres is at hand; TREK's `docker-compose.postgres.yml` provides one).
- [ ] **Step 5: Commit** `[FEATURE] Add dialect-aware SQL layer and test databases`.

---

### Task 3: Schema migrations

**Files:**
- Create: `src/server/db/migrations.ts`
- Modify: `src/server/index.ts` (`onLoad` runs migrations), `Tests/Support/harness.ts`
- Test: `Tests/server/db/migrations.test.ts`

**Interfaces:**
- Produces: `migrate(db: Db): Promise<void>` creating (all ids `TEXT`/`text`, timestamps `INTEGER`/`bigint`):
  - `users(user_id INTEGER PK, username TEXT NOT NULL, display_name TEXT, updated_at)`
  - `closets(id PK, owner_id INTEGER NOT NULL UNIQUE, created_at)`
  - `categories(id PK, closet_id NOT NULL, name TEXT NOT NULL, sort_order INTEGER NOT NULL, UNIQUE(closet_id, name))`
  - `items(id PK, closet_id NOT NULL, category_id NULL, name NOT NULL, manufacturer, product, weight_cg INTEGER NOT NULL DEFAULT 0, price_cent INTEGER NULL, price_currency TEXT NULL, url, description, archived INTEGER/boolean NOT NULL DEFAULT 0/false, created_at, updated_at)` + index `(closet_id)`
  - `lists(id PK, owner_id INTEGER NOT NULL, name NOT NULL, description, created_at, updated_at)` + index `(owner_id)`
  - `list_entries(list_id, item_id, quantity INTEGER NOT NULL, worn_quantity INTEGER NOT NULL, added_at, PRIMARY KEY(list_id, item_id))` + index `(item_id)`
  - `grants(id PK, resource_type TEXT NOT NULL /*'list'|'closet'*/, resource_id NOT NULL, grantee_id INTEGER NOT NULL, created_at, UNIQUE(resource_type, resource_id, grantee_id))` + index `(grantee_id)`
  - `share_codes(code_hash TEXT PK, resource_type, resource_id, created_by INTEGER, expires_at, redeemed_at NULL)`
  - `assignments(trip_id INTEGER, user_id INTEGER, list_id NOT NULL, PRIMARY KEY(trip_id, user_id))` + index `(list_id)`
  - `packed(trip_id INTEGER, user_id INTEGER, item_id, PRIMARY KEY(trip_id, user_id, item_id))`
  - `import_batches(import_id, batch_no INTEGER, user_id INTEGER, created_at, PRIMARY KEY(import_id, batch_no))`
  - Migration id `'001_schema'`; one `db.migrate` call per table so ids are `001_users`, `001_closets`, ….

- [ ] **Step 1: Write the failing test** per engine: `creates all tables` (insert + select one row in each table) and `is idempotent` (running `migrate` twice does not throw).
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `[FEATURE] Add database schema`.

---

### Task 4: Operation table, errors, actor and user name cache

**Files:**
- Create: `src/server/http/errors.ts`, `src/server/http/ops.ts`, `src/server/actor.ts`
- Modify: `src/server/index.ts`
- Test: `Tests/server/http/ops.test.ts`, `Tests/server/actor.test.ts`

**Interfaces:**
- Produces:
  - `class AppError extends Error { constructor(code: 'bad_request' | 'forbidden' | 'not_found' | 'conflict', message: string) }` → HTTP 400/403/404/409; any other throw → 500 with `{ error: 'internal' }` and `ctx.log.error`.
  - `interface Actor { userId: number; username: string; currency: string }`
  - `interface OpContext { ctx: PluginContext; db: Db; actor: Actor; now: () => number /* Date.now, injectable in tests */ }`
  - `defineOp<S extends z.ZodTypeAny, R>(name: string, input: S, run: (input: z.infer<S>, oc: OpContext) => Promise<R>): Op`
  - `toRoutes(ops: Op[], getDb: (ctx) => Promise<Db>): PluginRoute[]` — each op becomes `{ method: 'POST', path: '/' + name, auth: true }`; body shape `{ currency?: string, input: unknown }`; response `200 { data }` or `{ error: code, message }`.
  - `actorFrom(req: PluginRequest, body: { currency?: string }): Actor` — currency must match `^[A-Z]{3}$`, else `'EUR'`.
  - `rememberUser(db: Db, user: { id: number; username: string; display_name?: string | null }): Promise<void>` (upsert; keeps an existing `display_name` when the new one is null) and `displayNames(db: Db, ids: number[]): Promise<Map<number, string>>` (`display_name ?? username`, unknown id → `'#<id>'`).
  - Every op call runs `rememberUser` for the actor first.

- [ ] **Step 1: Write the failing tests**: `maps AppError codes to statuses` (403/404/400/409), `rejects invalid input with 400 and zod issues in message`, `returns 500 without leaking the message`, `defaults an invalid currency to EUR`, `rememberUser keeps display_name when called with null`, `displayNames falls back to #id`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `[FEATURE] Add operation routing, errors and user name cache`.

---

### Task 5: Access rules

**Files:**
- Create: `src/server/access.ts`
- Test: `Tests/server/access.test.ts`

**Interfaces:**
- Produces (all `async (db: Db, userId: number, …) => boolean` unless noted):
  - `canViewCloset(closetId)` — owner, or closet grant, or a **list** grant on any list whose owner owns this closet.
  - `canEditCloset(closetId)` — owner or closet grant (edit items/categories, create items, archive).
  - `isClosetOwner(closetId)` — only owner may delete items.
  - `canEditList(listId)` — owner or list grant (also: may view it, may assign it).
  - `isListOwner(listId)` — delete list, create codes, revoke.
  - `canAddItemToList(listId, itemId)` — `canEditList` and `canViewCloset(item.closet_id)` and item not archived.
  - `assert(cond: boolean, what: string): void` throws `AppError('forbidden', …)`.

- [ ] **Step 1: Write the failing tests** with fixtures inserted directly (owner 1, wife 2, stranger 3): owner sees and edits everything; closet grantee 2 can edit closet but `isClosetOwner` false; list grantee 2 can view owner's closet but not edit it; stranger 3 gets false everywhere; list grantee can add own item and owner's item, not stranger's item; archived item cannot be added.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add access rules for closets and lists`.

---

### Task 6: Units and money (shared, pure)

**Files:**
- Create: `src/shared/units.ts`, `src/shared/money.ts`
- Test: `Tests/shared/units.test.ts`, `Tests/shared/money.test.ts`

**Interfaces:**
- Produces:
  - `type WeightUnit = 'g' | 'kg' | 'oz' | 'lb'`
  - `parseDecimal(input: string): number | null` — accepts `,` or `.` as decimal separator, trims, rejects thousands separators with two separators ("1.234,5" → null), empty → null.
  - `toCentigrams(value: number, unit: WeightUnit): number` (`Math.round(value × factor × 100)`); `fromCentigrams(cg: number, unit: WeightUnit): number`.
  - `formatWeight(cg: number, system: 'metric' | 'imperial', locale: string): string` — metric: `< 1000 g` → grams, max 1 fraction digit (`"288 g"`, `"12.5 g"`); `≥ 1000 g` → kg with exactly 2 fraction digits (`"1.25 kg"`); imperial: `< 16 oz` → oz with 1 fraction digit (`"10.2 oz"`); `≥ 16 oz` → `"1 lb 4.3 oz"`. Decimal separator from `Intl.NumberFormat(locale)`.
  - `parseUnit(raw: string): WeightUnit | null` — case-insensitive `g|gram|grams|kg|kilogram|kilograms|oz|ounce|ounces|lb|lbs|pound|pounds`; empty → `'g'`.
  - `toCents(amount: number): number` (`Math.round(amount × 100)`), `formatMoney(cents: number, currency: string, locale: string): string` (`Intl.NumberFormat` style currency).

- [ ] **Step 1: Write the failing tests** (exact values): `parseDecimal('12,5') === 12.5`, `parseDecimal('131.90') === 131.9`, `parseDecimal('1.234,5') === null`, `parseDecimal('') === null`; `toCentigrams(288,'g') === 28800`; `toCentigrams(10.2,'oz') === 28917`; **round trip** `Math.round(fromCentigrams(toCentigrams(10.2,'oz'),'oz') * 10) / 10 === 10.2` for every value 0.1…40.0 oz in 0.1 steps; `formatWeight(28800,'metric','en') === '288 g'`; `formatWeight(125000,'metric','de') === '1,25 kg'`; `formatWeight(28917,'imperial','en') === '10.2 oz'`; `formatWeight(56699,'imperial','en') === '1 lb 4.0 oz'`; `parseUnit('Ounce') === 'oz'`, `parseUnit('') === 'g'`, `parseUnit('stone') === null`; `formatMoney(13100,'EUR','de')` contains `131,00` and `€`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add weight and money helpers`.

---

### Task 7: Exchange rates

**Files:**
- Create: `src/server/money/rates.ts`
- Test: `Tests/server/money/rates.test.ts`

**Interfaces:**
- Produces:
  - `interface Money { cents: number; currency: string }`
  - `interface PriceTotals { converted: Money | null; perCurrency: Money[] }` — `converted` set when every contributing currency could be converted, else `null` and the UI shows `perCurrency` (sorted by currency code).
  - `class RateTable { static async load(ctx: PluginContext, viewerCurrency: string): Promise<RateTable>; convert(m: Money): Money | null; total(amounts: Money[]): PriceTotals }` — `ctx.rates.get(viewerCurrency)` returns units of quote per 1 base, so `converted = round(cents / rate[m.currency])`; same currency → unchanged; `get` returning `null` or throwing → every foreign currency unconvertible (no throw).

- [ ] **Step 1: Write the failing tests** with `createMockHost({ grants: ['rates:read'], ratesResult })`: `converts EUR to USD` (viewer `USD`, `ratesResult: { EUR: 0.92 }`, 13100 EUR cents → 14239 USD cents); `keeps the viewer currency unchanged`; `returns per-currency totals when a rate is missing` (viewer `EUR`, `{ USD: 1.08 }`, amounts EUR 1000 + CHF 500 → `converted: null`, `perCurrency: [{CHF,500},{EUR,1000}]`); `degrades when rates are unavailable` (`ratesResult: null`, foreign amount → `convert` returns null, no throw).
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add currency conversion via TREK exchange rates`.

---

### Task 8: Closet, categories and items

**Files:**
- Create: `src/server/closet/closetService.ts`, `src/server/ops/closetOps.ts`
- Modify: `src/server/index.ts` (register ops)
- Test: `Tests/server/closet/closetService.test.ts`

**Interfaces:**
- Consumes: Tasks 2–6.
- Produces (service functions take `(oc: OpContext, …)`; ops have the same names):
  - `ensureCloset(oc): Promise<{ id: string }>` — the actor's closet, created on first use.
  - `listClosets(oc): Promise<Array<{ id; ownerId; ownerName; isOwn; canEdit }>>` — own first, then shared via closet grant.
  - `getCloset(oc, { closetId, search?: string, includeArchived?: boolean, offset?: number, limit?: number /* default 200, max 500 */ }): Promise<{ categories: CategoryDto[]; items: ItemDto[]; total: number }>` — requires `canViewCloset`; search is case-insensitive over name/manufacturer/product.
  - `saveCategory(oc, { closetId, id?, name })`, `reorderCategories(oc, { closetId, orderedIds: string[] })`, `deleteCategory(oc, { id })` (items → `category_id NULL`) — require `canEditCloset`.
  - `saveItem(oc, { closetId, id?, name, manufacturer?, product?, categoryId?: string | null, weight: { value: number; unit: WeightUnit }, price?: { amount: number; currency: string } | null, url?: string, description?: string }): Promise<ItemDto>` — `canEditCloset`; `url` must be `http:`/`https:` or empty (else `bad_request`); weight stored via `toCentigrams`; price via `toCents` with the given currency.
  - `setArchived(oc, { id, archived: boolean })` — `canEditCloset`.
  - `deleteItem(oc, { id })` — `isClosetOwner`; one `tx` deletes the item, its `list_entries` and its `packed` rows.
  - `ItemDto = { id, closetId, categoryId, name, manufacturer, product, weightCg, price: Money | null, url, description, archived, inLists: Array<{ id; name }> /* only lists the viewer can edit */ }`, `CategoryDto = { id, name, sortOrder }`.

- [ ] **Step 1: Write the failing tests**: `creates the closet on first use only once`; `saves an item with weight in oz as centigrams` (10.2 oz → 28917); `rejects a javascript: url`; `closet grantee can edit and archive but not delete`; `stranger gets forbidden on getCloset`; `deleting a category moves items to uncategorized`; `deleteItem removes entries and packed rows`; `search finds by manufacturer case-insensitively`; `archived items are hidden unless includeArchived`; `inLists only shows lists the viewer can edit`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add closet, categories and items`.

---

### Task 9: Lists, entries and the list view

**Files:**
- Create: `src/server/lists/listService.ts`, `src/server/view/listView.ts`, `src/server/ops/listOps.ts`, `src/shared/types.ts`
- Test: `Tests/server/lists/listService.test.ts`, `Tests/server/view/listView.test.ts`

**Interfaces:**
- Consumes: Tasks 5–8.
- Produces in `src/shared/types.ts` (copied verbatim into plan 2):
  ```ts
  export interface Money { cents: number; currency: string }
  export interface PriceTotals { converted: Money | null; perCurrency: Money[] }
  export interface EntryView {
    itemId: string; name: string; manufacturer: string; product: string;
    quantity: number; wornQuantity: number; weightCg: number; lineWeightCg: number;
    price: { original: Money; converted: Money | null } | null; // unit price
    owner: { userId: number; name: string } | null;             // null = list owner's own item
    itemEditable: boolean; archived: boolean;
  }
  export interface CategoryGroup { name: string | null; entries: EntryView[]; weightCg: number; price: PriceTotals }
  export interface ListView {
    id: string; name: string; description: string; ownerId: number; ownerName: string;
    isOwner: boolean; canEdit: boolean; groups: CategoryGroup[];
    totals: { weightCg: number; wornCg: number; packCg: number; price: PriceTotals };
  }
  ```
- Produces services/ops: `myLists(oc): Promise<Array<{ id; name; ownerId; ownerName; isOwn; entryCount }>>` (own + list-granted); `createList(oc, { name, description? })`; `updateList(oc, { id, name?, description? })` (`canEditList`); `duplicateList(oc, { id })` (new list owned by the actor, same entries); `addEntry(oc, { listId, itemId })` (`canAddItemToList`; `INSERT … ON CONFLICT DO NOTHING`, quantity 1, worn 0); `updateEntry(oc, { listId, itemId, quantity?: number /* ≥1 */, wornQuantity?: number /* 0..quantity */ })` (lowering quantity clamps worn); `removeEntry(oc, { listId, itemId })`; `getListView(oc, { listId }): Promise<ListView>` (`canEditList`) and `buildListView(oc, listId, viewer: { userId; currency }, rates: RateTable): Promise<ListView>` (no access check; reused by trip exports).
- Grouping rules (from spec): group by category **name** resolved through the item's own closet; order = list owner's category `sort_order`, then unknown names alphabetically, then `null` (Uncategorized) last; entries inside a group by name. Weight totals: `weightCg = Σ weight_cg × quantity`, `wornCg = Σ weight_cg × worn_quantity`, `packCg = weightCg − wornCg`. Price totals via `RateTable.total` on `price_cent × quantity`; missing price counts as nothing.

- [ ] **Step 1: Write the failing tests**: `addEntry twice keeps one entry with quantity 1`; `worn is clamped when quantity drops` (q 3/w 3 → q 2 ⇒ w 2); `rejects wornQuantity above quantity`; `list grantee can rename but not delete`; `duplicateList copies entries to a list owned by the actor`; view: `groups by category name across closets` ("Innen" from closets of users 1 and 2 → one group), `orders groups by owner sort order, unknown alphabetically, uncategorized last`, `computes total, worn and pack weight` (tent 1200 g ×1, socks 50 g ×3 worn 1 → total 135000 cg, worn 5000, pack 130000), `marks foreign items with owner and itemEditable false for the list owner`, `shows archived entries flagged archived`, `price totals split per currency when a rate is missing`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add lists, entries and list view`.

---

### Task 10: List deletion with affected trips

**Files:**
- Modify: `src/server/lists/listService.ts`, `src/server/ops/listOps.ts`
- Test: `Tests/server/lists/deleteList.test.ts`

**Interfaces:**
- Produces: `listUsage(oc, { listId }): Promise<{ visibleTrips: Array<{ tripId: number; title: string; members: string[] }>; otherTripCount: number }>` (`isListOwner`; for each distinct `trip_id` in `assignments`, `ctx.trips.getById` — success → visible with assigned members' display names, refusal → counted in `otherTripCount`); `deleteList(oc, { listId })` (`isListOwner`; one `tx`: entries, assignments, packed rows of those assignments, grants, unredeemed share codes, the list).

- [ ] **Step 1: Write the failing tests** with mock trips (trip 10: owner 1; trip 20: owner 2 only): `names trips the owner can see and counts the others` (`visibleTrips` has trip 10, `otherTripCount === 1`); `deleteList removes assignments and packed rows`; `grantee cannot delete`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add list deletion with trip usage confirmation`.

---

### Task 11: Sharing

**Files:**
- Create: `src/server/sharing/sharingService.ts`, `src/server/ops/sharingOps.ts`
- Test: `Tests/server/sharing/sharingService.test.ts`

**Interfaces:**
- Produces: `createShareCode(oc, { resourceType: 'list' | 'closet', resourceId }): Promise<{ code: string; expiresAt: number }>` (owner only; `crypto.randomBytes`, Crockford base32 alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, grouped 5-5-5-5); `normalizeCode(raw: string): string` (uppercase, strip spaces/dashes, map `O→0`, `I→1`, `L→1`); `redeemCode(oc, { code }): Promise<{ resourceType; resourceId; name: string }>` (hash lookup; unknown, expired, used, or own resource → `AppError('bad_request', 'invalid_or_expired_code')` — one message for all; marks `redeemed_at` and inserts the grant in one `tx`; already granted → still success); `listShares(oc): Promise<{ outgoing: Array<{ grantId; resourceType; resourceId; resourceName; granteeName }>; incoming: Array<{ resourceType; resourceId; resourceName; ownerName }> }>`; `revokeGrant(oc, { grantId })` (resource owner only). Time comes from `oc.now()`.

- [ ] **Step 1: Write the failing tests**: `code has 20 base32 chars in 4 groups`; `redeems with lowercase, spaces and O/0 confusion`; `code is single use` (second redeem by user 3 → `invalid_or_expired_code`); `expires after 7 days` (now + 604 800 001 ms → invalid); `owner cannot redeem own code`; `stores only the hash` (no row contains the plain code); `revoke removes access` (after revoke `canEditList` false); `non-owner cannot revoke`; `listShares shows grantee names`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add share codes, grants and revocation`.

---

### Task 12: Trips, packed state and secret-guarded exports

**Files:**
- Create: `src/server/trips/tripService.ts`, `src/server/trips/bridge.ts`
- Modify: `src/server/index.ts` (exports, action `generateBridgeSecret`), `src/shared/types.ts`
- Test: `Tests/server/trips/tripService.test.ts`, `Tests/server/trips/bridge.test.ts`

**Interfaces:**
- Consumes: Tasks 5, 7, 9.
- Produces in `src/shared/types.ts`:
  ```ts
  export interface BridgeAuth { secret: string; userId: number; currency: string }
  export interface MemberOverview { userId: number; name: string; assignment: { listId: string; listName: string; available: boolean } | null; progress: { packed: number; total: number } | null }
  export interface PackViewResult { memberId: number; memberName: string; canTick: boolean; canChange: boolean; state: 'none' | 'unavailable' | 'ok'; list: ListView | null; packedItemIds: string[] }
  export interface ExportApi {
    tripOverview(a: BridgeAuth & { tripId: number }): Promise<{ members: MemberOverview[] }>;
    packView(a: BridgeAuth & { tripId: number; memberId: number }): Promise<PackViewResult>;
    assignableLists(a: BridgeAuth): Promise<Array<{ id: string; name: string; ownerName: string }>>;
    assignList(a: BridgeAuth & { tripId: number; listId: string }): Promise<{ ok: true }>;
    setPacked(a: BridgeAuth & { tripId: number; itemId: string; packed: boolean }): Promise<{ ok: true }>;
  }
  export type BridgeError = { error: 'bridge_not_configured' | 'bridge_secret_mismatch' | 'forbidden' | 'not_found' | 'bad_request'; message: string }
  ```
- Produces in `tripService.ts`: `tripMembers(ctx, tripId): Promise<Array<{ userId; name }>>` (owner from `trips.getById(tripId).user_id` + `trips.members(tripId)`; any refusal → `AppError('forbidden')`; names stored via `rememberUser`); `assertTripMember(ctx, tripId, userId)`.
- Rules: assignment `available` = `canEditList(member, listId)`; `progress.total` = entries of the list **now**, `packed` = packed rows whose item is still an entry; members without login simply never have an assignment; `assignList` requires trip membership and `canEditList`; upsert keeps packed rows; `setPacked` only for the actor's own assignment and only for items that are entries of that list; `canTick = memberId === userId && state === 'ok'`; `canChange = memberId === userId`.
- `bridge.ts`: `guard(ctx, args): BridgeAuth` — `ctx.config.bridgeSecret` empty → throw `{ error: 'bridge_not_configured' }`; `crypto.timingSafeEqual` on SHA-256 digests of both values, mismatch → `bridge_secret_mismatch`; `userId` positive integer, currency `^[A-Z]{3}$` else `EUR`. Each export returns either its result or a `BridgeError` object (exports cannot return HTTP status codes). `AppError` codes map 1:1.
- Action `generateBridgeSecret`: returns `{ ok: true, message: 'Bridge secret: ' + randomBytes(32).toString('base64url') + ' — paste it into both plugins.' }` (≤ 200 chars).

- [ ] **Step 1: Write the failing tests** (mock trip 10 owner 1, members [2]; config `{ bridgeSecret: 's3cret' }`): `refuses all exports without configured secret` (`bridge_not_configured`); `refuses a wrong secret` (`bridge_secret_mismatch`); `tripOverview lists owner and members with progress` (1 has list with 3 entries, 1 packed → `{ packed: 1, total: 3 }`; 2 → `assignment: null`); `stranger gets forbidden` (userId 3); `assignment becomes unavailable after revoking the list grant` (2 assigned 1's shared list, revoke → `available: false`, `packView.state === 'unavailable'`); `progress ignores deleted items` (delete one packed item → `{ packed: 0, total: 2 }`); `only the member can tick` (user 2 ticking 1's item → forbidden); `cannot tick an item that is not in the list`; `members removed from the trip disappear from the overview`; `generateBridgeSecret returns a 43-char base64url value`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add trip assignments, packed state and bridge exports`.

---

### Task 13: Lifecycle (user erasure, export, trip deletion)

**Files:**
- Create: `src/server/lifecycle.ts`
- Modify: `src/server/index.ts` (`deleteUserData`, `exportUserData`, `events: [{ on: 'trip:deleted', … }]`)
- Test: `Tests/server/lifecycle.test.ts`

**Interfaces:**
- Produces: `deleteUserData(db: Db, userId: number): Promise<void>` — idempotent; removes the user's closet, categories, items, `list_entries` pointing to those items (in all lists), their `packed` rows, owned lists with entries/assignments/packed/grants/codes, grants where grantee = user, assignments/packed of the user, codes created by the user, `import_batches`, the `users` row. Split into several `tx` calls of ≤ 100 statements (delete by `closet_id`/`owner_id` subqueries, not row by row). `exportUserData(db, userId): Promise<{ closet; categories; items; lists; entries; grants; assignments; packed }>`. `onTripDeleted(db, tripId)` deletes `assignments` and `packed` for that trip.

- [ ] **Step 1: Write the failing tests** via `host.run(def)` where possible plus direct calls with the harness db: `erases everything of the user and their items from other lists`; `running deleteUserData twice does not throw`; `keeps other users' data`; `export contains the user's items and lists`; `trip:deleted removes assignments and packed rows of that trip only`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add user data erasure, export and trip cleanup`.

---

### Task 14: LighterPack parser, fixture conversion and import

**Files:**
- Create: `src/shared/lighterpack.ts`, `scripts/convert-packstack-fixture.mjs`, `src/server/import/importService.ts`, `src/server/ops/importOps.ts`
- Modify: `Tests/Fixtures/inventory.csv` (converted in place)
- Test: `Tests/shared/lighterpack.test.ts`, `Tests/server/import/importService.test.ts`

**Interfaces:**
- Produces:
  - `interface ImportRow { line: number; name: string; category: string; description: string; quantity: number; weightCg: number; url: string; priceCents: number | null; worn: boolean }`
  - `parseLighterPack(csv: string): { rows: ImportRow[]; errors: Array<{ line: number; message: string }> }` — papaparse with `header: true`, required headers `Item Name, Category, desc, qty, weight, unit, url, price, worn, consumable` (case-insensitive, trimmed; missing header → single error, no rows); weight via `parseDecimal` + `parseUnit`; `qty` empty → 1; `worn` truthy when non-empty and not `0`/`false`; empty name → row error; non-http(s) url → url dropped plus row warning in `errors`.
  - Import ops (batch ≤ 25 rows; body `{ importId: string /*uuid*/, batchNo: number, currency: string, rows: ImportRow[] }`):
    - `importIntoCloset(oc, batch)` — actor's own closet; categories resolved/created **before** the batch `tx` (`ON CONFLICT (closet_id, name) DO NOTHING`, then re-read); one item per row; `qty`/`worn` ignored.
    - `importIntoList(oc, batch & { listId })` — `canEditList`; match item in the actor's own closet by `lower(trim(name))` + category name, not archived, first match; else create; upsert entry with `quantity = max(1, qty)`, `worn_quantity = worn ? quantity : 0` (existing entry overwritten).
    - Both: a repeated `(importId, batchNo)` returns the first result without writing (`import_batches`); result `{ created: number; matched: number }`.
  - `closetIsEmpty(oc): Promise<boolean>` op for the preview warning.

- [ ] **Step 1: Write and run `scripts/convert-packstack-fixture.mjs`** (papaparse in/out) converting `Tests/Fixtures/inventory.csv` to the header above: `Item Name` ← `name`, `Category` ← `category`, `desc` ← non-empty of `manufacturer product` and `notes` joined by newline, `qty` ← `quantity` (empty → 1), `weight`/`unit`/`price` 1:1, `url` ← `product_url`, `worn` empty, `consumable` 1:1. Check: still 60 data rows (`papaparse` count), header line matches exactly.
- [ ] **Step 2: Write the failing tests**: parser: `parses the converted fixture into 60 rows without errors`; `reads "Black Diamond Distance Carbon FLZ" into desc of row "Backpack"` (first row); `converts 1 lb to 45359 cg`; `treats worn "Worn" as true and "" as false`; `reports a missing header`; `handles quoted multiline desc`. Service: `imports the fixture into an empty closet` (4 batches of ≤ 25 → 60 items, categories created once each); `list import matches existing items and creates missing ones` (import fixture into closet, then a 3-row CSV with 2 known + 1 new into a list → `matched 2, created 1`, closet grows by 1); `worn row sets worn_quantity to quantity`; `repeated batch is not applied twice`; `list grantee imports into the shared list with new items in the grantee's own closet`; `rejects more than 25 rows`.
- [ ] **Step 3: Run** → FAIL. **Step 4: Implement.** **Step 5: Run** → PASS.
- [ ] **Step 6: Commit** `[FEATURE] Add LighterPack CSV import into closet and lists` (includes the converted fixture).

---

### Task 15: UI shell, API client, i18n

**Files:**
- Create: `src/client/api.ts`, `src/client/i18n.ts`, `src/client/format.ts`, `src/client/app.tsx`
- Modify: `src/client/main.tsx`, `src/client/index.html`
- Test: `Tests/client/i18n.test.ts`, `Tests/client/api.test.ts`

**Interfaces:**
- Produces:
  - `interface TrekContext { userId: number; user: { name: string }; locale: string; dir: 'ltr' | 'rtl'; formats: { currency: string; distanceUnit: 'km' | 'mi' | string } }` (read from `trek.onContext`; `distanceUnit` `mi` → imperial).
  - `call<T>(op: string, input: unknown): Promise<T>` — `trek.invoke('/' + op, { method: 'POST', body: { currency, input } })`; error body → `throw new ApiError(code, message)`; `currency` from the current context.
  - `t(key: MessageKey, vars?: Record<string, string | number>): string` with `de` and `en` dictionaries (type-checked: both define every key).
  - `app.tsx`: layout with sidebar (My lists · Closet [my closet, shared closets] · Shares · Redeem code) and content; `dir` applied on `<html>`; navigation state kept in `trek.session` under `nav`.
  - Tab/page title: "Gear Closet" / "Ausrüstung".

- [ ] **Step 1: Write the failing tests**: `de and en define the same keys`; `t interpolates vars`; `call posts currency and input and unwraps data` (stub `globalThis.trek.invoke`); `call throws ApiError with the server code`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Verify manually** with `npm run dev` → `http://localhost:4317/preview` shows sidebar in light and dark theme.
- [ ] **Step 6: Commit** `[FEATURE] Add UI shell, API client and translations`.

---

### Task 16: Closet view and item form

**Files:**
- Create: `src/client/views/ClosetView.tsx`, `src/client/views/ItemForm.tsx`
- Test: `Tests/client/ItemForm.test.tsx` (Vitest + `@testing-library/preact`, `jsdom`; add both as devDependencies)

**Interfaces:**
- Consumes: ops `listClosets`, `getCloset`, `saveItem`, `setArchived`, `deleteItem`, `saveCategory`, `reorderCategories`, `deleteCategory`, `myLists`, `addEntry`, `removeEntry`.
- Behaviour (spec "Closet view"): table columns name, manufacturer / product, category, weight (`formatWeight`), price (converted, original in `title`), in-lists; toolbar "+ item", search (debounced 250 ms, server-side), target-list `<select>`; with a target list each row shows a checkbox (tick = `addEntry`, untick = `removeEntry`); pagination 200 per page; category manager with drag & drop **and** up/down buttons; archive/unarchive; delete only shown when `isOwn`; read-only when `!canEdit`.
- `ItemForm`: fields per spec; weight input + unit `<select>` (g/kg/oz/lb, default g for metric, oz for imperial); price input + currency `<select>` preselected with `formats.currency`; validation messages for URL and decimals.

- [ ] **Step 1: Write the failing tests**: `ItemForm parses "12,5" g into weight 12.5 g on submit`; `preselects the context currency`; `rejects ftp:// url before submit`; `shows weight in oz when distanceUnit is mi`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Verify manually** in `/preview` with `dev-fixtures.json` (user 1): create, edit, archive, delete an item; tick into a list.
- [ ] **Step 6: Commit** `[FEATURE] Add closet view and item form`.

---

### Task 17: Lists view, list detail and import dialog

**Files:**
- Create: `src/client/views/ListsView.tsx`, `src/client/views/ListView.tsx`, `src/client/views/ImportDialog.tsx`
- Test: `Tests/client/ListView.test.tsx`, `Tests/client/ImportDialog.test.tsx`

**Interfaces:**
- Consumes: ops `myLists`, `createList`, `updateList`, `duplicateList`, `getListView`, `updateEntry`, `removeEntry`, `listUsage`, `deleteList`, `closetIsEmpty`, `importIntoCloset`, `importIntoList`; `parseLighterPack`.
- `ListView`: header (name, share state, "+ from closet" → closet view with this list as target, share button → Shares view prefilled, import), groups with per-category weight/price, inline quantity, worn control (0..quantity; one click toggles 0↔1), ✕ remove, owner badge on foreign items, archived badge; footer total / worn / pack weight / total price (`perCurrency` lines when `converted` is null). Delete asks via `trek.confirm` with `listUsage` text: visible trip titles + "also used in N trips of other people".
- `ImportDialog({ target: { kind: 'closet' } | { kind: 'list'; listId: string } })`: `<input type="file" accept=".csv,text/csv">` → `parseLighterPack` → preview (row count, categories, rows with errors, closet-not-empty warning for closet target) → currency `<select>` (preselected `formats.currency`) → sends batches of 25 with one `importId = crypto.randomUUID()`, sequential, retry a failed batch once with the same `batchNo`; shows created/matched totals.

- [ ] **Step 1: Write the failing tests**: `ListView renders per-currency totals when converted is null`; `worn click toggles between 0 and 1`; `delete confirmation names visible trips and counts others`; `ImportDialog sends 60 fixture rows in 3 batches of 25/25/10 with one importId`; `retries a failed batch with the same batchNo`; `warns when the closet is not empty`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Verify manually** in `/preview`: import `Tests/Fixtures/inventory.csv` into the closet, build a list, import into a list.
- [ ] **Step 6: Commit** `[FEATURE] Add list views and LighterPack import dialog`.

---

### Task 18: Shares and redeem views

**Files:**
- Create: `src/client/views/SharesView.tsx`, `src/client/views/RedeemView.tsx`
- Test: `Tests/client/SharesView.test.tsx`

**Interfaces:**
- Consumes: ops `createShareCode`, `listShares`, `revokeGrant`, `redeemCode`.
- `SharesView`: pick own list or closet → "create code" shows code + expiry (date in locale) with a copy button (`navigator.clipboard.writeText`, falls back to selecting the text); outgoing grants with revoke (`trek.confirm`); incoming shares. `RedeemView`: one input, normalizes on submit, success → navigate to the shared resource; `invalid_or_expired_code` → translated message.

- [ ] **Step 1: Write the failing tests**: `shows the code grouped and the expiry date`; `revoke asks for confirmation first`; `redeem shows the translated invalid message`.
- [ ] **Step 2–4:** run (FAIL) → implement → run (PASS).
- [ ] **Step 5: Commit** `[FEATURE] Add sharing and redeem views`.

---

### Task 19: README, screenshot and registry gates

**Files:**
- Create: `README.md`, `docs/screenshot.png`, `dev-fixtures.json`

**Interfaces:**
- README sections exactly: `## What it does`, `## Screenshots`, `## Permissions` (each of the six permission strings with one sentence why), `## Setup` (install, then admin generates the bridge secret via the action and enters the same value in `trek-packlist` and `trek-packlist-trip`; currency follows Settings → General → Language & region; LighterPack import how-to). ≥ 400 characters of prose; mention that no data leaves the instance.

- [ ] **Step 1: Write `README.md` and `dev-fixtures.json`** (user 1 "Sebastian", user 2 "Anna", trip 10).
- [ ] **Step 2: Capture** `npm i -D playwright && npx playwright install chromium && npx trek-plugin-sdk shot` after importing the fixture in dev → `docs/screenshot.png` (1600×900).
- [ ] **Step 3: Run** `npm run build && npm test && npm run lint && npm run typecheck && npx trek-plugin-sdk validate` → all pass, `validate` exits 0.
- [ ] **Step 4: Run** `npx trek-plugin-sdk pack --out /tmp/claude-…/scratchpad/trek-packlist.zip` (scratchpad path) → prints sha256; zip contains only `trek-plugin.json`, `README.md`, `LICENSE`, `package.json`, `server/`, `client/`.
- [ ] **Step 5: Commit** `[TASK] Add README, screenshot and dev fixtures`.
