# =============================================================================
# RFC-0002 Surface 3: apps/gov-org-chart (Node 22 + React/Vite + node:sqlite)
# Pattern: Single-container full-stack BFF with ZERO runtime node_modules
# =============================================================================

# --- Stage 1: Build React/Vite client + TypeScript HTTP server ---------------
FROM node:22-alpine AS builder

WORKDIR /workspace

# Note: apps/gov-org-chart lives in the pnpm workspace and has no standalone
# package-lock.json, so Stage 1 installs build-time devDependencies cleanly here.
COPY package.json ./
RUN npm install --no-audit --no-fund

COPY index.html tsconfig.json tsconfig.server.json vite.config.ts ./
COPY public ./public
COPY src ./src
COPY server ./server

RUN npm run build \
    && test -f dist/client/index.html \
    && test -f dist/server/server/index.js

# --- Stage 2: Minimal non-root Node 22 runtime (ZERO node_modules!) ----------
# server/index.js uses only Node 22 built-ins (node:http, node:sqlite, node:fs,
# node:path), so nothing from node_modules is needed in the production image.
FROM node:22-alpine AS runtime

WORKDIR /app

COPY --from=builder /workspace/package.json ./package.json
COPY --from=builder /workspace/dist/client ./dist/client
COPY --from=builder /workspace/dist/server ./dist/server

# Writable ephemeral directory for SQLite WAL when running as non-root UID 1000.
RUN mkdir -p /tmp/gov-data && chown -R node:node /app /tmp/gov-data

USER node

ENV NODE_ENV=production \
    PORT=8080 \
    GOV_DB_PATH=/tmp/gov-data/gov.sqlite \
    APP_VERSION=0.1.0 \
    APP_REVISION=local \
    APP_ENV=local

EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

# Exec-form ENTRYPOINT ensures SIGTERM reaches Node directly for clean server.close().
ENTRYPOINT ["node", "dist/server/server/index.js"]
