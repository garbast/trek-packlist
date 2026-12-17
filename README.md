# Gear Closet

A personal gear closet for TREK, with packing lists built from it.

## What it does

Gear Closet keeps an inventory of everything you own for the outdoors. Each item has a category, a weight, an optional price and notes, and can be archived instead of deleted when you sell or retire it. From that closet you build packing lists. A list shows weight and price totals per category and overall, and shows total weight, worn weight and pack weight (total minus worn), so you can see what you actually carry on your back. Each price is stored with the currency it was entered in and shown converted into each viewer's own currency, using TREK's exchange rates. If a rate is missing, that amount is not converted and the totals are split per currency instead of silently mixing them.

You can bring existing gear over from LighterPack. The CSV export can be imported into your closet, or directly into a list, which creates the matching closet items on the way. Imports are processed in batches and can be retried safely without creating duplicates.

Lists and closets can be shared with other TREK users. The owner generates a single-use share code that is valid for 7 days and sends it to the other person, who redeems it on the Shares page. Expired, used or unknown codes are all answered the same way, and only a hash of the code is stored. The owner can revoke a share at any time, and the recipient can remove a share they no longer want; after either, only the owner can share it again. The Shares page shows who has access to your closet and lists, and the closets and lists shared with you, as cards.

A list share lets the recipient edit that list: its name and description, which items are on it, their quantities and worn counts. They can import a LighterPack CSV into it (new items are created in their own closet) and assign the list in their own trips. They can add items from their own closet and from the list owner's closet, which they can see but not change: editing or archiving the owner's items needs a closet share. A closet share lets the recipient view and edit all items and categories of that closet, create new items in it and archive items; only the closet owner can delete an item. Only the owner can delete a list, create share codes or revoke shares.

The companion plugin `trek-packlist-trip` adds a packing tab to the trip page. Trip members assign a list to a trip and tick off items as they pack them, and the trip overview shows the packing progress. The two plugins talk to each other through a shared bridge secret, see Setup.

All data stays on your TREK instance. The plugin makes no outbound network requests.

## Screenshots

![Gear Closet](docs/screenshot.png)

A packing list on TREK 5.3.0: items grouped by category with quantity, worn count, weight and price per item and per category.

## Offline

Some edits keep working when the connection drops, for example on a hut without reception:

- in a list: the quantity and worn count of an entry;
- in your own closet: archiving and unarchiving an item.

The change shows at once, including the recomputed weights and prices. The docked bar says "Offline – n changes waiting". Once the connection is back, the changes are sent on their own, in the order they were made. A change the server refuses (the list was deleted, access was revoked) is dropped, and one dialog lists every refused change. Offline, the closet search only searches the items already loaded. Everything else (adding or removing entries, editing items, categories, import, shares) needs a connection; those controls stay visible but say "Needs a connection".

Limits, set by how TREK hosts plugins:

- TREK has to be open, with the view loaded, before the connection drops. A plugin cannot start offline.
- Waiting changes live in the TREK tab. They survive switching views in this plugin, but are lost when TREK is closed before the connection returns.
- Switching between this plugin's views (closet, lists, a list) works offline for views opened once before. Leaving the plugin page for another TREK page does not: TREK needs the connection to show the plugin again. Changes still waiting are kept for the TREK tab and sent once the plugin is open again with a connection. Only a handful fit there (TREK allows 1 KB per plugin value); with more, the bar adds "not kept if TREK is closed" and they live in the open view only.

## Permissions

- `db:own`: stores closets, items, lists, entries, share codes and assignments in the plugin's own database tables.
- `db:read:trips`: checks that a user is a member of a trip before a list can be assigned to it or shown there.
- `db:read:users`: resolves the display names of the trip owner and members for the trip views; list owners and share recipients are named from the plugin's own name cache.
- `rates:read`: reads the instance exchange rates to convert prices into the viewer's currency.
- `hook:user-data`: exports and deletes a user's closet, lists and shares when TREK processes a GDPR request.
- `events:subscribe`: reacts to trip deletion by removing the list assignments of that trip.

The plugin requests no outbound network permission and sends no data off the instance.

## Setup

1. Install the plugin from the TREK admin plugin page. It requires TREK 5.3.0 or newer.
2. To use the trip tab, install `trek-packlist-trip` as well. In the instance settings of Gear Closet, run the action "Generate bridge secret". Copy the generated value and paste the same value into the `bridgeSecret` setting of both `trek-packlist` and `trek-packlist-trip`. Without it, the trip plugin cannot read lists.
3. Each user's currency setting under Settings, General, Language and region is the default for new prices. Every price keeps the currency it was entered in and is shown converted into each viewer's currency via TREK's exchange rates; no plugin setting is needed.
4. To import from LighterPack, open your list on lighterpack.com and use "Export to CSV". In Gear Closet, open Import in your closet to import into the closet, or in a list to import into that list (missing items are created in your closet). Select the CSV file; the dialog shows row and category counts and any problem rows. Pick the currency and confirm with Import. Interrupted imports can be resumed.

## Development

```bash
npm install
npm run dev        # builds and starts the SDK dev server on http://localhost:4317
npm test           # vitest, SQLite harness
make test          # vitest on SQLite and on the test instance's Postgres (both plugins)
npm run lint && npm run typecheck
npm run pack       # builds and writes the release zip
```

End-to-end tests and the store screenshots run against a local TREK instance behind Traefik at https://trek.localhost; see [dev/test-instance/README.md](dev/test-instance/README.md).

`server/index.js` and `client/index.html` are generated by `npm run build` and committed, because the registry packs the repository tree at the release commit. `dev-fixtures.json` seeds two users and a trip for the dev server.
