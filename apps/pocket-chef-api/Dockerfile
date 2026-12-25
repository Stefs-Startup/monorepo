# Lean zero-third-party-dependency runtime image for @cmp/pocket-chef-api
# Expected build context layout (prepared by scripts/deploy-pocket-chef-homelab.sh):
#   package.json
#   dist/
#   observability/package.json
#   observability/dist/
FROM node:22-alpine

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=8787 \
    POCKET_CHEF_DATA_DIR=/data

WORKDIR /app

RUN mkdir -p /data /app/node_modules/@cmp/observability && chown -R node:node /data /app

COPY --chown=node:node package.json ./package.json
COPY --chown=node:node dist ./dist
COPY --chown=node:node observability/package.json ./node_modules/@cmp/observability/package.json
COPY --chown=node:node observability/dist ./node_modules/@cmp/observability/dist

USER node

EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/src/server.js"]
