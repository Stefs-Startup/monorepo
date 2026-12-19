#!/usr/bin/env bash
# Builds a clean, secret-free 2-commit git bundle (base -> head) preserving HEAD's
# commit message and EXP-006 `Feedback-*` trailers, then optionally launches the
# self-contained Pocket Chef Guest Mode container.
#
# Usage:
#   ./apps/pocket-chef-api/scripts/guest-pr-preview.sh [--base <ref>] [--head <ref>] [--bundle-only] [--output <path>]
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

HEAD_REF="HEAD"
BASE_REF=""
BUNDLE_ONLY="0"
OUTPUT_BUNDLE="$REPO_ROOT/apps/pocket-chef-api/.guest-seed/repo-seed.bundle"

while [ $# -gt 0 ]; do
  case "$1" in
    --base)
      shift
      BASE_REF="${1:?--base requires a git ref}"
      ;;
    --head)
      shift
      HEAD_REF="${1:?--head requires a git ref}"
      ;;
    --bundle-only)
      BUNDLE_ONLY="1"
      ;;
    --output)
      shift
      OUTPUT_BUNDLE="${1:?--output requires a file path}"
      ;;
    -h|--help)
      sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
  shift
done

if [ -z "$BASE_REF" ]; then
  BASE_REF="${HEAD_REF}~1"
fi

if ! git -C "$REPO_ROOT" rev-parse --verify "$HEAD_REF" >/dev/null 2>&1; then
  echo "Error: cannot resolve head ref '$HEAD_REF'." >&2
  exit 1
fi
if ! git -C "$REPO_ROOT" rev-parse --verify "$BASE_REF" >/dev/null 2>&1; then
  echo "Error: cannot resolve base ref '$BASE_REF'. (Try fetching with depth >= 2 or pass --base <ref>.)" >&2
  exit 1
fi

TMP_WORK="$(mktemp -d "${TMPDIR:-/tmp}/pocket-chef-guest-bundle-XXXXXX")"
cleanup() {
  rm -rf "$TMP_WORK"
}
trap cleanup EXIT

SEED_REPO="$TMP_WORK/seed-repo"
mkdir -p "$SEED_REPO"

extract_snapshot() {
  local ref="$1"
  rm -rf "$SEED_REPO/package.json" "$SEED_REPO/apps"
  mkdir -p "$SEED_REPO/apps/pocket-chef-api"

  local paths=("package.json" "apps/pocket-chef-api/package.json" "apps/pocket-chef-api/src")
  for cfg in tsconfig.json tsconfig.build.json; do
    if git -C "$REPO_ROOT" cat-file -e "${ref}:apps/pocket-chef-api/${cfg}" 2>/dev/null; then
      paths+=("apps/pocket-chef-api/${cfg}")
    fi
  done

  git -C "$REPO_ROOT" archive "$ref" -- "${paths[@]}" | tar -x -C "$SEED_REPO"
  # Strip any .env* files if accidentally tracked.
  find "$SEED_REPO" -name '.env*' -delete
}

HEAD_MSG_FILE="$TMP_WORK/head-msg.txt"
git -C "$REPO_ROOT" log -1 --format=%B "$HEAD_REF" > "$HEAD_MSG_FILE"

git -C "$SEED_REPO" init -b main >/dev/null 2>&1
git -C "$SEED_REPO" config user.name "Pocket Chef Sandbox"
git -C "$SEED_REPO" config user.email "sandbox@pocket-chef.local"

extract_snapshot "$BASE_REF"
git -C "$SEED_REPO" add -A
git -C "$SEED_REPO" commit --quiet -m "chore: guest sandbox base snapshot"

extract_snapshot "$HEAD_REF"
git -C "$SEED_REPO" add -A
if git -C "$SEED_REPO" diff --cached --quiet; then
  git -C "$SEED_REPO" commit --quiet --allow-empty -F "$HEAD_MSG_FILE"
else
  git -C "$SEED_REPO" commit --quiet -F "$HEAD_MSG_FILE"
fi

mkdir -p "$(dirname "$OUTPUT_BUNDLE")"
git -C "$SEED_REPO" bundle create "$OUTPUT_BUNDLE" --all >/dev/null 2>&1

BUNDLE_BYTES="$(wc -c < "$OUTPUT_BUNDLE" | tr -d ' ')"
echo "Created 2-commit guest PR preview bundle: $OUTPUT_BUNDLE (${BUNDLE_BYTES} bytes)"

if [ "$BUNDLE_ONLY" = "1" ]; then
  exit 0
fi

exec docker compose -f "$REPO_ROOT/apps/pocket-chef-api/docker-compose.guest.yml" up --build
