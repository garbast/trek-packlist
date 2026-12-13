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
make           # lists all targets (deploy, e2e, screenshots, status, logs, stop, reset)
```

The engine follows the existing state (`pgdata/` present → Postgres); start Postgres
with `make reset && make up ENGINE=postgres`. `make deploy` logs in with
`ADMIN_PASSWORD` from `.env`, the e2e suites also use `ANNA_PASSWORD` for the second
user: when TREK asks for a new password on the first login in the browser, put the new
one into `.env`.

Requires `mkcert -install` once per machine (local CA in the trust stores); the router
warns while the CA is not trusted.

## Start (npm scripts)

```bash
npm run test-instance:setup   # .env with generated secrets (idempotent)
npm run test-instance:up      # shared router (local-router ensure), then TREK
```

`setup` prints the admin login (`admin@trek.localhost`).

## PostgreSQL instead of SQLite

```bash
npm run test-instance:reset -- --yes   # fresh state per engine
npm run test-instance:up:postgres
```

TREK connects as the non-superuser role `trek` (created by `postgres-init.sh` on the
database's first start); TREK refuses plugin databases on privileged roles.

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

- `compose.yaml` — Traefik + TREK; `compose.postgres.yaml` — overlay adding Postgres.
- Routing: labels on the `trek` service, network `traefik` (external, shared); the
  certificate lives in the router's directory in the user profile, not here.
- `reset.sh` (`npm run test-instance:reset`) — stops the instance and deletes its state.
- Ignored: `.env`, `data/`, `uploads/`, `pgdata/`, `.sessions/`.
