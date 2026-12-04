---
title: SDK and Strata
description: Use bindings from code with @opngw/sdk, and typed schemas, queries and migrations with the Strata ORM.
updated: 2026-12-04
audience: developers
tags: [sdk, strata, orm, bindings, typescript, go, python, workflows]
---

Two libraries make [bindings](bindings.md) pleasant to use from code. Both are released on their
own, independently of opngw:

| Package | What it is | Repository |
| --- | --- | --- |
| `@opngw/sdk`, the Go module `github.com/benouarets-dev/opngw-sdk` and `opngw-sdk` on PyPI | The client for an environment's bindings, modelled on the `env` of Cloudflare Workers: SQLite like D1, buckets like R2, PostgreSQL like Hyperdrive, service bindings; handlers for cron triggers and durable workflows | [opngw-sdk](https://github.com/benouarets-dev/opngw-sdk) |
| `@opngw/strata` | The opngw ORM: schema as TypeScript code, typed queries, relational queries and generated SQL migrations for SQLite and PostgreSQL; typed Go code from the same schema | [opngw-strata](https://github.com/benouarets-dev/opngw-strata) |

Strata has its own documentation at **[strata.opngw.com](https://strata.opngw.com)**: schemas,
queries, relations, migrations, tenancy and Go code generation.

> [!NOTE]
> Both packages are at version 0.1. The SDK exists for TypeScript/JavaScript, Go and Python;
> Rust, .NET and Java come later. The repositories' READMEs are the full reference.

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

Python runs in containers; Durable Objects live in isolates, so `env.durable_object(name)`
raises `UnsupportedError` (`unsupported_in_containers`).

## Strata

```sh npm
npm install @opngw/strata
```

Strata declares tables, columns, indexes, relations and (on PostgreSQL) row-level security
policies in TypeScript, and queries them with a typed builder that reads like SQL:

```ts title="db.ts"
import { bindingDriver, createDb, eq, integer, relations, table, text, timestamp } from "@opngw/strata"
import { env } from "@opngw/sdk"

export const customers = table("customers", {
  id: integer().primaryKey().identity(),
  name: text().notNull(),
  createdAt: timestamp().notNull().defaultNow(),
})
export const orders = table("orders", {
  id: integer().primaryKey().identity(),
  customerId: integer().notNull().references(() => customers.id, { onDelete: "cascade" }),
})
export const customersRelations = relations(customers, ({ many }) => ({ orders: many(orders) }))

const db = createDb(bindingDriver(env.cache), { schema: { customers, orders, customersRelations } })

const rows = await db.select().from(customers).where(eq(customers.name, "Ada"))
const withOrders = await db.query.customers.findMany({ with: { orders: true } })
```

- Portable column types work on SQLite and PostgreSQL; PostgreSQL-only types (`jsonb`, arrays,
  enums, `vector(n)`) are opt-in. An application can start on SQLite and move to PostgreSQL.
- Drivers: `openSqlite(path)` for `node:sqlite`, `bindingDriver(env.cache)` for the SQLite
  binding, `nodePostgresDriver(pool)` for node-postgres.
- `db.withTenant(id, fn)` scopes every query to one tenant column, and on PostgreSQL also sets
  the setting row-level security policies check.
- Migrations are generated as SQL from the schema.

### Strata in Go

Go services use the same schema. `strata generate go` writes typed Go code (a struct per table,
enum constants, insert and update types, typed columns and a `Queries` type) for the package
`strata` of the Go SDK module, so a Go service needs only `github.com/benouarets-dev/opngw-sdk`:

```sh
strata generate go --out ./db --package db   # db/strata_gen.go, do not edit
strata generate go --check                   # in CI: fail when the file is not up to date
```

```go title="main.go"
import "github.com/benouarets-dev/opngw-sdk/strata"

q := db.New(strata.NewSQLite(cache))              // the SQLite binding (env.SQLite("cache"))
q = db.New(strata.NewSQL(conn, strata.Postgres)) // database/sql: env.Postgres("db").Open(ctx, "pgx", …)

c, err := q.Customers.Insert(ctx, db.CustomerInsert{Name: "Ada"})
c, err = q.Customers.Get(ctx, c.ID) // strata.ErrNotFound when there is none
rows, err := q.Customers.List(ctx,
    strata.Where(db.Customers.Name.Eq("Ada")), strata.OrderBy(db.Customers.CreatedAt.Desc()), strata.Limit(20))
page, err := q.Customers.Page(ctx, cursor, 20, strata.OrderBy(db.Customers.CreatedAt.Desc()))
c, err = q.Customers.Update(ctx, c.ID, db.CustomerUpdate{Name: strata.Some("Grace")})
err = q.Customers.Delete(ctx, c.ID)
err = q.WithTenant(ctx, orgID, func(q *db.Queries) error { return nil })
```

- Types: `text` → `string`, `integer` → `int32`, `bigint` → `int64` (exact also beyond 2^53),
  `real` → `float64`, `boolean` → `bool`, `timestamp` → `time.Time` (UTC), `json`/`jsonb` →
  `json.RawMessage`, `blob` → `[]byte`, `vector(n)` → `[]float32`, arrays → slices, enums →
  named string types with constants. Nullable columns are pointers; slices use nil for NULL.
- Inserts take plain fields for required columns and `strata.Opt` for the others (unset: the
  database default); updates write the fields set with `strata.Some` or `strata.Null`.
- Go writes values the way the TypeScript side writes them (booleans as 0/1 and ISO 8601
  timestamps on SQLite), so both read the same tables, created by the same migrations.
- `WithTenant` works like `db.withTenant`: tenant tables are filtered and inserts get the tenant;
  on PostgreSQL it runs in a transaction that sets `app.tenant_id` for row-level security.
- `Page` is cursor (keyset) pagination; `Transaction` needs `database/sql` (the SQLite binding
  runs every call as one transaction).

The type mapping in full and the reasons behind it are in
[docs/go.md](https://github.com/benouarets-dev/opngw-strata/blob/main/docs/go.md).

See the [Strata README](https://github.com/benouarets-dev/opngw-strata#readme) for the full API.
