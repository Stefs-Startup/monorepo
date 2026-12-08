# homelab

Infrastructure-as-code for the tailnet behind `tail9b71e5.ts.net`. Everything here is
either deployed to a host or pasted into the Tailscale admin console; nothing is
generated at runtime.

| Path | What it is |
| --- | --- |
| `tailscale/policy.hujson` | The blocks our ACL needs (SSH grants, `tag:demo`). **Merge**, don't replace. |
| `tailscale/README.md` | Console-only changes: DNS fallback, search domain, route approval, node alerts. |
| `demo-template/` | `make up NAME=x IMAGE=y` → private HTTPS demo URL on the tailnet. |
| `restic/backup.sh` | The pi backup runtime: local repo → GCS → Windows (sftp). |

## The tailnet, as of the last audit

| Node | Role |
| --- | --- |
| `raspberrypi` (`100.76.203.39`) | Always-on host. Exit node, subnet router, Pi-hole (DNS for the tailnet), Glance, Uptime Kuma, Beszel, UpSnap. |
| `debian` | Offline for days at a time. Do not put anything critical here. |
| `Stefans-Windows` | Media stack: Sonarr/Radarr/Prowlarr/Bazarr/Plex-adjacent + 3.5 TB free on `F:` (offsite backup target). |
| `stefans-macbook-air-1` | Workstation. |
| `stefans-phone` | Mobile. |

Services are published as Tailscale **Services**, so they resolve as
`<name>.tail9b71e5.ts.net` and get Tailscale-issued TLS. There is no wildcard
certificate for `*.ts.net`, so hostname-per-demo is not a thing here — path
muxing on one host (what `demo-template` does) is.

## Why demos don't live on the pi

The pi is DNS, exit node, and subnet router. A demo that pins the CPU or fills
`/` takes the tailnet's name resolution with it. Demo on a spare container host
(the Windows box via Docker Desktop, or a small NUC), and keep the pi boring.
