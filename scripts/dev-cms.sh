#!/usr/bin/env bash
set -u

# Start the minimal CMS experience set (core + portal + admin) in one terminal.
# Mirrors the README 开发入口 commands; Ctrl+C stops all three services.
# This is the "one command, multiple services" entry for experiencing the
# project from source. For the container-based experience use deploy/stack.sh.
repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"

mx_env_bin="${MX_ENV_BIN:-mx-env}"
if ! command -v "$mx_env_bin" >/dev/null 2>&1 && [ "$mx_env_bin" = "mx-env" ]; then
  # macOS Terminal launched by Finder may not load Volta's PATH. Pick the
  # newest installed Volta mx-env binary when the shell command is absent.
  for candidate in "$HOME"/.volta/tools/image/node/*/bin/mx-env; do
    if [ -x "$candidate" ]; then mx_env_bin="$candidate"; fi
  done
fi
if [ ! -x "$mx_env_bin" ] && ! command -v "$mx_env_bin" >/dev/null 2>&1; then
  echo "mx-env is required for the CMS dev services; set MX_ENV_BIN to its path." >&2
  exit 1
fi
pnpm_bin="${PNPM_BIN:-$(command -v pnpm || true)}"
if [ -z "$pnpm_bin" ]; then
  echo "pnpm is required for the CMS dev services; set PNPM_BIN to its path." >&2
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "缺少依赖:先在仓库根目录运行 pnpm install --frozen-lockfile(见 README 开发入口)。" >&2
  exit 1
fi

# Missing local configs are a warning, not a blocker: services may still boot
# with documented defaults, but the copy-paste fix is printed up front.
for cfg in packages/optimus-api/.env.local packages/optimus-next/.env.local packages/mosaic-admin/.env.local; do
  if [ ! -f "$cfg" ]; then
    echo "提示:缺少 $cfg —— 可按 docs/ENVIRONMENT.md 从 ${cfg%.local}.example 复制并填写。" >&2
  fi
done

pids=()

cleanup() {
  trap - INT TERM EXIT
  for pid in ${pids[@]+"${pids[@]}"}; do
    kill_tree "$pid"
  done
  wait 2>/dev/null || true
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

# 服务端包(optimus-api/optimus-next)自身不加载 .env.local:mx-env 从仓库根
# 启动时只注入 -f 指定的文件,包内本地配置必须显式送入。admin 是 Next 应用,
# 会自行加载包内 .env.local,无需 -f。
api_env_files=()
if [ -f packages/optimus-api/.env.local ]; then
  api_env_files+=(-f packages/optimus-api/.env.local)
fi
portal_env_files=()
if [ -f packages/optimus-next/.env.local ]; then
  portal_env_files+=(-f packages/optimus-next/.env.local)
fi
# ${arr[@]+"${arr[@]}"}:macOS 自带 bash 3.2 在 set -u 下展开空数组会报
# unbound variable 并只杀死当前命令;该写法在空数组时安全展开为空。
"$mx_env_bin" run --no-global ${api_env_files[@]+"${api_env_files[@]}"} -- \
  "$pnpm_bin" dev:api & pids+=("$!")
"$mx_env_bin" run --no-global ${portal_env_files[@]+"${portal_env_files[@]}"} -- \
  "$pnpm_bin" dev:next & pids+=("$!")
"$mx_env_bin" run --no-global -- \
  "$pnpm_bin" dev:admin & pids+=("$!")

echo "CMS dev services starting: core API 8084, portal 8086, admin 8090"
sleep 2
for pid in ${pids[@]+"${pids[@]}"}; do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "有服务未能启动(见上方报错);请检查依赖与本地配置后重试。" >&2
    exit 1
  fi
done
echo "三个服务已启动;Press Ctrl+C to stop all three services."
wait
