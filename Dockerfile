# syntax=docker/dockerfile:1
# ─────────────────────────────────────────────────────────────────────────────
# Mosaic Base 生产镜像：Core + Portal + Default Site + Admin，Redis 可选。
# 默认存储：内置本地文件系统（STORAGE_PROVIDER=local）；对象存储可选。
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
# patchedDependencies(@harness-fe/next)需要补丁文件,缺它 frozen install 直接 ENOENT
COPY patches/ patches/
COPY packages/auth-provider-contract/package.json packages/auth-provider-contract/
COPY packages/app-build/package.json packages/app-build/
COPY packages/app-runtime/package.json packages/app-runtime/
COPY packages/auth-sdk/package.json packages/auth-sdk/
COPY packages/auth-ui/package.json packages/auth-ui/
COPY packages/brand/package.json packages/brand/
COPY packages/cache-contract/package.json packages/cache-contract/
COPY packages/cache-redis/package.json packages/cache-redis/
COPY packages/client-sdk/package.json packages/client-sdk/
COPY packages/content-contract/package.json packages/content-contract/
COPY packages/content-engine/package.json packages/content-engine/
COPY packages/commerce-contract/package.json packages/commerce-contract/
COPY packages/commerce-web-sdk/package.json packages/commerce-web-sdk/
COPY packages/common/package.json packages/common/
COPY packages/database-config/package.json packages/database-config/
COPY packages/mosaic-admin/package.json packages/mosaic-admin/
COPY packages/core/package.json packages/core/
COPY packages/portal/package.json packages/portal/
COPY packages/default-site/package.json packages/default-site/
COPY packages/shell/package.json packages/shell/
COPY packages/server-sdk/package.json packages/server-sdk/
COPY packages/permission/package.json packages/permission/
COPY packages/platform-permissions/package.json packages/platform-permissions/
COPY packages/repository-provider/package.json packages/repository-provider/
COPY packages/site-contract/package.json packages/site-contract/
COPY packages/site-kit/package.json packages/site-kit/
COPY examples/mosaic-notes/package.json examples/mosaic-notes/

# 用 cache mount 安装依赖；workspace 链接指向构建产物，--frozen-lockfile 保证可复现
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store --network-concurrency 8 --fetch-timeout 120000 --fetch-retries 5 \
    --filter @mosaic-base/core... --filter @mosaic-base/brand... --filter @mosaic-base/cache-contract... --filter @mosaic-base/cache-redis... --filter @mosaic-base/common... \
    --filter @mosaic-base/database-config... --filter @mosaic-base/permission... --filter @mosaic-base/platform-permissions... --filter @mosaic-base/site-contract... \
    --filter @mosaic-base/auth-sdk... --filter @mosaic-base/auth-ui... --filter @mosaic-base/client-sdk... --filter @mosaic-base/commerce-web-sdk... \
    --filter @mosaic-base/portal... --filter @mosaic-base/admin... --filter @mosaic-base/auth-provider-contract... --filter @mosaic-base/notes-example... \
    --filter @mosaic-base/default-site...

# ── 构建层：编译各包（common 必须先构建，workspace 链接指向其产物） ──
FROM dependencies AS builder
ARG MOSAIC_NAVIGATION_CONTRACT_MAJOR=1
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 GENERATE_SOURCEMAP=false
COPY . .
RUN pnpm --filter @mosaic-base/common run build \
    && pnpm --filter @mosaic-base/brand run build \
    && pnpm --filter @mosaic-base/cache-contract run build \
    && pnpm --filter @mosaic-base/cache-redis run build \
    && pnpm --filter @mosaic-base/database-config run build \
    && pnpm --filter @mosaic-base/permission run build \
    && pnpm --filter @mosaic-base/platform-permissions run build \
    && pnpm --filter @mosaic-base/repository-provider run build \
    && pnpm --filter @mosaic-base/site-contract run build \
    && pnpm --filter @mosaic-base/auth-provider-contract run build \
    && pnpm --filter @mosaic-base/shell run build:mf \
    && pnpm --filter @mosaic-base/server-sdk run build \
    && pnpm --filter @mosaic-base/auth-sdk run build:mf \
    && pnpm --filter @mosaic-base/auth-ui run build \
    && pnpm --filter @mosaic-base/client-sdk run build:mf \
    && pnpm --filter @mosaic-base/content-contract run build \
    && pnpm --filter @mosaic-base/content-engine run build \
    && pnpm --filter @mosaic-base/commerce-contract run build \
    && pnpm --filter @mosaic-base/commerce-web-sdk run build \
    && pnpm --filter @mosaic-base/commerce-web-sdk run build:mf \
    && pnpm --filter @mosaic-base/site-kit run build \
    && pnpm --filter @mosaic-base/notes-example run build \
    && pnpm --filter @mosaic-base/core run build \
    && pnpm --filter @mosaic-base/default-site run build \
    && pnpm --filter @mosaic-base/portal run build \
    && pnpm --filter @mosaic-base/admin run build

# Keep dependency versions frozen; pnpm9 deploy re-resolves injected workspace peers.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    CI=true pnpm install --prod --frozen-lockfile --offline --ignore-scripts --store-dir=/pnpm/store \
    --filter @mosaic-base/core... --filter @mosaic-base/portal... --filter @mosaic-base/admin... --filter @mosaic-base/default-site... --filter @mosaic-base/notes-example... \
    && node scripts/package-cms-runtime.mjs

# ─────────────────────────────────────────────────────────────────────────────
# 运行时基础镜像
# ─────────────────────────────────────────────────────────────────────────────
FROM node:22.23.3-alpine AS runtime-base
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN apk upgrade --no-cache \
    && mkdir -p /data/sqlite /data/media /data/notes /data/identities/mosaic-default-site /data/identities/mosaic-portal /data/identities/mosaic-notes /data/identities/zone-content /data/identities/zone-marketing /app/logs && chown -R node:node /data /app
USER node

# Keep the Redis 7.4 protocol and license, with patched Alpine packages.
FROM redis:7.4.11-alpine AS cache
RUN apk upgrade --no-cache
COPY LICENSE THIRD_PARTY_NOTICES.md /app/
COPY licenses/redis-7.4.11/ /app/licenses/redis-7.4.11/
USER redis

FROM runtime-base AS core
COPY --from=builder --chown=node:node /out/core ./
WORKDIR /app/packages/core
EXPOSE 8084
CMD ["node", "/app/deploy/runtime/core.mjs"]

FROM runtime-base AS notes
ENV PORT=8186 MOSAIC_NOTES_LISTEN_HOST=0.0.0.0
COPY --from=builder --chown=node:node /out/notes ./
WORKDIR /app/examples/mosaic-notes
EXPOSE 8186
CMD ["node", "server.mjs"]

FROM runtime-base AS portal
ENV PORT=8086 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /out/portal ./
WORKDIR /app/packages/portal
EXPOSE 8086
CMD ["node", "dist/main.js"]

FROM runtime-base AS default-site
ENV PORT=8184 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /out/default-site ./
WORKDIR /app/packages/default-site
EXPOSE 8184
CMD ["node", "node_modules/next/dist/bin/next", "start", "--hostname", "0.0.0.0"]

FROM runtime-base AS admin
ENV PORT=8090 HOSTNAME=0.0.0.0
COPY --from=builder --chown=node:node /out/admin ./
WORKDIR /app/packages/mosaic-admin
EXPOSE 8090
CMD ["node", "server.js"]
