#!/bin/bash
set -euo pipefail

# Core 启动后派生的服务身份文件属主是 mosaic-core（0600），
# 各消费者服务以不同 UID 运行，无法读取。
# 本脚本在 wait-core 之后、portal/admin/site 启动前运行，
# 将各消费者的身份文件 chown 给对应 UID。
# 这是与 compose 的独立只读卷等价的单镜像机制。

IDENTITIES=/data/identities

fix_owner() {
    local service=$1
    local uid=$2
    local dir="$IDENTITIES/$service"
    if [ -f "$dir/secret" ]; then
        chown -R "$uid:$uid" "$dir"
        chmod 700 "$dir"
        chmod 600 "$dir/secret"
        echo "[fix-identity-perms] $service → UID $uid"
    else
        echo "[fix-identity-perms] WARN: $dir/secret not found (Core may not have derived it)"
    fi
}

fix_owner mosaic-portal 1002
fix_owner mosaic-default-site 1004
fix_owner zone-content 1005
# admin 当前不使用服务身份文件（仅用 MOSAIC_PREVIEW_SECRET），但保留扩展点
if [ -d "$IDENTITIES/mosaic-admin" ]; then
    fix_owner mosaic-admin 1003
fi

echo "[fix-identity-perms] done"
