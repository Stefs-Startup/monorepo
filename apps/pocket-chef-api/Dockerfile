FROM node:22-slim AS builder
WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@9.12.3 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY apps/pocket-chef-api/package.json apps/pocket-chef-api/package.json

RUN pnpm install --frozen-lockfile --filter @cmp/pocket-chef-api...

COPY packages/config packages/config
COPY packages/observability packages/observability
COPY apps/pocket-chef-api apps/pocket-chef-api

RUN pnpm --filter @cmp/observability run build && pnpm --filter @cmp/pocket-chef-api run build

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
ENV POCKET_CHEF_DATA_DIR=/app/data

COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/packages/observability/package.json ./node_modules/@cmp/observability/package.json
COPY --from=builder /repo/packages/observability/dist ./node_modules/@cmp/observability/dist
COPY --from=builder /repo/apps/pocket-chef-api/package.json ./package.json
COPY --from=builder /repo/apps/pocket-chef-api/dist ./dist

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8787
CMD ["node", "dist/src/server.js"]
