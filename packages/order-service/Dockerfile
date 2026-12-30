# syntax=docker/dockerfile:1
FROM node:22.23.3-alpine AS builder
ENV PNPM_HOME="/pnpm" PATH="/pnpm:$PATH"
RUN npm install -g pnpm@9.15.4
WORKDIR /app
RUN apk add --no-cache python3 make g++
ARG NPM_REGISTRY=https://registry.npmjs.org/
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs ./
COPY patches ./patches
COPY packages/content-contract/package.json ./packages/content-contract/
COPY packages/content-engine/package.json ./packages/content-engine/
COPY packages/commerce-contract/package.json ./packages/commerce-contract/
COPY packages/auth-sdk/package.json ./packages/auth-sdk/
COPY packages/auth-ui/package.json ./packages/auth-ui/
COPY packages/commerce-web-sdk/package.json ./packages/commerce-web-sdk/
COPY packages/commerce-provider-paddle/package.json ./packages/commerce-provider-paddle/
COPY packages/common/package.json ./packages/common/
COPY packages/database-config/package.json ./packages/database-config/
COPY packages/permission/package.json ./packages/permission/
COPY packages/server-sdk/package.json ./packages/server-sdk/
COPY packages/shell/package.json ./packages/shell/
COPY packages/site-contract/package.json ./packages/site-contract/
COPY packages/brand/package.json ./packages/brand/
COPY packages/service-auth-guard/package.json ./packages/service-auth-guard/
COPY packages/order-service/package.json ./packages/order-service/
RUN --mount=type=cache,id=commerce-pnpm,target=/pnpm/store \
    CI=true pnpm install --frozen-lockfile --filter @mosaic-base/order-service... --store-dir=/pnpm/store --registry="$NPM_REGISTRY"
COPY packages/content-contract ./packages/content-contract
COPY packages/content-engine ./packages/content-engine
COPY packages/commerce-contract ./packages/commerce-contract
COPY packages/auth-sdk ./packages/auth-sdk
COPY packages/auth-ui ./packages/auth-ui
COPY packages/commerce-web-sdk ./packages/commerce-web-sdk
COPY packages/commerce-provider-paddle ./packages/commerce-provider-paddle
COPY packages/common ./packages/common
COPY packages/database-config ./packages/database-config
COPY packages/permission ./packages/permission
COPY packages/server-sdk ./packages/server-sdk
COPY packages/shell ./packages/shell
COPY packages/site-contract ./packages/site-contract
COPY packages/brand ./packages/brand
COPY packages/service-auth-guard ./packages/service-auth-guard
COPY packages/content-ui/src ./packages/content-ui/src
COPY packages/order-service ./packages/order-service
COPY packages/site-kit/src/design-system ./packages/site-kit/src/design-system
COPY packages/site-kit/src/components/layout ./packages/site-kit/src/components/layout
COPY packages/site-kit/src/lib/auth-return-path.ts ./packages/site-kit/src/lib/auth-return-path.ts
COPY packages/site-kit/src/lib/locale.ts ./packages/site-kit/src/lib/locale.ts
COPY packages/site-kit/src/components/MosaicLink.tsx ./packages/site-kit/src/components/MosaicLink.tsx
COPY packages/site-kit/src/components/Logo.tsx ./packages/site-kit/src/components/Logo.tsx
COPY packages/site-kit/src/lib/utils.ts ./packages/site-kit/src/lib/utils.ts
COPY packages/site-kit/styles.css packages/site-kit/auth.css ./packages/site-kit/
COPY packages/mosaic-admin/src/components/ui ./packages/mosaic-admin/src/components/ui
COPY packages/mosaic-admin/src/components/editor/metadata-picker-view.tsx ./packages/mosaic-admin/src/components/editor/metadata-picker-view.tsx
COPY packages/mosaic-admin/src/app/theme.css ./packages/mosaic-admin/src/app/theme.css
COPY scripts/sync-admin-embed.mjs ./scripts/
COPY packages/admin-embed/index.js ./packages/admin-embed/index.js
RUN pnpm -r --filter @mosaic-base/order-service^... run build && \
    npm_config_registry="$NPM_REGISTRY" pnpm --filter @mosaic-base/order-service build
RUN --mount=type=cache,id=commerce-pnpm,target=/pnpm/store \
    CI=true pnpm install --prod --offline --frozen-lockfile --ignore-scripts --filter @mosaic-base/order-service... --store-dir=/pnpm/store

FROM node:22.23.3-alpine
ENV NODE_ENV=production SQLITE_DATABASE_PATH=/data/commerce.sqlite
RUN mkdir -p /data && chown node:node /data
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/content-contract ./packages/content-contract
COPY --from=builder /app/packages/content-engine ./packages/content-engine
COPY --from=builder /app/packages/commerce-contract ./packages/commerce-contract
COPY --from=builder /app/packages/commerce-provider-paddle ./packages/commerce-provider-paddle
COPY --from=builder /app/packages/common ./packages/common
COPY --from=builder /app/packages/database-config ./packages/database-config
COPY --from=builder /app/packages/permission ./packages/permission
COPY --from=builder /app/packages/server-sdk ./packages/server-sdk
COPY --from=builder /app/packages/shell ./packages/shell
COPY --from=builder /app/packages/site-contract ./packages/site-contract
COPY --from=builder /app/packages/brand ./packages/brand
COPY --from=builder /app/packages/service-auth-guard ./packages/service-auth-guard
COPY --from=builder /app/packages/order-service/node_modules ./packages/order-service/node_modules
COPY --from=builder /app/packages/order-service/dist ./packages/order-service/dist
COPY --from=builder /app/packages/order-service/public/storefront ./packages/order-service/public/storefront
COPY --from=builder /app/packages/order-service/public/admin-embed.js ./packages/order-service/public/admin-embed.js
WORKDIR /app/packages/order-service
USER node
EXPOSE 8104
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s --retries=6 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.APP_PORT||8104)+'/_ready').then(r=>process.exit(r.status===204?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/src/main.js"]
