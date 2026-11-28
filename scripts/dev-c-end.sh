#!/usr/bin/env bash
set -u

# Start the C-end dev topology in one terminal (5 processes, Node 直启):
#   core API 8084 + portal 8086 + admin 8090 + shell(default-site) 8184
#   + Content Blog 8108
# This is the "full C-end" counterpart of dev-cms.sh (which starts the
# minimal core + portal + admin set). Prerequisites: shared package builds,
# MF artifacts (shell/client-sdk/auth-sdk) and the one-time service-registry
# setup — see packages/zone-content/README.md. Ctrl+C stops all services.
#
# 全量 C 端开发组合一键入口:与 dev-cms.sh(最小三件套)相对。前置 = 共享包
# 与 MF 构建 + 一次性登记(服务目录行/服务身份/授权);启动脚本
# 只负责进程与探活,不做自动登记——"配置存在"与"服务可用"分开报告。
#
# 用法:
#   pnpm dev:c-end            启动 5 个服务并探活
#   pnpm dev:c-end -- --check 只做前置检查与端口/健康探测,不启动服务
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"

check_only=0
for arg in "$@"; do
  case "$arg" in
    --check) check_only=1 ;;
    --) ;;
    *) echo "未知参数:$arg(支持 --check)" >&2; exit 2 ;;
  esac
done

pnpm_bin="${PNPM_BIN:-$(command -v pnpm || true)}"
if [ -z "$pnpm_bin" ]; then
  echo "pnpm is required for the C-end dev services; set PNPM_BIN to its path." >&2
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "缺少依赖:先在仓库根目录运行 pnpm install --frozen-lockfile(见 README 开发入口)。" >&2
  exit 1
fi

# ---- 前置:构建产物(缺失直接退出,给出可执行的修复命令;不静默代跑) ----
# 壳与 zone 依赖 site-kit;Core 制品引导依赖三个 MF 包的
# dist/mf/{browser,node}。这些构建耗时长、失败原因各异,静默代跑会掩盖问题。
missing_artifacts=()
[ -d packages/site-kit/dist ] || missing_artifacts+=("packages/site-kit/dist")
for mf_pkg in shell client-sdk auth-sdk; do
  [ -d "packages/$mf_pkg/dist/mf/browser" ] || missing_artifacts+=("packages/$mf_pkg/dist/mf/browser")
  [ -d "packages/$mf_pkg/dist/mf/node" ] || missing_artifacts+=("packages/$mf_pkg/dist/mf/node")
done
if [ "${#missing_artifacts[@]}" -gt 0 ]; then
  echo "缺少构建产物(全量 C 端需要 site-kit 与 MF 产物):" >&2
  for item in ${missing_artifacts[@]+"${missing_artifacts[@]}"}; do
    echo "  - $item" >&2
  done
  echo "先运行(README 开发入口的三件套构建也需完成):" >&2
  echo "  pnpm --filter '@mosaic-base/site-kit^...' --filter '@mosaic-base/shell^...' --filter '@mosaic-base/client-sdk^...' --filter '@mosaic-base/auth-sdk^...' build" >&2
  exit 1
fi

# ---- 前置:本地配置(缺失只警告,同 dev-cms.sh 先例) ----
for cfg in packages/core/.env.local packages/portal/.env.local packages/mosaic-admin/.env.local \
           packages/default-site/.env.local packages/zone-content/.env.local; do
  if [ ! -f "$cfg" ]; then
    echo "提示:缺少 $cfg —— 可按 docs/ENVIRONMENT.md / 对应包 README 从模板复制并填写。" >&2
  fi
done
# 只检查键名是否存在,不读取、不回显任何值。
if [ -f packages/portal/.env.local ]; then
  if ! grep -q '^MOSAIC_API_URL=' packages/portal/.env.local; then
    echo "提示:packages/portal/.env.local 缺少 MOSAIC_API_URL,Portal 启动会直接报错(键名迁移见 docs/ENVIRONMENT.md)。" >&2
  fi
  if ! grep -q '^MOSAIC_SITE_URL=' packages/portal/.env.local; then
    echo "提示:packages/portal/.env.local 未设置 MOSAIC_SITE_URL —— Portal 将进程内嵌壳,与本脚本启动的独立 dev:site 抢 .next/dev 锁而退出。" >&2
    echo "     全量拓扑请设置 MOSAIC_SITE_URL=http://127.0.0.1:8184。" >&2
  fi
fi

probe_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 2 "$1" 2>/dev/null || true
}

# ---- 探活:两层 ----
# 第一层(直连健康):每个进程自己的健康端点,回答"进程是否起来了"。
# 第二层(Portal 分发):经 8086 打代表性页面路由,回答"登记层是否生效"——
# 404 可能是未登记或页面不存在,5xx 可能是已登记但上游异常;只报事实不代登记。
probe_specs=(
  "core:8084|http://127.0.0.1:8084/api/health"
  "portal:8086|http://127.0.0.1:8086/api/health"
  "admin:8090|http://127.0.0.1:8090/"
  "site:8184|http://127.0.0.1:8184/api/health"
  "zone-content:8108|http://127.0.0.1:8108/api/health"
)
dispatch_specs=(
  "blog /blog/|http://127.0.0.1:8086/blog/"
)

# ---- 端口预检(只警告:可能已有实例在跑,继续启动会冲突) ----
# 用健康端点而非 `/` 判断存活:core 等服务的 `/` 不响应,会误判成空闲。
for spec in ${probe_specs[@]+"${probe_specs[@]}"}; do
  code="$(probe_code "${spec#*|}")"
  if [ "$code" != "000" ]; then
    echo "提示:${spec%%|*} 已有服务响应(HTTP $code),继续启动可能端口冲突。" >&2
  fi
done

print_tables() {
  echo ""
  echo "== 直连健康(进程存活) =="
  for i in ${!probe_specs[@]}; do
    spec="${probe_specs[$i]}"
    code="${states[$i]}"
    if [ "$code" = "000" ]; then
      printf '  %-24s 超时/无响应  %s\n' "${spec%%|*}" "${spec#*|}"
    else
      printf '  %-24s HTTP %-4s   %s\n' "${spec%%|*}" "$code" "${spec#*|}"
    fi
  done

  echo ""
  echo "== Portal 分发(登记层生效情况) =="
  if [ "${states[1]}" = "000" ]; then
    echo "  Portal 未就绪,跳过分发探测。"
  else
    for spec in ${dispatch_specs[@]+"${dispatch_specs[@]}"}; do
      code="$(probe_code "${spec#*|}")"
      hint=""
      case "$code" in
        200|307|308) hint="分发命中" ;;
        404)         hint="未命中(未登记或页面不存在)" ;;
        502|503|504) hint="已登记但上游无响应" ;;
        5*)          hint="上游页面报错(已分发)" ;;
        000)         hint="Portal 无响应" ;;
        *)           hint="见服务目录登记行" ;;
      esac
      printf '  %-18s HTTP %-4s %s\n' "${spec%%|*}" "$code" "$hint"
    done
    echo "  登记层未生效时按 packages/zone-content/README.md 核对博客身份、全局 MF 目录与路由。"
  fi
}

states=()
for spec in ${probe_specs[@]+"${probe_specs[@]}"}; do states+=("000"); done

if [ "$check_only" = "1" ]; then
  # 单遍探测当前已在跑的实例,不启动任何服务。
  for i in ${!probe_specs[@]}; do
    spec="${probe_specs[$i]}"
    states[$i]="$(probe_code "${spec#*|}")"
  done
  print_tables
  echo ""
  echo "--check:仅检查,未启动任何服务。"
  exit 0
fi

# ---- 启动 5 进程 ----
mx_env_bin="${MX_ENV_BIN:-}"
if [ -z "$mx_env_bin" ]; then
  mx_env_bin="$(command -v mxenv || command -v mx-env || true)"
  # Finder 启动的 Terminal 可能没有 Volta 的 PATH。
  if [ -z "$mx_env_bin" ]; then
    for candidate in "$HOME"/.volta/bin/mxenv "$HOME"/.volta/tools/image/node/*/bin/mx-env; do
      if [ -x "$candidate" ]; then mx_env_bin="$candidate"; break; fi
    done
  fi
fi
if [ -z "$mx_env_bin" ] || { [ ! -x "$mx_env_bin" ] && ! command -v "$mx_env_bin" >/dev/null 2>&1; }; then
  echo "启动开发服务需要 mxenv，请通过 MX_ENV_BIN 指定路径。" >&2
  exit 1
fi
pids=()
registry_dir="$(mktemp -d "${TMPDIR:-/tmp}/mosaic-dev-mf.XXXXXX")"
svc_names=()

cleanup() {
  trap - INT TERM EXIT
  for pid in ${pids[@]+"${pids[@]}"}; do
    kill_tree "$pid"
  done
  wait 2>/dev/null || true
  rm -r -- "$registry_dir"
}
# 递归杀进程树:服务命令经 mx-env→pnpm→node 多层派生,只杀直接子进程会把
# next-server/node 主进程留成孤儿(交互终端 Ctrl+C 杀的是整个前台进程组,故
# dev-cms.sh 同款写法的这个坑一直没暴露)。
kill_tree() {
  local target="$1" child
  for child in $(pgrep -P "$target" 2>/dev/null); do
    kill_tree "$child"
  done
  kill "$target" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

# 服务端包(mosaic-core/mosaic-portal)自身不加载 .env.local:mx-env 从仓库根
# 启动时只注入 -f 指定的文件,包内本地配置必须显式送入。admin/壳/zone 是
# Next 应用,会自行加载包内 .env.local,无需 -f。
api_env_files=()
if [ -f packages/core/.env.local ]; then
  api_env_files+=(-f packages/core/.env.local)
fi
portal_env_files=()
if [ -f packages/portal/.env.local ]; then
  portal_env_files+=(-f packages/portal/.env.local)
fi
# ${arr[@]+"${arr[@]}"}:macOS 自带 bash 3.2 在 set -u 下展开空数组会报
# unbound variable 并只杀死当前命令;该写法在空数组时安全展开为空。

start_svc() {
  # $1 = 显示名;其余 = 命令
  local name="$1"; shift
  "$@" & pids+=("$!"); svc_names+=("$name")
}

if ! "$mx_env_bin" run --no-global ${api_env_files[@]+"${api_env_files[@]}"} -- node deploy/runtime/dev-registry-config.mjs "$registry_dir" content; then
  exit 1
fi
start_svc "core:8084" \
  "$mx_env_bin" run --no-global ${api_env_files[@]+"${api_env_files[@]}"} -- env MOSAIC_MF_WORKSPACE_ROOT="$repo_root" MOSAIC_COMPOSITION_FILE="$registry_dir/composition.json" "$pnpm_bin" dev:core
start_svc "portal:8086" \
  "$mx_env_bin" run --no-global ${portal_env_files[@]+"${portal_env_files[@]}"} -- env MOSAIC_SITE_URL=http://127.0.0.1:8184 MOSAIC_APP_ID=mosaic-portal MOSAIC_SERVICE_KEY=mosaic-portal MOSAIC_SERVICE_IDENTITY_SECRET= MOSAIC_SERVICE_IDENTITY_SECRET_FILE="$registry_dir/mosaic-portal/secret" "$pnpm_bin" dev:portal
start_svc "admin:8090" \
  "$mx_env_bin" run --no-global -- "$pnpm_bin" dev:admin
start_svc "site:8184" \
  "$mx_env_bin" run --no-global -- env MOSAIC_API_URL=http://127.0.0.1:8084/api MOSAIC_APP_ID=mosaic-default-site MOSAIC_SERVICE_KEY=mosaic-default-site MOSAIC_SERVICE_IDENTITY_SECRET= MOSAIC_SERVICE_IDENTITY_SECRET_FILE="$registry_dir/mosaic-default-site/secret" "$pnpm_bin" dev:site
start_svc "zone-content:8108" \
  "$mx_env_bin" run --no-global -- env MOSAIC_API_URL=http://127.0.0.1:8084/api MOSAIC_APP_ID=zone-content MOSAIC_SERVICE_KEY=zone-content MOSAIC_SERVICE_IDENTITY_SECRET= MOSAIC_SERVICE_IDENTITY_SECRET_FILE="$registry_dir/zone-content/secret" "$pnpm_bin" --filter @mosaic-base/zone-content dev
echo "C 端 dev 服务启动中:core 8084, portal 8086, admin 8090, site 8184, blog 8108"
sleep 2
for i in ${!pids[@]}; do
  if ! kill -0 "${pids[$i]}" 2>/dev/null; then
    echo "有服务未能启动(${svc_names[$i]},见上方报错);请检查依赖与本地配置后重试。" >&2
    exit 1
  fi
done

deadline=$(( $(date +%s) + ${DEV_C_END_PROBE_TIMEOUT:-180} ))
echo "等待健康探针(超时 ${DEV_C_END_PROBE_TIMEOUT:-180}s,可用 DEV_C_END_PROBE_TIMEOUT 调整)…"
while :; do
  pending=0
  for i in ${!probe_specs[@]}; do
    [ "${states[$i]}" != "000" ] && continue
    spec="${probe_specs[$i]}"
    code="$(probe_code "${spec#*|}")"
    if [ "$code" != "000" ]; then
      states[$i]="$code"
      echo "  ✓ ${spec%%|*} → HTTP $code"
    else
      pending=1
    fi
  done
  [ "$pending" -eq 0 ] && break
  [ "$(date +%s)" -ge "$deadline" ] && break
  sleep 3
done

print_tables
echo ""
echo "七个服务已启动;Press Ctrl+C to stop all services."
wait
