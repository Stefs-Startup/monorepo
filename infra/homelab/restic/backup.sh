#!/usr/bin/env bash
# Homelab backup: pi stacks -> local repo -> offsite (GCS + Windows sftp)
# Installed on raspberrypi as ~/stacks/restic/backup.sh, run daily by cron at 03:00.
set -euo pipefail

export PATH="$HOME/.local/bin:$PATH"
export GOOGLE_PROJECT_ID="gw-cli-490302"
export GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/restic/gcs.json"

STACKS="$HOME/stacks"
LOCAL_REPO="$HOME/backups/restic-pi"
GCS_REPO="gs:sheldoncross-homelab-backup:/pi"
WIN_REPO="sftp:sheld@100.77.122.123:/F:/Backups/homelab-restic"
PWF="$STACKS/restic/.restic-pass"
RETENTION=(--keep-daily 7 --keep-weekly 4 --keep-monthly 6)

log() { printf '%s %s\n' "$(date -Is)" "$*"; }

repos=("$LOCAL_REPO" "$GCS_REPO" "$WIN_REPO")

log "== backup -> local"
rc=0
restic -r "$LOCAL_REPO" -p "$PWF" backup "$STACKS" \
  --host raspberrypi --tag stacks --exclude '*.log' || rc=$?
# restic exit code 3 = snapshot taken but some files were unreadable; keep going
if [ "$rc" -ne 0 ] && [ "$rc" -ne 3 ]; then exit "$rc"; fi
if [ "$rc" -eq 3 ]; then log "warning: some files unreadable (restic rc=3), continuing"; fi

for dst in "$GCS_REPO" "$WIN_REPO"; do
  log "== copy -> $dst"
  restic -r "$dst" -p "$PWF" copy --from-repo "$LOCAL_REPO" --from-password-file "$PWF"
done

for r in "${repos[@]}"; do
  log "== forget $r"
  restic -r "$r" -p "$PWF" forget "${RETENTION[@]}"
  if [ "$(date +%u)" = "7" ]; then
    log "== prune $r"
    restic -r "$r" -p "$PWF" prune
  fi
done

log "== done"
