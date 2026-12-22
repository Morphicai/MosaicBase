# syntax=docker/dockerfile:1
FROM node:22-alpine AS builder
RUN npm install --global pnpm@9.15.4
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc .pnpmfile.cjs ./
COPY patches ./patches
COPY packages/app-build/package.json ./packages/app-build/
COPY packages/app-runtime/package.json ./packages/app-runtime/
COPY packages/commerce-contract/package.json ./packages/commerce-contract/
COPY packages/commerce-provider-mock/package.json ./packages/commerce-provider-mock/
COPY packages/permission/package.json ./packages/permission/
COPY packages/server-sdk/package.json ./packages/server-sdk/
RUN --mount=type=cache,id=commerce-pnpm,target=/pnpm/store \
    CI=true pnpm install --frozen-lockfile --filter @mosaic-base/commerce-provider-mock... --store-dir=/pnpm/store --registry=https://registry.npmjs.org
COPY packages/app-build ./packages/app-build
COPY packages/app-runtime ./packages/app-runtime
COPY packages/commerce-contract ./packages/commerce-contract
COPY packages/permission ./packages/permission
COPY packages/server-sdk ./packages/server-sdk
COPY packages/commerce-provider-mock ./packages/commerce-provider-mock
ARG COMMERCE_MOCK_ACCEPTANCE_RELEASE=false
RUN COMMERCE_MOCK_ACCEPTANCE_RELEASE=$COMMERCE_MOCK_ACCEPTANCE_RELEASE pnpm -r --filter @mosaic-base/commerce-provider-mock... run build
RUN --mount=type=cache,id=commerce-pnpm,target=/pnpm/store \
    CI=true pnpm install --prod --offline --frozen-lockfile --ignore-scripts --filter @mosaic-base/commerce-provider-mock... --store-dir=/pnpm/store

FROM node:22-alpine
WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/app-runtime ./packages/app-runtime
COPY --from=builder /app/packages/commerce-contract ./packages/commerce-contract
COPY --from=builder /app/packages/permission ./packages/permission
COPY --from=builder /app/packages/server-sdk ./packages/server-sdk
COPY --from=builder /app/packages/commerce-provider-mock ./packages/commerce-provider-mock
RUN mkdir -p /data && chown node:node /data
WORKDIR /app/packages/commerce-provider-mock
USER node
EXPOSE 8200
HEALTHCHECK --interval=10s --timeout=3s CMD node -e "fetch('http://127.0.0.1:8200/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "server.mjs"]
