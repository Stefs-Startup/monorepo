# Offsite backup of the pi

Three repos, one password, one snapshot lineage:

| Repo | Where | Purpose |
| --- | --- | --- |
| `~/backups/restic-pi` | pi's SD card | fast local restore |
| `gs:sheldoncross-homelab-backup:/pi` | `northamerica-northeast1` | offsite, survives the house |
| `sftp:sheld@100.77.122.123:/F:/Backups/homelab-restic` | Windows `F:` (3.4 TB free) | offsite, LAN-speed restore |

`backup.sh` runs daily at 03:00 from `crontab -l`, backs up `~/stacks` (compose
files **and** every bind-mounted app volume) to the local repo, then `restic copy`s
new snapshots to GCS and Windows, then applies retention
(7 daily / 4 weekly / 6 monthly, prune on Sundays).

## Why `copy` and not three backups

`restic copy` moves snapshots between repos incrementally and re-encrypts for the
destination. One scan of the filesystem, three identical snapshot lineages, and a
snapshot that exists in all three places has the same ID content-wise, so restore
instructions are the same everywhere.

## Credentials

- GCS: service account `homelab-backup@gw-cli-490302.iam.gserviceaccount.com`,
  bucket-scoped `roles/storage.objectAdmin`, JSON key at
  `~/.config/restic/gcs.json` (mode 600).
- Windows: pi's `~/.ssh/id_ed25519.pub` is in
  `C:\ProgramData\ssh\administrators_authorized_keys` on the Windows host
  (`sheld` is an Administrator, so that file — not `~/.ssh/authorized_keys` — is
  the one `sshd` reads).
- Repo password: `~/stacks/restic/.restic-pass` (mode 600).
  **Back this up somewhere off the pi** — no password, no restore.

## Restore

```bash
export PATH=$HOME/.local/bin:$PATH
restic -r ~/backups/restic-pi -p ~/stacks/restic/.restic-pass snapshots
restic -r ~/backups/restic-pi -p ~/stacks/restic/.restic-pass \
  restore latest --target /tmp/restore
```

Snapshots taken before 2026-12-06 record paths as `/data/stacks` (the old
docker-mount layout); current ones record `/home/sheldoncrosss/stacks`. Restoring
either into `--target` gives the same tree.

## Known caveat: live SQLite

The apps (Uptime Kuma, Glance, Beszel, UpSnap) keep SQLite databases open while
the backup runs. Restic copies the files mid-write, so a restored database may
need SQLite's own recovery (it usually succeeds) or may be a few rows stale. If
that ever bites: stop the app containers for the duration of the local backup and
start them after — a 10-second nightly blip instead of a maybe-inconsistent file.
