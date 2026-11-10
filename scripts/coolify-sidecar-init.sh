#!/usr/bin/env bash
# Coolify 供应商 sidecar 引导(部署控制面开发闭环 Phase 0)。
#
# 幂等可重复:密钥只在首次生成,重复运行不重建、不覆盖已生成密钥;token 落盘文件
# 只在提供 COOLIFY_API_TOKEN 时写入。凭据只落 git 忽略的本地文件,终端只回显
# 变量名与路径,不打印任何凭据。
#
# 引导内容对齐 Coolify 官方 install.sh(2026-11-10 对 4.7.3):
#   数据目录布局 / source/.env 密钥生成规则 / id.root@host.docker.internal 密钥对。
# 与官方安装的差异:数据目录默认在仓库内 .deploy-sidecars/(不占系统 /data),
# 构建机是 compose 内的 ssh-target 容器而非宿主机本机。
#
# 用法:
#   bash scripts/coolify-sidecar-init.sh
#
# 可选环境变量:
#   COOLIFY_DATA_DIR    数据目录(默认 .deploy-sidecars/coolify,相对仓库根)
#   COOLIFY_URL         面板地址(默认 http://127.0.0.1:8000)
#   ROOT_USER_EMAIL / ROOT_USER_PASSWORD [/ ROOT_USERNAME]
#                       预定义 root 账号,跳过注册窗(密码策略:大小写+数字+符号;
#                       不提供则走面板注册窗,10 分钟 TTL,关了要等应用重开)。
#                       ⚠️ 邮箱域名必须有 DNS(含 MX/A)——Coolify 的 seeder 校验
#                       email:rfc,dns,.local/.test 等保留域会静默失败(root 不建,
#                       只在日志留 ERROR);示例 admin@example.com 的 null-MX 也过不了,
#                       用真实域名邮箱(2026-11-10 实测)。改值需重建容器而非 restart:
#                       restart 不重读 env_file,compose up -d --force-recreate 才生效。
#   COOLIFY_API_TOKEN   一次性 UI 步骤拿到的 API token(提供则落盘,不回显)
#   COOLIFY_TOKEN_OUT   token 落盘路径(默认 .env.coolify.local)
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

DATA="${COOLIFY_DATA_DIR:-.deploy-sidecars/coolify}"
case "$DATA" in /*) ;; *) DATA="$REPO_ROOT/$DATA" ;; esac
COMPOSE_FILE="docker-compose.deploy-sidecars.yml"
COOLIFY_URL="${COOLIFY_URL:-http://127.0.0.1:8000}"
COOLIFY_TOKEN_OUT="${COOLIFY_TOKEN_OUT:-.env.coolify.local}"

say() { printf '[coolify-init] %s\n' "$*"; }

# ── 1. 前置检查 ──────────────────────────────────────────────────
command -v docker >/dev/null || { say "docker not found"; exit 1; }
docker compose version >/dev/null 2>&1 || { say "docker compose v2 not found"; exit 1; }
command -v openssl >/dev/null || { say "openssl not found"; exit 1; }

# ── 2. 数据目录布局(官方同款) ───────────────────────────────────
mkdir -p "$DATA"/{source,ssh/keys,ssh-target,applications,databases,services,backups,images,proxy/dynamic,sentinel}

# ── 3. source/.env:密钥首次生成,幂等不覆盖 ──────────────────────
if [ ! -f "$DATA/source/.env" ]; then
  umask 077
  {
    printf 'APP_ID=%s\n' "$(openssl rand -hex 16)"
    printf 'APP_NAME=Coolify\n'
    printf 'APP_KEY=base64:%s\n' "$(openssl rand -base64 32 | tr -d '\n')"
    printf 'DB_USERNAME=coolify\n'
    printf 'DB_PASSWORD=%s\n' "$(openssl rand -base64 32 | tr -d '\n')"
    printf 'REDIS_PASSWORD=%s\n' "$(openssl rand -base64 32 | tr -d '\n')"
    printf 'PUSHER_APP_ID=%s\n' "$(openssl rand -hex 32)"
    printf 'PUSHER_APP_KEY=%s\n' "$(openssl rand -hex 32)"
    printf 'PUSHER_APP_SECRET=%s\n' "$(openssl rand -hex 32)"
    printf 'PUSHER_BACKEND_PORT=6001\n'
    printf 'REGISTRY_URL=docker.io\n'
  } > "$DATA/source/.env"

  # 预定义 root 账号(可选;与官方 ROOT_USER_* 语义一致,应用首启即建号跳过注册窗)
  if [ -n "${ROOT_USER_EMAIL:-}" ] && [ -n "${ROOT_USER_PASSWORD:-}" ]; then
    [ -n "${ROOT_USERNAME:-}" ] && printf 'ROOT_USERNAME=%s\n' "'$ROOT_USERNAME'" >> "$DATA/source/.env"
    printf 'ROOT_USER_EMAIL=%s\n' "'$ROOT_USER_EMAIL'" >> "$DATA/source/.env"
    printf 'ROOT_USER_PASSWORD=%s\n' "'$ROOT_USER_PASSWORD'" >> "$DATA/source/.env"
    say "root account predefined from env (registration window will be skipped)"
  else
    say "ROOT_USER_EMAIL/ROOT_USER_PASSWORD not set: use the panel registration window (10-min TTL)"
  fi
  say "secrets generated in $DATA/source/.env (values not printed)"
else
  say "$DATA/source/.env exists, keep secrets stable (skip generate)"
fi

# ── 4. 构建机密钥对:官方同名 id.root@host.docker.internal ────────
# 官方 localhost 服务器引用该文件名——同名生成后,PATCH 服务器 user=root/port 即可用,
# 不需要改任何密钥引用。公钥进 ssh-target 的 authorized_keys。
KEY="$DATA/ssh/keys/id.root@host.docker.internal"
if [ ! -f "$KEY" ]; then
  ssh-keygen -t ed25519 -a 100 -f "$KEY" -q -N "" -C coolify
  rm -f "$KEY.pub"                                  # 官方同款:不留 .pub,只留私钥
  say "build-server keypair generated (private key only, comment 'coolify')"
fi
ssh-keygen -y -f "$KEY" > "$DATA/ssh-target/authorized_keys"
chmod 600 "$DATA/ssh-target/authorized_keys"
chown -R 9999:9999 "$DATA" 2>/dev/null || true      # 官方 set_coolify_directory_permissions 同款(容器 uid)

# ── 5. 拉起栈(独立 compose 项目) ────────────────────────────────
# 镜像已在则跳过构建(幂等重跑不重复构建;预置/传输来的镜像直接生效)。
BUILD_FLAG="--build"
if [ "${COOLIFY_FORCE_BUILD:-0}" != "1" ] && docker image inspect mosaic/coolify-ssh-target:latest >/dev/null 2>&1; then
  BUILD_FLAG=""
  say "ssh-target image present, skip build (COOLIFY_FORCE_BUILD=1 to force)"
fi
say "starting sidecar stack (image ${COOLIFY_IMAGE:-docker.io/coollabsio/coolify}:${COOLIFY_IMAGE_TAG:-4.7.3})"
COOLIFY_DATA_DIR="$DATA" docker compose -f "$COMPOSE_FILE" --env-file "$DATA/source/.env" up -d $BUILD_FLAG

# ── 6. 等健康(官方 healthcheck 同口径:/api/health;首启含迁移+自建 proxy/sentinel,放宽到 300s) ──
say "waiting for panel health at $COOLIFY_URL/api/health ..."
i=0
until curl -fsS -m 3 "$COOLIFY_URL/api/health" >/dev/null 2>&1; do
  i=$((i + 2))
  if [ "$i" -ge 300 ]; then
    say "health timeout after 300s; check: docker compose -f $COMPOSE_FILE logs coolify"
    exit 1
  fi
  sleep 2
done
say "panel healthy"

# ── 7. 一次性 UI 步骤 + token 落盘 ───────────────────────────────
if [ -n "${COOLIFY_API_TOKEN:-}" ]; then
  umask 077
  printf 'COOLIFY_URL=%s\nCOOLIFY_API_TOKEN=%s\n' "$COOLIFY_URL" "$COOLIFY_API_TOKEN" > "$COOLIFY_TOKEN_OUT"
  say "api token written to $COOLIFY_TOKEN_OUT (COOLIFY_API_TOKEN, not printed)"
else
  cat <<EOF
[coolify-init] one-time UI steps (API token is UI-only, no headless channel by design):
  1. open $COOLIFY_URL —— 登录 root(预定义过账号则直接登录;否则先走注册窗)
  2. Settings → 开启 API(instanceSettings->is_api_enabled)
  3. 创建 API token,落盘(不进对话/仓库):
       printf 'COOLIFY_URL=%s\nCOOLIFY_API_TOKEN=<token>\n' '$COOLIFY_URL' > $COOLIFY_TOKEN_OUT
     或重新运行:COOLIFY_API_TOKEN=<token> bash scripts/coolify-sidecar-init.sh
[coolify-init] build-server wiring (后续接 Target/应用时用):
  host=ssh-target  port=22  user=root
  private key: $KEY
  (面板 localhost 服务器 PATCH user=root 即指向 ssh-target,同 2026-11-06 实测路径)
EOF
fi

say "done. consume $COOLIFY_TOKEN_OUT via protected env; do not commit it"
