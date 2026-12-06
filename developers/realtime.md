---
title: Realtime and TURN
description: STUN and TURN on opngw's edges with short-lived credentials per key, compatible with Cloudflare's TURN service and its credentials API.
updated: 2026-12-05
audience: developers
tags: [realtime, webrtc, turn, stun, ice, calls]
---

WebRTC peers behind strict NATs or firewalls only connect through a relay. opngw's edges run a
STUN and TURN relay, so your application needs no third-party TURN service. It follows
Cloudflare's TURN service: a **TURN key** per application or tenant and a **credentials API** that
answers `iceServers` with a short-lived username and credential
([ADR-0154](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0154-turn-and-stun-on-edges.md)).

## Create a TURN key

Console: **Realtime → TURN keys → Create key**, optionally for one application. The key's token is
shown once; store it as a secret of your backend.

API:

```sh
curl -X POST https://<api host>/api/v1/tenants/<tenant>/realtime/turn/keys \
  -H "Authorization: Bearer $OPNGW_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "calls", "application_id": "<application id>"}'
# 201 {"uid": "…", "key": "opngw_turn_…", "name": "calls", "created": "…", "modified": "…"}
```

`GET`, `PATCH {"name"}` and `DELETE` on `…/realtime/turn/keys/{uid}` read, rename and delete a key.
Deleting a key ends every credential issued under it within seconds.

## Get credentials for a client

Your backend asks for credentials per client and passes them to the browser or app. The base URL
is `https://<api host>/realtime/v1` where Cloudflare's is `https://rtc.live.cloudflare.com/v1`;
paths, bodies and answers are the same:

```sh
curl -X POST https://<api host>/realtime/v1/turn/keys/$TURN_KEY_ID/credentials/generate-ice-servers \
  -H "Authorization: Bearer $TURN_KEY_TOKEN" -H "Content-Type: application/json" \
  -d '{"ttl": 86400}'
```

```json
{
  "iceServers": [
    { "urls": ["stun:turn.example.com:3478"] },
    {
      "urls": [
        "turn:turn.example.com:3478?transport=udp",
        "turn:turn.example.com:3478?transport=tcp",
        "turns:turn.example.com:443?transport=tcp"
      ],
      "username": "1765065600:0193…:Xy3kQ9aB",
      "credential": "k1B…="
    }
  ]
}
```

- `ttl` is 1–172800 seconds (48 hours), 86400 by default.
- `POST …/credentials/generate` answers Cloudflare's older form, one object with all URLs.
- `POST …/credentials/{username}/revoke` ends one credential before its TTL (204).

In the client:

```ts
const { iceServers } = await (await fetch("/api/ice-servers")).json()
const pc = new RTCPeerConnection({ iceServers })
```

`turns:…:443` reaches the relay over TLS on the edges' HTTPS port, for networks that only allow
HTTPS.

## Usage

**Realtime → Usage** in the console, or `GET /api/v1/tenants/<tenant>/realtime/usage?days=30`,
shows per day and key the allocations and the relayed bytes (`bytes_in` from clients to peers,
`bytes_out` from peers to clients). STUN is not counted.

## Limits

- Relays reach public addresses only: private, loopback and link-local peers are refused, except
  networks the operator allows and opngw's own media nodes.
- An allocation lives 10 minutes unless refreshed (at most 1 hour per refresh), with up to 10
  permissions and 10 channels; an edge holds at most 1000 allocations per key by default.
- Only UDP relays (TURN over UDP, TCP and TLS from the client; as Cloudflare).
