---
title: SDK and Strata
description: Use bindings from code with @opngw/sdk, and typed schemas, queries and migrations with the Strata ORM.
updated: 2026-12-04
audience: developers
tags: [sdk, strata, orm, bindings, typescript, go, python, rust, workflows]
---

Two libraries make [bindings](bindings.md) pleasant to use from code. Both are released on their
own, independently of opngw:

| Package | What it is | Repository |
| --- | --- | --- |
| `@opngw/sdk`, the Go module `github.com/benouarets-dev/opngw-sdk`, and `opngw-sdk` on PyPI and crates.io | The client for an environment's bindings, modelled on the `env` of Cloudflare Workers: SQLite like D1, buckets like R2, PostgreSQL like Hyperdrive, service bindings; handlers for cron triggers and durable workflows | [opngw-sdk](https://github.com/benouarets-dev/opngw-sdk) |
| `@opngw/strata` | The opngw ORM: schema as TypeScript code, typed queries, relational queries and generated SQL migrations for SQLite and PostgreSQL; typed Go code from the same schema | [opngw-strata](https://github.com/benouarets-dev/opngw-strata) |

Strata has its own documentation at **[strata.opngw.com](https://strata.opngw.com)**: schemas,
queries, relations, migrations, tenancy and Go code generation.

> [!NOTE]
> Both packages are at version 0.1. The SDK exists for TypeScript/JavaScript, Go, Python and
> Rust; .NET and Java come later. The repositories' READMEs are the full reference.

## @opngw/sdk

```sh npm
npm install @opngw/sdk
```

The package is ESM, has no runtime dependencies and runs on Node 22.12+, Bun and workerd. Declare
bindings in `opngw.yaml`:

```yaml title="opngw.yaml"
resources:
  cache: { kind: sqlite }
  files: { kind: bucket }
  db: { kind: postgres, database: shop }
```

The runner injects `OPNGW_BINDINGS_URL` and `OPNGW_BINDINGS`, and `env` is built from them on
first use. No credentials are needed in code:

```ts title="server.ts"
import { env, type BucketBinding, type PostgresBinding, type SqliteBinding } from "@opngw/sdk"
import pg from "pg"

declare module "@opngw/sdk" {
  interface Bindings {
    cache: SqliteBinding
    files: BucketBinding
    db: PostgresBinding
  }
}

const cart = await env.cache.prepare("select * from carts where id = ?").bind(id).first()
await env.files.put(`receipts/${id}.pdf`, pdfStream, {
  httpMetadata: { contentType: "application/pdf" },
})
const pool = new pg.Pool({ connectionString: (await env.db.info()).connectionString })
```

- **SQLite:** `prepare`, `bind`, `first`, `all`, `run`, `raw`, `batch` (one transaction) and
  `exec`. Every call is one transaction; use `batch()` for atomic writes.
- **Buckets:** `get` (with ranges), `head`, `put` (strings, buffers, `Blob`, streams up to 5 GiB,
  HTTP and custom metadata), `delete`, `list` (prefix, delimiter, cursor). `get` and `put` take
  R2's `onlyIf` (`etagMatches`, `etagDoesNotMatch`, `uploadedBefore`, `uploadedAfter`, or
  `Headers`): when a condition doesn't hold, `get` returns the object without a body and `put`
  returns `null`, and nothing is stored. Dates count to the second. A missing object is `null`, a
  missing binding throws `BindingNotFoundError`.
- **PostgreSQL:** `info()` returns connection data for your own driver; `info("owner")` the owner
  role for migrations. Connections go through the pooling proxy, so avoid session state.
  In an isolate, `env.db` is also shaped like Hyperdrive: `connectionString`, `host`, `port`,
  `user`, `password`, `database` and `connect()` for the application role, and `await
  env.db.owner()` for the owner. Drivers that use `cloudflare:sockets` (`pg`, `postgres`) connect
  with `env.db.connectionString`; the connection runs over the environment's bindings socket
  to the same pool
  ([ADR-0121 §11](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0121-durable-objects-in-every-language.md)).
  Read these properties inside a handler, not at the top level of the module.
- Without the module augmentation, use the typed accessors `sqlite("cache")`, `bucket("files")`
  and `postgres("db")`.

### Service bindings

A [`kind: service` binding](bindings.md#services) calls another application's component of the
tenant without a public route, like a Workers service binding. Only the path and query of the
URL count; method, headers and the streamed body are passed on and the target's answer comes
back unchanged, error statuses included. Failures of the binding throw: `BindingNotFoundError`,
`WrongKindError`, `UnavailableError` (no ready instance of the target within 30 seconds).

```ts title="checkout.ts"
const charge = await env.payments.fetch("http://payments/charges", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ order: 7, amount: 1999 }),
})
```

In isolates `env.payments` comes from the runtime, as the other bindings do.

### Cron triggers and workflows

`handleOpngw`, `withOpngw` and `opngwMiddleware` answer the [calls opngw makes](applications/workflows.md#the-calls-opngw-makes)
to a container: cron fires (`scheduled(controller, env, ctx)` as on Workers) and workflow calls
(`WorkflowEntrypoint` classes with `step.do`, `step.sleep`, `step.sleepUntil` and
`step.waitForEvent`, as in Cloudflare Workflows). They check `OPNGW_INVOCATION_TOKEN` in
constant time. See [Cron and workflows](applications/workflows.md) for examples.

### Durable Objects

`env.<namespace>` (or `durableObject("counters", env)`) calls any Durable Object namespace of the
environment: `getByName`, `idFromName`, `await stub.method(…)` and `stub.fetch`. On Node, classes
extend `DurableObject` from `@opngw/sdk/objects` (Node only, on `node:sqlite`) and are registered
with `opngwMiddleware({ objects: { Counter } })` or `handleOpngw(request, { objects: { Counter } })`;
in isolates `DurableObject` comes from `@opngw/sdk/workers`. See
[Durable Objects](durable-objects.md).

### Local development and tests

The same binding names can point at local resources, so code runs unchanged outside opngw:

```ts
import { createEnv } from "@opngw/sdk"

export const env = createEnv({
  bindings: {
    cache: { kind: "sqlite", file: "./dev.db" },
    files: { kind: "bucket", memory: true },
    db: { kind: "postgres", connectionString: "postgres://app:app@localhost:5432/app" },
    payments: { kind: "service", target: "http://localhost:8081" },
  },
})
```

`@opngw/sdk/testing` starts a mock of the bindings proxy for tests and has `WorkflowTestEngine`
for workflows. The wire contract (bindings
RPC, version 1) is described in
[ADR-0083](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0083-bindings-and-internal-data-services.md).

## Go

```sh
go get github.com/benouarets-dev/opngw-sdk@latest
```

```go title="main.go"
import opngw "github.com/benouarets-dev/opngw-sdk"

env, err := opngw.FromEnv() // OPNGW_BINDINGS_URL, OPNGW_BINDINGS

cache, err := env.SQLite("cache") // like D1
res, err := cache.Prepare("select * from carts where id = ?").Bind(id).All(ctx)

files, err := env.Bucket("files") // like R2
obj, err := files.Get(ctx, "receipts/1.pdf", nil)

db, err := env.Postgres("db") // like Hyperdrive
conn, err := db.Open(ctx, "pgx", opngw.RoleApp)

payments, err := env.Service("payments") // a service binding
req, _ := http.NewRequestWithContext(ctx, "POST", "http://payments/charges", body)
answer, err := payments.Do(req) // or payments.Client(), or as an http.RoundTripper

// cron fires and workflows, every other request to the application
http.ListenAndServe(":8080", &opngw.Invocations{Scheduled: cleanUp, Workflow: checkout, Next: app})
```

The module has no dependencies. Every call takes a context; errors are `*opngw.Error` and match
their category with `errors.Is` (`opngw.ErrObjectNotFound`, `opngw.ErrUnavailable`, …). Go runs
in containers; isolates run JavaScript, TypeScript and Wasm.

`env.DurableObject(name)` reaches any Durable Object namespace of the environment
(`stub.Call(ctx, "method", args...)` returns an `*opngw.RPCResult`; a method that threw is an
`*opngw.ObjectError`), and the package `github.com/benouarets-dev/opngw-sdk/objects` hosts
classes: `objects.New(env).Register("Counter", NewCounter)`, handed to
`opngw.Invocations{Objects: …}`. See [Durable Objects](durable-objects.md).

## Python

```sh
pip install opngw-sdk   # or: uv add opngw-sdk
```

```python title="app.py"
import opngw

env = opngw.from_env()  # OPNGW_BINDINGS_URL, OPNGW_BINDINGS

cache = env.sqlite("cache")  # like D1
rows = cache.prepare("select * from carts where id = ?").bind(7).all().results

files = env.bucket("files")  # like R2
with files.get("receipts/1.pdf", range=opngw.Range(offset=0, length=1024)) as obj:
    head = obj.read()

dsn = env.postgres("db").connection_string()  # like Hyperdrive, for psycopg or asyncpg
config = env.kv("config")  # like Workers KV
config.put("flags", '{"beta": true}', expiration_ttl=3600)
env.queue("jobs").send({"order": 7})  # like Cloudflare Queues
env.workflow("checkout").create(id="order-7", params={"order": 7})
res = env.service("payments").fetch("http://payments/charges", method="POST", json={"amount": 7})
```

The package needs Python 3.10 or newer, is typed and has no dependencies. It has the Go SDK's
bindings and error categories, with one exception class per category
(`opngw.ObjectNotFoundError`, `opngw.KeyNotFoundError`, `opngw.UnavailableError`, …).
Integers beyond ±(2^53 − 1) come back from SQLite as decimal strings; `row.get_int("id")` reads
them exactly. The proxy pools PostgreSQL by transaction: with psycopg 3, pass
`prepare_threshold=None`.

For asyncio applications, `opngw.aio.from_env()` (or `env.aio`) gives the same bindings with
`async` methods; they run the client in worker threads, so the event loop never blocks.

`opngw.Invocations` answers [cron triggers and workflows](applications/workflows.md) and
[queue consumers](queues.md) in front of an ASGI or WSGI application. Handlers and workflows may
be `def` or `async def`:

```python title="main.py"
from opngw import AsyncStep, Invocations, WorkflowEvent

async def checkout(event: WorkflowEvent, step: AsyncStep) -> object:
    reservation = await step.do("reserve", lambda: reserve(event.payload))  # runs once
    await step.sleep("cool-off", "10 minutes")
    approval = await step.wait_for_event("approval", type="approved", timeout="1 day")
    return {"reservation": reservation, "approved_by": approval.payload}

invocations = Invocations(scheduled=clean_up, queue=ship, workflow=checkout)
app = invocations.asgi(fastapi_app)                        # FastAPI, Starlette
flask_app.wsgi_app = invocations.wsgi(flask_app.wsgi_app)  # Flask
```

Python runs in containers. `env.durable_object(name)` reaches any Durable Object namespace of the
environment (a method that threw raises `opngw.ObjectError`), and `opngw.objects.DurableObject`
defines classes that `Invocations(objects=[…])` registers under their `__name__`: see
[Durable Objects](durable-objects.md).

## Rust

```sh
cargo add opngw-sdk   # the library is `opngw`
```

```rust title="src/main.rs"
use opngw::{Env, OptionalExt, postgres::Role, workflow_binding::CreateOptions};

let env = Env::from_env()?; // OPNGW_BINDINGS_URL, OPNGW_BINDINGS

let cache = env.sqlite("cache")?; // like D1
let carts: Vec<Cart> = cache.prepare("select * from carts where id = ?").bind(7).all_as().await?;

let files = env.bucket("files")?; // like R2
let object = files.get("receipts/1.pdf", Default::default()).await?;
let pdf = object.body.bytes().await?;

let dsn = env.postgres("db")?.connection_string(Role::App).await?; // for tokio-postgres or sqlx
let flags = env.kv("config")?.get("flags", Default::default()).await.optional()?; // like Workers KV
env.queue("jobs")?.send_json(&serde_json::json!({ "order": 7 })).await?; // like Cloudflare Queues
env.workflow("checkout")?.create(CreateOptions::id("order-7")).await?;
let res = env.service("payments")?
    .fetch(http::Request::post("http://payments/charges").body(r#"{"amount":7}"#)?)
    .await?;
```

The crate is async on tokio and uses hyper's HTTP/1.1 client; it needs Rust 1.85 or newer and
no OpenSSL. It has the Go SDK's bindings and error categories: every error is an
`opngw::Error` whose `kind()` names the category (`ErrorKind::ObjectNotFound`,
`ErrorKind::KeyNotFound`, `ErrorKind::Unavailable`, …), and `.optional()` turns "does not exist"
into `None`. Rows map into your serde types; integers beyond ±(2^53 − 1), which SQLite sends as
decimal strings, still read exactly into `i64`. `first()` returns `Ok(None)` without rows, like
D1. The proxy pools PostgreSQL by transaction: named prepared statements pin the server
connection.

`opngw::Invocations` answers [cron triggers and workflows](applications/workflows.md) and
[queue consumers](queues.md), framework-neutral with `handle`, or as a tower layer in axum with
the crate feature `tower`. A workflow step is `step.run` (`do` is a keyword in Rust):

```rust title="src/main.rs"
use std::time::Duration;
use opngw::workflows::{Step, Workflow, WorkflowEvent};
use opngw::{BoxError, Invocations};

let checkout = Workflow::new(|event: WorkflowEvent, step: Step| async move {
    let reservation: String = step.run("reserve", move || reserve(event.payload)).await?; // runs once
    step.sleep("cool-off", Duration::from_secs(600)).await?;
    let approval = step
        .wait_for_event::<serde_json::Value>("approval", "approved", Some(Duration::from_secs(86_400)))
        .await?;
    Ok::<_, BoxError>(serde_json::json!({ "reservation": reservation, "approved_by": approval.payload }))
});

let invocations = Invocations::new().scheduled(clean_up).queue(ship).workflow(checkout);
let app = axum::Router::new().route("/", get(home)).layer(invocations.layer());
```

Rust runs in containers. `env.durable_object(name)` reaches any Durable Object namespace of the
environment (`id_from_name`, `get_by_name`, `stub.call` and `stub.call_as::<T>`, `stub.fetch`;
a method that threw is an error of kind `ErrorKind::Object`), and with the crate feature
`objects` a type implementing `opngw::objects::DurableObject` is a class that
`Invocations::new().object::<Counter>("Counter")` registers: see
[Durable Objects](durable-objects.md).

## Strata

```sh npm
npm install @opngw/strata
```

Strata is the opngw ORM: the schema as TypeScript code, typed selects and joins, relational
queries (one, many and many-to-many) without N+1, upserts, atomic batches (one request on the
SQLite binding), tenancy with row-level security on PostgreSQL, and SQL migrations generated from
the schema. It runs on `node:sqlite`, on the SQLite binding (`bindingDriver(env.cache)`) and on
PostgreSQL through node-postgres.

```ts title="db.ts"
import { bindingDriver, createDb } from "@opngw/strata"
import { env } from "@opngw/sdk"
import * as schema from "./schema"

const db = createDb(bindingDriver(env.cache), { schema })
const withOrders = await db.query.customers.findMany({ with: { orders: true } })
```

Go services use the same schema: `strata generate go` writes typed Go code for the package
`strata` of the Go SDK module (`github.com/benouarets-dev/opngw-sdk/strata`), on the SQLite
binding or `database/sql` with PostgreSQL, with relations, joins, upserts, batches and tenancy.

Schemas, queries, relations, defaults, migrations, tenancy and the Go code generation are
documented at **[strata.opngw.com](https://strata.opngw.com)**.
