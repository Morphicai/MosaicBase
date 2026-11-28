FROM node:22-alpine AS browser
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
COPY vendor/mosaic ./vendor/mosaic
RUN corepack enable && pnpm install --frozen-lockfile
COPY blog-auth.jsx ./
RUN pnpm build:browser

FROM node:22-alpine
WORKDIR /app
COPY package.json pnpm-lock.yaml ./
COPY vendor/mosaic ./vendor/mosaic
RUN corepack enable && pnpm install --prod --frozen-lockfile
COPY server.mjs blog-routing.mjs comments-store.mjs comments-admin.js comments-admin.html ./
COPY --from=browser /app/public/blog-auth.js ./public/blog-auth.js
RUN mkdir -p /data && chown node:node /data && chmod 0700 /data
USER node
ENV NODE_ENV=production PORT=3100
EXPOSE 3100
CMD ["node", "server.mjs"]
