#!/bin/sh
set -eu

export HOME="/tmp"

REPO_ROOT="${POCKET_CHEF_FEEDBACK_REPO_ROOT:-/tmp/guest-repo}"
ARTIFACTS_DIR="${POCKET_CHEF_FEEDBACK_ARTIFACTS_DIR:-/tmp/.feedback-artifacts}"
DATA_DIR="${POCKET_CHEF_DATA_DIR:-/tmp/pocket-chef-data}"
SEED_BUNDLE="${POCKET_CHEF_GUEST_SEED_BUNDLE:-/opt/repo-seed.bundle}"

mkdir -p "$ARTIFACTS_DIR" "$DATA_DIR"

if [ ! -d "$REPO_ROOT/.git" ]; then
  rm -rf "$REPO_ROOT"
  git clone --quiet "$SEED_BUNDLE" "$REPO_ROOT"
  git -C "$REPO_ROOT" config user.name "Pocket Chef Guest"
  git -C "$REPO_ROOT" config user.email "guest@pocket-chef.local"
fi

exec "$@"
