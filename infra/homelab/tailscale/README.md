# Tailscale console changes

Everything in this file is admin-console work — there is no API/CLI for it from a
member device. Work top to bottom; each item has a check that proves it landed.

## 1. Grant SSH to tagged servers

The tailnet only grants SSH to tagged devices, so the owner cannot SSH into
`raspberrypi` or `Stefans-Windows` (`tailnet policy does not permit you to SSH to
this node`).

Add the `grants` entry from `policy.hujson` to the policy at
<https://login.tailscale.com/admin/acls>. **Merge the key, do not replace it** —
clobbering `grants` drops whatever else lives there.

```bash
# check (from any tailnet machine)
ssh -o BatchMode=yes sheldoncrosss@raspberrypi 'hostname'   # → raspberrypi
```

Note: plain SSH over the LAN IP works today even with the policy broken, because
it never touches Tailscale's SSH server. That is the workaround, not the fix.

## 2. Enable HTTPS certificates — this one blocks every demo

`tailscale serve` cannot bind 443 until the node has a certificate, and cert
issuance is off at the tailnet level. The client reports it:

```
Health: ["Fetching TLS certificate via ACME for: <node>.tail9b71e5.ts.net"]
```

Console → **DNS** → *HTTPS Certificates* → **Enable**. Then:

```bash
tailscale serve --bg --set-path /ping http://127.0.0.1:80
curl -sI https://<node>.tail9b71e5.ts.net/ping
tailscale serve --set-path /ping off
```

Until this is on, `demo-template` fails at expose time with port 443 refused.

## 3. Enable Funnel (only if public demos are wanted)

Funnel is off tailnet-wide; `tailscale funnel` prints an enable link containing
the node ID. Enabling it exposes *every* serve config on that node to the
internet when invoked with `funnel`, so enable it on the demo host only, never on
the pi.

## 4. DNS: fallback resolver + search domain

Two problems, one screen (console → **DNS**):

- **Global nameservers** currently points at the pi alone. If the pi is down, the
  tailnet has no resolver at all. Add a public fallback (e.g. `9.9.9.9`) as a
  second entry so queries fail over instead of failing.
- **Search domain**: services only resolve as `home.tail9b71e5.ts.net`, never as
  bare `home`. Adding `tail9b71e5.ts.net` to the search domains makes short names
  work on every tailnet device at once — the alternative (Pi-hole A records) gives
  you `home.lan` pointed at a Tailscale VIP with a mismatched certificate, which
  is worse than no short name at all.

```bash
# check
tailscale dns status | sed -n '/Search Domains/,+2p'
dig +short home | head -1        # → 100.119.70.65 once the search domain is in
```

## 5. Approve the LAN subnet route

`raspberrypi` now advertises `192.168.86.0/24` (`tailscale set --advertise-routes`).
It needs approval — either the `autoApprovers` block in `policy.hujson`, or
Console → **Machines** → raspberrypi → *Subnets* → approve.

```bash
# check: a LAN-only device answers from a roaming client
ping -c1 192.168.86.1
```

## 6. Device-health notifications

`debian` sat offline for four days and nothing said a word — Uptime Kuma watches
services, not tailnet nodes. Console → **Settings** → *Notifications* → enable
device health emails, or add the nodes to Uptime Kuma as TCP/ping monitors.
