---
title: Chat
description: A realtime chat on opngw - rooms as Durable Objects with hibernating WebSockets and SQLite storage, a room list in SQLite, an archiver workflow on cron and previews per pull request.
updated: 2026-12-04
audience: developers
tags: [demo, durable-objects, websockets, isolates, sqlite, strata, workflows, cron, previews]
---

**Chat** is a realtime chat built the way you would build one on opngw: every room is a Durable
Object that keeps its messages in its own SQLite storage and holds the WebSockets of the people
in it, hibernating between messages. The room list lives in SQLite, and a workflow started by a
cron job archives rooms nobody wrote in for a while. The page is a static export; identity is a
name you pick.

The code is in [`apps/chat`](https://github.com/benouarets-dev/opngw-demo/tree/main/apps/chat) of
opngw-demo (MIT). Every excerpt on this page is copied from there.

```mermaid title="Components and bindings of the chat" alt="People load the page from the web component, a static export, and open WebSockets under /api on the chat isolate. The isolate hands each socket to the room's ChatRoom Durable Object, which stores messages in its own SQLite storage and updates the room list in the lobby SQLite database. A daily cron trigger starts the archiver workflow, which asks idle rooms for their transcripts and stores them in the lobby database."
flowchart LR
  people[People] -->|page| web[web: static export]
  people -->|/api, WebSocket| chat[chat: isolate]
  chat -->|getByName| room[ChatRoom objects]
  room --> storage[(object storage)]
  room -->|last activity| lobby[(lobby: SQLite)]
  cron((cron 04:00 UTC)) --> chat
  chat -->|create| arch[archiver-workflow]
  arch -->|archive| room
  arch --> lobby
```

| Feature | Where in the chat |
| --- | --- |
| Static preset | `web`: a Next.js static export |
| Isolate with a public WebSocket route | `chat`: API and sockets under `/api` |
| Durable Objects | `ChatRoom`: messages, presence, typing, hibernation |
| SQLite with Strata | The room list and archived transcripts |
| Workflow | `archiver-workflow`: one durable step per idle room |
| Cron trigger | Starts the archiver once a day |
| [Previews](../developers/previews.md) | One per pull request, with a branch of `lobby` |

The UI comes from the [@opngw/ui](https://ui.opngw.com) registry: room list, message list,
composer, presence list and live indicator.

## The manifest

```yaml title="apps/chat/opngw.yaml"
components:
  # The page: a Next.js static export (output: "export"), served by the static preset.
  web:
    kind: application
    preset: static
    routes:
      - host: chat.example.com # replace with a host of yours
        access: { public: true }

  # The API and the WebSockets under /api, the ChatRoom Durable Object class, and the cron
  # trigger that starts the archiver at 04:00 UTC.
  chat:
    kind: isolate
    build: { context: ., dockerfile: worker/Dockerfile }
    isolate:
      main: index.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    env:
      IDLE_DAYS: "${IDLE_DAYS}"
    routes:
      - host: chat.example.com
        prefix: /api
        access: { public: true }
        websocket: true
        rate_limits:
          - { key: ip, requests: 240, window_seconds: 60 }
    triggers:
      cron: ["0 4 * * *"]

  # Archives rooms without a message for IDLE_DAYS: one durable step per room.
  archiver-workflow:
    kind: workflow
    build: { context: ., dockerfile: worker/Dockerfile }
    isolate:
      main: archiver.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    workflow:
      retries: 3
      timeout: 1m

environments:
  production: {}
  # One preview per pull request, with a branch of the room list (schema only) and its own rooms.
  preview:
    pull_requests: true
    scale_to_zero: { idle: 15m }

variables:
  IDLE_DAYS:
    description: Days without a message after which the archiver closes a room.
    default: "30"

resources:
  lobby: { kind: sqlite, branch: schema } # the room list and the archives
  rooms: { kind: durable_object, class_name: ChatRoom, component: chat }
  archiver: { kind: workflow, workflow: archiver-workflow }
```

## A room is a Durable Object

The isolate hands each upgrade to the room's object, with the room and the person's name:

```ts title="apps/chat/worker/index.ts"
  fetch(request: Request, env: ChatEnv): Promise<Response> {
    return handleApi(request, env, (roomId, name, upgrade) => {
      // The room's object gets the upgrade, with the room and the person's name in headers.
      const headers = new Headers(upgrade.headers)
      headers.set("x-chat-room", roomId)
      headers.set("x-chat-name", name)
      return env.rooms.getByName(roomId).fetch(new Request(upgrade, { headers }))
    })
  },
```

The object accepts the socket with `acceptWebSocket`, so it may leave memory while the sockets
stay open, and keeps the name as the socket's attachment across those sleeps:

```ts title="apps/chat/worker/room.ts"
export class ChatRoom extends DurableObject<ChatEnv> implements Room {
  private readonly room: RoomCore

  constructor(ctx: DurableObjectState, env: ChatEnv) {
    super(ctx, env)
    ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
    this.room = new RoomCore(
      ctx.storage.sql as unknown as RoomSql,
      () => ctx.getWebSockets().map(member),
      async ({ preview, at, count }) => {
        const id = this.roomId()
        if (id) await recordActivity(database(env), id, preview, at, count)
      },
    )
  }

  /** The room's slug, remembered from the first connection (the list is keyed by it). */
  private roomId(): string | undefined {
    const [row] = this.ctx.storage.sql
      .exec<{ value: string }>("SELECT value FROM meta WHERE key = 'room'")
      .toArray()
    return row?.value
  }

  override fetch(request: Request): Response {
    const room = request.headers.get("x-chat-room")
    const name = request.headers.get("x-chat-name") ?? "someone"
    if (room) this.ctx.storage.sql.exec("INSERT OR IGNORE INTO meta VALUES ('room', ?)", room)
    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    pair[1].serializeAttachment({ name })
    this.room.join(member(pair[1]))
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    await this.room.receive(member(ws), message)
  }

  override webSocketClose(ws: WebSocket) {
    this.room.leave(member(ws))
  }

  /** JS RPC for the archiver: the transcript, and an empty room afterwards. */
  archive(): WireMessage[] {
    return this.room.archive()
  }
}
```

What a room does is plain TypeScript, shared by the object and the local server: messages go
into the object's SQLite storage and to every socket, and the room list hears about the activity.

```ts title="apps/chat/lib/room-core.ts"
  async receive(member: Member, raw: string | ArrayBuffer): Promise<void> {
    if (raw === "ping") return member.send("pong")
    const event = parseClientEvent(raw)
    if (!event) return
    if (event.type === "typing")
      return this.broadcast({ type: "typing", name: member.name }, member)
    const at = new Date().toISOString()
    const [row] = this.sql
      .exec<{ id: number }>(
        "INSERT INTO messages (author, text, at) VALUES (?, ?, ?) RETURNING id",
        member.name,
        event.text,
        at,
      )
      .toArray()
    const message: WireMessage = { id: row!.id, author: member.name, text: event.text, at }
    this.broadcast({ type: "message", message })
    const [count] = this.sql.exec<{ n: number }>("SELECT count(*) AS n FROM messages").toArray()
    const preview = `${member.name}: ${event.text.split("\n")[0]!.slice(0, 80)}`
    await this.activity({ preview, at, count: count?.n ?? 0 })
  }
```

## Archiving idle rooms

Once a day the cron trigger starts the archiver; `createBatch` with the day in the id makes a
second fire of the same day a no-op. The workflow takes its cutoff from the instance's start, so
every replay sees the same rooms, and archives each room as its own durable step:

```ts title="apps/chat/lib/archiver.ts"
export class Archiver extends WorkflowEntrypoint<ArchiverEnv, ArchiveParams> {
  async run(event: WorkflowEvent<ArchiveParams>, step: WorkflowStep) {
    const db = database(this.env)
    // The cutoff comes from the instance's start, so every replay sees the same rooms.
    const cutoff = new Date(event.timestamp.getTime() - event.payload.idleDays * 86_400_000)
    const ids = await step.do("find-idle-rooms", async () =>
      (await idleRooms(db, cutoff)).map((r) => r.id),
    )
    let messages = 0
    for (const id of ids) {
      messages += await step.do(
        `archive-${id}`,
        { retries: { limit: 3, delay: "10 seconds", backoff: "exponential" } },
        async () => {
          const transcript = await this.env.rooms.getByName(id).archive()
          await storeArchive(db, id, transcript)
          return transcript.length
        },
      )
    }
    return { rooms: ids.length, messages }
  }
}
```

## Previews

The chat has no bucket and no sign-in resource, so every pull request gets a preview: its own
room objects and a branch of the `lobby` database (`branch: schema`). It sleeps after 15 idle
minutes.

## Run it locally

```sh
pnpm install
pnpm dev:chat        # the page on http://localhost:3400, the chat server on :3401
curl -X POST 'localhost:3401/__dev/archive?idleDays=0'
pnpm --filter @opngw-demo/chat test
```

The local server runs the same API handler and room logic on Node.js: a `node:sqlite` file per
room stands in for the objects' storage, and the SDK's local runtime runs the archiver and its
daily cron trigger on the real clock.

## Deploy it

1. Sign in at [app.opngw.com](https://app.opngw.com), or install the CLI and run `opngw login`.
2. Fork [opngw-demo](https://github.com/benouarets-dev/opngw-demo) and replace
   `chat.example.com` in `apps/chat/opngw.yaml` with a host of yours.
3. Create the application: **Applications → From a connected repository**, path `apps/chat`,
   with **Deploy on every push**. Or from a checkout:

   ```sh
   cd apps/chat
   opngw link
   opngw deploy --prod --wait
   ```
