# Local TREK test instance

TREK 5.3.0 behind Traefik at **https://trek.localhost**, with a mkcert certificate.
Used for end-to-end tests of `trek-packlist` and `trek-packlist-trip`.

## Make

From the repository root:

```bash
make up        # from any state, also a fresh clone: npm ci in both repos, certificate/.env,
               # containers, health check, build + deploy of both plugins
make restart   # restart an instance that is set up; data and installed plugins are kept
make           # lists all targets (deploy, e2e, screenshots, status, logs, down, reset)
```

The engine follows the existing state (`pgdata/` present → Postgres); start Postgres
with `make reset && make up ENGINE=postgres`. `make deploy` logs in with
`ADMIN_PASSWORD` from `.env`, so keep the admin password unchanged in the instance.

## Start (npm scripts)

```bash
npm run test-instance:setup   # certificate + .env with generated secrets (idempotent)
npm run test-instance:up      # Traefik on 127.0.0.1:80/443, TREK behind it
```

`setup` prints the admin login (`admin@trek.localhost`). If it warns that the mkcert
CA is not trusted, run `mkcert -install` once and restart the browser.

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
- `traefik/dynamic.yaml` — router and TLS certificate.
- `reset.sh` (`npm run test-instance:reset`) — stops the instance and deletes its state.
- Ignored: `.env`, `certs/`, `data/`, `uploads/`, `pgdata/`, `.sessions/`.
