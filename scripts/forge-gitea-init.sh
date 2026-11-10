#!/usr/bin/env bash
# 内置 forge(Gitea)无头初始化(部署控制面任务 7.1)。
#
# 幂等可重复:管理员已存在则跳过建号;token 每次运行重新签发并覆盖写入
# 本地 git 忽略的 env 文件(默认 .env.forge.local),终端只回显变量名与路径,
# 不打印任何凭据。
#
# 用法:
#   FORGE_ADMIN_USER=admin FORGE_ADMIN_PASSWORD='...' FORGE_ADMIN_EMAIL=a@b.c \
#     bash scripts/forge-gitea-init.sh
#
# 可选:
#   FORGE_URL            Gitea 地址(默认 http://127.0.0.1:3000)
#   FORGE_TOKEN_OUT      token 落盘路径(默认 .env.forge.local)
#   FORGE_INIT_REPO      建仓名(可选,如 member-points)
#   FORGE_WEBHOOK_URL    webhook 目标(可选;同信任域自动注册)
#   FORGE_WEBHOOK_SECRET webhook 验签密钥(可选;只入 env 文件与 Gitea 配置)
set -euo pipefail

FORGE_URL="${FORGE_URL:-http://127.0.0.1:3000}"
FORGE_TOKEN_OUT="${FORGE_TOKEN_OUT:-.env.forge.local}"
FORGE_ADMIN_USER="${FORGE_ADMIN_USER:?need FORGE_ADMIN_USER}"
FORGE_ADMIN_PASSWORD="${FORGE_ADMIN_PASSWORD:?need FORGE_ADMIN_PASSWORD}"
FORGE_ADMIN_EMAIL="${FORGE_ADMIN_EMAIL:?need FORGE_ADMIN_EMAIL}"

say() { printf '[forge-init] %s\n' "$*"; }

# 0. 等 gitea 就绪(up -d 返回 ≠ 服务就绪;不等则建号/发 token 会连不上)
say "waiting for gitea healthz at $FORGE_URL ..."
i=0
until curl -fsS -m 3 "$FORGE_URL/api/healthz" >/dev/null 2>&1; do
  i=$((i + 2))
  if [ "$i" -ge 60 ]; then say "gitea health timeout after 60s"; exit 1; fi
  sleep 2
done
say "gitea ready"

# 1. 管理员(容器内 CLI,幂等:已存在则跳过)。-f 显式指定 CMS compose——
#    仓库根没有默认 compose 文件,裸 docker compose 会找不到配置。
#    -u git:镜像入口以 root 起再降权,exec 默认 root 会被 gitea CLI 拒绝。
COMPOSE="docker compose -f docker-compose.cms.yml --profile forge"
if $COMPOSE exec -T -u git gitea \
    gitea admin user list --admin 2>/dev/null | grep -q "$FORGE_ADMIN_USER"; then
  say "admin user exists, skip create"
else
  $COMPOSE exec -T -u git gitea \
    gitea admin user create --admin \
      --username "$FORGE_ADMIN_USER" \
      --password "$FORGE_ADMIN_PASSWORD" \
      --email "$FORGE_ADMIN_EMAIL" \
      --must-change-password=false
  say "admin user created"
fi

# 2. API token(写入 git 忽略的本地 env 文件;不回显)。
#    scopes 必填(Gitea 1.19+ 带域令牌,缺省 400 "access token must have a scope")。
TOKEN_NAME="mosaic-init-$(date +%Y%m%d%H%M%S)"
token_json=$(curl -fsS -u "$FORGE_ADMIN_USER:$FORGE_ADMIN_PASSWORD" \
  -X POST -H 'Content-Type: application/json' \
  -d "{\"name\":\"$TOKEN_NAME\",\"scopes\":[\"all\"]}" \
  "$FORGE_URL/api/v1/users/$FORGE_ADMIN_USER/tokens")
token=$(printf '%s' "$token_json" | sed -n 's/.*"sha1":"\([^"]*\)".*/\1/p')
if [ -z "$token" ]; then
  say "token issue failed"; exit 1
fi
umask 077
printf 'FORGE_TOKEN=%s\nFORGE_URL=%s\n' "$token" "$FORGE_URL" > "$FORGE_TOKEN_OUT"
say "api token written to $FORGE_TOKEN_OUT (FORGE_TOKEN, not printed)"

# 3. 可选:建仓
if [ -n "${FORGE_INIT_REPO:-}" ]; then
  curl -fsS -u "$FORGE_ADMIN_USER:$FORGE_ADMIN_PASSWORD" \
    -X POST -H 'Content-Type: application/json' \
    -d "{\"name\":\"$FORGE_INIT_REPO\",\"private\":true}" \
    "$FORGE_URL/api/v1/user/repos" >/dev/null
  say "repo $FORGE_INIT_REPO ensured"
fi

# 4. 可选:同信任域 webhook 自动注册(secret 只入 env 文件,不回显)
if [ -n "${FORGE_WEBHOOK_URL:-}" ] && [ -n "${FORGE_INIT_REPO:-}" ]; then
  umask 077
  printf 'FORGE_WEBHOOK_SECRET=%s\n' "${FORGE_WEBHOOK_SECRET:-}" >> "$FORGE_TOKEN_OUT"
  curl -fsS -u "$FORGE_ADMIN_USER:$FORGE_ADMIN_PASSWORD" \
    -X POST -H 'Content-Type: application/json' \
    -d "{\"type\":\"gitea\",\"config\":{\"url\":\"$FORGE_WEBHOOK_URL\",\"content_type\":\"json\",\"secret\":\"${FORGE_WEBHOOK_SECRET:-}\"},\"events\":[\"push\"],\"active\":true}" \
    "$FORGE_URL/api/v1/repos/$FORGE_ADMIN_USER/$FORGE_INIT_REPO/hooks" >/dev/null
  say "webhook registered on $FORGE_INIT_REPO (secret stored in $FORGE_TOKEN_OUT)"
fi

say "done. consume $FORGE_TOKEN_OUT via protected env; do not commit it"
