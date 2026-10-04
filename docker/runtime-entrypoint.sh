#!/bin/sh
set -eu
role="${1:?Runtime role is required}"
node /app/docker/validate-runtime.mjs "$role"
case "$role" in
  api)
    node node_modules/typeorm/cli.js migration:run -f dist/ormconfig
    exec node dist/src/main.js
    ;;
  portal) exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p 8086 ;;
  admin) exec node node_modules/next/dist/bin/next start -H 0.0.0.0 -p 8082 ;;
  better-auth)
    node src/migrate.mjs
    exec node src/server.mjs
    ;;
  *) echo "Unknown runtime role: $role" >&2; exit 1 ;;
esac
