#!/bin/sh
set -eu
test -n "${RUSTFS_ACCESS_KEY:-}" || { echo 'RUSTFS_ACCESS_KEY: required' >&2; exit 1; }
rustfs_secret=${RUSTFS_SECRET_KEY:-}
test "${#rustfs_secret}" -ge 32 || { echo 'RUSTFS_SECRET_KEY: use at least 32 random characters' >&2; exit 1; }
case "${PORT:-9000}" in ''|*[!0-9]*) echo 'PORT: invalid port' >&2; exit 1 ;; esac
test "${PORT:-9000}" -ge 1 && test "${PORT:-9000}" -le 65535
export RUSTFS_ADDRESS="0.0.0.0:${PORT:-9000}"
export RUSTFS_VOLUMES=/data
if [ "$(id -u)" = 0 ]; then
    test ! -L /data && test ! -L /logs && test ! -L /data/.rustfs
    mkdir -p /data/.rustfs/events /data/.rustfs/audit /logs
    chown 10001:10001 /data /data/.rustfs /data/.rustfs/events /data/.rustfs/audit /logs
    exec su-exec rustfs "$0" "$@"
fi
exec /usr/local/bin/rustfs-upstream "$@"
