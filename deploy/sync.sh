#!/bin/bash
# 把 Mosaic CMS 源码增量同步到另一台 Docker 主机(阶段验证机/服务器)。
# 只传 Docker 构建上下文需要的源文件:排除 node_modules/dist/.next/.git/本地 .env*,
# 因此体积小、增量快;远端不做 pnpm install,构建缓存由 Docker 层缓存承担。
#
# 用法(在本仓库根目录):
#   deploy/sync.sh user@host [远端仓库路径]      # 目标显式传入
#   MOSAIC_DEPLOY_SSH=user@host MOSAIC_DEPLOY_ROOT=/path deploy/sync.sh   # 或用环境变量
#   deploy/sync.sh user@host --dry-run          # 只看将传什么
#
# 秘密边界:本地 .env*(含 .env.auth-e2e.local)一律不传;远端 .env 由
# deploy/stack.sh 首次生成,不随代码更新覆盖。例外:`.env*.example` 是
# 可提交的配置契约模板(.gitignore 显式保留),必须随代码同步。
set -euo pipefail

SSH_HOST="${1:-${MOSAIC_DEPLOY_SSH:-}}"
[ -n "$SSH_HOST" ] || { echo "用法: deploy/sync.sh user@host [远端仓库路径]" >&2; exit 1; }
case "$SSH_HOST" in --dry-run) echo "用法: deploy/sync.sh user@host [远端仓库路径] [--dry-run]" >&2; exit 1 ;; esac
shift 2>/dev/null || true

REMOTE_ROOT=""
if [ "${1:-}" != "" ] && [ "${1:-}" != "--dry-run" ]; then
  REMOTE_ROOT="$1"; shift
fi
REMOTE_ROOT="${REMOTE_ROOT:-${MOSAIC_DEPLOY_ROOT:-}}"
[ -n "$REMOTE_ROOT" ] || { echo "缺少远端仓库路径(参数或 MOSAIC_DEPLOY_ROOT)" >&2; exit 1; }

DRY_FLAG=""
[ "${1:-}" = "--dry-run" ] && DRY_FLAG="-n"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# 与 .dockerignore 同口径:只传构建上下文,顺带带上 deploy/ 与验收文档。
# dry-run 加 -v 才能看到"将传什么"(rsync 无 -v 时静默)。
rsync -az --delete $DRY_FLAG ${DRY_FLAG:+-v} \
  --exclude '.git/' \
  --exclude 'node_modules/' \
  --exclude 'dist/' \
  --exclude 'build/' \
  --exclude '.next/' \
  --exclude '.turbo/' \
  --exclude '.cache/' \
  --exclude 'coverage/' \
  --exclude 'logs/' \
  --exclude 'data/' \
  --exclude 'backups/' \
  --exclude '*.sqlite' \
  --include '.env*.example' \
  --exclude '.env' \
  --exclude '.env.*' \
  --exclude '.env-*' \
  --exclude '.mx-env' \
  --exclude '.deploy-sidecars/' \
  --exclude '.auth/' \
  --exclude '*.pem' --exclude '*.key' --exclude '*.p12' --exclude '*.pfx' \
  --exclude 'tmp/' \
  "${ROOT}/" "${SSH_HOST}:${REMOTE_ROOT}/"

if [ -z "$DRY_FLAG" ]; then
  echo "synced -> ${SSH_HOST}:${REMOTE_ROOT}"
fi
