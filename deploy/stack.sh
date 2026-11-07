#!/bin/bash
# Mosaic CMS 统一启停入口——适用于任何装有 Docker 的主机（开发机、阶段验证机、服务器）。
# 一条命令起停整个 CMS 组合（Core+Portal+Admin），不需要逐个服务手动启动。
#
# 常用命令:
#   deploy/stack.sh              # 构建(增量)+启动+健康等待+摘要  ★日常入口
#   deploy/stack.sh build        # 只构建镜像(增量,层缓存命中很快)
#   deploy/stack.sh status       # 看服务状态与健康
#   deploy/stack.sh logs [svc]   # 看日志(core/portal/admin)
#   deploy/stack.sh restart [svc]
#   deploy/stack.sh down         # 停止(保留数据卷)
#   deploy/stack.sh doctor       # 环境体检
#   deploy/stack.sh env          # 重新生成 .env(破坏性,旧密钥失效,默认拒绝)
#
# 首次运行自动在本目录生成 .env(600 权限,随机密钥,绝不打印值)；
# 生产部署请按 .env.cms.example 填真实域名/地址,再执行本脚本。
# 更新代码后重复运行本脚本即可:依赖层未变时增量构建只需分钟级。
set -euo pipefail

cd "$(dirname "$0")/.."
ROOT="$PWD"
COMPOSE="docker compose -f docker-compose.cms.yml"
ENV_FILE="$ROOT/.env"
WAIT_SECS="${MOSAIC_STACK_WAIT_SECS:-180}"

log() { printf '[stack] %s\n' "$*"; }
die() { printf '[stack] 失败: %s\n' "$*" >&2; exit 1; }

need_tools() {
    command -v docker >/dev/null || die "未找到 docker(确认 Docker/OrbStack 运行,且 PATH 含其安装目录)"
    docker compose version >/dev/null 2>&1 || die "未找到 docker compose v2"
}

# ── 环境变量:首次生成,之后不覆盖。密钥只写文件,不回显。 ──────────────
gen_env() {
    [ -e "$ENV_FILE" ] && die ".env 已存在。如确要重建密钥:deploy/stack.sh env(旧密文会无法解密)"
    rand() { node -e 'console.log(require("crypto").randomBytes(32).toString(process.argv[1]))' "$1"; }
    umask 077
    cat > "$ENV_FILE" <<EOF
# Mosaic CMS · $(date -u +%Y-%m-%dT%H:%M:%SZ) 自动生成
# 本文件含密钥,权限 600;不要提交、不要打印、不要外传。
# 密钥必须在重建/升级间保持稳定,否则加密数据无法解密。
# 生产部署:另按 .env.cms.example 把下方地址改为真实域名。
CACHE_PROVIDER=memory
AUTH_STATE_PROVIDER=database
JWT_SECRET=$(rand base64url)
CLIENT_USER_JWT_SECRET=$(rand base64url)
CRYPTO_SECRET=$(rand base64url)
SERVICE_TOKEN_SECRET=$(rand base64url)
OPTIMUS_INTERNAL_CALL_SECRET=$(rand base64url)
AUTH_SECRET_ENCRYPTION_KEY=$(rand base64)
AUTH_IDENTIFIER_LOOKUP_KEY=$(rand base64)
MOSAIC_PREVIEW_SECRET=$(rand base64url)
MOSAIC_BIND_HOST=127.0.0.1
MOSAIC_CORE_PORT=8084
MOSAIC_PORTAL_PORT=8086
MOSAIC_ADMIN_PORT=8090
SITE_DOMAIN=http://localhost:8090
SITE_PUBLIC_URL=http://localhost:8086
MOSAIC_ADMIN_PUBLIC_URL=http://localhost:8090
MOSAIC_PORTAL_PUBLIC_URL=http://localhost:8086
MOSAIC_AUTH_PUBLIC_ORIGIN=http://localhost:8086
MOSAIC_DEFAULT_COMPOSITION=true
MOSAIC_SITE_APP_ID=mosaic-site
MOSAIC_SITE_SERVICE_KEY=mosaic-site
EOF
    chmod 600 "$ENV_FILE"
    log ".env 已生成(600 权限,密钥不回显)。此文件不可提交仓库。"
}

# ── 健康等待:core/portal/admin 三者就绪才算成功 ───────────────────────
health_url() {
    case "$1" in
        core)   echo "http://127.0.0.1:8084/api/setup/status" ;;
        portal) echo "http://127.0.0.1:8086/api/health" ;;
        admin)  echo "http://127.0.0.1:8090/api/health" ;;
    esac
}

# curl 失败时 %{http_code} 仍会输出 000,不能再 || echo 000 拼接(曾打印 000000)。
health_code() {
    local c
    c=$(curl -s -m 3 -o /dev/null -w '%{http_code}' "$(health_url "$1")" 2>/dev/null) || true
    echo "${c:-000}"
}

wait_healthy() {
    local deadline=$(( $(date +%s) + WAIT_SECS ))
    local svc code
    log "等待服务就绪(最长 ${WAIT_SECS}s)…"
    while [ "$(date +%s)" -lt "$deadline" ]; do
        local all=1
        for svc in core portal admin; do
            code=$(health_code "$svc")
            [ "$code" = "200" ] || { all=0; printf '[stack]   %s … %s\n' "$svc" "$code"; }
        done
        if [ "$all" = "1" ]; then log "三个服务全部就绪"; return 0; fi
        sleep 5
    done
    die "等待超时(${WAIT_SECS}s)。用 deploy/stack.sh logs core 查看原因"
}

summary() {
    local st
    st=$($COMPOSE ps --format 'table {{.Service}}\t{{.Status}}' 2>/dev/null | tail -n +2)
    printf '\n[stack] 当前状态:\n%s\n\n' "$st"
    cat <<'EOF'
[stack] 入口:
  管理后台   http://localhost:8090        (/setup 首次初始化管理员)
  Portal    http://localhost:8086
  Core API  http://127.0.0.1:8084/api
  自动化探针 deploy/probe.mjs             (P0 基础面无需身份源)
[stack] 下一步:打开管理后台 /setup 建管理员,或运行探针。
EOF
}

# ── 子命令 ─────────────────────────────────────────────────────────────
cmd="${1:-up}"
shift 2>/dev/null || true

case "$cmd" in
    doctor)
        need_tools
        log "docker:  $(docker --version)"
        log "compose: $(docker compose version --short 2>/dev/null || docker compose version)"
        log "磁盘:    $(df -h / | awk 'NR==2{print $4" 可用"}')"
        [ -f "$ENV_FILE" ] && log ".env:    已存在(600)" || log ".env:    缺失(首次 up 会生成)"
        docker info >/dev/null 2>&1 || die "Docker daemon 未运行"
        log "daemon:  ok"
        ;;
    env)
        need_tools
        [ -f "$ENV_FILE" ] || { gen_env; exit 0; }
        printf '[stack] 确认重建 .env?旧密钥将失效、加密数据无法解密。输入 yes 继续: '
        read -r answer
        [ "$answer" = "yes" ] || { log "已取消"; exit 0; }
        cp "$ENV_FILE" "$ENV_FILE.bak-$(date +%Y%m%d-%H%M%S)"
        rm "$ENV_FILE"
        gen_env
        log "旧 .env 已备份为 .env.bak-*(仅供回滚,请安全处置)"
        ;;
    build)
        need_tools
        [ -f "$ENV_FILE" ] || gen_env
        log "增量构建镜像(依赖层未变则秒级~分钟级)…"
        COMPOSE_BUILDKIT=1 DOCKER_BUILDKIT=1 $COMPOSE build "$@"
        log "构建完成"
        ;;
    up|"")
        need_tools
        [ -f "$ENV_FILE" ] || gen_env
        log "增量构建 + 启动(依赖层未变时构建很快)…"
        DOCKER_BUILDKIT=1 $COMPOSE up -d --build
        wait_healthy
        summary
        ;;
    status)
        need_tools
        $COMPOSE ps
        for svc in core portal admin; do
            printf '%-7s %s\n' "$svc" "$(health_code "$svc")"
        done
        ;;
    logs)
        need_tools
        $COMPOSE logs -f --tail=100 "${1:-}"
        ;;
    restart)
        need_tools
        $COMPOSE restart "${1:-}"
        ;;
    down)
        need_tools
        $COMPOSE down
        log "已停止(数据卷 sqlite-data/media-data 保留)。重建数据:docker volume rm mosaic-cms_sqlite-data"
        ;;
    *)
        die "未知命令:$cmd(可用 up/build/status/logs/restart/down/doctor/env)"
        ;;
esac
