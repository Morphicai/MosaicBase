# syntax=docker/dockerfile:1
FROM node:22.22.1-bookworm-slim AS dependencies
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/* && npm install -g pnpm@9.15.4
WORKDIR /app
# Copy complete workspace packages; runtime scripts are copied separately so
# a startup fix does not invalidate dependency and application build layers.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .pnpmfile.cjs .npmrc ./
COPY packages ./packages
COPY examples ./examples
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store \
    --filter nest-service... --filter optimus-ui... --filter optimus-next... --filter optimus-admin... \
    --filter @optimus/auth-provider-better-auth-service...

FROM dependencies AS builder
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 GENERATE_SOURCEMAP=false
RUN pnpm --filter nest-service... run build \
    && pnpm --filter optimus-next... run build \
    && pnpm --filter optimus-ui... run build \
    && pnpm --filter optimus-admin... run build \
    && pnpm --filter @optimus/auth-provider-better-auth-service... run build

FROM node:22.22.1-bookworm-slim AS runtime
RUN npm install -g pnpm@9.15.4 && apt-get update \
    && apt-get install -y --no-install-recommends netcat-openbsd \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=builder --chown=node:node /app /app
COPY --chown=node:node docker /app/docker
COPY --chown=node:node docker-entrypoint.sh /app/docker-entrypoint.sh
RUN mkdir -p /app/data /app/packages/optimus-api/logs /app/packages/optimus-api/netdisk \
    && chown -R node:node /app/data /app/packages/optimus-api/logs /app/packages/optimus-api/netdisk
USER node

FROM runtime AS api
WORKDIR /app/packages/optimus-api
EXPOSE 8084
CMD ["sh", "/app/docker/runtime-entrypoint.sh", "api"]

FROM runtime AS portal
WORKDIR /app/packages/optimus-next
EXPOSE 8086
CMD ["sh", "/app/docker/runtime-entrypoint.sh", "portal"]

FROM runtime AS admin
WORKDIR /app/packages/optimus-admin
EXPOSE 8082
CMD ["sh", "/app/docker/runtime-entrypoint.sh", "admin"]

FROM runtime AS better-auth
WORKDIR /app/packages/auth-provider-better-auth-service
EXPOSE 8106
CMD ["sh", "/app/docker/runtime-entrypoint.sh", "better-auth"]

# The extended business topology uses the existing multi-process Core.
FROM runtime AS core
EXPOSE 8082 8084 8086
CMD ["sh", "/app/docker-entrypoint.sh"]
