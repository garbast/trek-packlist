#!/usr/bin/env bash
# Prepares the local test instance: mkcert certificate for trek.localhost and a
# .env with generated secrets. Idempotent: existing files are kept.
set -euo pipefail
cd "$(dirname "$0")"

for cmd in mkcert docker openssl; do
  command -v "$cmd" >/dev/null || { echo "Missing required tool: $cmd" >&2; exit 1; }
done

caroot="$(mkcert -CAROOT)"
if [ ! -f "$caroot/rootCA.pem" ]; then
  echo "mkcert has no local CA yet. Run 'mkcert -install' once (asks for your password)," >&2
  echo "then restart your browser and run this script again." >&2
  exit 1
fi

mkdir -p certs data uploads
if [ ! -f certs/trek.localhost.pem ]; then
  mkcert -cert-file certs/trek.localhost.pem -key-file certs/trek.localhost-key.pem trek.localhost
fi

# mkcert warns on every run while its CA is not in the trust stores; surface that clearly.
probe="$(mkcert -cert-file /dev/null -key-file /dev/null trek.localhost 2>&1 || true)"
if [[ "$probe" == *"not installed"* ]]; then
  echo "WARNING: the mkcert CA is not trusted yet. Run 'mkcert -install' once and restart the browser," >&2
  echo "otherwise https://trek.localhost shows a certificate error. (curl: --cacert \"$caroot/rootCA.pem\")" >&2
fi

if [ ! -f .env ]; then
  umask 077
  {
    echo "ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-24)"
    echo "ENCRYPTION_KEY=$(openssl rand -hex 32)"
    echo "POSTGRES_ADMIN_PASSWORD=$(openssl rand -hex 24)"
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 24)"
    echo "BRIDGE_SECRET=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=')"
  } > .env
fi

echo "Ready. Start with: npm run test-instance:up"
echo "Login: admin@trek.localhost / $(grep '^ADMIN_PASSWORD=' .env | cut -d= -f2)"
