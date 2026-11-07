#!/bin/sh
set -eu
role="$1"
shift
node /usr/local/lib/mosaic-entry/check-env.mjs "$role"

if [ "$role" = core ] || [ "$role" = notes ]; then
    if [ "$(id -u)" = 0 ]; then
        # A newly attached platform volume may be root-owned and mask image permissions.
        # Only initialize the two fixed directories; never recursively rewrite existing data.
        if [ "$role" = core ]; then
            test ! -L /data/sqlite && test ! -L /data/media
            mkdir -p /data/sqlite /data/media
            chown node:node /data/sqlite /data/media
        else
            test ! -L /data/notes
            mkdir -p /data/notes
            chown node:node /data/notes
        fi
        exec su-exec node "$0" "$role" "$@"
    fi
    if [ "$role" = core ]; then
        export APP_PORT="$PORT"
        export APP_LISTEN_HOST=0.0.0.0
        # Read-compatible aliases (docs/ENVIRONMENT.md "Naming transition"): the canonical
        # name wins and is bridged to the names the current application code consumes.
        if [ -n "${MOSAIC_API_URL:-}" ]; then
            export OPTIMUS_API_BASE_URL="$MOSAIC_API_URL"
            export OPTIMUS_API_URL="$MOSAIC_API_URL"
        fi
        if [ -n "${DATABASE_SYNCHRONIZE:-}" ]; then
            export DB_SYNCHRONIZE="$DATABASE_SYNCHRONIZE"
        fi
    fi
else
    export HOSTNAME=0.0.0.0
    if [ -z "${MOSAIC_API_URL:-}" ] && [ -n "${OPTIMUS_API_URL:-}" ]; then
        export MOSAIC_API_URL="$OPTIMUS_API_URL"
    fi
fi
exec "$@"
