FROM node:22-slim AS builder
WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@9.12.3 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY packages/exp-feedback-core/package.json packages/exp-feedback-core/package.json
COPY packages/exp-feedback-widget/package.json packages/exp-feedback-widget/package.json
COPY packages/exp-feedback-runtime/package.json packages/exp-feedback-runtime/package.json
COPY apps/pocket-chef-api/package.json apps/pocket-chef-api/package.json

RUN pnpm install --frozen-lockfile --filter @cmp/pocket-chef-api...

COPY packages/config packages/config
COPY packages/observability packages/observability
COPY packages/exp-feedback-core packages/exp-feedback-core
COPY packages/exp-feedback-widget packages/exp-feedback-widget
COPY packages/exp-feedback-runtime packages/exp-feedback-runtime
COPY apps/pocket-chef-api apps/pocket-chef-api

RUN pnpm --filter @cmp/observability run build \
  && pnpm --filter @cmp/exp-feedback-core run build \
  && pnpm --filter @cmp/exp-feedback-widget run build \
  && pnpm --filter @cmp/exp-feedback-runtime run build \
  && pnpm --filter @cmp/pocket-chef-api run build

FROM node:22-slim AS guest-builder
WORKDIR /repo

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && corepack enable \
  && corepack prepare pnpm@9.12.3 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY packages/exp-feedback-core/package.json packages/exp-feedback-core/package.json
COPY packages/exp-feedback-widget/package.json packages/exp-feedback-widget/package.json
COPY packages/exp-feedback-runtime/package.json packages/exp-feedback-runtime/package.json
COPY apps/pocket-chef-api/package.json apps/pocket-chef-api/package.json

RUN pnpm install --frozen-lockfile --filter @cmp/pocket-chef-api...

COPY packages/config packages/config
COPY packages/observability packages/observability
COPY packages/exp-feedback-core packages/exp-feedback-core
COPY packages/exp-feedback-widget packages/exp-feedback-widget
COPY packages/exp-feedback-runtime packages/exp-feedback-runtime
COPY apps/pocket-chef-api apps/pocket-chef-api

RUN pnpm --filter @cmp/observability run build \
  && pnpm --filter @cmp/exp-feedback-core run build \
  && pnpm --filter @cmp/exp-feedback-widget run build \
  && pnpm --filter @cmp/exp-feedback-runtime run build \
  && pnpm --filter @cmp/pocket-chef-api run build

# Use pre-built 2-commit PR bundle (base -> head with Feedback-* trailers) when staged,
# otherwise fall back to a clean secret-free single-commit sandbox seed repository.
RUN if [ -f /repo/apps/pocket-chef-api/.guest-seed/repo-seed.bundle ]; then \
      cp /repo/apps/pocket-chef-api/.guest-seed/repo-seed.bundle /opt/repo-seed.bundle \
      && rm -rf /repo/apps/pocket-chef-api/.guest-seed; \
    else \
      mkdir -p /tmp/seed-repo/apps/pocket-chef-api \
      && cp /repo/package.json /tmp/seed-repo/package.json \
      && cp /repo/apps/pocket-chef-api/package.json /tmp/seed-repo/apps/pocket-chef-api/package.json \
      && cp /repo/apps/pocket-chef-api/tsconfig*.json /tmp/seed-repo/apps/pocket-chef-api/ \
      && cp -R /repo/apps/pocket-chef-api/src /tmp/seed-repo/apps/pocket-chef-api/src \
      && find /tmp/seed-repo -name '.env*' -delete \
      && cd /tmp/seed-repo \
      && git init -b main \
      && git config user.name "Pocket Chef Sandbox" \
      && git config user.email "sandbox@pocket-chef.local" \
      && git add . \
      && git commit -m "chore: seed guest sandbox repository" \
      && git bundle create /opt/repo-seed.bundle --all \
      && rm -rf /tmp/seed-repo; \
    fi

FROM node:22-slim AS guest-sandbox
WORKDIR /repo

RUN apt-get update \
  && apt-get install -y --no-install-recommends git ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV POCKET_CHEF_GUEST_MODE=1
ENV PORT=8787
ENV HOST=0.0.0.0
ENV POCKET_CHEF_DATA_DIR=/tmp/pocket-chef-data
ENV POCKET_CHEF_FEEDBACK_REPO_ROOT=/tmp/guest-repo
ENV POCKET_CHEF_FEEDBACK_ARTIFACTS_DIR=/tmp/.feedback-artifacts

COPY --from=guest-builder /repo/node_modules ./node_modules
COPY --from=guest-builder /repo/packages/observability/package.json ./packages/observability/package.json
COPY --from=guest-builder /repo/packages/observability/dist ./packages/observability/dist
COPY --from=guest-builder /repo/packages/exp-feedback-core/package.json ./packages/exp-feedback-core/package.json
COPY --from=guest-builder /repo/packages/exp-feedback-core/dist ./packages/exp-feedback-core/dist
COPY --from=guest-builder /repo/packages/exp-feedback-widget/package.json ./packages/exp-feedback-widget/package.json
COPY --from=guest-builder /repo/packages/exp-feedback-widget/dist ./packages/exp-feedback-widget/dist
COPY --from=guest-builder /repo/packages/exp-feedback-runtime/package.json ./packages/exp-feedback-runtime/package.json
COPY --from=guest-builder /repo/packages/exp-feedback-runtime/dist ./packages/exp-feedback-runtime/dist
COPY --from=guest-builder /repo/apps/pocket-chef-api/package.json ./apps/pocket-chef-api/package.json
COPY --from=guest-builder /repo/apps/pocket-chef-api/node_modules ./apps/pocket-chef-api/node_modules
COPY --from=guest-builder /repo/apps/pocket-chef-api/dist ./apps/pocket-chef-api/dist
COPY --from=guest-builder /repo/apps/pocket-chef-api/scripts/guest-entrypoint.sh ./apps/pocket-chef-api/scripts/guest-entrypoint.sh
COPY --from=guest-builder /opt/repo-seed.bundle /opt/repo-seed.bundle

RUN chmod +x /repo/apps/pocket-chef-api/scripts/guest-entrypoint.sh \
  && chmod 444 /opt/repo-seed.bundle

WORKDIR /repo/apps/pocket-chef-api
USER node

EXPOSE 8787
ENTRYPOINT ["/repo/apps/pocket-chef-api/scripts/guest-entrypoint.sh"]
CMD ["node", "dist/src/server.js"]

FROM node:22-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=8787
ENV POCKET_CHEF_DATA_DIR=/app/data

COPY --from=builder /repo/node_modules ./node_modules
COPY --from=builder /repo/packages/observability/package.json ./node_modules/@cmp/observability/package.json
COPY --from=builder /repo/packages/observability/dist ./node_modules/@cmp/observability/dist
COPY --from=builder /repo/packages/exp-feedback-core/package.json ./node_modules/@cmp/exp-feedback-core/package.json
COPY --from=builder /repo/packages/exp-feedback-core/dist ./node_modules/@cmp/exp-feedback-core/dist
COPY --from=builder /repo/packages/exp-feedback-widget/package.json ./node_modules/@cmp/exp-feedback-widget/package.json
COPY --from=builder /repo/packages/exp-feedback-widget/dist ./node_modules/@cmp/exp-feedback-widget/dist
COPY --from=builder /repo/packages/exp-feedback-runtime/package.json ./node_modules/@cmp/exp-feedback-runtime/package.json
COPY --from=builder /repo/packages/exp-feedback-runtime/dist ./node_modules/@cmp/exp-feedback-runtime/dist
COPY --from=builder /repo/apps/pocket-chef-api/package.json ./package.json
COPY --from=builder /repo/apps/pocket-chef-api/dist ./dist

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 8787
CMD ["node", "dist/src/server.js"]
