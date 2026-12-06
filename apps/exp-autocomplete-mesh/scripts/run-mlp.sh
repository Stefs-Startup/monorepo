#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DAEMON_DIR="$ROOT_DIR/daemon"
MACOS_DIR="$ROOT_DIR/macos"

SOCKET_PATH="${MESH_SOCKET:-/tmp/sovereign-autocomplete.sock}"
DATA_DIR="${MESH_DATA_DIR:-/tmp/sovereign-autocomplete-data}"
HTTP_ADDR="${MESH_HTTP_ADDR:-127.0.0.1:9098}"
HUB_URL="${MESH_HUB_URL:-}"
OLLAMA_URL="${MESH_OLLAMA_URL:-}"
OLLAMA_MODEL="${MESH_OLLAMA_MODEL:-}"
DAEMON_BIN="${MESH_DAEMON_BIN:-/tmp/sovereign-mesh-daemon}"

GO_BIN="/usr/local/go/bin/go"
if ! command -v "$GO_BIN" >/dev/null 2>&1; then
  GO_BIN="$(command -v go)"
fi

echo "[run-mlp] Building mesh-daemon (CGO_ENABLED=0)..."
(cd "$DAEMON_DIR" && CGO_ENABLED=0 "$GO_BIN" build -o "$DAEMON_BIN" ./cmd/mesh-daemon)

DAEMON_ARGS=(
  --socket "$SOCKET_PATH"
  --data-dir "$DATA_DIR"
  --http-addr "$HTTP_ADDR"
  --role desktop
)
if [[ -n "$HUB_URL" ]]; then
  DAEMON_ARGS+=(--hub-url "$HUB_URL")
fi
if [[ -n "$OLLAMA_URL" && -n "$OLLAMA_MODEL" ]]; then
  DAEMON_ARGS+=(--ollama-url "$OLLAMA_URL" --ollama-model "$OLLAMA_MODEL")
fi

DAEMON_PID=""
cleanup() {
  if [[ -n "$DAEMON_PID" ]] && kill -0 "$DAEMON_PID" >/dev/null 2>&1; then
    echo "[run-mlp] Stopping mesh-daemon (pid=$DAEMON_PID)..."
    kill -TERM "$DAEMON_PID" >/dev/null 2>&1 || true
    wait "$DAEMON_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

echo "[run-mlp] Starting mesh-daemon on $SOCKET_PATH..."
"$DAEMON_BIN" "${DAEMON_ARGS[@]}" &
DAEMON_PID=$!

for _ in $(seq 1 40); do
  if [[ -S "$SOCKET_PATH" ]]; then
    break
  fi
  sleep 0.05
done

if [[ ! -S "$SOCKET_PATH" ]]; then
  echo "[run-mlp] ERROR: mesh-daemon socket $SOCKET_PATH did not appear" >&2
  exit 1
fi

echo "[run-mlp] Building & launching macOS AutocompleteOverlay..."
SDKROOT="${SDKROOT:-/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk}"
(cd "$MACOS_DIR" && SDKROOT="$SDKROOT" swift build --build-system native)
OVERLAY_BIN="$MACOS_DIR/.build/debug/AutocompleteOverlay"
if [[ ! -x "$OVERLAY_BIN" ]]; then
  OVERLAY_BIN="$(cd "$MACOS_DIR" && SDKROOT="$SDKROOT" swift build --build-system native --show-bin-path)/AutocompleteOverlay"
fi

echo "[run-mlp] Launching $OVERLAY_BIN (Ctrl+C to stop both)..."
"$OVERLAY_BIN"
