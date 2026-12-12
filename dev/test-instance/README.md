# Local TREK test instance

TREK 5.3.0 behind Traefik at **https://trek.localhost**, with a mkcert certificate.
Used for end-to-end tests of `trek-packlist` and `trek-packlist-trip`.

## Start

```bash
npm run test-instance:setup   # certificate + .env with generated secrets (idempotent)
npm run test-instance:up      # Traefik on 127.0.0.1:80/443, TREK behind it
```

`setup` prints the admin login (`admin@trek.localhost`). If it warns that the mkcert
CA is not trusted, run `mkcert -install` once and restart the browser.

## PostgreSQL instead of SQLite

```bash
npm run test-instance:down
mv data data.sqlite && mv uploads uploads.sqlite && mkdir data uploads   # fresh state per engine
npm run test-instance:up:postgres
```

TREK connects as the non-superuser role `trek` (created by `postgres-init.sh` on the
database's first start); TREK refuses plugin databases on privileged roles.

## Files

- `compose.yaml` — Traefik + TREK; `compose.postgres.yaml` — overlay adding Postgres.
- `traefik/dynamic.yaml` — router and TLS certificate.
- Ignored: `.env`, `certs/`, `data/`, `uploads/`, `pgdata/`.
