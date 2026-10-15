# syntax=docker/dockerfile:1
# ─────────────────────────────────────────────────────────────────────────────
# Mosaic Base 生产镜像：builder 构建全部依赖，runtime 分 target（core/portal/admin）。
# 基础组合：SQLite（文件）+ Redis + Core（Nest）+ Portal（Next SSR）+ Admin（mosaic-admin Next SSR）。
# 默认存储：内置本地文件系统（STORAGE_PROVIDER=local）；minio/aliyun 可选。
# ─────────────────────────────────────────────────────────────────────────────

FROM node:22.23.3-alpine AS base
ENV PNPM_HOME="/pnpm" PATH="/pnpm:$PATH"
RUN npm install -g pnpm@9.15.4
WORKDIR /app

# ── 依赖层：安装选定应用及其构建依赖，runtime另按生产闭包准备 ──
FROM base AS dependencies
# Build tools are independent of workspace manifests and never enter runtime.
RUN apk add --no-cache python3 make g++
# 复制依赖清单与 workspace 配置（锁文件版本与 packageManager 对齐）
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs .npmrc ./
COPY packages/auth-provider-contract/package.json packages/auth-provider-contract/
COPY packages/auth-sdk/package.json packages/auth-sdk/
COPY packages/auth-ui/package.json packages/auth-ui/
COPY packages/brand/package.json packages/brand/
COPY packages/cache-contract/package.json packages/cache-contract/
COPY packages/cache-redis/package.json packages/cache-redis/
COPY packages/client-sdk/package.json packages/client-sdk/
COPY packages/common/package.json packages/common/
COPY packages/database-config/package.json packages/database-config/
COPY packages/mosaic-admin/package.json packages/mosaic-admin/
COPY packages/optimus-api/package.json packages/optimus-api/
COPY packages/optimus-next/package.json packages/optimus-next/
COPY packages/permission/package.json packages/permission/
COPY packages/platform-permissions/package.json packages/platform-permissions/
COPY packages/site-contract/package.json packages/site-contract/

# 用 cache mount 安装依赖；workspace 链接指向构建产物，--frozen-lockfile 保证可复现
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store \
    --filter nest-service... --filter @optimus/brand... --filter @optimus/cache-contract... --filter @optimus/cache-redis... --filter @optimus/common... \
    --filter @optimus/database-config... --filter @optimus/permission... --filter @optimus/platform-permissions... --filter @optimus/site-contract... \
    --filter @optimus/auth-sdk... --filter @optimus/auth-ui... --filter @optimus/client-sdk... \
    --filter optimus-next... --filter @mosaic-base/admin... --filter @optimus/auth-provider-contract...

# ── 构建层：编译各包（common 必须先构建，workspace 链接指向其产物） ──
FROM dependencies AS builder
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 GENERATE_SOURCEMAP=false
COPY . .
RUN pnpm --filter @optimus/common run build \
    && pnpm --filter @optimus/brand run build \
    && pnpm --filter @optimus/cache-contract run build \
    && pnpm --filter @optimus/cache-redis run build \
    && pnpm --filter @optimus/database-config run build \
    && pnpm --filter @optimus/permission run build \
    && pnpm --filter @optimus/platform-permissions run build \
    && pnpm --filter @optimus/site-contract run build \
    && pnpm --filter @optimus/auth-provider-contract run build \
    && pnpm --filter @optimus/auth-sdk run build \
    && pnpm --filter @optimus/auth-ui run build \
    && pnpm --filter @optimus/client-sdk run build \
    && pnpm --filter nest-service run build \
    && pnpm --filter optimus-next run build \
    && pnpm --filter @mosaic-base/admin run build

# Keep dependency versions frozen; pnpm9 deploy re-resolves injected workspace peers.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts --store-dir=/pnpm/store \
    --filter nest-service... --filter optimus-next... --filter @mosaic-base/admin... \
    && node scripts/package-cms-runtime.mjs

# ─────────────────────────────────────────────────────────────────────────────
# 运行时基础镜像
# ─────────────────────────────────────────────────────────────────────────────
FROM node:22.23.3-alpine AS runtime-base
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN apk upgrade --no-cache \
    && mkdir -p /data/sqlite /data/media /app/logs && chown -R node:node /data /app
USER node

# Keep the Redis 7.4 protocol and license, with patched Alpine packages.
FROM redis:7.4.11-alpine AS cache
RUN apk upgrade --no-cache
COPY LICENSE THIRD_PARTY_NOTICES.md /app/
COPY licenses/redis-7.4.11/ /app/licenses/redis-7.4.11/
USER redis

FROM runtime-base AS core
COPY --from=builder --chown=node:node /out/core ./
WORKDIR /app/packages/optimus-api
EXPOSE 8084
CMD ["node", "dist/src/main.js"]

FROM runtime-base AS portal
ENV PORT=8086 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /out/portal ./
WORKDIR /app/packages/optimus-next
EXPOSE 8086
CMD ["node", "server.js"]

FROM runtime-base AS admin
ENV PORT=8090 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /out/admin ./
WORKDIR /app/packages/mosaic-admin
EXPOSE 8090
CMD ["node", "server.js"]
