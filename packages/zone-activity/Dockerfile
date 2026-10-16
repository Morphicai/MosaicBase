# zone-activity 独立镜像。
#
# 纯 Next.js 应用,无 workspace 依赖(package.json dependencies 只有
# next/react/react-dom),是这四个待补镜像里最简单的一个——不需要构建
# 任何 workspace 包,也不需要 pnpm --filter 精简安装范围。
#
# next.config.ts 没有配 output:"standalone",这里就不引入它:那是运行时
# 行为配置,改动需要重新验证 .well-known/optimus-manifest 的自我代理重写
# 逻辑(见该文件顶部注释),超出"补齐部署路径"的范围,用普通 next start。
#
# 构建上下文是【仓库根目录】(zone-activity 不依赖其他 workspace 包,但
# pnpm workspace 的 install 仍需要根 lockfile):
#   docker build -f packages/zone-activity/Dockerfile -t optimus/zone-activity .

FROM node:20.19.5-alpine AS builder

ENV NODE_OPTIONS="--max-old-space-size=2048"
RUN npm install -g pnpm@9.15.4

WORKDIR /app

ARG NPM_REGISTRY=https://registry.npmjs.org/

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs ./
COPY packages/zone-activity/package.json ./packages/zone-activity/

RUN NODE_ENV=development pnpm install --frozen-lockfile --shamefully-hoist \
  --registry "$NPM_REGISTRY" \
  --fetch-retries 6 \
  --fetch-retry-maxtimeout 120000 \
  --fetch-timeout 300000 \
  --filter @mosaic-base/zone-activity...

COPY packages/zone-activity ./packages/zone-activity

RUN NODE_ENV=production pnpm --filter @mosaic-base/zone-activity build

RUN pnpm prune --prod

FROM node:20.19.5-alpine

RUN npm install -g pnpm@9.15.4
RUN apk add --no-cache netcat-openbsd

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/pnpm-workspace.yaml ./pnpm-workspace.yaml
COPY --from=builder /app/packages/zone-activity ./packages/zone-activity

WORKDIR /app/packages/zone-activity

EXPOSE 8180

# 端口存活检查,不校验 HTTP 路径——basePath(/activity)前缀对此无影响
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD nc -z localhost 8180 || exit 1

CMD ["pnpm", "run", "start"]
