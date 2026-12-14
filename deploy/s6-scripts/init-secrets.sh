#!/bin/bash
set -euo pipefail

# 首次启动生成密钥并初始化 PostgreSQL
umask 077

DATA_DIR=/data
PG_DATA=$DATA_DIR/postgres
PG_CREDS=$DATA_DIR/postgres-credentials
IDENTITIES=$DATA_DIR/identities
SQLITE_DIR=$DATA_DIR/sqlite

echo "[init-secrets] Starting initialization..."

# 创建目录
mkdir -p "$PG_DATA" "$PG_CREDS" "$IDENTITIES" "$SQLITE_DIR"
chown postgres:postgres "$PG_DATA"
chown mosaic-core:mosaic-core "$PG_CREDS" "$IDENTITIES" "$SQLITE_DIR"
chmod 700 "$PG_DATA" "$PG_CREDS"

# 生成密钥的辅助函数（hex 格式）
generate_secret() {
    local file=$1
    local length=${2:-64}
    if [ ! -f "$file" ]; then
        echo "[init-secrets] Generating $(basename "$file")..."
        openssl rand -hex $((length / 2)) > "$file.tmp"
        mv "$file.tmp" "$file"
        chmod 600 "$file"
    else
        echo "[init-secrets] $(basename "$file") already exists"
    fi
}

# 生成 base64 格式密钥（与 stack.sh 的 randomBytes(32).toString('base64') 一致）
generate_base64_secret() {
    local file=$1
    local bytes=${2:-32}
    if [ ! -f "$file" ]; then
        echo "[init-secrets] Generating $(basename "$file") (base64 ${bytes}B)..."
        openssl rand -base64 "$bytes" > "$file.tmp"
        mv "$file.tmp" "$file"
        chmod 600 "$file"
    else
        echo "[init-secrets] $(basename "$file") already exists"
    fi
}

# 生成 PG 密码（64-hex）
generate_secret "$PG_CREDS/platform-password" 64
generate_secret "$PG_CREDS/content-password" 64
generate_secret "$PG_CREDS/content-secret" 64
chown mosaic-core:mosaic-core "$PG_CREDS"/*

# 生成完整密钥集
generate_secret "$IDENTITIES/JWT_SECRET" 64
generate_secret "$IDENTITIES/CLIENT_USER_JWT_SECRET" 64
generate_secret "$IDENTITIES/CRYPTO_SECRET" 64
generate_secret "$IDENTITIES/SERVICE_TOKEN_SECRET" 64
generate_secret "$IDENTITIES/MOSAIC_INTERNAL_CALL_SECRET" 64
generate_base64_secret "$IDENTITIES/AUTH_SECRET_ENCRYPTION_KEY" 32
generate_base64_secret "$IDENTITIES/AUTH_IDENTIFIER_LOOKUP_KEY" 32
generate_secret "$IDENTITIES/MOSAIC_PREVIEW_SECRET" 64
chown mosaic-core:mosaic-core "$IDENTITIES"/*

# 按消费者分发共享密钥（与 compose 的环境变量注入等价，
# 但用文件 + 分 UID 属主实现隔离）：
# - portal / default-site / zone-content 需要 MOSAIC_INTERNAL_CALL_SECRET（目录请求内部头）
# - admin 需要 MOSAIC_PREVIEW_SECRET（预览）
distribute_secret() {
    local key=$1
    local consumer=$2
    local uid=$3
    local dir="$IDENTITIES/consumer-$consumer"
    mkdir -p "$dir"
    cp "$IDENTITIES/$key" "$dir/$key"
    chown -R "$uid:$uid" "$dir"
    chmod 700 "$dir"
    chmod 600 "$dir/$key"
}
distribute_secret MOSAIC_INTERNAL_CALL_SECRET portal 1002
distribute_secret MOSAIC_INTERNAL_CALL_SECRET default-site 1004
distribute_secret MOSAIC_INTERNAL_CALL_SECRET zone-content 1005
distribute_secret MOSAIC_PREVIEW_SECRET admin 1003

# 注意：不在此导出环境变量——s6 各服务以独立 UID 运行，
# 由各自的 run 脚本从身份文件读取（按 UID 隔离），
# 避免把主密钥放进所有服务共享的环境。

# 创建 PostgreSQL socket 目录
mkdir -p /run/postgresql
chown postgres:postgres /run/postgresql

# 初始化 PostgreSQL（如果 PG_DATA 为空）
if [ -z "$(ls -A "$PG_DATA")" ]; then
    echo "[init-secrets] Initializing PostgreSQL data directory..."
    su-exec postgres initdb -D "$PG_DATA" --auth-host=scram-sha-256 --auth-local=trust

    # 配置 PostgreSQL 只监听 127.0.0.1
    cat >> "$PG_DATA/postgresql.conf" <<EOF
listen_addresses = '127.0.0.1'
port = 5432
max_connections = 50
shared_buffers = 256MB
effective_cache_size = 1GB
maintenance_work_mem = 64MB
checkpoint_completion_target = 0.9
wal_buffers = 16MB
default_statistics_target = 100
random_page_cost = 1.1
effective_io_concurrency = 200
work_mem = 4MB
min_wal_size = 1GB
max_wal_size = 4GB
EOF

    # 启动 PostgreSQL 临时实例以创建数据库
    echo "[init-secrets] Starting temporary PostgreSQL instance..."
    su-exec postgres pg_ctl -D "$PG_DATA" -o "-c listen_addresses=127.0.0.1" -w start

    # 等待 PostgreSQL 就绪
    for i in {1..30}; do
        if su-exec postgres pg_isready -h 127.0.0.1 -p 5432 > /dev/null 2>&1; then
            break
        fi
        echo "[init-secrets] Waiting for PostgreSQL to be ready... ($i/30)"
        sleep 1
    done

    # 创建数据库和用户
    echo "[init-secrets] Creating mosaic_content database..."
    PLATFORM_PASS=$(cat "$PG_CREDS/platform-password")
    CONTENT_PASS=$(cat "$PG_CREDS/content-password")

    # 临时实例用 socket trust 连接（仅 initdb 阶段，仅限 postgres 超级用户）。
    # 建库完成后立即将 local 也改为 scram，避免任意本地进程免密以应用角色连库。
    su-exec postgres psql -h /run/postgresql -U postgres <<SQL
CREATE ROLE mosaic_platform LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '$PLATFORM_PASS';
CREATE ROLE mosaic_content LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '$CONTENT_PASS';
CREATE DATABASE mosaic_content OWNER mosaic_content;
REVOKE CONNECT ON DATABASE mosaic_content FROM PUBLIC;
SQL

    # 收紧 local 认证：仅允许 postgres 超级用户 trust，其余全部 scram-sha-256。
    # 应用角色（mosaic_content/mosaic_platform）此后必须凭密码连接，
    # 与「只有 Core 能读 PG 密码」的 UID 隔离设计一致。
    sed -i -E 's/^local[[:space:]]+all[[:space:]]+all[[:space:]]+trust/local   all             postgres                                trust\nlocal   all             all                                     scram-sha-256/' "$PG_DATA/pg_hba.conf"

    # 停止临时实例（s6 会启动正式实例）
    echo "[init-secrets] Stopping temporary PostgreSQL instance..."
    su-exec postgres pg_ctl -D "$PG_DATA" -m fast -w stop

    echo "[init-secrets] PostgreSQL initialized successfully"
else
    echo "[init-secrets] PostgreSQL data directory already initialized"
fi

echo "[init-secrets] Initialization complete"
