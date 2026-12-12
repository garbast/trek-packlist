#!/bin/sh
# Creates TREK's own non-superuser role on the database's first start
# (same layout as TREK's docker-compose.postgres.yml).
set -eu
if [ -z "${TREK_DB_PASSWORD:-}" ]; then
  echo 'POSTGRES_PASSWORD (the password of the role trek) is not set.' >&2
  exit 1
fi
psql -v ON_ERROR_STOP=1 --no-psqlrc --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  --set=password="$TREK_DB_PASSWORD" --set=database="$POSTGRES_DB" <<'SQL'
CREATE ROLE trek LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD :'password';
ALTER DATABASE :"database" OWNER TO trek;
ALTER SCHEMA public OWNER TO trek;
SQL
