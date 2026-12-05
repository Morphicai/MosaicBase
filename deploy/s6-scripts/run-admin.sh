#!/bin/bash
set -euo pipefail

echo "[admin] starting..."

# Admin 启动脚本：读取预览密钥，然后启动 Next.js standalone。
# 以 mosaic-admin 用户运行（UID 1003）。

export MOSAIC_API_URL=http://127.0.0.1:8084/api
export MOSAIC_PORTAL_BASE_URL=http://127.0.0.1:8086
export MOSAIC_PREVIEW_SECRET=$(cat /data/identities/consumer-admin/MOSAIC_PREVIEW_SECRET)

cd /app/packages/mosaic-admin/packages/mosaic-admin
exec node server.js
