# syntax=docker/dockerfile:1
# ─────────────────────────────────────────────────────────────────────────────
# Mosaic Base 生产镜像：builder 构建全部依赖，runtime 分 target（core/portal/admin）。
# 基础组合：SQLite（文件）+ Redis + Core（Nest）+ Portal（Next SSR）+ Admin（mosaic-admin Next SSR）。
# 默认存储：内置本地文件系统（STORAGE_PROVIDER=local）；minio/aliyun 可选。
# ─────────────────────────────────────────────────────────────────────────────

FROM node:22.22.1-alpine AS base
ENV PNPM_HOME="/pnpm" PATH="$PNPM_HOME:$PATH"
RUN npm install -g pnpm@9.15.4
WORKDIR /app

# ── 依赖层：只装生产/构建需要的 workspace 包依赖（不含 devDependencies 的锁文件兼容） ──
FROM base AS dependencies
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

# 构建工具（alpine 下编译 native 模块用；不装 dev 依赖）
RUN apk add --no-cache python3 make g++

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

# 生产依赖裁剪（去 devDependencies）
RUN pnpm prune --prod

# ─────────────────────────────────────────────────────────────────────────────
# 运行时基础镜像
# ─────────────────────────────────────────────────────────────────────────────
FROM node:22.22.1-alpine AS runtime-base
ENV NODE_ENV=production
RUN apk add --no-cache netcat-openbsd && npm install -g pnpm@9.15.4
WORKDIR /app
RUN addgroup -S node && adduser -S node -G node || true

# ── target: core（Nest API，8084，含 migrations 在 entrypoint 里跑） ──
FROM runtime-base AS core
# 整个 packages 目录（含 build 产物），workspace 依赖由 dist/ 的 build 输出到位，node_modules 只挂外部依赖。
# softlink 由绝对路径自指，运行时类型按 build 状态被保留。
COPY --from=builder --chown=node:node /app/packages/optimus-api ./packages/optimus-api
COPY --from=builder --chown=node:node /app/packages/brand ./packages/brand
COPY --from=builder --chown=node:node /app/packages/cache-contract ./packages/cache-contract
COPY --from=builder --chown=node:node /app/packages/cache-redis ./packages/cache-redis
COPY --from=builder --chown=node:node /app/packages/common ./packages/common
COPY --from=builder --chown=node:node /app/packages/database-config ./packages/database-config
COPY --from=builder --chown=node:node /app/packages/permission ./packages/permission
COPY --from=builder --chown=node:node /app/packages/platform-permissions ./packages/platform-permissions
COPY --from=builder --chown=node:node /app/packages/site-contract ./packages/site-contract
COPY --from=builder --chown=node:node /app/packages/auth-provider-contract ./packages/auth-provider-contract
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/optimus-api/node_modules ./packages/optimus-api/node_modules
COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
RUN mkdir -p /data/sqlite /data/media /app/logs && chown -R node:node /data /app/logs
USER node
WORKDIR /app/packages/optimus-api
EXPOSE 8084
CMD ["node", "dist/src/main.js"]

# ── target: portal（Next SSR，8086） ──
FROM runtime-base AS portal
COPY --from=builder --chown=node:node /app/packages/optimus-next ./packages/optimus-next
COPY --from=builder --chown=node:node /app/packages/brand ./packages/brand
COPY --from=builder --chown=node:node /app/packages/auth-sdk ./packages/auth-sdk
COPY --from=builder --chown=node:node /app/packages/auth-ui ./packages/auth-ui
COPY --from=builder --chown=node:node /app/packages/client-sdk ./packages/client-sdk
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/optimus-next/node_modules ./packages/optimus-next/node_modules
COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
USER node
WORKDIR /app/packages/optimus-next
EXPOSE 8086
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "8086"]

# ── target: admin（mosaic-admin Next SSR，8090） ──
FROM runtime-base AS admin
COPY --from=builder --chown=node:node /app/packages/mosaic-admin ./packages/mosaic-admin
COPY --from=builder --chown=node:node /app/packages/brand ./packages/brand
COPY --from=builder --chown=node:node /app/packages/permission ./packages/permission
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/mosaic-admin/node_modules ./packages/mosaic-admin/node_modules
COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
USER node
WORKDIR /app/packages/mosaic-admin
EXPOSE 8090
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "8090"]
