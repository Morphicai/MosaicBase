#!/usr/bin/env bash
set -u

# Start Core, Portal, Default Site and Admin in one terminal.
# Mirrors the README 开发入口 commands; Ctrl+C stops all four services.
# This is the "one command, multiple services" entry for experiencing the
# project from source. For the container-based experience use deploy/stack.sh.
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"

core_args=(dev:core)
admin_env=()
case "$#:${1:-}" in
  0:) ;;
  1:--postgres)
    core_args=(--filter @mosaic-base/core start)
    admin_env=(MOSAIC_ADMIN_BUILTIN_CONTENT=true)
    ;;
  *) printf >&2 '%s\n' 'Usage: pnpm dev:cms [--postgres]'; exit 2 ;;
esac

mx_env_bin="${MX_ENV_BIN:-}"
if [ -z "$mx_env_bin" ]; then
  mx_env_bin="$(command -v mxenv || command -v mx-env || true)"
fi
if [ -z "$mx_env_bin" ]; then
  for candidate in "$HOME"/.volta/bin/mxenv "$HOME"/.volta/tools/image/node/*/bin/mx-env; do
    if [ -x "$candidate" ]; then mx_env_bin="$candidate"; break; fi
  done
fi
if [ ! -x "$mx_env_bin" ] && ! command -v "$mx_env_bin" >/dev/null 2>&1; then
  echo "mxenv is required for the CMS dev services; set MX_ENV_BIN to its path." >&2
  exit 1
fi
pnpm_bin="${PNPM_BIN:-$(command -v pnpm || true)}"
if [ -z "$pnpm_bin" ] && [ -x "$HOME/.volta/bin/pnpm" ]; then
  pnpm_bin="$HOME/.volta/bin/pnpm"
fi
if [ -z "$pnpm_bin" ]; then
  echo "pnpm is required for the CMS dev services; set PNPM_BIN to its path." >&2
  exit 1
fi
case "$pnpm_bin" in
  /*) export PATH="$(dirname "$pnpm_bin"):$PATH" ;;
esac
if [ ! -d node_modules ]; then
  echo "缺少依赖:先在仓库根目录运行 pnpm install --frozen-lockfile(见 README 开发入口)。" >&2
  exit 1
fi

# Keep the public and internal URLs aligned when a separate local stack uses other ports.
core_port="${MOSAIC_DEV_CORE_PORT:-8084}"
portal_port="${MOSAIC_DEV_PORTAL_PORT:-8086}"
site_port="${MOSAIC_DEV_SITE_PORT:-8184}"
admin_port="${MOSAIC_DEV_ADMIN_PORT:-8090}"
if ! node -e '
  const ports = process.argv.slice(1);
  if (ports.some(p => !/^[1-9][0-9]{0,4}$/.test(p) || Number(p) > 65535) || new Set(ports).size !== ports.length) {
    console.error("Mosaic development ports must be distinct valid TCP ports.");
    process.exit(1);
  }
' "$core_port" "$portal_port" "$site_port" "$admin_port"; then
  exit 1
fi
core_url="http://127.0.0.1:$core_port"
site_url="http://127.0.0.1:$site_port"
portal_url="http://localhost:$portal_port"
admin_url="http://localhost:$admin_port"

# Missing local configs are a warning, not a blocker: services may still boot
# with documented defaults, but the copy-paste fix is printed up front.
for cfg in packages/core/.env.local packages/portal/.env.local packages/default-site/.env.local packages/mosaic-admin/.env.local; do
  if [ ! -f "$cfg" ]; then
    echo "提示:缺少 $cfg —— 可按 docs/ENVIRONMENT.md 从 ${cfg%.local}.example 复制并填写。" >&2
  fi
done

pids=()
registry_dir="$(mktemp -d "${TMPDIR:-/tmp}/mosaic-dev-mf.XXXXXX")"

cleanup() {
  trap - INT TERM EXIT
  for pid in ${pids[@]+"${pids[@]}"}; do
    kill_tree "$pid"
  done
  wait 2>/dev/null || true
  rm -r -- "$registry_dir"
}
# 递归杀进程树:服务命令经 mx-env→pnpm→node 多层派生,只杀直接子进程会把
# node 主进程留成孤儿(交互终端 Ctrl+C 杀的是整个前台进程组,故这个坑不易暴露)。
kill_tree() {
  local target="$1" child
  for child in $(pgrep -P "$target" 2>/dev/null); do
    kill_tree "$child"
  done
  kill "$target" 2>/dev/null || true
}
trap cleanup INT TERM EXIT

# 服务端包(mosaic-core/mosaic-portal)自身不加载 .env.local:mx-env 从仓库根
# 启动时只注入 -f 指定的文件,包内本地配置必须显式送入。admin 是 Next 应用,
# 会自行加载包内 .env.local,无需 -f。
api_env_files=()
if [ -f packages/core/.env.local ]; then
  api_env_files+=(-f packages/core/.env.local)
fi
portal_env_files=()
if [ -f packages/portal/.env.local ]; then
  portal_env_files+=(-f packages/portal/.env.local)
fi
if [ "$#" -eq 1 ]; then
  if ! "$mx_env_bin" run --no-global ${api_env_files[@]+"${api_env_files[@]}"} -- node -e '
    if (process.env.DATABASE_PROVIDER !== "postgresql" || !process.env.MOSAIC_CONTENT_POSTGRES_URL || !process.env.MOSAIC_CONTENT_SECRET) {
      console.error("--postgres requires DATABASE_PROVIDER=postgresql, MOSAIC_CONTENT_POSTGRES_URL and MOSAIC_CONTENT_SECRET in the Core local configuration.");
      process.exit(1);
    }
  '; then
    exit 1
  fi
fi
if ! "$mx_env_bin" run --no-global ${api_env_files[@]+"${api_env_files[@]}"} -- \
  env MOSAIC_SITE_URL="$site_url" node deploy/runtime/dev-registry-config.mjs "$registry_dir"; then
  exit 1
fi
# ${arr[@]+"${arr[@]}"}:macOS 自带 bash 3.2 在 set -u 下展开空数组会报
# unbound variable 并只杀死当前命令;该写法在空数组时安全展开为空。
"$mx_env_bin" run --no-global ${api_env_files[@]+"${api_env_files[@]}"} -- \
  env PORT="$core_port" APP_PORT="$core_port" APP_LISTEN_HOST=127.0.0.1 MOSAIC_API_URL="$core_url/api" \
  MOSAIC_SITE_URL="$site_url" MOSAIC_ADMIN_BASE_URL="$admin_url" MOSAIC_PORTAL_BASE_URL="$portal_url" \
  SITE_DOMAIN="${SITE_DOMAIN:-$admin_url}" SITE_PUBLIC_URL="${SITE_PUBLIC_URL:-$portal_url}" \
  AUTH_PUBLIC_ORIGIN="${AUTH_PUBLIC_ORIGIN:-$portal_url}" \
  MOSAIC_MF_WORKSPACE_ROOT="$repo_root" MOSAIC_COMPOSITION_FILE="$registry_dir/composition.json" "$pnpm_bin" "${core_args[@]}" & pids+=("$!")
"$mx_env_bin" run --no-global ${portal_env_files[@]+"${portal_env_files[@]}"} -- \
  env PORT="$portal_port" MOSAIC_LISTEN_HOST=127.0.0.1 MOSAIC_API_URL="$core_url/api" MOSAIC_SITE_URL="$site_url" \
  MOSAIC_PORTAL_PUBLIC_URL="${MOSAIC_PORTAL_PUBLIC_URL:-$portal_url}" MOSAIC_APP_ID=mosaic-portal MOSAIC_SERVICE_KEY=mosaic-portal \
  MOSAIC_SERVICE_IDENTITY_SECRET= MOSAIC_SERVICE_IDENTITY_SECRET_FILE="$registry_dir/mosaic-portal/secret" "$pnpm_bin" dev:portal & pids+=("$!")
"$mx_env_bin" run --no-global -- \
  env MOSAIC_API_URL="$core_url/api" MOSAIC_APP_ID=mosaic-default-site MOSAIC_SERVICE_KEY=mosaic-default-site \
  MOSAIC_SERVICE_IDENTITY_SECRET= MOSAIC_SERVICE_IDENTITY_SECRET_FILE="$registry_dir/mosaic-default-site/secret" \
  "$pnpm_bin" --filter @mosaic-base/default-site exec next dev --hostname 127.0.0.1 --port "$site_port" & pids+=("$!")
"$mx_env_bin" run --no-global -- \
  env MOSAIC_API_URL="$core_url/api" MOSAIC_ADMIN_PUBLIC_URL="${MOSAIC_ADMIN_PUBLIC_URL:-$admin_url}" \
  MOSAIC_PORTAL_PUBLIC_URL="${MOSAIC_PORTAL_PUBLIC_URL:-$portal_url}" ${admin_env[@]+"${admin_env[@]}"} \
  "$pnpm_bin" --filter @mosaic-base/admin exec next dev --hostname 127.0.0.1 --port "$admin_port" & pids+=("$!")

echo "CMS dev services starting: Core $core_port, Portal $portal_port, Default Site $site_port, Admin $admin_port"
sleep 2
for pid in ${pids[@]+"${pids[@]}"}; do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "有服务未能启动(见上方报错);请检查依赖与本地配置后重试。" >&2
    exit 1
  fi
done
echo "四个进程已启动；就绪后可访问 $admin_url/setup。Ctrl+C 停止。"
wait
