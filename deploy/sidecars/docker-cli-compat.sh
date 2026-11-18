#!/bin/sh
# Coolify chooses --timeout using the daemon version; an older sidecar CLI uses --time.
# Both CLIs accept -t. Preserve every other command and argument.
if [ "${1:-}" = stop ]; then
    case "${2:-}" in
        --timeout=*) timeout=${2#--timeout=}; shift 2; exec /usr/bin/docker stop -t "$timeout" "$@" ;;
        --timeout) shift 2; exec /usr/bin/docker stop -t "$@" ;;
    esac
fi
exec /usr/bin/docker "$@"
