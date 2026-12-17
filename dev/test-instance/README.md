# Local TREK test instance

TREK 5.3.0 at **https://trek.localhost**, routed by the shared local router
([`dev/local-router`](../local-router/README.md)) with a mkcert certificate.
Used for end-to-end tests of `trek-packlist` and `trek-packlist-trip`.

## Make

From the repository root:

```bash
make up        # from any state, also a fresh clone: npm ci in both repos, .env, shared
               # router + certificate, containers, health check, build + deploy of both plugins
make restart   # restart an instance that is set up; data and installed plugins are kept
make down      # stop the instance; also the shared router if no other project uses it
make seed      # test data (also run by make up): no password prompt for admin and anna,
               # both closets with items and shared with each other, anna's list
               # "Wochenende Eifel" shared with admin, admin's "Hüttentour Allgäu" with anna
make test      # unit tests of both plugins, Gear Closet on SQLite and on this Postgres
make           # lists all targets (deploy, e2e, screenshots, status, logs, stop, reset)
```

Postgres always runs with the instance (on `127.0.0.1:55432`, also used by `make test`
in its own database `packlist`). TREK itself runs on SQLite unless the instance is
started with `make up ENGINE=postgres`; the choice is kept in `.engine` and switching
needs `make reset` first (TREK keeps its data per engine). On Postgres, TREK connects
as the non-superuser role `trek` (created by `postgres-init.sh` on the database's
first start); TREK refuses plugin databases on privileged roles.

`make deploy` logs in with
`ADMIN_PASSWORD` from `.env`, the e2e suites also use `ANNA_PASSWORD` for the second
user. TREK creates both accounts with "set a new password on first login" (the admin
seeder hard-codes it, there is no setting for it); `make seed` clears the flag by setting
the same password again, so the browser login goes straight in.

Requires `mkcert -install` once per machine (local CA in the trust stores); the router
warns while the CA is not trusted.

## Start (npm scripts)

```bash
npm run test-instance:setup   # .env with generated secrets (idempotent)
npm run test-instance:up      # shared router (local-router ensure), then Postgres and TREK (SQLite)
```

`setup` prints the admin login (`admin@trek.localhost`).

## Deploy and end-to-end tests

```bash
npm run deploy:test-instance   # builds, packs, uploads and activates both plugins, sets the bridge secret
npm run e2e                    # Playwright smoke suite (seeds user anna and trip "Alps 2027")
npm run e2e:screenshots        # store screenshots; run once after the smoke suite on a fresh instance
```

The trip plugin repo is expected next to this one (`../TREK-packlist-trip`, override
with `TRIP_REPO`). `e2e:screenshots` writes `docs/screenshot.png` in both repos.
TREK rate-limits logins, so the suites keep their sessions in `.sessions/`; a reset
deletes them.

## Files

- `compose.yaml` — Postgres and TREK; `TREK_DB_URL` (set by the Makefile) selects the engine.
- Routing: labels on the `trek` service, network `traefik` (external, shared); the
  certificate lives in the router's directory in the user profile, not here.
- `reset.sh` (`npm run test-instance:reset`) — stops the instance and deletes its state.
- Ignored: `.env`, `.engine`, `data/`, `uploads/`, `pgdata/`, `.sessions/`.
