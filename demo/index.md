---
title: opngw tour
description: A demo application that uses every opngw binding, with the manifest and the code behind each one.
updated: 2026-12-04
audience: developers
tags: [demo, example, bindings, isolates, containers, sdk]
---

The **opngw tour** is a small but real application that uses every binding opngw offers: SQLite,
PostgreSQL, KV, queues, buckets, Durable Objects, workflows, cron triggers, service bindings,
variables and secrets. One `opngw.yaml` declares all of it. Its UI shows each binding as a card
with a button to try it, the answer, and a link to the code. This page walks through the manifest
and the code of each binding, so you can see how the platform feels before you build on it.

The source is in [benouarets-dev/opngw-demo](https://github.com/benouarets-dev/opngw-demo)
(AGPL-3.0-only). Every excerpt below is copied from that repository.

## What is in it

| Component | Kind | Runs | What it does |
| --- | --- | --- | --- |
| `web` | `application`, preset `static` | Container | The UI: plain HTML, CSS and JavaScript |
| `api` | `isolate` | V8 isolate in workerd | One route per binding, the cron and queue handlers, the Durable Object class |
| `onboarding` | `workflow` with `isolate:` settings | On demand | A durable workflow with a retried step and a sleep |
| `greeter` | `api`, preset `hono` | Container | Reached only through a service binding; uses the same bindings from Node.js and owns the PostgreSQL guestbook |

```mermaid title="Components and bindings of the tour" alt="A browser reaches the gateway, which routes / to the web component and /api to the api isolate. The api isolate uses SQLite, KV, a queue, a bucket and the Durable Object namespace, starts the onboarding workflow, and calls the greeter container through a service binding. The greeter uses the same bindings plus PostgreSQL."
flowchart LR
  browser[Browser] --> gw[Gateway]
  gw -->|/| web[web: static UI]
  gw -->|/api| api[api: isolate]
  api --> data[(db, cache, jobs, files)]
  api --> counters[counters: Durable Object]
  api -->|onboarding-flow| flow[onboarding: workflow]
  api -->|hello: service binding| greeter[greeter: container]
  greeter --> data
  greeter --> pg[(pg: PostgreSQL)]
```

| Binding | Resource in the tour | Isolate | Container | Card in the UI |
| --- | --- | --- | --- | --- |
| [SQLite](#sqlite) | `db: { kind: sqlite }` | yes | yes | Add and list notes |
| [PostgreSQL](#postgresql) | `pg: { kind: postgres }` | later | yes | Sign the guestbook |
| [KV](#kv) | `cache: { kind: kv }` | yes | yes | Visit counter, cached quote |
| [Queues](#queues) | `jobs`, `jobs-dlq: { kind: queue }` | yes | yes | Send a job, read results |
| [Buckets](#buckets) | `files: { kind: bucket }` | yes | yes | Upload, list, download |
| [Durable Objects](#durable-objects) | `counters: { kind: durable_object }` | yes | coming in 0.2.0 | Live counter |
| [Workflows](#workflows) | `onboarding-flow: { kind: workflow }` | yes | yes | Start, follow the steps |
| [Cron triggers](#cron-triggers) | `triggers.cron` | yes | yes | Last run |
| [Service bindings](#service-bindings) | `hello: { kind: service }` | yes | yes | Call the greeter |
| [Variables and secrets](#variables-and-secrets) | `env`, `secrets`, `variables` | yes | yes | Read config |

## The manifest

Everything the tour needs is in one file: four components, their routes and triggers, the
resources, a production environment and one preview per pull request. Replace
`tour.example.com` with a host of yours before you deploy.

```yaml title="opngw.yaml"
version: 1
name: opngw-tour

components:
  # The UI: static files, served by the static preset (BusyBox httpd on 8080).
  web:
    kind: application
    preset: static
    build: { context: apps/web }
    routes:
      - host: tour.example.com # replace with a host of yours
        access: { public: true }

  # The API: a Workers-style module in a V8 isolate. It uses SQLite, KV, queues, buckets, the
  # Durable Object namespace it exports, the workflow binding, the service binding and the
  # variables and secrets below; it consumes the queue and answers the cron trigger.
  api:
    kind: isolate
    build: { context: apps/api, dockerfile: Dockerfile }
    isolate:
      main: index.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    resources: { memory: 128Mi }
    env:
      GREETING: "Hello from the opngw tour"
      APP_ENVIRONMENT: "${OPNGW_ENVIRONMENT}"
      OWNER: "${TOUR_OWNER}"
    secrets:
      SIGNING_KEY: signing-key
    routes:
      - host: tour.example.com
        prefix: /api
        access: { public: true }
        websocket: true # the live counter of the Durable Object
        max_body: 5Mi # bucket uploads
        rate_limits:
          - { key: ip, requests: 120, window_seconds: 60 }
    triggers:
      cron: ["*/15 * * * *"]
      queues:
        - queue: jobs
          batch_size: 10
          max_wait: 2s
          retries: 3
          retry_delay: 10s
          dead_letter: jobs-dlq

  # A durable workflow, run in an isolate from the same bundle as the API. The API starts it
  # through the `onboarding-flow` binding.
  onboarding:
    kind: workflow
    build: { context: apps/api, dockerfile: Dockerfile }
    isolate:
      main: workflow.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    workflow:
      retries: 3
      timeout: 5m

  # A small Hono container. The API reaches it through the `hello` service binding, never
  # through a public route; it owns the PostgreSQL guestbook (PostgreSQL bindings are not
  # available in isolates yet).
  greeter:
    kind: api
    preset: hono
    build: { context: apps/greeter }
    depends_on: [pg]
    release:
      command: node dist/migrate.js # runs with the owner role before new instances start
    health: { path: /healthz }
    callers: [opngw-tour]

environments:
  production: {}
  preview:
    pull_requests: true
    scale_to_zero: { idle: 15m }
    components:
      api:
        env: { GREETING: "Hello from a preview" }

secrets:
  signing-key:
    generate: hex
    length: 32
    description: Signs the demo's download links; generated once per environment.

variables:
  TOUR_OWNER:
    description: Who runs this tour; shown on the variables card.
    default: you

resources:
  db: { kind: sqlite } # D1-style database: notes
  pg: { kind: postgres, version: "18" } # PostgreSQL instance per environment: guestbook
  cache: { kind: kv } # Workers KV-style: counters and a cache with expiration
  jobs: { kind: queue } # Cloudflare Queues-style: producer in the API, consumer too
  jobs-dlq: { kind: queue } # dead letters of `jobs`
  files: { kind: bucket } # R2-style object storage: uploads
  counters: { kind: durable_object, class_name: Counter, component: api }
  onboarding-flow: { kind: workflow, workflow: onboarding }
  hello: # service binding to the greeter component
    kind: service
    application: opngw-tour
    component: greeter
```

The fields are described in the [Manifest schema](../reference/manifest.md); components, presets
and isolates in [Components](../developers/applications/components.md).

## Isolates and containers

Bindings belong to the environment, so every component reaches every one of them by name. The API
isolate gets them in the `env` parameter of its handlers; the module only describes their types:

```ts title="apps/api/src/env.ts"
export interface Env {
  // Resources (bindings)
  db: SqliteBinding
  cache: KvNamespace
  jobs: QueueBinding<Job>
  "jobs-dlq": QueueBinding<Job>
  files: BucketBinding
  counters: DurableObjectNamespace<Counter>
  "onboarding-flow": WorkflowBinding<OnboardingParams>
  hello: ServiceBinding

  // Variables (components.api.env)
  GREETING: string
  APP_ENVIRONMENT: string
  OWNER: string

  // Secrets (components.api.secrets)
  SIGNING_KEY: string
}
```

The greeter container builds the same `env` with `@opngw/sdk` from what the runner injects
(`OPNGW_BINDINGS_URL`, `OPNGW_BINDINGS`). The binding objects are the same in both, so the calls
read the same:

```ts title="apps/greeter/src/env.ts"
declare module "@opngw/sdk" {
  interface Bindings {
    db: SqliteBinding
    pg: PostgresBinding
    cache: KvNamespace
    jobs: QueueBinding<{ text: string; from: string }>
    files: BucketBinding
    "onboarding-flow": WorkflowBinding<{ name: string }>
  }
}

/**
 * On opngw: the runtime's bindings. Locally (no OPNGW_BINDINGS): a SQLite file shared with the
 * API's dev server, memory for KV, queue and bucket, and PostgreSQL at DATABASE_URL.
 */
export const env = process.env.OPNGW_BINDINGS
  ? createEnv()
```

The sections below show the isolate's code first and the same binding from the greeter next to
it. Until `@opngw/sdk` is published on npm, the demo resolves it from a checkout of
[opngw-sdk](https://github.com/benouarets-dev/opngw-sdk) (see the repository's README).

## SQLite

A D1-style database. Isolates have no release step, so the API applies its migrations on first
use and records them in `d1_migrations`, one of the migration history tables that a preview's
[database branch](../developers/previews.md#database-branches) keeps.

```ts tab="Isolate" title="apps/api/src/bindings/sqlite.ts"
/** Applies the migrations that have not run yet, each in its own transaction. */
export async function migrate(db: SqliteBinding): Promise<string[]> {
  if (migrated.has(db)) return []
  await db
    .prepare(
      "CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE NOT NULL, applied_at TEXT NOT NULL)",
    )
    .run()
  const done = await db.prepare("SELECT name FROM d1_migrations").all<{ name: string }>()
  const applied = new Set(done.results.map((r) => r.name))
  const ran: string[] = []
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.name)) continue
    // The migration and its record commit together, or not at all.
    await db.batch([
      db.prepare(migration.sql),
      db
        .prepare("INSERT INTO d1_migrations (name, applied_at) VALUES (?, ?)")
        .bind(migration.name, new Date().toISOString()),
    ])
    ran.push(migration.name)
  }
  migrated.add(db)
  return ran
}

export async function listNotes(db: SqliteBinding, limit = 20): Promise<Note[]> {
  await migrate(db)
  const { results } = await db
    .prepare("SELECT id, text, source, created_at FROM notes ORDER BY id DESC LIMIT ?")
    .bind(limit)
    .all<Note>()
  return results
}

export async function addNote(db: SqliteBinding, note: string, source = "ui"): Promise<Note> {
  await migrate(db)
  const row = await db
    .prepare(
      "INSERT INTO notes (text, source, created_at) VALUES (?, ?, ?) RETURNING id, text, source, created_at",
    )
    .bind(note, source, Date.now())
    .first<Note>()
  return row!
}
```

```ts tab="Container" title="apps/greeter/src/tour.ts"
// SQLite: the notes table the isolate migrated.
sqlite: await attempt(async () => ({
  notes: (await env.db.prepare("SELECT count(*) AS n FROM notes").first<number>("n")) ?? 0,
})),
```

Reference: [Bindings → SQLite](../developers/bindings.md#sqlite),
[Databases](../developers/databases.md).

## PostgreSQL

The `pg` resource runs a PostgreSQL instance per environment. The greeter's release step migrates
it with the owner role before new instances start; the application connects with its own role
through node-postgres. The isolate reaches the guestbook through the greeter, because PostgreSQL
bindings are not available in isolates yet.

```ts title="apps/greeter/src/guestbook.ts"
let pool: pg.Pool | undefined

async function db(): Promise<pg.Pool> {
  if (!pool) {
    const { connectionString } = await env.pg.info() // the application role
    pool = new pg.Pool({ connectionString, max: 5 })
  }
  return pool
}

export async function entries(limit = 20): Promise<Entry[]> {
  const { rows } = await (
    await db()
  ).query<Entry>(
    "SELECT id::text, name, message, created_at::text FROM guestbook ORDER BY id DESC LIMIT $1",
    [limit],
  )
  return rows
}

export async function sign(name: string, message: string): Promise<Entry> {
  const { rows } = await (
    await db()
  ).query<Entry>(
    "INSERT INTO guestbook (name, message) VALUES ($1, $2) RETURNING id::text, name, message, created_at::text",
    [name, message],
  )
  return rows[0]!
}
```

```ts title="apps/greeter/src/migrate.ts"
// The release step (`release.command: node dist/migrate.js`): runs once per rollout, before new
// instances start, with the owner role. Applied files are recorded in schema_migrations, a
// table that database branches of previews keep.
import { readdir, readFile } from "node:fs/promises"
import pg from "pg"
import { env } from "./env.js"

const dir = new URL("../migrations/", import.meta.url)

const { connectionString } = await env.pg.info("owner")
const client = new pg.Client({ connectionString })
await client.connect()
```

Reference: [Bindings → PostgreSQL](../developers/bindings.md#postgresql).

## KV

A Workers KV-style namespace: a visit counter, and a value cached for 60 seconds with
`expirationTtl` and metadata. KV is last-write-wins per key; for exact counts under concurrent
writers, use a Durable Object as the live counter does.

```ts tab="Isolate" title="apps/api/src/bindings/kv.ts"
/** Returns a value that is "expensive" to compute, cached in KV for 60 seconds. */
export async function cachedQuote(cache: KvNamespace, now = Date.now()): Promise<CachedQuote> {
  const hit = await cache.getWithMetadata<{ quote: string }, { computedAt: number }>(
    "quote-of-the-minute",
    "json",
  )
  if (hit.value && hit.metadata) {
    const age = Math.floor((now - hit.metadata.computedAt) / 1000)
    return {
      quote: hit.value.quote,
      computedAt: new Date(hit.metadata.computedAt).toISOString(),
      fromCache: true,
      expiresInSeconds: Math.max(TTL - age, 0),
    }
  }
  const quote = QUOTES[Math.floor(now / 1000) % QUOTES.length]!
  await cache.put("quote-of-the-minute", JSON.stringify({ quote }), {
    expirationTtl: TTL,
    metadata: { computedAt: now },
  })
  return { quote, computedAt: new Date(now).toISOString(), fromCache: false, expiresInSeconds: TTL }
}
```

```ts tab="Container" title="apps/greeter/src/tour.ts"
// KV: the visit counter the isolate writes.
kv: await attempt(async () => ({ visits: Number((await env.cache.get("visits")) ?? "0") })),
```

Reference: [KV](../developers/kv.md).

## Queues

The API sends jobs to `jobs` and consumes them too (`triggers.queues`): the runtime calls the
module's `queue` handler with batches. A job that contains "fail" is retried after 10 seconds and
moves to `jobs-dlq` after its last retry. A job sent from the greeter lands in the same consumer.

```ts tab="Isolate" title="apps/api/src/bindings/queue.ts"
export async function enqueue(jobs: QueueBinding<Job>, job: Job, delaySeconds = 0): Promise<void> {
  await jobs.send(job, { delaySeconds })
}

/**
 * The consumer: called with batches of up to 10 messages. A message that throws is retried
 * after 10 seconds (`retry_delay`) and lands in `jobs-dlq` after its last retry.
 */
export async function consume(batch: MessageBatch<Job>, cache: KvNamespace): Promise<void> {
  for (const message of batch.messages) {
    const input = message.body.text
    if (input.toLowerCase().includes("fail")) {
      // Shows retries and the dead-letter queue: this job never succeeds.
      message.retry()
      continue
    }
    const result: JobResult = {
      id: message.id,
      input,
      output: input.split("").reverse().join(""),
      from: message.body.from,
      attempts: message.attempts,
      processedAt: new Date().toISOString(),
    }
    await cache.put(`jobs/${message.id}`, JSON.stringify(result), { expirationTtl: 3600 })
    message.ack()
  }
}
```

```ts tab="Container" title="apps/greeter/src/tour.ts"
// Queue: a job sent from here is consumed by the isolate, like its own.
queue: await attempt(async () => {
  await env.jobs.send({ text: "hello from the container", from: "container" })
  return { sent: true }
}),
```

Reference: [Queues](../developers/queues.md).

## Buckets

R2-style object storage with no keys in code: the bindings proxy holds the bucket's access key.
The API stores uploads under `uploads/` with their content type and streams downloads back with
`writeHttpMetadata`.

```ts tab="Isolate" title="apps/api/src/bindings/bucket.ts"
{
  method: "GET",
  path: "/api/bucket/files/:name",
  handler: async (_req, env, params) => {
    const object = await env.files.get(PREFIX + (params.name ?? ""))
    if (!object) return problem(404, "no such file")
    const headers = new Headers()
    object.writeHttpMetadata(headers)
    headers.set("content-disposition", `attachment; filename="${params.name ?? "file"}"`)
    return new Response(object.body, { headers })
  },
},
```

```ts tab="Container" title="apps/greeter/src/tour.ts"
// Bucket: the uploads of the isolate.
bucket: await attempt(async () => ({
  files: (await env.files.list({ prefix: "uploads/" })).objects.length,
})),
```

Reference: [Bindings → Buckets](../developers/bindings.md#buckets),
[Object storage](../developers/storage.md).

## Durable Objects

The `counters` namespace is the `Counter` class the API exports. Each counter name is one object
with its own SQLite storage, so increments are exact. Clients watch the value over a WebSocket
that hibernates while nothing happens; the route sets `websocket: true`.

```ts title="apps/api/src/counter.ts"
export class Counter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS counter (id INTEGER PRIMARY KEY CHECK (id = 1), value INTEGER NOT NULL)",
    )
    ctx.storage.sql.exec("INSERT OR IGNORE INTO counter (id, value) VALUES (1, 0)")
  }

  /** JS RPC: `await env.counters.getByName("lobby").increment()`. */
  increment(by = 1): number {
    const { value } = this.ctx.storage.sql
      .exec<{ value: number }>(
        "UPDATE counter SET value = value + ? WHERE id = 1 RETURNING value",
        by,
      )
      .one()
    for (const ws of this.ctx.getWebSockets()) ws.send(JSON.stringify({ value }))
    return value
  }

  value(): number {
    return this.ctx.storage.sql.exec<{ value: number }>("SELECT value FROM counter").one().value
  }

  /** WebSocket upgrades: hibernatable, so the object may leave memory while clients wait. */
  override fetch(): Response {
    const pair = new WebSocketPair()
    this.ctx.acceptWebSocket(pair[1])
    pair[1].send(JSON.stringify({ value: this.value() }))
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  override webSocketMessage(_ws: WebSocket, message: string | ArrayBuffer): void {
    if (message === "increment") this.increment()
  }
}
```

The API reaches an object by name and calls its methods over JS RPC:

```ts title="apps/api/src/bindings/durable-object.ts"
handler: async (req, env, params) => {
  const name = counterName(params.name)
  if (!name) return problem(400, "counter name: 1–40 of a-z, 0-9 and -")
  const counter = env.counters.getByName(name)
  if (req.headers.get("upgrade")?.toLowerCase() === "websocket") return counter.fetch(req)
  return json({ name, value: await counter.value() })
},
```

> [!NOTE]
> Durable Objects run in the environment's isolates. Direct use from containers is coming in
> 0.2.0; until then a container reaches them through a route of an isolate or a service binding.

Reference: [Durable Objects](../developers/durable-objects.md).

## Workflows

`onboarding` is a `kind: workflow` component that runs in an isolate from the same bundle as the
API (`isolate.main: workflow.js`). The engine calls it only while it has work. A step that throws
is retried after 2 seconds, and the sleep costs nothing while it lasts:

```ts title="apps/api/src/workflow.ts"
export default class Onboarding extends WorkflowEntrypoint<OnboardingEnv, OnboardingParams> {
  async run(event: WorkflowEvent<OnboardingParams>, step: WorkflowStep): Promise<OnboardingResult> {
    const name = event.payload.name

    // Step 1: runs once; its output is recorded and replayed on later calls.
    const noteId = await step.do("create-profile", async () => {
      const note = await addNote(this.env.db, `Welcome, ${name}!`, "workflow")
      return note.id
    })

    // Step 2: fails on its first attempt to show retries. The engine waits 2 seconds and calls
    // the workflow again; the step succeeds on the second attempt.
    const greetingAttempts = await step.do(
      "flaky-greeting",
      { retries: { limit: 3, delay: "2 seconds", backoff: "constant" } },
      async () => {
        const key = `workflow/${event.instanceId}/attempts`
        const attempts = Number((await this.env.cache.get(key)) ?? "0") + 1
        await this.env.cache.put(key, String(attempts), { expirationTtl: 3600 })
        if (attempts < 2) throw new Error(`greeting service busy (attempt ${attempts})`)
        return attempts
      },
    )

    // Step 3: a sleep costs nothing; nothing of the workflow runs meanwhile.
    await step.sleep("cool-off", "10 seconds")

    // Step 4: the output of the instance.
    return step.do("finish", () => ({
      name,
      noteId,
      greetingAttempts,
      finishedAt: new Date().toISOString(),
    }))
  }
}
```

The `onboarding-flow` resource starts it from code; the UI follows the instance with `status()`:

```ts tab="Isolate" title="apps/api/src/bindings/workflow.ts"
export async function start(flow: WorkflowBinding<OnboardingParams>, name: string) {
  // A readable id, unique per start; without one the engine picks a UUID.
  const id = `onboard-${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)}-${Date.now()}`
  const instance = await flow.create({ id, params: { name } })
  return { id: instance.id, status: await instance.status() }
}
```

```ts tab="Container" title="apps/greeter/src/tour.ts"
// Workflow: the same binding the isolate uses to start the onboarding workflow.
workflow: await attempt(async () => {
  const instance = await env["onboarding-flow"].create({ params: { name: "container" } })
  return { started: instance.id }
}),
```

Reference: [Cron and workflows](../developers/applications/workflows.md#starting-workflows-from-code).

## Cron triggers

`triggers.cron: ["*/15 * * * *"]` calls the module's `scheduled` handler every 15 minutes, also
while the environment sleeps. The tour prunes week-old notes and records a heartbeat in KV:

```ts title="apps/api/src/bindings/cron.ts"
export async function scheduled(
  controller: ScheduledController,
  env: Pick<Env, "db" | "cache">,
): Promise<Heartbeat> {
  const prunedNotes = await pruneNotes(env.db, controller.scheduledTime, WEEK)
  const heartbeat: Heartbeat = {
    cron: controller.cron,
    scheduledTime: new Date(controller.scheduledTime).toISOString(),
    ranAt: new Date().toISOString(),
    prunedNotes,
  }
  await env.cache.put("cron/last", JSON.stringify(heartbeat))
  return heartbeat
}
```

The handlers of the isolate's module, as on Workers:

```ts title="apps/api/src/app.ts"
export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return dispatch(routes, request, env)
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    await cron.scheduled(controller, env)
  },

  async queue(batch: MessageBatch<Job>, env: Env): Promise<void> {
    await queue.consume(batch, env.cache)
  },
}
```

A container answers the same calls with `handleOpngw`, `withOpngw` or `opngwMiddleware` from
`@opngw/sdk`. Reference: [Cron and workflows](../developers/applications/workflows.md#cron-triggers).

## Service bindings

The `hello` resource binds the greeter component. The request goes through the bindings proxy,
never through a public route (the greeter has none), and the greeter learns who calls from
`x-opngw-caller`, which opngw sets:

```ts tab="Caller" title="apps/api/src/bindings/service.ts"
/** Forwards to the greeter and returns its answer unchanged, error statuses included. */
export function callGreeter(hello: ServiceBinding, path: string, init?: RequestInit) {
  // Only the path and query count; the host is the binding's name by convention.
  return hello.fetch(`http://hello${path}`, init)
}

export const routes: Route[] = [
  {
    method: "GET",
    path: "/api/service/hello",
    handler: async (req, env) => {
      const name = new URL(req.url).searchParams.get("name") ?? "world"
      return callGreeter(env.hello, `/hello?name=${encodeURIComponent(name.slice(0, 40))}`)
    },
  },
```

```ts tab="Target" title="apps/greeter/src/server.ts"
app.get("/hello", (c) => {
  const name = (c.req.query("name") ?? "world").slice(0, 40)
  return c.json({
    greeting: `Hello, ${name}!`,
    answeredBy: "greeter (container)",
    caller: c.req.header("x-opngw-caller") ?? null, // <application id>/<environment>
  })
})
```

`callers: [opngw-tour]` on the greeter limits who may bind it. Reference:
[Bindings → Services](../developers/bindings.md#services).

## Variables and secrets

`GREETING` is a plain variable, `OWNER` comes from the setting `TOUR_OWNER` (default `you`), and
`APP_ENVIRONMENT` from `${OPNGW_ENVIRONMENT}`. The secret `signing-key` is generated once per
environment and arrives as `SIGNING_KEY`; the tour shows only its fingerprint and an HMAC made with
it.

```ts title="apps/api/src/bindings/config.ts"
/** The first 12 hex digits of the secret's SHA-256: enough to compare, useless to attack. */
export async function fingerprint(secret: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(secret))).slice(0, 12)
}

/** HMAC-SHA-256 of `value` with the generated signing key. */
export async function sign(secret: string, value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(value)))
}
```

Reference: [Secrets and settings](../developers/applications/secrets-and-settings.md).

## Deploy it yourself

1. Sign in at [app.opngw.com](https://app.opngw.com), and install the CLI if you deploy from your
   machine:

   ```sh
   curl -fsSL https://opngw.com/cli/install | sh
   opngw login
   ```

2. Fork [opngw-demo](https://github.com/benouarets-dev/opngw-demo) and replace
   `tour.example.com` in `opngw.yaml` with a host of yours. Point its DNS record at the gateway.
3. Deploy from GitHub: in the console, **Applications → From a connected repository**, pick the
   fork and turn on **Deploy on every push** ([GitHub](../developers/github.md)). Or deploy from
   a checkout:

   ```sh
   opngw link              # offers to create opngw-tour from ./opngw.yaml
   opngw deploy --prod --wait
   ```

4. Nothing has to be entered: `signing-key` is generated and `TOUR_OWNER` has a default. Open
   your host and try the cards.

> [!NOTE]
> The tour declares a `preview` environment with `pull_requests: true`. Applications with a bucket
> get no previews yet, so the tour's pull requests are not deployed until that changes; database
> branches for previews are coming as well. See [Previews](../developers/previews.md).

## Run it locally

```sh
pnpm install
pnpm dev            # UI and API on http://localhost:8787
pnpm dev:greeter    # the greeter on :8788, PostgreSQL at DATABASE_URL
curl -X POST localhost:8787/__dev/scheduled   # fire the cron handler
```

The dev server runs the API's handlers on Node.js with local bindings from `createEnv`: a SQLite
file, KV, a queue and a bucket in memory, a consumer that polls the queue, and the workflow on the
SDK's test engine, where sleeps pass at once. Live counter updates need workerd and work once
deployed. See [Local development](../developers/local-development.md) and the
[SDK](../developers/sdk.md#local-development-and-tests).

## Not in the tour

- **Sign-in** through a user directory (`kind: oidc`): [Sign people in](../developers/sign-in.md).
- **External resources** (`provider: external`, MySQL):
  [Bindings → External resources](../developers/bindings.md#external-resources).
- **Strata**, the ORM, as an alternative to the raw SQL above:
  [strata.opngw.com](https://strata.opngw.com).
