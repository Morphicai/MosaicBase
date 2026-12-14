# Optional built-in Blog.
#
# 本包依赖 workspace 包(site-kit 及其闭包),所以:
# - 依赖层复制闭包内全部 package.json(--filter A... 按 manifest 解析依赖图);
# - 构建层先编译 workspace 闭包(common → brand → permission → site-contract →
#   shell → server-sdk → auth-sdk → auth-ui → client-sdk → site-kit),再构建本包;
# - 运行层用 scripts/package-cms-runtime.mjs 的 packageRuntime 收拢生产闭包
#   (含 workspace 依赖的 dist 与 node_modules 链接),与 CMS 组合镜像同一机制。
#
# 构建上下文是【仓库根目录】:
#   docker build -f packages/zone-content/Dockerfile -t mosaic/zone-content .

FROM node:22.23.3-alpine AS base
ENV PNPM_HOME="/pnpm" PATH="/pnpm:$PATH"
RUN npm install -g pnpm@9.15.4
WORKDIR /app

# ── 依赖层 ──
FROM base AS dependencies
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs ./
# patchedDependencies(@harness-fe/next)需要补丁文件,缺它 frozen install 直接 ENOENT
COPY patches/ patches/
COPY packages/auth-sdk/package.json packages/auth-sdk/
COPY packages/auth-ui/package.json packages/auth-ui/
COPY packages/brand/package.json packages/brand/
COPY packages/client-sdk/package.json packages/client-sdk/
COPY packages/common/package.json packages/common/
COPY packages/permission/package.json packages/permission/
COPY packages/server-sdk/package.json packages/server-sdk/
COPY packages/shell/package.json packages/shell/
COPY packages/site-contract/package.json packages/site-contract/
COPY packages/site-kit/package.json packages/site-kit/
COPY packages/zone-content/package.json packages/zone-content/

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --shamefully-hoist --store-dir=/pnpm/store --network-concurrency 8 --fetch-timeout 120000 --fetch-retries 5 \
    --filter @mosaic-base/zone-content...

# ── 构建层 ──
FROM dependencies AS builder
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 GENERATE_SOURCEMAP=false
COPY . .
RUN pnpm --filter @mosaic-base/common run build \
    && pnpm --filter @mosaic-base/brand run build \
    && pnpm --filter @mosaic-base/permission run build \
    && pnpm --filter @mosaic-base/site-contract run build \
    && pnpm --filter @mosaic-base/shell run build:mf \
    && pnpm --filter @mosaic-base/server-sdk run build \
    && pnpm --filter @mosaic-base/auth-sdk run build:mf \
    && pnpm --filter @mosaic-base/auth-ui run build \
    && pnpm --filter @mosaic-base/client-sdk run build:mf \
    && pnpm --filter @mosaic-base/site-kit run build \
    && pnpm --filter @mosaic-base/zone-content run build \
    && node -e "import('./scripts/package-cms-runtime.mjs').then(m => { m.packageRuntime(process.cwd(), 'packages/zone-content', '/out/zone-content'); })"

# ── 运行层 ──
FROM node:22.23.3-alpine
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=8108
RUN apk add --no-cache netcat-openbsd
WORKDIR /app
COPY --from=builder /out/zone-content ./
WORKDIR /app/packages/zone-content
COPY --from=builder /app/deploy/runtime/content-blog.mjs /app/deploy/runtime/content-blog-routes.mjs ./

EXPOSE 8108

# 端口存活检查,不校验 HTTP 路径——命名空间前缀由 Portal 分发,直连时打 /api/health
HEALTHCHECK --interval=15s --timeout=3s --start-period=30s --retries=3 \
  CMD nc -z localhost 8108 || exit 1

# 运行层没有 pnpm(只有 builder 有):与主镜像一致用裸 node 起 Next。
# packageRuntime 已收拢 node_modules,直接调 next 的 bin。
CMD ["node", "node_modules/next/dist/bin/next", "start", "-p", "8108"]
