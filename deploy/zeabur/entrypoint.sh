#!/bin/sh
set -eu
role="$1"
shift
node /usr/local/lib/mosaic-zeabur/check-env.mjs "$role"

if [ "$role" = core ]; then
    if [ "$(id -u)" = 0 ]; then
        # A newly attached platform volume may be root-owned and mask image permissions.
        # Only initialize the two fixed directories; never recursively rewrite existing data.
        test ! -L /data/sqlite && test ! -L /data/media
        mkdir -p /data/sqlite /data/media
        chown node:node /data/sqlite /data/media
        exec su-exec node "$0" "$role" "$@"
    fi
    export APP_PORT="$PORT"
    export APP_LISTEN_HOST=0.0.0.0
else
    export HOSTNAME=0.0.0.0
fi
exec "$@"
