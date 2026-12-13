#!/usr/bin/env bash
# Stops the test instance and deletes its state (TREK data, uploads, Postgres data,
# saved e2e sessions). Asks first unless called with --yes.
set -euo pipefail
cd "$(dirname "$0")"
if [ "${1:-}" != "--yes" ]; then
  read -r -p "Delete all test-instance data (data/, uploads/, pgdata/, .sessions/, .engine)? [y/N] " answer
  [ "$answer" = "y" ] || { echo "Aborted."; exit 1; }
fi
docker compose -f compose.yaml down --remove-orphans
# Container-owned files: remove them from inside a throwaway container.
docker run --rm -v "$PWD":/w alpine:3.20 sh -c 'rm -rf /w/data /w/uploads /w/pgdata /w/.sessions /w/.engine'
mkdir -p data uploads
echo "Reset done. Start again with: npm run test-instance:up && npm run deploy:test-instance"
