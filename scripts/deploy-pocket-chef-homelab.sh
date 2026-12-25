#!/usr/bin/env bash
# Deploy @cmp/pocket-chef-api to the always-on homelab Tailscale node (default: ssh host "pi").
# Builds minimal zero-dep runtime bundle locally, deploys ~/stacks/pocket-chef via Docker Compose,
# ensures Tailscale Serve HTTPS on port 8787, and verifies /health over Tailscale HTTPS.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REMOTE_HOST="${POCKET_CHEF_HOMELAB_SSH:-pi}"
REMOTE_STACK_DIR="${POCKET_CHEF_HOMELAB_DIR:-~/stacks/pocket-chef}"
TAILSCALE_HTTPS_PORT="${POCKET_CHEF_TAILSCALE_PORT:-8787}"
TAILSCALE_URL="${POCKET_CHEF_HOMELAB_URL:-https://raspberrypi.tail9b71e5.ts.net:${TAILSCALE_HTTPS_PORT}}"
LOCAL_ENV_FILE="${POCKET_CHEF_ENV_FILE:-${ROOT_DIR}/apps/pocket-chef-api/.env}"

PNPM_BIN="$(command -v pnpm || true)"
if [ -z "${PNPM_BIN}" ] && [ -x "/Users/stefan/.hermes/tools/pnpm-12.15.0-darwin-arm64/pnpm" ]; then
  PNPM_BIN="/Users/stefan/.hermes/tools/pnpm-12.15.0-darwin-arm64/pnpm"
fi
if [ -z "${PNPM_BIN}" ]; then
  echo "ERROR: pnpm not found on PATH" >&2
  exit 1
fi

echo "==> Building @cmp/observability and @cmp/pocket-chef-api..."
"${PNPM_BIN}" --dir "${ROOT_DIR}" --filter @cmp/observability run build
"${PNPM_BIN}" --dir "${ROOT_DIR}" --filter @cmp/pocket-chef-api run build

STAGE_DIR="$(mktemp -d)"
trap 'rm -rf "${STAGE_DIR}"' EXIT

mkdir -p "${STAGE_DIR}/build-ctx/observability"
cp "${ROOT_DIR}/apps/pocket-chef-api/Dockerfile" "${STAGE_DIR}/build-ctx/Dockerfile"
cp "${ROOT_DIR}/apps/pocket-chef-api/package.json" "${STAGE_DIR}/build-ctx/package.json"
cp -R "${ROOT_DIR}/apps/pocket-chef-api/dist" "${STAGE_DIR}/build-ctx/dist"
cp "${ROOT_DIR}/packages/observability/package.json" "${STAGE_DIR}/build-ctx/observability/package.json"
cp -R "${ROOT_DIR}/packages/observability/dist" "${STAGE_DIR}/build-ctx/observability/dist"
cp "${ROOT_DIR}/apps/pocket-chef-api/deploy/homelab/docker-compose.yml" "${STAGE_DIR}/docker-compose.yml"

echo "==> Preparing ${REMOTE_HOST}:${REMOTE_STACK_DIR}..."
ssh -o BatchMode=yes "${REMOTE_HOST}" "mkdir -p ${REMOTE_STACK_DIR}/data ${REMOTE_STACK_DIR}/build-ctx && rm -rf ${REMOTE_STACK_DIR}/build-ctx/*"

echo "==> Uploading lean runtime bundle (~<2 MB)..."
COPYFILE_DISABLE=1 tar -C "${STAGE_DIR}" -czf - docker-compose.yml build-ctx \
  | ssh -o BatchMode=yes "${REMOTE_HOST}" "tar -C ${REMOTE_STACK_DIR} -xzf -"

if [ -f "${LOCAL_ENV_FILE}" ]; then
  echo "==> Syncing runtime .env (DD_ENV=homelab, chmod 600; contents hidden)..."
  # Preserve all local credentials while setting DD_ENV=homelab for homelab telemetry separation
  awk '
    BEGIN { has_env = 0 }
    /^DD_ENV=/ { print "DD_ENV=homelab"; has_env = 1; next }
    { print }
    END { if (!has_env) print "DD_ENV=homelab" }
  ' "${LOCAL_ENV_FILE}" \
    | ssh -o BatchMode=yes "${REMOTE_HOST}" "umask 077 && cat > ${REMOTE_STACK_DIR}/.env && chmod 600 ${REMOTE_STACK_DIR}/.env"
else
  echo "WARN: ${LOCAL_ENV_FILE} not found locally; keeping existing remote .env if present." >&2
fi

echo "==> Building and starting Docker Compose stack on ${REMOTE_HOST}..."
ssh -o BatchMode=yes "${REMOTE_HOST}" "cd ${REMOTE_STACK_DIR} && chmod 775 data && docker compose up -d --build --remove-orphans"

echo "==> Ensuring Tailscale Serve HTTPS proxy on port ${TAILSCALE_HTTPS_PORT}..."
ssh -o BatchMode=yes "${REMOTE_HOST}" "tailscale serve --bg --https=${TAILSCALE_HTTPS_PORT} http://127.0.0.1:${TAILSCALE_HTTPS_PORT}"

echo "==> Waiting for healthy container on ${REMOTE_HOST}..."
ssh -o BatchMode=yes "${REMOTE_HOST}" '
  for i in $(seq 1 20); do
    if curl -fsS --max-time 3 http://127.0.0.1:'"${TAILSCALE_HTTPS_PORT}"'/health >/dev/null 2>&1; then
      exit 0
    fi
    sleep 1
  done
  docker logs --tail 40 pocket-chef-api >&2 || true
  exit 1
'

echo "==> Verifying live Tailscale HTTPS endpoint: ${TAILSCALE_URL}/health"
env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u all_proxy \
  curl -fsS --max-time 8 "${TAILSCALE_URL}/health" | python3 -m json.tool
echo ""
echo "✅ Pocket Chef API deployed and live at ${TAILSCALE_URL}"
