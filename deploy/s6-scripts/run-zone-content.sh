#!/bin/bash
set -euo pipefail

export MOSAIC_API_URL=http://127.0.0.1:8084/api
export MOSAIC_PORTAL_BASE_URL=http://127.0.0.1:8086
export MOSAIC_SERVICE_KEY=zone-content
export MOSAIC_APP_ID=zone-content
export MOSAIC_SERVICE_IDENTITY_SECRET_FILE=/data/identities/zone-content/secret
export MOSAIC_INTERNAL_CALL_SECRET=$(cat /data/identities/consumer-zone-content/MOSAIC_INTERNAL_CALL_SECRET)
export MOSAIC_CONTENT_BLOG_CATEGORY=${MOSAIC_CONTENT_BLOG_CATEGORY:-blog}

cd /app/packages/zone-content/packages/zone-content
export HOSTNAME=127.0.0.1 PORT=8108
exec node server.js
