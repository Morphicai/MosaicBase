#!/bin/bash
set -euo pipefail

# 等待 Core 健康检查通过
echo "[wait-core] Waiting for Core to be ready..."

TIMEOUT=600  # 10 分钟
ELAPSED=0
INTERVAL=2

while [ $ELAPSED -lt $TIMEOUT ]; do
    # 检查 Core 进程是否还在运行
    if ! s6-svstat /run/service/core > /dev/null 2>&1; then
        echo "[wait-core] ERROR: Core service not found"
        exit 1
    fi

    # 检查 Core 健康状态
    if curl -sf http://127.0.0.1:8084/api/setup/status 2>/dev/null | grep -q '"connected":true'; then
        echo "[wait-core] Core is ready (elapsed: ${ELAPSED}s)"
        exit 0
    fi

    sleep $INTERVAL
    ELAPSED=$((ELAPSED + INTERVAL))

    if [ $((ELAPSED % 30)) -eq 0 ]; then
        echo "[wait-core] Still waiting... (${ELAPSED}s / ${TIMEOUT}s)"
    fi
done

echo "[wait-core] ERROR: Core failed to become ready within ${TIMEOUT}s"
exit 1
