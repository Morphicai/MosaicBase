#!/bin/sh
set -eu
umask 077

runtime=/run/mosaic-database
administrator=/var/lib/postgresql/data/mosaic-bootstrap-password
mkdir -p "$runtime"
chown postgres:1000 "$runtime"
chmod 0750 "$runtime"

ensure_secret() {
    file="$1"
    if [ ! -s "$file" ]; then
        if [ -s "$PGDATA/PG_VERSION" ]; then
            printf >&2 '%s\n' 'Database credentials are missing for an existing PostgreSQL data volume. Restore its credentials before starting.'
            exit 1
        fi
        pending=$(mktemp "${file}.XXXXXX")
        od -An -v -tx1 -N32 /dev/urandom | tr -d ' \n' > "$pending"
        test "$(wc -c < "$pending" | tr -d ' ')" -eq 64
        mv "$pending" "$file"
    fi
}

ensure_secret "$administrator"
chown postgres "$administrator"
chmod 0600 "$administrator"
for key in platform-password content-password content-secret; do
    ensure_secret "$runtime/$key"
    chown postgres:1000 "$runtime/$key"
    chmod 0640 "$runtime/$key"
done

export POSTGRES_PASSWORD_FILE="$administrator"
exec /usr/local/bin/docker-entrypoint.sh postgres "$@"
