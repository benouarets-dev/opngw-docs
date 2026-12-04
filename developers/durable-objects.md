---
title: Durable Objects
description: Stateful actors with their own SQLite storage, alarms and hibernating WebSockets, run in your application's isolates like Cloudflare Durable Objects.
updated: 2026-12-04
audience: developers
tags: [durable-objects, isolates, bindings, data]
---

A Durable Object is a class whose instances each have an id, run once at a time and keep their
own strongly consistent storage, like Cloudflare Durable Objects
([ADR-0091](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0091-durable-objects-and-workflows-from-code.md)).
Use them for chat rooms, collaborative documents, rate limiters, counters and checkouts. opngw
runs them in workerd, the runtime of [isolate components](applications/components.md#isolates): code
written for Cloudflare runs unchanged.

## Declare a namespace

A `kind: durable_object` resource names a class that an isolate component exports:

```yaml title="opngw.yaml"
resources:
  rooms:
    kind: durable_object
    class_name: ChatRoom     # exported by the component's main module
    component: chat          # a kind: isolate component of this manifest
components:
  chat:
    kind: isolate
    build: { context: ., dockerfile: Dockerfile.worker }
    isolate: { main: index.js, compatibility_date: 2026-11-01 }
    routes:
      - { host: chat.example.com, access: public }
```

- `class_name` is a JavaScript class name; each class of a component has at most one namespace.
- Every isolate component of the environment gets `env.rooms`; workflow components do not (they
  run on demand). Containers see the binding in `OPNGW_BINDINGS` but cannot use it: reach the
  objects through a route of the environment's isolates or a
  [service binding](bindings.md#services).
- Namespaces are SQLite-backed (Cloudflare's `new_sqlite_classes`); the key-value storage API
  works on the same database.

## Write the class

```js title="index.js"
import { DurableObject } from "cloudflare:workers"   // or "@opngw/sdk/workers"

export class ChatRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS messages (at INTEGER, text TEXT)")
  }

  async post(text) {                       // called through RPC: await stub.post("hi")
    this.ctx.storage.sql.exec("INSERT INTO messages VALUES (?, ?)", Date.now(), text)
    await this.ctx.storage.setAlarm(Date.now() + 60_000)
    for (const ws of this.ctx.getWebSockets()) ws.send(text)
  }

  async fetch(request) {                   // WebSockets that hibernate
    const [client, server] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(server)
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws, message) { await this.post(String(message)) }

  async alarm() {
    this.ctx.storage.sql.exec("DELETE FROM messages WHERE at < ?", Date.now() - 86_400_000)
  }
}

export default {
  async fetch(request, env) {
    const room = env.rooms.getByName(new URL(request.url).searchParams.get("room") ?? "lobby")
    if (request.headers.get("upgrade") === "websocket") return room.fetch(request)
    await room.post(await request.text())
    return new Response("sent")
  },
}
```

- `env.rooms` has `idFromName`, `newUniqueId`, `idFromString`, `get` and `getByName`; stubs
  have `fetch()` and the class's methods as RPC calls.
- `@opngw/sdk` types the namespace (`DurableObjectNamespace<ChatRoom>`, `DurableObjectStub`) for
  code that does not use `@cloudflare/workers-types`; see the [SDK](sdk.md).

## How it runs

- **One place per environment.** An environment with Durable Objects runs its isolates in a
  workerd process of its own on one runner. workerd keeps one instance per object id, and the
  environment stays on the runner that holds its objects: a later deployment goes there, and is
  refused with `409 object_storage_unavailable` if that runner was removed. The console's
  Durable Objects page, and `object_storage` of each environment in
  `GET /api/v1/tenants/{tenant}/applications/{id}/environments`, show that runner (`runner`,
  `runner_name`, `available`) and the environment's `directory` in its `objects` volume.
- **Storage** is one SQLite file per object on the runner's disk (the `objects` volume). A write
  is committed before the object's answer leaves it.
- **Deployments restart the objects.** A new version of the environment's isolates stops the old
  process before the new one starts; requests in that moment fail and WebSockets close, so
  clients reconnect (as after a deployment on Cloudflare). Deployments of other applications do
  not touch them.
- **Eviction and hibernation:** an object leaves memory 10 s after its last request (70 s after
  its last client disconnected) and comes back from its storage on the next one. With
  `ctx.acceptWebSocket()` the object leaves memory while its clients stay connected.
- **Alarms** fire at their time, also while the environment sleeps
  ([scale to zero](applications/environments.md#scale-to-zero)); a failing `alarm()` is retried
  with growing delays.
- **Limits:** at most 16 resources per manifest; an environment's objects share the hosting
  component's memory (`resources.memory`) and CPU; there is no limit per object.

## Backups and restore

- **Every 15 minutes** (the installation's `[hosting] objects_backup_minutes`) the runner backs up
  the objects that changed since the last backup into the installation's backup bucket on its
  storage nodes. It copies them while they run, one consistent state per object, without
  stopping the environment; nothing is written when nothing changed. Backups are kept seven days,
  the two newest always.
- **On demand:** `POST /api/v1/tenants/{tenant}/applications/{id}/environments/{environment}/objects/backups`
  (the runner takes it within 15 s and always writes a backup), for example before a risky
  deployment.
- **See them:** `GET …/environments/{environment}/objects` (the runner that holds the objects,
  whether it is available, the last backup's time and error) and `GET …/objects/backups`
  (`id`, `taken_at`, `files`, `bytes`, `uploaded_bytes`; objects unchanged since an earlier
  backup are not uploaded again).
- **Restore:** `POST …/environments/{environment}/objects/restore` with
  `{"backup": "<id>"}` (or `"latest"`, the default) rolls the environment out again; the runner
  stops the environment's object host, puts the backup in place and starts it. Every change after
  the backup is lost, and an alarm that fired after the backup can fire again.
- **Did it work?** `GET …/environments/{environment}/objects` shows the last restore with its
  `state`: `pending` until the runner reports it, `applied` (with `finished_at`) once the backup is
  in place, or `failed` with the runner's `error` (for example when the backup bucket cannot be
  reached). A failed restore fails its deployment at once and the environment goes back to the
  version that ran before, with the data it had; nothing was replaced, so request the restore
  again once the cause is gone. Only a pending restore is carried by later deployments. Runners
  with an agent before 0.1.6 report nothing, so their restores stay `pending`.
- **When the runner is gone:** deployments fail with `409 object_storage_unavailable` once its
  node was removed (or its approval revoked). The same call then moves the environment to
  another runner (`"runner": "<node id>"`, or the one with the fewest workloads) and restores the
  backup there; `"backup": "none"` starts the objects empty instead. Nothing moves by itself: a
  runner that is only unreachable may come back with newer data, so an operator decides. While
  the runner is still approved, a move is refused with `409 object_storage_available`.

> [!NOTE]
> A runner lost between two backups loses the changes since the last one: at most the backup
> interval (15 minutes by default). Back up on demand before work you might want to undo.
