# demo-template

Spin up an arbitrary container and get a private HTTPS URL on the tailnet in one
command. No DNS records, no reverse proxy, no certificate dance.

```bash
make up NAME=foo IMAGE=ghcr.io/acme/foo PORT=3001
# → https://stefans-macbook-air-1.tail9b71e5.ts.net/foo

make ls          # exposed paths + running demos
make down NAME=foo
```

Any tailnet member who opens that URL reaches your container. Nobody else can.

## How it works

`tailscale serve` terminates TLS with the node's Tailscale certificate and proxies
to `127.0.0.1:<port>`. The container only publishes on loopback, so the LAN and
the internet cannot see it. Path muxing (`/foo`, `/bar`) exists because
`*.ts.net` wildcard certificates are not issuable — one host, many paths, real
TLS.

## Going public

```bash
make public NAME=foo    # tailscale funnel: same URL, reachable from the internet
make private NAME=foo
```

Funnel is a tailnet-level capability; if the ACL has not enabled it, `make public`
fails with a clear message. Funnel has **no authentication** — put basic auth in
the app or leave it off. Only ports 443, 8443, and 10000 are funnel-capable.

## Rules this template enforces

- **Loopback-only publish.** No `0.0.0.0:PORT`, ever.
- **Resource limits.** `CPUS=1 MEMORY=1g` by default, so a demo build cannot
  starve the host.
- **Name validation.** `^[a-z0-9-]+$` — the name becomes a URL path and a compose
  project name.
- **TTL.** Every demo carries `homelab.demo.created`; `make gc` (cron it weekly)
  tears down anything past `TTL_DAYS` (default 7).

## Where to run it

Not on the pi. The pi is DNS + exit node + subnet router for the whole tailnet;
a runaway demo takes name resolution down with it. Run demos on the Windows box
(Docker Desktop), a NUC, or a spare VM, and tag that host `tag:demo` so the
containers cannot reach the media library or the LAN.

## When you outgrow one command

If demos become a daily thing, put [Coolify](https://coolify.io) or Dokploy on
the demo host: git push → build → deploy with preview environments and TLS. This
template is the 90% case, not a replacement for that.
