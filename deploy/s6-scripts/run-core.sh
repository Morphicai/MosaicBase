#!/bin/bash
set -euo pipefail

echo "[core] starting..."

# Core 启动脚本：从身份文件读取密钥（仅 Core 可读的目录），然后启动 Core。
# 以 mosaic-core 用户运行（s6-setuidgid）。

IDENTITIES=/data/identities

# 读取主密钥集（这些文件属主 mosaic-core，0600）
export SERVICE_TOKEN_SECRET=$(cat "$IDENTITIES/SERVICE_TOKEN_SECRET")
export JWT_SECRET=$(cat "$IDENTITIES/JWT_SECRET")
export CLIENT_USER_JWT_SECRET=$(cat "$IDENTITIES/CLIENT_USER_JWT_SECRET")
export CRYPTO_SECRET=$(cat "$IDENTITIES/CRYPTO_SECRET")
export MOSAIC_INTERNAL_CALL_SECRET=$(cat "$IDENTITIES/MOSAIC_INTERNAL_CALL_SECRET")
export AUTH_SECRET_ENCRYPTION_KEY=$(cat "$IDENTITIES/AUTH_SECRET_ENCRYPTION_KEY")
export AUTH_IDENTIFIER_LOOKUP_KEY=$(cat "$IDENTITIES/AUTH_IDENTIFIER_LOOKUP_KEY")
export MOSAIC_PREVIEW_SECRET=$(cat "$IDENTITIES/MOSAIC_PREVIEW_SECRET")
export MOSAIC_CONTENT_SECRET=$(cat /data/postgres-credentials/content-secret)

# s6-overlay 默认不带 Docker ENV，显式导出部署所需的配置。
export MOSAIC_BUNDLED_DATABASE_SECRETS_DIR=/data/postgres-credentials
export MOSAIC_BOOTSTRAP_IDENTITY_DIR=/data/identities
export MOSAIC_SITE_URL=http://127.0.0.1:8184
export MOSAIC_MF_OFFICIAL_ROOT=/app/mf/official
export MOSAIC_MF_STORE=/data/sqlite/mf-artifacts
export POSTGRES_HOST=127.0.0.1
export POSTGRES_PORT=5432
export DATABASE_PROVIDER=${DATABASE_PROVIDER:-sqlite}
export SQLITE_DATABASE_PATH=${SQLITE_DATABASE_PATH:-/data/sqlite/platform.sqlite}
export STORAGE_PROVIDER=${STORAGE_PROVIDER:-local}
export STORAGE_DATA_DIR=${STORAGE_DATA_DIR:-/data/media}
export CACHE_PROVIDER=${CACHE_PROVIDER:-memory}
export AUTH_STATE_PROVIDER=${AUTH_STATE_PROVIDER:-database}
export DB_SYNCHRONIZE=${DB_SYNCHRONIZE:-false}
export APP_PORT=8084
export APP_LISTEN_HOST=127.0.0.1

# 等待内置 PostgreSQL 真正可连接（postgres 服务启动 ≠ 接受连接）。
# Core 的 media/content 初始化在 Nest 启动早期执行，必须等 PG 能完成 scram 认证。
# loadBundledDatabases 会从凭据文件注入 MOSAIC_CONTENT_POSTGRES_URL。
echo "[core] waiting for built-in PostgreSQL..."
CONTENT_PASS=$(cat /data/postgres-credentials/content-password)
for i in $(seq 1 60); do
    # 不仅检查 pg_isready，还要真正完成一次 scram 认证连接
    if PGPASSWORD="$CONTENT_PASS" psql -h 127.0.0.1 -p 5432 -U mosaic_content -d mosaic_content -c "SELECT 1" > /dev/null 2>&1; then
        echo "[core] PostgreSQL is ready (scram auth verified)"
        break
    fi
    if [ "$i" = "60" ]; then
        echo "[core] ERROR: PostgreSQL not ready after 60s" >&2
        exit 1
    fi
    sleep 1
done

echo "[core] MOSAIC_BUNDLED_DATABASE_SECRETS_DIR=$MOSAIC_BUNDLED_DATABASE_SECRETS_DIR"
echo "[core] POSTGRES_HOST=$POSTGRES_HOST"

# 验证 loadBundledDatabases 能正常工作
cd /app/packages/core
node -e "
import('/app/deploy/runtime/database.mjs').then(m => {
  try {
    m.loadBundledDatabases(process.env);
    console.log('[core] loadBundledDatabases OK, URL has password:', new URL(process.env.MOSAIC_CONTENT_POSTGRES_URL).password.length > 0);
  } catch(e) {
    console.error('[core] loadBundledDatabases FAILED:', e.message);
    process.exit(1);
  }
});
"

exec node /app/deploy/runtime/core.mjs
