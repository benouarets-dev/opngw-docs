---
title: SDK and Strata
description: Use bindings from code with @opngw/sdk, and typed schemas, queries and migrations with the Strata ORM.
updated: 2026-12-04
audience: developers
tags: [sdk, strata, orm, bindings, typescript]
---

Two libraries make [bindings](bindings.md) pleasant to use from code. Both are released on their
own, independently of opngw:

| Package | What it is | Repository |
| --- | --- | --- |
| `@opngw/sdk` | The client for an environment's bindings, modelled on the `env` of Cloudflare Workers: SQLite like D1, buckets like R2, PostgreSQL like Hyperdrive | [opngw-sdk](https://github.com/benouarets-dev/opngw-sdk) |
| `@opngw/strata` | The opngw ORM: schema as TypeScript code, typed queries, relational queries and generated SQL migrations for SQLite and PostgreSQL | [opngw-strata](https://github.com/benouarets-dev/opngw-strata) |

> [!NOTE]
> Both packages are at version 0.1. TypeScript/JavaScript comes first; a Go SDK is planned, then
> Python, Rust, .NET and Java. The repositories' READMEs are the full reference.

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

### Local development and tests

The same binding names can point at local resources, so code runs unchanged outside opngw:

```ts
import { createEnv } from "@opngw/sdk"

export const env = createEnv({
  bindings: {
    cache: { kind: "sqlite", file: "./dev.db" },
    files: { kind: "bucket", memory: true },
    db: { kind: "postgres", connectionString: "postgres://app:app@localhost:5432/app" },
  },
})
```

`@opngw/sdk/testing` starts a mock of the bindings proxy for tests. The wire contract (bindings
RPC, version 1) is described in
[ADR-0083](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0083-bindings-and-internal-data-services.md).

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

See the [Strata README](https://github.com/benouarets-dev/opngw-strata#readme) for the full API.
