---
title: Realtime relay (TURN)
description: Run STUN and TURN on edges and tell the control plane which URLs the credentials API answers.
updated: 2026-12-05
audience: operators
tags: [realtime, turn, stun, edge, configuration]
---

Edges with a `[turn]` section relay WebRTC media for applications
([ADR-0154](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0154-turn-and-stun-on-edges.md)).
Keys and credentials come from the control plane; nothing per key is configured on the edge.

## Edge (`edge.toml`)

```toml
[turn]
udp = "[::]:3478"            # STUN/TURN over UDP ("" turns it off)
tcp = "[::]:3478"            # STUN/TURN over TCP ("" turns it off)
# tls = "[::]:5349"          # TURN over TLS on its own port, with the listener certificates
on_https = true              # TURN over TLS on the HTTPS listener (443), told apart by its first byte
relay_address = "203.0.113.10"   # the edge's public address, announced as the relayed address
# relay_bind = "0.0.0.0"     # address the relay sockets bind to
relay_ports = [49152, 65535]
allowed_peers = []           # private networks relays may reach (e.g. ["10.0.0.0/8"] in a lab)
max_allocations_per_key = 1000
max_allocations = 10000
```

Open UDP and TCP 3478 and the UDP relay port range in the firewall. Behind NAT, `relay_address`
must be the public address and the relay ports must be forwarded 1:1.

Relays never reach loopback, private (RFC 1918, ULA), link-local, CGNAT or multicast addresses,
except the edge's own relay address, media nodes and `allowed_peers`.

## Control plane (`control.toml`)

```toml
[realtime.turn]
hosts = ["turn.example.com"]   # names or addresses of the edges with [turn]; empty: API answers 503
udp_port = 3478
tcp_port = 3478
tls_port = 443                  # 0 leaves the turns: URL out
stun_only = false
```

Point `turn.example.com` at the edges (one A/AAAA record per edge, as for HTTPS). The control
plane creates the installation's TURN master the first time a key is created and seals it in the
vault; edges fetch it over the sync API.

## The public realtime API

Clients call `https://<console host>/realtime/v1/…`: the TURN credentials API, Cloudflare's SFU
API and the meeting join WebSocket. The control plane serves them on their own listener, and the
gateways route `/realtime/v1` of the hosts in `hosts` there (HTTP and WebSockets) while every
other path of the host stays with the console:

```toml
[realtime]
listen = "0.0.0.0:8090"           # serves /realtime/v1 only
hosts = ["console.example.com"]   # usually the console's host
upstream = ["control:8090"]       # how the gateways reach `listen`
```

`install.sh` writes this section. Installations from before 2026-12-06 add it to `control.toml`
and restart the control plane. The single-host compose file publishes the listener on
`http://localhost:8090`.

## Usage

Edges report relayed bytes and allocations per key with their usage reports; tenants see them
under **Realtime → Usage**.

## Media nodes (SFU)

Calls and meetings run on media nodes
([ADR-0155](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0155-webrtc-sfu-on-media-nodes.md)).
Create a setup key with the role `media` in the platform console, then on the host:

```sh
opngw-agent media \
  --endpoint https://control.example.com:7443 --ca /etc/opngw/control-ca.pem \
  --setup-key-file /run/secrets/opngw-media-key \
  --udp 0.0.0.0:3480 --public-address 203.0.113.20:3480
```

Open UDP 3480 (or the port you choose). `--public-address` is the address clients reach; behind
NAT forward the port 1:1. All sessions of an app run on one media node, chosen per app among the
connected nodes of the tenant's region. Clients that cannot reach the node use the edges' TURN.
