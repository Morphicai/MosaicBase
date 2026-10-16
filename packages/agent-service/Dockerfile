# agent-service 独立镜像。
#
# 与 partner-service/marketing-service 不同的构建模式:本服务不用 nest build,
# "生产模式"就是 tsx 直接跑 TS 源码(package.json start 脚本本身如此,tsx 在
# 运行时转译,没有独立的编译产物目录)。镜像里因此不做 nest build 那一步,
# 只需要装依赖 + 复制源码 + 复制 workspace 依赖的构建产物(server-sdk/permission)。
#
# ESM 包(package.json "type":"module")+ Node >=22.19.0(package.json engines
# 字段明确要求),基础镜像版本不能照抄 partner-service 的 node:20——tsx 能跑但
# pi-agent-core 的运行时特性可能依赖更新的 Node,不做无依据的降级。
#
# 构建上下文是【仓库根目录】:
#   docker build -f packages/agent-service/Dockerfile -t optimus/agent-service .

FROM node:22.19.0-alpine

ENV NODE_OPTIONS="--max-old-space-size=2048"
RUN apk add --no-cache python3 make g++ netcat-openbsd

RUN npm install -g pnpm@9.15.4

WORKDIR /app

ARG NPM_REGISTRY=https://registry.npmjs.org/

# 只复制装依赖需要的清单,让这一层能被缓存。
# agent-service 真实依赖的 workspace 包是 permission + server-sdk 两个
# (package.json dependencies 字段),不需要 database-config/platform-client——
# 本服务不直连数据库,是纯 HTTP 面 + pi-agent-core 引擎
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs ./
COPY packages/permission/package.json ./packages/permission/
COPY packages/server-sdk/package.json ./packages/server-sdk/
COPY packages/agent-service/package.json ./packages/agent-service/

RUN NODE_ENV=development pnpm install --frozen-lockfile --shamefully-hoist \
  --registry "$NPM_REGISTRY" \
  --fetch-retries 6 \
  --fetch-retry-maxtimeout 120000 \
  --fetch-timeout 300000 \
  --filter @mosaic-base/agent-service... --filter @mosaic-base/permission... \
  --filter @mosaic-base/server-sdk...

COPY packages/permission ./packages/permission
COPY packages/server-sdk ./packages/server-sdk
COPY packages/agent-service ./packages/agent-service

# 两个 workspace 依赖必须先构建:软链指向的是构建产物(dist/)。
# server-sdk 依赖 permission,必须先 permission 再 server-sdk
RUN pnpm --filter @mosaic-base/permission build && \
  pnpm --filter @mosaic-base/server-sdk build

WORKDIR /app/packages/agent-service

EXPOSE 8088

# 探测端点,平台每 15s 轮询一次
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD nc -z localhost 8088 || exit 1

CMD ["pnpm", "run", "start"]
