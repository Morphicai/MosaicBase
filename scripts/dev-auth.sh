#!/usr/bin/env bash
set -u

# Start only the four services required for the Auth setup/configuration flow.
# The Better Auth process receives its private .env.local through mx-env;
# frontend and API processes load their package-local development config.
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
  echo "mx-env is required for the Better Auth dev service; set MX_ENV_BIN to its path." >&2
  exit 1
fi
pids=()

cleanup() {
  trap - INT TERM EXIT
  for pid in "${pids[@]}"; do
    kill "$pid" 2>/dev/null || true
  done
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

pnpm --filter nest-service dev & pids+=("$!")
pnpm --filter optimus-ui dev & pids+=("$!")
pnpm --filter optimus-next dev & pids+=("$!")
"$mx_env_bin" run --no-global -f packages/auth-provider-better-auth-service/.env.local -- \
  pnpm --filter @optimus/auth-provider-better-auth-service dev & pids+=("$!")

echo "Auth dev services started: API 8084, Admin 8082, Portal 8086, Better Auth 8106"
echo "Press Ctrl+C to stop all four services."
wait
