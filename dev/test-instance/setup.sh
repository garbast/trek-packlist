#!/usr/bin/env bash
# Prepares the local test instance: a .env with generated secrets and the data
# directories. Idempotent: existing files are kept. Routing and the certificate
# come from the shared local router (dev/local-router), see the Makefile.
set -euo pipefail
cd "$(dirname "$0")"

command -v openssl >/dev/null || { echo "Missing required tool: openssl" >&2; exit 1; }

mkdir -p data uploads

if [ ! -f .env ]; then
  umask 077
  {
    echo "ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-24)"
    # Second e2e user; the suffix satisfies TREK's password rules.
    echo "ANNA_PASSWORD=$(openssl rand -hex 10)Aa1!"
    echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
    echo "POSTGRES_ADMIN_PASSWORD=$(openssl rand -hex 24)"
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "BRIDGE_SECRET=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
  } > .env
fi

echo "Login: admin@trek.localhost / $(grep '^ADMIN_PASSWORD=' .env | cut -d= -f2)"
