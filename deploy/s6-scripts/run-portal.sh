#!/bin/bash
set -euo pipefail

echo "[portal] starting..."

# Portal 启动脚本：读取服务身份文件 + 内部密钥，然后启动 Portal。
# 以 mosaic-portal 用户运行（UID 1002）。

export MOSAIC_API_URL=http://127.0.0.1:8084/api
export MOSAIC_SITE_URL=http://127.0.0.1:8184
export MOSAIC_ADMIN_BASE_URL=http://127.0.0.1:8090
export MOSAIC_PORTAL_BASE_URL=http://127.0.0.1:8086
export MOSAIC_PORTAL_TRUST_PROXY=${MOSAIC_PORTAL_TRUST_PROXY:-true}
export MOSAIC_MCP_UPSTREAM_TIMEOUT_MS=${MOSAIC_MCP_UPSTREAM_TIMEOUT_MS:-120000}

# 服务身份（Core 派生后经 fix-identity-perms chown 给 portal）
export MOSAIC_SERVICE_KEY=mosaic-portal
export MOSAIC_SERVICE_IDENTITY_SECRET_FILE=/data/identities/mosaic-portal/secret

# 内部调用密钥（init-secrets 分发到 consumer-portal 目录）
export MOSAIC_INTERNAL_CALL_SECRET=$(cat /data/identities/consumer-portal/MOSAIC_INTERNAL_CALL_SECRET)

cd /app/packages/portal/packages/portal
exec node dist/main.js
