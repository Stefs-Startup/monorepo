#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DAEMON_DIR="$ROOT_DIR/daemon"
MACOS_DIR="$ROOT_DIR/macos"

CONFIG="release"
RUN_AFTER=false
ONBOARDING=false

for arg in "$@"; do
  case "$arg" in
    --debug)
      CONFIG="debug"
      ;;
    --release)
      CONFIG="release"
      ;;
    --run)
      RUN_AFTER=true
      ;;
    --onboarding)
      ONBOARDING=true
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: $0 [--debug|--release] [--run] [--onboarding]" >&2
      exit 1
      ;;
  esac
done

if [[ -z "${SDKROOT:-}" ]] && [[ -d "/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk" ]]; then
  export SDKROOT="/Library/Developer/CommandLineTools/SDKs/MacOSX26.5.sdk"
fi

GO_BIN="${GO_BIN:-/usr/local/go/bin/go}"
if [[ ! -x "$GO_BIN" ]]; then
  GO_BIN="$(command -v go)"
fi

APP_BUNDLE="$ROOT_DIR/.build/SovereignAutocomplete.app"
rm -rf "$APP_BUNDLE"
mkdir -p "$APP_BUNDLE/Contents/MacOS" "$APP_BUNDLE/Contents/Resources"

echo "Building mesh-daemon (native arm64/host slim CGO_ENABLED=0)..."
TARGET_ARCH="$(uname -m)"
if [[ "$TARGET_ARCH" == "x86_64" ]]; then
  TARGET_ARCH="amd64"
fi
(
  cd "$DAEMON_DIR"
  GOOS=darwin GOARCH="$TARGET_ARCH" CGO_ENABLED=0 "$GO_BIN" build \
    -trimpath -ldflags="-s -w" \
    -o "$APP_BUNDLE/Contents/MacOS/mesh-daemon" ./cmd/mesh-daemon
)

echo "Building AutocompleteOverlay ($CONFIG)..."
(
  cd "$MACOS_DIR"
  swift build --build-system native -c "$CONFIG"
)

BIN_DIR="$(cd "$MACOS_DIR" && swift build --build-system native -c "$CONFIG" --show-bin-path)"
BIN_PATH="$BIN_DIR/AutocompleteOverlay"

if [[ ! -f "$BIN_PATH" ]]; then
  echo "Error: AutocompleteOverlay binary not found at $BIN_PATH" >&2
  exit 1
fi

cp "$BIN_PATH" "$APP_BUNDLE/Contents/MacOS/AutocompleteOverlay"
if [[ "$CONFIG" == "release" ]] && command -v strip >/dev/null 2>&1; then
  strip -x "$APP_BUNDLE/Contents/MacOS/AutocompleteOverlay" || true
fi
cp "$MACOS_DIR/Resources/Info.plist" "$APP_BUNDLE/Contents/Info.plist"

echo "Codesigning $APP_BUNDLE..."
codesign --force --deep --sign - "$APP_BUNDLE"
codesign --verify --deep --strict "$APP_BUNDLE"

echo "Created $APP_BUNDLE"

if [[ "$RUN_AFTER" == true ]]; then
  echo "Launching $APP_BUNDLE..."
  if [[ "$ONBOARDING" == true ]]; then
    open "$APP_BUNDLE" --args --onboarding
  else
    open "$APP_BUNDLE"
  fi
fi
