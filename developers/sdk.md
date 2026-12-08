---
title: SDK and Strata
description: Use bindings from code with @opngw/sdk, and typed schemas, queries and migrations with the Strata ORM.
updated: 2026-12-06
audience: developers
tags: [sdk, strata, orm, bindings, typescript, go, python, rust, dotnet, csharp, java, workflows]
---

Two libraries make [bindings](bindings.md) pleasant to use from code. Both are released on their
own, independently of opngw:

| Package | What it is | Repository |
| --- | --- | --- |
| `@opngw/sdk`, the Go module `github.com/benouarets-dev/opngw-sdk`, `opngw-sdk` on PyPI and crates.io, `Opngw.Sdk` for .NET and `com.opngw:sdk` for Java | The client for an environment's bindings, modelled on the `env` of Cloudflare Workers: SQLite like D1, buckets like R2, PostgreSQL like Hyperdrive, service bindings; handlers for cron triggers and durable workflows | [opngw-sdk](https://github.com/benouarets-dev/opngw-sdk) |
| `@opngw/strata` | The opngw ORM: schema as TypeScript code, typed queries, relational queries and generated SQL migrations for SQLite and PostgreSQL; typed Go code from the same schema | [opngw-strata](https://github.com/benouarets-dev/opngw-strata) |

Strata has its own documentation at **[strata.opngw.com](https://strata.opngw.com)**: schemas,
queries, relations, migrations, tenancy and Go code generation.

> [!NOTE]
> Both packages are at version 0.1. The SDK exists for TypeScript/JavaScript, Go, Python, Rust,
> .NET (C#) and Java. The .NET and Java packages are not on NuGet and Maven Central yet: reference
> them from a checkout of opngw-sdk (see [.NET](#net-c) and [Java](#java)). The repositories'
> READMEs are the full reference.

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
for workflows; `@opngw/sdk/dev` is the whole local runtime (see
[below](#local-runtime-for-development-and-tests)). The wire contract (bindings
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

## .NET (C#)

The packages are not on NuGet yet. Until they are, reference the projects of a checkout of
[opngw-sdk](https://github.com/benouarets-dev/opngw-sdk), or pack them into a local package
source:

```sh
git clone https://github.com/benouarets-dev/opngw-sdk
dotnet add reference opngw-sdk/dotnet/src/Opngw.Sdk/Opngw.Sdk.csproj   # and Opngw.Sdk.AspNetCore, …
# or: dotnet pack opngw-sdk/dotnet -o ./packages
#     dotnet add package Opngw.Sdk --version 0.1.0 --source ./packages
```

| Package | Contents |
| --- | --- |
| `Opngw.Sdk` | Bindings, workflows, invocations, email, Durable Object clients, identity; no dependencies |
| `Opngw.Sdk.AspNetCore` | Invocations as ASP.NET Core middleware, `request.IdentityOfAsync` |
| `Opngw.Sdk.Objects` | Durable Object classes in a class host (Microsoft.Data.Sqlite) |
| `Opngw.Sdk.Dev` | The local runtime for development and tests (Microsoft.Data.Sqlite, Kestrel) |

```cs title="Program.cs"
using Opngw.Sdk;

using var env = Env.FromEnvironment(); // OPNGW_BINDINGS_URL, OPNGW_BINDINGS

var cache = env.Sqlite("cache"); // like D1
var carts = await cache.Prepare("select * from carts where id = ?").Bind(7).AllAsAsync<Cart>();

var files = env.Bucket("files"); // like R2
await using (var obj = await files.GetAsync("receipts/1.pdf"))
{
    await obj.Body.CopyToAsync(output); // streamed
}

var dsn = (await env.Postgres("db").InfoAsync()).NpgsqlConnectionString(); // like Hyperdrive, for Npgsql
await env.Kv("config").PutAsync("flags", """{"beta": true}""",
    new KvPutOptions { ExpirationTtl = TimeSpan.FromHours(1) }); // like Workers KV
await env.Queue("jobs").SendAsync(new { order = 7 }); // like Cloudflare Queues
await env.Workflow("checkout").CreateAsync(new WorkflowCreateOptions { Id = "order-7", Params = new { order = 7 } });
using var res = await env.Service("payments")
    .SendAsync(new HttpRequestMessage(HttpMethod.Post, "http://payments/charges"));
```

The packages target .NET 8 and run on .NET 9 and 10. Every call that crosses the network is
`async`, ends in `Async` and takes an optional `CancellationToken`; listings are
`IAsyncEnumerable<T>`. Keep one `Env` for the process (it owns its HTTP connections). Errors are
an `OpngwException` whose class is the category (`BindingNotFoundException`,
`OpngwKeyNotFoundException`, `UnavailableException`, …; names that clash with .NET's carry the
prefix `Opngw`). Integers beyond ±(2^53 − 1) read exactly as `long`, and rows map to your types
with `System.Text.Json`. The proxy pools PostgreSQL by transaction: leave Npgsql's automatic
preparation off.

`Invocations` answers [cron triggers and workflows](applications/workflows.md), [queue
consumers](queues.md) and received mail. `Opngw.Sdk.AspNetCore` puts it in front of an ASP.NET
Core application; anything else hands requests to `invocations.HandleAsync(new
InvocationRequest(method, path, headers, body))` (`null`: not an invocation). A workflow is a
`WorkflowEntrypoint` with `DoAsync`, `SleepAsync` and `WaitForEventAsync` steps:

```cs title="Program.cs"
using Opngw.Sdk;
using Opngw.Sdk.AspNetCore;

using var env = Env.FromEnvironment();
var app = WebApplication.CreateBuilder(args).Build();
app.UseOpngwInvocations(new Invocations
{
    Scheduled = (controller, ct) => CleanUpAsync(controller.Cron, ct),
    Queue = (batch, ct) => ShipAsync(batch, ct), // undecided messages: acked on return, retried on a throw
    Workflow = new Checkout(env),
});
app.MapGet("/", () => "hello");
app.Run();

sealed class Checkout(Env env) : WorkflowEntrypoint(env)
{
    public override async Task<object?> RunAsync(WorkflowEvent workflowEvent, WorkflowStep step)
    {
        var order = workflowEvent.Decode<Order>()!;
        var reservation = await step.DoAsync("reserve", ct => ReserveAsync(order, ct)); // runs once
        await step.SleepAsync("cool-off", TimeSpan.FromMinutes(10));
        var approval = await step.WaitForEventAsync("approval", "approved", TimeSpan.FromDays(1));
        return new { reservation, approvedBy = approval.Payload };
    }
}
```

.NET runs in containers. `env.DurableObject(name)` reaches any Durable Object namespace of the
environment (`GetByName`, `CallAsync<T>`, `FetchAsync`; a method that threw is an
`ObjectException`), and `Opngw.Sdk.Objects` hosts classes: `new
ObjectHost(env).Register<Counter>()`, handed to `new Invocations { Objects = … }`. See [Durable
Objects](durable-objects.md).

## Java

The artifacts are not on Maven Central yet. Until they are, install them from a checkout of
[opngw-sdk](https://github.com/benouarets-dev/opngw-sdk) into the local Maven repository:

```sh
git clone https://github.com/benouarets-dev/opngw-sdk
mvn -f opngw-sdk/java/pom.xml install -DskipTests   # com.opngw:sdk, sdk-servlet, sdk-objects, sdk-dev
```

```xml title="pom.xml"
<dependency>
  <groupId>com.opngw</groupId>
  <artifactId>sdk</artifactId>
  <version>0.1.0</version>
</dependency>
```

Gradle reads the same artifacts with `mavenLocal()` and `implementation("com.opngw:sdk:0.1.0")`.

| Artifact | Contents |
| --- | --- |
| `com.opngw:sdk` | Bindings, workflows, invocations, email, Durable Object clients, identity, the JDK `HttpServer` handler; no dependencies |
| `com.opngw:sdk-servlet` | Invocations as a Jakarta Servlet 6 filter (Tomcat, Jetty, Spring Boot, …) |
| `com.opngw:sdk-objects` | Durable Object classes in a class host (sqlite-jdbc) |
| `com.opngw:sdk-dev` | The local runtime for development and tests (sqlite-jdbc) |

```java title="App.java"
import com.opngw.sdk.*;

try (Env env = Env.fromEnv()) { // OPNGW_BINDINGS_URL, OPNGW_BINDINGS
  SQLite cache = env.sqlite("cache"); // like D1
  record Cart(long id, String owner) {}
  List<Cart> carts = cache.prepare("select id, owner from carts where id = ?").bind(7).allAs(Cart.class);

  Bucket files = env.bucket("files"); // like R2
  try (BucketObjectBody obj = files.get("receipts/1.pdf")) {
    obj.body().transferTo(out); // streamed
  }

  try (Connection conn = env.postgres("db").connect()) { /* … */ } // like Hyperdrive, org.postgresql on the class path
  env.kv("config").put("flags", "{\"beta\": true}",
      KvPutOptions.defaults().withExpirationTtl(Duration.ofHours(1))); // like Workers KV
  env.queue("jobs").send(Map.of("order", 7)); // like Cloudflare Queues
  env.workflow("checkout").create("order-7", Map.of("order", 7));
  try (ServiceResponse res = env.service("payments").fetch("http://payments/status")) {
    int status = res.status(); // the target's answer as it is
  }
}
```

The SDK needs Java 21 or newer. Calls block and are built for virtual threads: run them on
`Executors.newVirtualThreadPerTaskExecutor()` when you want concurrency. Errors are an unchecked
`OpngwException` whose class is the category (`BindingNotFoundException`,
`KeyNotFoundException`, `UnavailableException`, …). Integers beyond ±(2^53 − 1) read exactly
with `row.getLong("id")`, and rows map to records by their components' names. The SDK brings its
own small JSON reader and writer (`com.opngw.sdk.json`), so it clashes with no JSON library of
the application. `jdbcUrl()` turns off server-side prepared statements, as the proxy pools
PostgreSQL by transaction.

`Invocations` answers [cron triggers and workflows](applications/workflows.md), [queue
consumers](queues.md) and received mail, with the JDK's `HttpServer`, as a servlet filter, or
framework-neutral with `invocations.handle(method, path, headers, body)` (`null`: not an
invocation). A workflow step is `step.run` (`do` is a keyword in Java):

```java title="App.java"
import com.opngw.sdk.*;
import com.opngw.sdk.json.JsonValue;
import com.opngw.sdk.servlet.InvocationsFilter;
import com.sun.net.httpserver.HttpServer;

Workflow checkout = (event, step) -> {
  long order = event.payloadAs(Long.class);
  JsonValue reservation = step.run("reserve", () -> reserve(order)); // runs once
  step.sleep("cool-off", Duration.ofMinutes(10));
  StepEvent approval = step.waitForEvent("approval", "approved", Duration.ofDays(1));
  return Map.of("reservation", reservation, "approvedBy", approval.payload());
};
Invocations invocations = Invocations.builder()
    .scheduled(c -> cleanUp(c.cron()))
    .queue(batch -> batch.messages().forEach(m -> ship(m.json())))
    .workflow(checkout)
    .build();

// The JDK's server, every other request to the application's handler:
HttpServer server = HttpServer.create(new InetSocketAddress(8080), 0);
server.createContext("/", new InvocationsHttpHandler(invocations, app));
server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
server.start();
// A servlet container (com.opngw:sdk-servlet):
context.addFilter("opngw", new InvocationsFilter(invocations)).addMappingForUrlPatterns(null, false, "/*");
```

Java runs in containers. `env.durableObject(name)` reaches any Durable Object namespace of the
environment (`getByName`, `call`, `callAs`, `fetch`; a method that threw is an
`ObjectException`), and `com.opngw:sdk-objects` hosts classes: `ObjectHost.builder(env)
.register(Counter.class, Counter::new).build()`, handed to `Invocations.builder().objectHost(…)`.
See [Durable Objects](durable-objects.md).

## In every SDK: local runtime, versions, identity

Every feature exists in all six SDKs. The examples show the same thing per language.

### Local runtime for development and tests

The dev runtime is a local opngw in one process: SQLite bindings on files or in memory (D1's
semantics, one call is one transaction), buckets with conditions, ranges, metadata and
[versions](storage.md), KV with expiration, queues with consumers, retries and a dead-letter
queue, a workflow engine, cron, service and PostgreSQL bindings. All of it sits behind a
bindings RPC server (version 1): the runtime's `env` uses it, and so can any other SDK or a
container (`environ()` gives `OPNGW_BINDINGS_URL`, `OPNGW_BINDINGS` and
`OPNGW_INVOCATION_TOKEN`). Cron fires, queue batches and workflow calls reach your handlers in the
same process, or a component's URL (`target`). With `dir` the state survives restarts
(`state.sqlite`, `<name>.sqlite`, the same schema in every language); workflow instances live in
memory. A virtual clock makes tests fast: `drain()` runs everything due and moves the clock to the
next retry, delayed message or sleep.

> [!NOTE]
> The .NET and Java dev runtimes serve workflows, email (kept as `.eml` files), vector indexes and
> images (low fidelity) like the others; browsers, stream and media answer `unsupported_in_dev`
> there, as in every dev runtime.

```ts example
import { DevClock, startDevRuntime } from "@opngw/sdk/dev"

const dev = await startDevRuntime({
  dir: ".dev",
  bindings: {
    db: { kind: "sqlite" },
    files: { kind: "bucket", versioning: true },
    jobs: { kind: "queue", consumer: { retries: 2, deadLetter: "jobs-dlq" } },
    "jobs-dlq": { kind: "queue" },
    checkout: { kind: "workflow" },
  },
  crons: ["*/15 * * * *"],
  invocations: { queue: handleJobs, workflows: { checkout: Checkout }, scheduled: onCron },
  clock: new DevClock(new Date("2026-12-04T10:00:00Z")), // leave out for the real clock
})
const env = dev.env<AppEnv>()
await env.jobs.send({ id: 1 })
await dev.drain() // dev.start() runs it on the real clock instead
```

```go example
import (
    opngw "github.com/benouarets-dev/opngw-sdk"
    "github.com/benouarets-dev/opngw-sdk/dev"
)

retries := 2
rt, err := dev.Start(dev.Options{
    Dir: ".dev",
    Bindings: map[string]dev.Binding{
        "db":       {Kind: opngw.KindSQLite},
        "files":    {Kind: opngw.KindBucket, Versioning: true},
        "jobs":     {Kind: opngw.KindQueue, Consumer: &dev.Consumer{Retries: &retries, DeadLetter: "jobs-dlq"}},
        "jobs-dlq": {Kind: opngw.KindQueue},
        "checkout": {Kind: opngw.KindWorkflow},
    },
    Crons:       []string{"*/15 * * * *"},
    Invocations: &opngw.Invocations{Queue: handleJobs, Workflows: map[string]opngw.Workflow{"checkout": checkout}},
    Clock:       dev.NewClock(time.Date(2026, 12, 4, 10, 0, 0, 0, time.UTC)), // nil: the real clock
})
env, _ := rt.Env()
jobs, _ := env.Queue("jobs")
_, _ = jobs.Send(ctx, map[string]int{"id": 1}, nil)
_ = rt.Drain(ctx, 0) // go rt.Run(ctx) on the real clock instead
```

```py example
import datetime as dt
from opngw import Invocations
from opngw.dev import Binding, Clock, Consumer, Runtime

with Runtime(
    dir=".dev",
    bindings={
        "db": Binding("sqlite"),
        "files": Binding("bucket", versioning=True),
        "jobs": Binding("queue", consumer=Consumer(retries=2, dead_letter="jobs-dlq")),
        "jobs-dlq": Binding("queue"),
        "checkout": Binding("workflow"),
    },
    crons=["*/15 * * * *"],
    invocations=Invocations(queue=handle_jobs, workflows={"checkout": checkout}),
    clock=Clock(dt.datetime(2026, 12, 4, 10, tzinfo=dt.timezone.utc)),  # Clock(): real time
) as dev:
    dev.env().queue("jobs").send({"id": 1})
    dev.drain()  # dev.start() runs it on the real clock instead
```

```rs example
use opngw::dev::{Binding, Consumer, Options, Runtime};

let jobs = Binding {
    consumer: Some(Consumer { retries: Some(2), dead_letter: Some("jobs-dlq".into()), ..Default::default() }),
    ..Binding::new("queue")
};
let dev = Runtime::start(Options {
    dir: Some(".dev".into()),
    bindings: [
        ("db".to_owned(), Binding::new("sqlite")),
        ("files".to_owned(), Binding { versioning: true, ..Binding::new("bucket") }),
        ("jobs".to_owned(), jobs),
        ("jobs-dlq".to_owned(), Binding::new("queue")),
    ]
    .into(),
    crons: vec!["*/15 * * * *".into()],
    invocations: Some(invocations),
    ..Default::default()
})?;
dev.env()?.queue("jobs")?.send(serde_json::json!({ "id": 1 })).await?;
dev.drain(0).await?; // dev.spawn() runs it on the real clock instead
```

```cs example
using Opngw.Sdk;
using Opngw.Sdk.Dev;

var invocations = new Invocations
{
    Queue = HandleJobsAsync, Scheduled = OnCronAsync, Token = "dev",
    Workflows = new Dictionary<string, IWorkflow> { ["checkout"] = checkout },
};
await using var dev = await DevRuntime.StartAsync(new DevRuntimeOptions
{
    Dir = ".dev",
    Bindings = new Dictionary<string, DevBinding>
    {
        ["db"] = new(BindingKind.Sqlite),
        ["files"] = new(BindingKind.Bucket) { Versioning = true },
        ["jobs"] = new(BindingKind.Queue) { Consumer = new DevConsumer { Retries = 2, DeadLetter = "jobs-dlq" } },
        ["jobs-dlq"] = new(BindingKind.Queue),
        ["checkout"] = new(BindingKind.Workflow),
    },
    Crons = ["*/15 * * * *"],
    Token = "dev", // the token of the Invocations
    Invocations = InvocationHandlers.From(invocations),
    Clock = DevClock.Virtual(DateTimeOffset.Parse("2026-12-04T10:00:00Z")), // leave out for the real clock
});
using var env = dev.Env();
await env.Queue("jobs").SendAsync(new { id = 1 });
await dev.DrainAsync(); // dev.RunAsync() runs it on the real clock instead
```

```java example
import com.opngw.sdk.*;
import com.opngw.sdk.dev.*;

Invocations invocations = Invocations.builder()
    .queue(this::handleJobs).workflow("checkout", checkout).scheduled(this::onCron)
    .token("dev").build();
try (DevRuntime dev = DevRuntime.builder()
        .dir(".dev")
        .binding("db", DevBinding.of(Kind.SQLITE))
        .binding("files", DevBinding.builder(Kind.BUCKET).versioning(true).build())
        .binding("jobs", DevBinding.builder(Kind.QUEUE)
            .consumer(DevConsumer.defaults().withRetries(2).withDeadLetter("jobs-dlq")).build())
        .binding("jobs-dlq", DevBinding.of(Kind.QUEUE))
        .binding("checkout", DevBinding.of(Kind.WORKFLOW))
        .cron("*/15 * * * *")
        .token("dev") // the token of the Invocations
        .invocations(invocations)
        .clock(DevClock.virtual(Instant.parse("2026-12-04T10:00:00Z"))) // leave out for the real clock
        .start();
    Env env = dev.env()) {
  env.queue("jobs").send(Map.of("id", 1));
  dev.drain(); // dev.run() (or dev.spawn()) runs it on the real clock instead
}
```

Crate feature `dev` in Rust; the Go runtime is its own module
(`github.com/benouarets-dev/opngw-sdk/dev`, SQLite without cgo); `Opngw.Sdk.Dev` in .NET and
`com.opngw:sdk-dev` in Java. The binding entries `file` (SQLite) and `memory` (bucket, KV,
queue) of `OPNGW_BINDINGS` work in every SDK: in Go once the dev module is imported
(`import _ "github.com/benouarets-dev/opngw-sdk/dev"`), in Rust with the `dev` feature, in .NET
once `Opngw.Sdk.Dev` is referenced, in Java with `com.opngw:sdk-dev` on the class or module path.
The SDKs also have the engine alone, for unit tests of a workflow: `WorkflowTestEngine`
(TypeScript, `@opngw/sdk/testing`), `dev.NewWorkflowEngine` (Go), `opngw.dev.WorkflowEngine`
(Python), `opngw::dev::WorkflowEngine` (Rust), `WorkflowEngine.of` (Java, `com.opngw.sdk.dev`);
in .NET `WorkflowRunner.RunAsync` answers one engine call for now.

### Object versions

In a bucket with versioning (see [Storage](storage.md)) every write keeps the previous version and
a delete leaves a delete marker. The SDKs read, list and remove versions:

```ts example
const v1 = await env.files.put("doc.txt", "one")
await env.files.put("doc.txt", "two")
const old = await env.files.get("doc.txt", { versionId: v1.version! })
const page = await env.files.listVersions({ prefix: "doc", limit: 100 }) // cursor while truncated
await env.files.deleteVersion("doc.txt", v1.version!)
```

```go example
v1, _ := files.Put(ctx, "doc.txt", strings.NewReader("one"), nil)
old, _ := files.Get(ctx, "doc.txt", &opngw.GetOptions{VersionID: v1.VersionID})
page, _ := files.ListVersions(ctx, &opngw.ListVersionsOptions{Prefix: "doc", Limit: 100})
_ = files.DeleteVersion(ctx, "doc.txt", v1.VersionID)
```

```py example
v1 = files.put("doc.txt", "one")
with files.get("doc.txt", version_id=v1.version_id) as old:
    print(old.read())
page = files.list_versions(prefix="doc", limit=100)
files.delete_version("doc.txt", v1.version_id)
```

```rs example
let v1 = files.put("doc.txt", "one", PutOptions::default()).await?;
let id = v1.version_id.clone().unwrap_or_default();
let old = files.get("doc.txt", GetOptions { version_id: Some(id.clone()), ..Default::default() }).await?;
let page = files.list_versions(&ListVersionsOptions { prefix: Some("doc".into()), ..Default::default() }).await?;
files.delete_version("doc.txt", &id).await?;
```

```cs example
var v1 = await files.PutAsync("doc.txt", "one");
await files.PutAsync("doc.txt", "two");
await using (var old = await files.GetAsync("doc.txt", new BucketGetOptions { VersionId = v1.VersionId }))
{
    Console.WriteLine(await old.ReadTextAsync());
}
var page = await files.ListVersionsAsync(new BucketListVersionsOptions { Prefix = "doc", Limit = 100 });
await files.DeleteVersionAsync("doc.txt", v1.VersionId!);
```

```java example
BucketObject v1 = files.put("doc.txt", "one");
files.put("doc.txt", "two");
try (BucketObjectBody old = files.get("doc.txt", BucketGetOptions.defaults().withVersionId(v1.versionId()))) {
  System.out.println(old.text());
}
BucketVersionListing page = files.listVersions(BucketListVersionsOptions.defaults().withPrefix("doc").withLimit(100));
files.deleteVersion("doc.txt", v1.versionId());
```

A listing's `limit` counts keys: a page ends after a key's last version. Without versioning the
version ids are absent and the listing names every object's version `"null"`.

<a id="components"></a>

### Components

The other components of the environment come from `OPNGW_COMPONENTS` (opngw ADR-0162): name,
`host`, `port`, `protocol` (`http`, `http2`, `grpc`, `tcp`), `url` (not for `tcp`) and `address`
(`host:port`, the gRPC target). Without the variable there are none; a newer description version
than the SDK knows is an error, so update the SDK.

| Language | List | One component |
| --- | --- | --- |
| TypeScript | `components()` | `component("api").url` |
| Go | `opngw.Components()` | `opngw.LookupComponent("api")` → `.URL`, `.Address()` |
| Python | `components()` | `component("api").url` |
| Rust | `components()?` | `component("api")?.url` |
| C# | `Components.FromEnvironment()` | `Components.Get("api").Url` |
| Java | `Components.fromEnv()` | `Components.get("api").url()` |

The names resolve only inside the environment's private network; browsers never see them.

<a id="caller-identity"></a>

### Caller identity

A component signs a caller token for one target with its own
[identity](applications/components.md#identities-and-caller-tokens) (ES256, valid 300 seconds)
and sends it as `Authorization: Opngw-Identity <token>` or in the gRPC metadata
`opngw-identity`. The target verifies the chain to the installation's root, the signature, that
the token is meant for it, the lifetime (±60 s), that the token was not used before, and
`OPNGW_CALLERS`. A refused token is an `unauthorized` error: answer it with 401 or 403. The
audience is a sibling's name (`"pay"`) or a full SPIFFE ID.

| Language | Sign | Verify |
| --- | --- | --- |
| TypeScript | `callerToken("pay")`; in isolates `await isolateCallerToken(env, "pay")` | `verifyCaller(token)` |
| Go | `opngw.CallerToken("pay")` | `opngw.VerifyCaller(token)` |
| Python | `caller_token("pay")` | `verify_caller(token)` |
| Rust | `caller_token("pay")?` | `verify_caller(&token)?` |
| C# | `CallerIdentity.CallerToken("pay")` | `CallerIdentity.VerifyCaller(token)` |
| Java | `CallerIdentity.callerToken("pay")` | `CallerIdentity.verifyCaller(token)` |

`callerAuthorization(token)` builds the header value and `parseCallerAuthorization(value)` reads
it (`CallerAuthorization`/`ParseCallerAuthorization` in Go, `caller_authorization`/
`parse_caller_authorization` in Python and Rust, `CallerIdentity.Authorization`/`ParseAuthorization`
in C#, `CallerIdentity.authorization`/`parseAuthorization` in Java). Verifying needs Node.js in
TypeScript; isolates only sign.

<a id="mutual-tls"></a>

### Mutual TLS

For a component with [`mtls`](applications/components.md#mutual-tls-between-components), the
SDKs build the TLS configuration from its identity files and pick up renewed files for new
connections (established ones stay open). The server presents the component's certificate and
asks for (`optional`) or requires (`required`, from `OPNGW_MTLS`) a client certificate of a
component or a gateway; `peerCaller` returns the calling component, with `OPNGW_CALLERS`
applied, or a caller whose `isGateway` is true. The client presents the caller's certificate and
checks the server's chain and component name.

| Language | Server | Peer | Client |
| --- | --- | --- | --- |
| TypeScript | `mtlsServerOptions()`, `secureMtlsServer(server)` | `peerCaller(socket)` | `mtlsClientOptions("pay")`, `mtlsAgent("pay")` |
| Go | `opngw.MTLSServerConfig()` | `opngw.PeerCaller(r.TLS)` | `opngw.MTLSClientConfig("pay")`, `opngw.MTLSHTTPClient("pay")` |
| Python | `mtls_server_context()` | `peer_caller(ssl_object)` | `mtls_client_context("pay")` |
| Rust (feature `mtls`) | `mtls_server_config()?` | `peer_caller(connection.peer_certificates()…)?` | `mtls_client_config("pay")?` |
| C# | `CallerIdentity.MtlsServerOptionsCallback()` | `CallerIdentity.Peer(stream.RemoteCertificate)` | `CallerIdentity.MtlsClientOptions("pay")`, `CallerIdentity.MtlsHttpHandler("pay")` |
| Java | `CallerIdentity.mtlsServerContext()` | `CallerIdentity.mtlsPeerCaller(session)` | `CallerIdentity.mtlsClientContext("pay")`, `CallerIdentity.mtlsHttpClient("pay")` |

gRPC servers and channels take the same TLS configuration; no gRPC package is needed by the SDK.
Client certificates must allow client authentication and server certificates server
authentication (extended key usage), so a server-only certificate from the internal ACME server
never passes as a caller. Node.js and Python close a connection whose client certificate is
neither a component's nor a gateway's right after the handshake, before any data.

### The identity header

`verifyIdentity` checks the signed [identity header](identity-header.md): EdDSA, the key named by
`kid` in the gateways' key set, issuer `opngw`, your pool as audience, and `exp`, `nbf` and `iat`
with five seconds of leeway. The remote key set is kept for five minutes and fetched again for an
unknown `kid` at most every 30 seconds. A failure says why (`missing`, `malformed`,
`unknown_key`, `invalid`, `expired`); answer it with 401.

```ts example
import { identityOf, remoteIdentityKeys } from "@opngw/sdk"

const keys = remoteIdentityKeys("https://shop.example.com/.well-known/opngw/jwks.json")
const caller = await identityOf(request, { keys, audience: env.IDENTITY_AUDIENCE })
```

```go example
keys := &opngw.RemoteIdentityKeys{URL: "https://shop.example.com/.well-known/opngw/jwks.json"}
caller, err := opngw.IdentityOf(r, opngw.VerifyIdentityOptions{Keys: keys, Audience: os.Getenv("IDENTITY_AUDIENCE")})
```

```py example
keys = opngw.RemoteIdentityKeys("https://shop.example.com/.well-known/opngw/jwks.json")
caller = opngw.verify_identity(
    request.headers.get(opngw.IDENTITY_HEADER), keys=keys, audience=os.environ["IDENTITY_AUDIENCE"]
)
```

```rs example
use opngw::identity::{verify_identity, RemoteIdentityKeys, VerifyIdentityOptions};

let keys = RemoteIdentityKeys::new("https://shop.example.com/.well-known/opngw/jwks.json");
let caller = verify_identity(header, &keys, &VerifyIdentityOptions::new(audience)).await?;
```

```cs example
using var keys = new RemoteIdentityKeys("https://shop.example.com/.well-known/opngw/jwks.json");
var caller = await Identity.VerifyAsync(request.Headers[Identity.Header],
    new VerifyIdentityOptions { Keys = keys, Audience = audience }); // IdentityException.Reason on failure
// ASP.NET Core (Opngw.Sdk.AspNetCore): await request.IdentityOfAsync(options)
```

```java example
IdentityKeys keys = new RemoteIdentityKeys("https://shop.example.com/.well-known/opngw/jwks.json");
VerifyIdentityOptions options = VerifyIdentityOptions.of(keys, System.getenv("IDENTITY_AUDIENCE"));
Identity caller = Identity.of(request::getHeader, options); // or Identity.verify(token, options)
```

TypeScript uses WebCrypto (Node, Deno, Bun, workerd), Go `crypto/ed25519`, Python the
`cryptography` package when it is installed and otherwise its own RFC 8032 code (no
dependency), Rust `ed25519-dalek` behind the crate feature `identity`, .NET its own RFC 8032
verifier (.NET has no Ed25519 API) and Java the JDK's Ed25519.

### Large integers

`meta.last_row_id` is exact everywhere: a `number` in TypeScript up to ±(2^53 − 1) and the
decimal `string` beyond (as row values; Strata's `lastInsertId` is the same `RowId`), `int64` in
Go, `int` in Python, `i64` in Rust, `long` in C# and Java.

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
