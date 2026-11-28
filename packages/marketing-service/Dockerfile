# marketing-service 独立镜像。
#
# 与 partner-service/Dockerfile 同一套模式(同为从 mosaic-core 拆出的业务子服务、
# 同样的 nest build + admin-app 双构建产物结构),真实 workspace 依赖同样是
# database-config/platform-client/permission/server-sdk/service-auth-guard 五个(见 package.json
# dependencies 字段),不是 common——照抄 partner-service 早期版本的错误会导致
# 同样的 Cannot find module 崩溃,这里直接按正确依赖写。
#
# 构建上下文是【仓库根目录】(需要 pnpm-workspace.yaml 与 lockfile 才能装依赖):
#   docker build -f packages/marketing-service/Dockerfile -t optimus/marketing-service .

# ================================
# 构建阶段
# ================================
FROM node:20.19.5-alpine AS builder

ENV NODE_OPTIONS="--max-old-space-size=4096"
RUN apk add --no-cache python3 make g++

# pnpm 大版本必须能读懂 lockfile:本仓库 pnpm-lock.yaml 是 lockfileVersion 9.0
# (pnpm 9 生成),pnpm 8 会直接报 ERR_PNPM_LOCKFILE_BREAKING_CHANGE。
RUN npm install -g pnpm@9.15.4

WORKDIR /app

# 仓库 .npmrc 里配的是 registry.npmmirror.com,拉大包 metadata 容易超时卡住。
# 默认改用官方源,需要时用 --build-arg NPM_REGISTRY=... 切回
ARG NPM_REGISTRY=https://registry.npmjs.org/

# 只复制装依赖需要的清单,让这一层能被缓存
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs ./
COPY packages/database-config/package.json ./packages/database-config/
COPY packages/platform-client/package.json ./packages/platform-client/
COPY packages/permission/package.json ./packages/permission/
COPY packages/server-sdk/package.json ./packages/server-sdk/
COPY packages/service-auth-guard/package.json ./packages/service-auth-guard/
COPY packages/marketing-service/package.json ./packages/marketing-service/

# 网络抖动时 tarball 下载会成片 ETIMEDOUT。默认只重试 2 次、间隔 10s 不够
RUN NODE_ENV=development pnpm install --frozen-lockfile --shamefully-hoist \
  --registry "$NPM_REGISTRY" \
  --fetch-retries 6 \
  --fetch-retry-maxtimeout 120000 \
  --fetch-timeout 300000 \
  --filter @mosaic-base/marketing-service... --filter @mosaic-base/database-config... \
  --filter @mosaic-base/platform-client... --filter @mosaic-base/permission... \
  --filter @mosaic-base/server-sdk... --filter @mosaic-base/service-auth-guard...

# 复制这个服务真正需要的源码
COPY packages/database-config ./packages/database-config
COPY packages/platform-client ./packages/platform-client
COPY packages/permission ./packages/permission
COPY packages/server-sdk ./packages/server-sdk
COPY packages/service-auth-guard ./packages/service-auth-guard
COPY packages/marketing-service ./packages/marketing-service

# 四个 workspace 依赖必须先构建:软链指向的是构建产物(dist/),
# 少了任意一个 marketing-service 启动都会报 Cannot find module。
# server-sdk 依赖 permission,必须先 permission 再 server-sdk
RUN pnpm --filter @mosaic-base/permission build && \
  pnpm --filter @mosaic-base/database-config build && \
  pnpm --filter @mosaic-base/platform-client build && \
  pnpm --filter @mosaic-base/server-sdk build && \
  pnpm --filter @mosaic-base/service-auth-guard build

# nest build + admin-app(独立 Vite 项目)一起构建,产物落 public/admin。
# admin-app 走的是自己的 npm install(不进 pnpm workspace),同样要指定 registry
RUN NODE_ENV=production npm config set registry "$NPM_REGISTRY" && \
  pnpm --filter @mosaic-base/marketing-service build

RUN pnpm prune --prod

# ================================
# 运行阶段
# ================================
FROM node:20.19.5-alpine

RUN npm install -g pnpm@9.15.4
RUN apk add --no-cache netcat-openbsd

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /app/packages/database-config ./packages/database-config
COPY --from=builder /app/packages/platform-client ./packages/platform-client
COPY --from=builder /app/packages/permission ./packages/permission
COPY --from=builder /app/packages/server-sdk ./packages/server-sdk
COPY --from=builder /app/packages/service-auth-guard ./packages/service-auth-guard
COPY --from=builder /app/packages/marketing-service ./packages/marketing-service

WORKDIR /app/packages/marketing-service

EXPOSE 8102

# 探测端点,平台每 15s 轮询一次
HEALTHCHECK --interval=15s --timeout=3s --start-period=40s --retries=3 \
  CMD nc -z localhost 8102 || exit 1

CMD ["pnpm", "run", "start:prod"]
