#!/bin/bash
set -euo pipefail

echo "[default-site] starting..."

# Default Site 启动脚本：读取服务身份 + 内部密钥，然后启动 Next.js。
# 以 mosaic-site 用户运行（UID 1004）。

export MOSAIC_API_URL=http://127.0.0.1:8084/api
export MOSAIC_PORTAL_BASE_URL=http://127.0.0.1:8086

export MOSAIC_SERVICE_KEY=mosaic-default-site
export MOSAIC_SERVICE_IDENTITY_SECRET_FILE=/data/identities/mosaic-default-site/secret
export MOSAIC_INTERNAL_CALL_SECRET=$(cat /data/identities/consumer-default-site/MOSAIC_INTERNAL_CALL_SECRET)

cd /app/packages/default-site/packages/default-site
exec node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 8184
