#!/bin/bash
set -euo pipefail

# Migrate a Mosaic Base installation from single-image to multi-container mode.
#
# Single-image registers services with loopback addresses (127.0.0.1:8184 etc).
# Multi-container needs Docker service names (default-site:8184 etc).
# This script updates the service catalog rows through the management API.
#
# Usage:
#   deploy/migrate-single-to-multi.sh --api http://localhost:8084 --token <admin-jwt>
#
# Prerequisites:
#   1. Back up the data volume first (see docs/SELF_HOSTING.md backup section).
#   2. Stop the single-image container.
#   3. Start the multi-container stack with the same /data volume mounted.
#   4. Run this script against the new Core instance.

API=""
TOKEN=""
DRY_RUN=false

while [ $# -gt 0 ]; do
    case "$1" in
        --api) API="$2"; shift 2 ;;
        --token) TOKEN="$2"; shift 2 ;;
        --dry-run) DRY_RUN=true; shift ;;
        *) echo "Unknown option: $1" >&2; exit 1 ;;
    esac
done

if [ -z "$API" ] || [ -z "$TOKEN" ]; then
    echo "Usage: $0 --api <core-api-url> --token <admin-jwt> [--dry-run]" >&2
    echo "Example: $0 --api http://localhost:8084/api --token eyJ..." >&2
    exit 1
fi

API="${API%/}"

# Address mapping: single-image loopback → multi-container service name
declare -A MAPPING=(
    ["http://127.0.0.1:8184"]="http://default-site:8184"
    ["http://localhost:8184"]="http://default-site:8184"
    ["http://127.0.0.1:8090"]="http://admin:8090"
    ["http://localhost:8090"]="http://admin:8090"
    ["http://127.0.0.1:8086"]="http://portal:8086"
    ["http://localhost:8086"]="http://portal:8086"
    ["http://127.0.0.1:8084"]="http://core:8084"
    ["http://localhost:8084"]="http://core:8084"
)

echo "=== Mosaic single-image → multi-container migration ==="
echo "API: $API"
echo "Dry run: $DRY_RUN"
echo ""

# List all services
echo "[1/3] Fetching service catalog..."
SERVICES=$(curl -sf "$API/manage/service-ops/services" -H "Authorization: Bearer $TOKEN")
if [ -z "$SERVICES" ]; then
    echo "ERROR: cannot fetch service catalog (check API URL and token)" >&2
    exit 1
fi

# Extract service keys and baseUrls
KEYS=$(echo "$SERVICES" | python3 -c "
import json, sys
data = json.load(sys.stdin)
rows = data.get('data', [])
for row in rows:
    key = row.get('key', '')
    base = row.get('baseUrl', '')
    if key and base:
        print(f'{key}\t{base}')
")

UPDATED=0
SKIPPED=0

echo "[2/3] Updating service addresses..."
while IFS=$'\t' read -r key baseUrl; do
    [ -z "$key" ] && continue

    newUrl=""
    for old in "${!MAPPING[@]}"; do
        if [ "$baseUrl" = "$old" ] || [[ "$baseUrl" == "$old/"* ]]; then
            newUrl="${MAPPING[$old]}${baseUrl#$old}"
            break
        fi
    done

    if [ -z "$newUrl" ]; then
        echo "  SKIP  $key → $baseUrl (no mapping needed)"
        SKIPPED=$((SKIPPED + 1))
        continue
    fi

    echo "  UPDATE $key: $baseUrl → $newUrl"

    if [ "$DRY_RUN" = false ]; then
        # Get current service entry to preserve all fields
        CURRENT=$(curl -sf "$API/manage/service-ops/services/$key" -H "Authorization: Bearer $TOKEN")
        REVISION=$(echo "$CURRENT" | python3 -c "import json,sys; d=json.load(sys.stdin).get('data',{}); print(d.get('revision', d.get('expectedRevision', 0)))")

        RESULT=$(curl -sf -X PUT "$API/manage/service-ops/services/$key" \
            -H "Authorization: Bearer $TOKEN" \
            -H "Content-Type: application/json" \
            -d "$(echo "$CURRENT" | python3 -c "
import json, sys
d = json.load(sys.stdin).get('data', {})
d['baseUrl'] = '$newUrl'
d['expectedRevision'] = d.get('revision', 0)
print(json.dumps(d))
")")

        if echo "$RESULT" | python3 -c "import json,sys; exit(0 if json.load(sys.stdin).get('code') == 200 else 1)" 2>/dev/null; then
            echo "    ✓ updated (revision $REVISION)"
        else
            echo "    ✗ update failed: $RESULT" >&2
        fi
    fi

    UPDATED=$((UPDATED + 1))
done <<< "$KEYS"

echo ""
echo "[3/3] Summary:"
echo "  Updated: $UPDATED"
echo "  Skipped: $SKIPPED"
echo ""

if [ "$DRY_RUN" = true ]; then
    echo "This was a dry run. Re-run without --dry-run to apply changes."
else
    echo "Migration complete. Verify:"
    echo "  - Portal routes work (browser access to Portal origin)"
    echo "  - MF registry and preview entries resolve"
    echo "  - Run: node deploy/probe.mjs --json"
fi
