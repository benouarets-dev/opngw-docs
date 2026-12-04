---
title: KV
description: Key-value namespaces like Workers KV, for configuration, sessions and caches, reached through a binding.
updated: 2026-12-04
audience: developers
tags: [kv, bindings, sdk, data]
---

A KV namespace stores values by key, like Workers KV
([ADR-0090](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0090-kv-and-queues.md)).
Use it for configuration, feature flags, sessions and caches. Each namespace is its own SQLite
database on a database node, with its own size limit and continuous backups; the application
reaches it only through its [binding](bindings.md).

## Declare a namespace

```yaml
resources:
  config:
    kind: kv
```

The first deployment of an environment creates the namespace (`<application>-<environment>-config`,
1 GiB). Later deployments reuse it; removing the application keeps it. The namespace provides no
variables or secrets: components use it through the SDK, which needs no credentials (the
bindings proxy holds the namespace's token).

## Use it

TypeScript, in containers and in [isolates](applications/components.md), with the API of Workers
KV:

```ts
import { env } from "@opngw/sdk"

await env.config.put("flags", JSON.stringify({ beta: true }), {
  expirationTtl: 3600,          // seconds; or expiration (seconds since the epoch)
  metadata: { by: "deploy" },   // any JSON, at most 1024 bytes
})

const flags = await env.config.get<{ beta: boolean }>("flags", "json") // null when missing
const text = await env.config.get("flags")                             // "text" by default
const { value, metadata } = await env.config.getWithMetadata("flags")
const many = await env.config.get(["a", "b"])                          // Map, at most 100 keys

let cursor: string | undefined
do {
  const page = await env.config.list({ prefix: "user/", limit: 100, cursor })
  for (const key of page.keys) console.log(key.name, key.expiration, key.metadata)
  cursor = page.list_complete ? undefined : page.cursor
} while (cursor)

await env.config.delete("flags")
```

Go:

```go
config, err := env.KV("config")
err = config.Put(ctx, "flags", []byte(`{"beta":true}`), &opngw.KVPutOptions{
    ExpirationTTL: time.Hour,
    Metadata:      map[string]string{"by": "deploy"},
})
v, err := config.Get(ctx, "flags", nil) // errors.Is(err, opngw.ErrKeyNotFound) when missing
page, err := config.List(ctx, &opngw.KVListOptions{Prefix: "user/", Limit: 100})
```

Other languages call the bindings RPC directly (see [the contract](#bindings-rpc)).

## Consistency and caching

- **Reads see every write before them**, on every runner: a namespace has one database and every
  read goes to it. Workers KV is eventually consistent because it replicates to many locations;
  opngw serves a region from one database node, so code written for Workers KV works unchanged.
- **`cacheTtl`** (at least 30 seconds) lets the runner's bindings proxy keep a value, or the
  fact that the key is missing, for that long: `env.config.get("flags", { cacheTtl: 60 })`.
  Writes through the same runner drop the cached value; writes elsewhere become visible there
  after at most `cacheTtl`. Use it for hot keys that rarely change.
- Writes are last-write-wins per key.

## Limits

| | |
| --- | --- |
| Key | 1–512 bytes of UTF-8 |
| Value | 2 MiB (larger data belongs in a [bucket](storage.md)) |
| Metadata | 1024 bytes of JSON |
| Expiration | at least 60 seconds ahead |
| `list` | 1–1000 keys per page, in the order of their bytes |
| Namespace | 1 GiB; a write beyond it fails with `507 full` (`FullError`, `ErrFull`) |

Expired keys disappear from `get` and `list` at once and are deleted by later writes.

## Browse and change values

The management API browses a namespace of an environment's live version (reading needs
`config:read`, changing `config:deploy`; changes are audited as `application.kv.put` and
`application.kv.delete`):

```sh
BASE="$OPNGW_URL/api/v1/tenants/$TENANT/applications/$APP/environments/production"
curl -H "authorization: Bearer $OPNGW_TOKEN" "$BASE/kv"
curl -H "authorization: Bearer $OPNGW_TOKEN" "$BASE/kv/config/keys?prefix=user/&limit=100"
curl -H "authorization: Bearer $OPNGW_TOKEN" "$BASE/kv/config/values/flags"
curl -X PUT -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"text": "{\"beta\":true}", "metadata": {"by": "ann"}, "expiration_ttl": 3600}' \
  "$BASE/kv/config/values/flags"
curl -X DELETE -H "authorization: Bearer $OPNGW_TOKEN" "$BASE/kv/config/values/flags"
```

A value comes back as `text` (when it is UTF-8) and `base64`, with `metadata` and `expiration`
(seconds since the epoch); send binary values as `{"base64": "…"}`. A put expires the key after
`expiration_ttl` seconds or at `expiration` (seconds since the epoch), at least 60 seconds ahead
and not both, as `put` does in code. The namespace's database also appears under **Hosting → Databases** with the
kind `kv`.

## Bindings RPC

What the SDKs send to `http://opngw-bindings` (bindings RPC v1, see
[Bindings](bindings.md)); `{key}` is percent-encoded:

- `GET /v1/kv/{name}/values/{key}?cache_ttl=` → the value as the body, with
  `x-opngw-kv-metadata` (the metadata's JSON, percent-encoded) and `x-opngw-kv-expiration`;
  `404 key_not_found`.
- `PUT /v1/kv/{name}/values/{key}?expiration=&expiration_ttl=` with the value as the body and
  `x-opngw-kv-metadata` → `204`.
- `DELETE /v1/kv/{name}/values/{key}` → `204`.
- `GET /v1/kv/{name}/keys?prefix=&cursor=&limit=` → `{"keys": [{"name", "expiration",
  "metadata"}], "list_complete", "cursor"}`.

## Local development

Point the binding at memory: `OPNGW_BINDINGS='{"config":{"kind":"kv","memory":true}}'` or
`createEnv({ bindings: { config: { kind: "kv", memory: true } } })` (TypeScript).
