#!/usr/bin/env bash
set -u

# Start only the four services required for the Auth setup/configuration flow.
# API and Better Auth receive private development config through mx-env.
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
  echo "mx-env is required for the Auth dev services; set MX_ENV_BIN to its path." >&2
  exit 1
fi
pids=()

cleanup() {
  trap - INT TERM EXIT
  for pid in ${pids[@]+"${pids[@]}"}; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

api_env_files=()
if [ -f packages/optimus-api/.env.local ]; then
  api_env_files+=(-f packages/optimus-api/.env.local)
fi
# The optional acceptance file also holds the local Supabase OAuth App config.
# Supply a different file with AUTH_DEV_ENV_FILE; no private values are copied.
auth_dev_env_file="${AUTH_DEV_ENV_FILE:-.env.auth-e2e.local}"
if [ -f "$auth_dev_env_file" ]; then
  api_env_files+=(-f "$auth_dev_env_file")
fi
if [ -f .env.better-auth-managed.local ]; then
  api_env_files+=(-f .env.better-auth-managed.local)
fi
pnpm_bin="${PNPM_BIN:-$(command -v pnpm || true)}"
if [ -z "$pnpm_bin" ]; then
  echo "pnpm is required for the Auth dev services; set PNPM_BIN to its path." >&2
  exit 1
fi
"$mx_env_bin" run --no-global ${api_env_files[@]+"${api_env_files[@]}"} -- \
  "$pnpm_bin" --filter @mosaic-base/core dev & pids+=("$!")
MOSAIC_API_URL=http://127.0.0.1:8084/api MOSAIC_ADMIN_PUBLIC_URL=http://localhost:8090 "$pnpm_bin" --filter @mosaic-base/admin dev & pids+=("$!")
portal_env_files=()
if [ -f packages/optimus-next/.env.local ]; then portal_env_files+=(-f packages/optimus-next/.env.local); fi
"$mx_env_bin" run --no-global ${portal_env_files[@]+"${portal_env_files[@]}"} -- \
  "$pnpm_bin" --filter @mosaic-base/portal dev & pids+=("$!")
"$mx_env_bin" run --no-global -f packages/auth-provider-better-auth-service/.env.local -- \
  "$pnpm_bin" --filter @mosaic-base/auth-provider-better-auth-service dev & pids+=("$!")

echo "Auth dev services started: API 8084, Admin 8090, Portal 8086, Better Auth 8106"
echo "Press Ctrl+C to stop all four services."
wait
