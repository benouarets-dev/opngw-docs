---
title: Databases
description: SQLite databases with an HTTP query API, managed PostgreSQL, the database editor, backups and point-in-time restore.
updated: 2026-12-06
audience: developers
tags: [databases, sqlite, postgres, backups, restore]
---

opngw runs two kinds of databases for your applications:

- **SQLite databases** on database nodes, queried over HTTP/JSON, with continuous backups
  ([ADR-0064](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0064-sqlite-databases.md),
  [ADR-0065](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0065-database-nodes-and-tokens.md)).
- **Managed PostgreSQL** (16, 17 or 18) per application environment or as a standalone database,
  with backups, point-in-time restore, export and import.

Hosted applications usually declare them in `opngw.yaml`; see [Bindings](bindings.md). This page
covers creating them by hand, querying, the editor and backups. Running database nodes is
described in [Data nodes](../self-hosting/data-nodes.md).

## SQLite first, PostgreSQL when you need it

A new application starts with a SQLite database `db`: the starter manifests of the console, the
API and the framework detection declare it, as Cloudflare Workers start with D1
([ADR-0083](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0083-bindings-and-internal-data-services.md#sqlite-is-the-default-database-addendum-2026-12-04)).

```yaml
resources:
  db:
    kind: sqlite      # env.db in the SDK, ${db-url} and the secret db-token otherwise
```

- A SQLite database is a file on a database node, not a process: it costs nothing while idle,
  has continuous backups, point-in-time restore and the editor, and works from isolates.
- [Strata](sdk.md) keeps queries portable between SQLite and PostgreSQL, so switching later does
  not mean rewriting them.

Choose PostgreSQL (`kind: postgres`, a dedicated instance per environment, or
`database: <name>` for a standalone one) when the application needs:

- many concurrent writers (SQLite runs one write transaction per database at a time, and every
  request is one transaction);
- interactive transactions across several round trips;
- row-level security to separate its own tenants in the database;
- PostgreSQL features: `jsonb` operators, extensions, `LISTEN`/`NOTIFY`, logical replication;
- more data than a database node allows a SQLite database;
- an existing PostgreSQL schema and drivers (pgx, node-postgres).

Create an application with PostgreSQL or without a database through the API with
`"starter": {"name", "kind", "database": "postgres" | "none"}`.

> [!NOTE]
> [Pull request previews](previews.md#database-branches) get a branch of each database: by default
> its schema and migration history, with `branch: copy` every row. KV namespaces and queues of a
> preview are its own and start empty; all of them go with the preview.

## SQLite

### Databases and tokens

Create databases and tokens in the tenant console under **Hosting → Databases**, or through the
API:

```sh
curl -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/databases" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "shop", "max_bytes": 1073741824}'

curl -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/databases/$DATABASE/tokens" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "web"}'
```

A database answers `{id, name, max_bytes, created_at, restored_to, kind, read_replication,
application}`; `application` is `{id, environment, resource}` for the database of an application's
`kind: sqlite` resource and `null` for a database made here (only the former can be
[branched by hand](#manual-database-branches)).

The token response contains `token_secret`, shown only once. `DELETE …/databases/{id}` removes
the database **with its file**; `DELETE …/tokens/{token}` revokes a token within seconds.

### Query a SQLite database

Inside an application environment the database is reached through its binding (`${db-url}`,
`http://<resource>/v1/databases/<id>/query`). Where the query API is published for tools outside
opngw, it is reached on its own host:

```sh
curl -X POST "https://db.example.com/v1/databases/$DATABASE/query" \
  -H "authorization: Bearer $DB_TOKEN" -H 'content-type: application/json' \
  -d '{"batch": [
        {"sql": "CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, title TEXT)"},
        {"sql": "INSERT INTO notes (title) VALUES (?1)", "params": ["hello"]}
      ]}'
```

> [!NOTE]
> **Self-hosting:** the single-host installation publishes the query API on `https://db.<domain>`
> with `install.sh --public-database`; see [Data nodes](../self-hosting/data-nodes.md).

- One statement (`{"sql", "params"}`) or a `batch`; every request is one transaction.
- Parameters: `null`, booleans, numbers, strings, `{"blob": "<base64>"}`.
- Results per statement: `columns`, `rows`, `meta` (`changes`, `last_row_id`, `duration_ms`,
  `served_by_primary`); the answer's `bookmark` names the state the request saw (see
  [Read replicas and sessions](#read-replicas-and-sessions)).
- Not allowed: `ATTACH`, `BEGIN`/`COMMIT`/savepoints, most pragmas, `load_extension`, virtual
  tables other than `fts5` and `fts5vocab`, `VACUUM`.
- Limits: 30 s per request, 100 000 rows and 32 MiB per response, and the database's size limit
  (`507 full`).

With the [SDK](sdk.md) the same database is `env.<name>` with a D1-like API
(`prepare(…).bind(…).all()`).

### Full-text search

As on Cloudflare D1, SQLite databases offer FTS5: `CREATE VIRTUAL TABLE … USING fts5(…)`
(external content tables and the triggers that keep them in sync included), `MATCH`, `bm25()`,
`highlight()`, `snippet()` and `fts5vocab` tables. Other virtual table modules (`rtree`, `fts3`,
`fts4`, …) are refused. The index lives in the database file, so backups, point-in-time restores,
branches of previews and read replicas carry it.

```sql
CREATE TABLE articles (id INTEGER PRIMARY KEY, title TEXT, body TEXT);
CREATE VIRTUAL TABLE articles_fts USING fts5(title, body, content='articles', content_rowid='id');
CREATE TRIGGER articles_ai AFTER INSERT ON articles BEGIN
  INSERT INTO articles_fts(rowid, title, body) VALUES (new.id, new.title, new.body);
END;
SELECT rowid, snippet(articles_fts, 1, '[', ']', '…', 8) FROM articles_fts
  WHERE articles_fts MATCH 'sqlite' ORDER BY bm25(articles_fts);
```

[Strata](sdk.md#strata)'s search columns create exactly this.

### Read replicas and sessions

A database can have read replicas on the installation's other database nodes, as with D1's read
replication ([ADR-0125](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0125-sqlite-read-replicas-and-sessions.md)).
Replicas follow the primary asynchronously; writes always run on the primary.

```sh
curl -X PATCH "$OPNGW_URL/api/v1/tenants/$TENANT/databases/$DATABASE" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"read_replication": {"mode": "auto"}}'
```

Replicas only answer queries of a **session**. Without one, every query runs on the primary, so
nothing changes for code that does not use sessions. A session gives sequential consistency: its
queries never see an older state than one it saw before, including its own writes.

```ts
// D1's Sessions API: the same code runs on Cloudflare and on opngw.
const session = env.DB.withSession(request.headers.get("x-d1-bookmark") ?? "first-unconstrained");
const { results } = await session.prepare("SELECT * FROM notes").all();
response.headers.set("x-d1-bookmark", session.getBookmark() ?? "");
```

- `first-unconstrained` (the default): the first query may read from any copy.
- `first-primary`: the first query runs on the primary (the latest data).
- A bookmark from an earlier session: the first query sees at least that state.

Bookmarks are opaque strings; carry them between requests (a header or cookie) to keep a user's
reads consistent with their writes. Over the query API the session is the header
`x-opngw-session` (`first-primary`, `first-unconstrained` or a bookmark), and every answer
carries `bookmark`. A replica that is behind a session's bookmark waits up to half a second, then
the primary answers. `GET /v1/databases/{id}/replication` (a query token) shows a copy's role and,
on a replica, its lag (`lag_commits`, `lag_ms`).

#### Replicas in other regions

When the installation's database nodes sit in several regions
([ADR-0125 addendum](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0125-sqlite-read-replicas-and-sessions.md#addendum-read-replicas-in-other-regions-2026-12-06)),
choose where the primary lives when you create the database (D1's location hint) and where
replicas run. In the console, the **Read replication** step of a new database sets the mode, the
primary region and the replica regions; the database's **Replicas** tab changes mode and regions
later and lists every node holding a copy with its region, role, lag and last pull.

The region fields are pickers fed by `GET …/databases/regions`, not free text: the primary region
is a select of the regions with database nodes (with their node counts), preselected with the
default region, the oldest database node's; **Any region** leaves it to the oldest node. The
replica regions are checkboxes; none checked means every region. Database nodes without a region
are noted below the pickers, since they hold a primary only without a primary region and replicas
only when no replica region is checked. On the **Replicas** tab the primary region is shown but
fixed, and a region chosen earlier whose nodes have gone stays listed (with 0 nodes) so saving
keeps it. Through the API:

```sh
curl -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/databases" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "shop", "read_replication": {"mode": "auto", "primary_region": "eu", "regions": ["us", "ap"]}}'
opngw db replication shop --regions us,ap   # change the replica regions later ('' = every region)
opngw db replicas shop                      # primary and replicas with region and lag
```

- `primary_region`: the oldest database node of that region keeps the primary; it cannot be
  changed later (`409 primary_region_fixed`). Without it, the oldest node of all keeps it.
- `regions`: where replicas run with `auto`; empty means every region.
- A region must be one of the installation's database nodes (`400` names the known regions).
- Your application's queries go to a copy in its own region first: the gateways know which
  database nodes hold the database. Session reads are answered there, everything else is
  forwarded to the primary.
- `GET …/databases/{id}/replicas` lists the copies (paginated) with each node's replication
  status.
- `GET …/databases/regions` lists the regions of the installation's database nodes with their
  node counts, the `default_region` (where a primary without `primary_region` lives) and the
  nodes without a region; the console's region pickers offer these
  ([ADR-0125 addendum](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0125-sqlite-read-replicas-and-sessions.md#addendum-database-regions-for-the-replica-picker-2026-12-06)).
  `opngw db regions` prints them.

## PostgreSQL

An application environment gets its own instance with `kind: postgres`; a **standalone**
database is created in the console under **Databases** and bound by name
(`database: <name>`). Both are described in [Bindings](bindings.md#postgresql). Standalone
databases are reached only through bindings and the database editor; nothing listens publicly.

### Extensions

An instance opngw runs lists the extensions it needs:

```yaml
resources:
  db:
    kind: postgres
    extensions: [vector, postgis, pg_trgm]
```

The superuser creates them in the database at every start (`CREATE EXTENSION IF NOT EXISTS …
CASCADE`, then `ALTER EXTENSION … UPDATE`), so adding one takes a redeploy and a newer version
arrives with an [upgrade](#minor-upgrades-of-postgresql). They are created in `public`, which the
owner role owns. Allowed
([ADR-0126](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0126-pgvector-extensions-and-vectorize.md)):

| Extension | What for |
| --- | --- |
| `vector` | pgvector 0.8.7: vector columns, HNSW and IVFFlat indexes ([Strata](sdk.md), [vector search](vectorize.md)) |
| `postgis` | PostGIS 3.6.4 (no raster, no topology) |
| `pg_trgm`, `fuzzystrmatch`, `unaccent`, `dict_int` | Similarity and text search |
| `btree_gin`, `btree_gist`, `bloom` | More index types |
| `citext`, `hstore`, `ltree`, `isn`, `seg`, `cube`, `earthdistance`, `intarray`, `lo` | Data types |
| `pgcrypto`, `uuid-ossp` | Hashes, encryption, UUIDs |
| `tablefunc`, `tcn`, `tsm_system_rows`, `tsm_system_time` | Crosstabs, change notifications, sampling |

Not allowed: untrusted languages, extensions that read files (`file_fdw`, rasters) or open
connections (`dblink`, `postgres_fdw`), superuser tools (`pageinspect`, `pg_buffercache`, …) and
modules that need `shared_preload_libraries` (`pg_stat_statements`). Removing an extension from
the list does not drop it, since its objects may hold data; drop it in the database editor.

`vector` and `postgis` come with opngw's PostgreSQL image (the official `postgres:<major>-alpine`
plus both). Instances created before an installation used that image run the official one: a
deployment that lists them is refused until the instance is
[upgraded](#minor-upgrades-of-postgresql) to the configured image.

### Row-level security with the caller's identity

Every instance opngw runs has schema `auth` with helpers that row-level security policies call,
named as on Supabase
([ADR-0129](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0129-claims-for-row-level-security.md)):

| Function | Returns |
| --- | --- |
| `auth.jwt()` | The claims of the current transaction (`jsonb`), `{}` without any |
| `auth.uid()` | The claim `sub` (`text`); null without one |
| `auth.role()` | The claim `role`; else `authenticated` with a `sub`, `anon` without |
| `auth.has_scope(scope)` | Whether the claim `scopes` contains `scope` |

```sql
ALTER TABLE notes ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_notes ON notes USING (owner_id = (SELECT auth.uid()));
```

Write `(SELECT auth.uid())` so PostgreSQL evaluates it once per statement. `auth.uid()` is `text`
(opngw's subjects are not always UUIDs, e.g. `key:<id>` for API keys): compare `owner_id::text`
or cast `auth.uid()::uuid` when all callers come from a user directory with UUID subjects. The
superuser owns the helpers, so the application's roles cannot replace them; an application that
already has its own `auth.uid()` (for example migrated from Supabase) keeps it.

The application sets the claims in each transaction, from the identity the gateway passed it
([identity header](identity-header.md)), with `set_config('request.jwt.claims', <json>, true)`.
The setting ends with the transaction, which is safe with the bindings' connection pool. The SDKs
build both:

```ts
import { identityOf, identityClaims, claimsStatement } from "@opngw/sdk"

const identity = await identityOf(request, { keys, audience })
await client.query("BEGIN")
const { sql, params } = claimsStatement(identityClaims(identity))
await client.query(sql, params)
const { rows } = await client.query("SELECT * FROM notes")   // only the caller's notes
await client.query("COMMIT")
```

Go: `opngw.ClaimsStatement(opngw.IdentityClaims(identity))` with pgx in a transaction; Python:
`claims_statement(identity_claims(identity), paramstyle="format")` for psycopg (`"numeric"` for
asyncpg); Rust: `claims_statement(&identity_claims(&identity))` with sqlx; C#:
`Postgres.ClaimsStatement(Postgres.IdentityClaims(identity))` with Npgsql; Java:
`Postgres.claimsStatement(Postgres.identityClaims(identity)).execute(conn)` with JDBC
(`claimsStatementNumbered` for R2DBC and Vert.x). A transaction without claims sees `auth.uid()`
null and `auth.role()` `anon`. The claims are as trustworthy as the code that sets them: build
them only from a verified identity.

## Database editor

Browse and query databases in the console or through the API. Every query is audited, and queries
are read-only unless `"write": true`, which needs `config:deploy`.

| Endpoint (below `/api/v1/tenants/{tenant}`) | Purpose |
| --- | --- |
| `GET …/databases/{id}/editor/schemas` | Schemas (`main` for SQLite) |
| `GET …/databases/{id}/editor/tables` | Tables |
| `GET …/databases/{id}/editor/tables/{schema}/{table}` | Columns and indexes of a table |
| `GET …/databases/{id}/editor/tables/{schema}/{table}/rows?page=&per_page=` | Rows, paged |
| `POST …/databases/{id}/editor/query` | `{"sql", "write"}`; one statement |
| `…/postgres/{instance}/editor/…` | The same for PostgreSQL (tables of `?schema=`, default `public`) |

- Both engines answer the same way: `403 read_only` for a statement that would write without
  `write`, `400 sql_error` for SQL errors. Pages of rows are ordered by the primary key, else by
  the physical position (SQLite's `rowid`, PostgreSQL's `ctid`), and their columns carry the
  table's declared types.
- PostgreSQL takes `{"sql", "write", "role": "app" | "owner"}`. The statement runs in
  `BEGIN READ ONLY` and is rolled back unless `write`; errors carry `sqlstate` and `position`;
  `409 not_running` while the instance is down.

In the console both engines share one editor: schemas and tables on the left, a table's rows
(with their column types, sortable per page) or structure, or the SQL editor with the Write
switch (and, for PostgreSQL, the role) on the right.

## Table, relation and policy editor

On top of the editor, opngw describes a database's structure and generates the statements that
change it, as Supabase's table and policy editors do
([ADR-0126 addendum](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0126-pgvector-extensions-and-vectorize.md#addendum-table-relation-and-policy-editor-2026-12-06)).
Every change answers with its SQL; with `"dry_run": true` (`?dry_run=true` for `DELETE`) nothing
runs, so you can review it first.

```sh
opngw db schema shop                                   # tables, columns, indexes, foreign keys
opngw db schema app-production-db --postgres --table posts   # also row level security and policies
opngw db index create shop --table posts --columns slug --unique --where 'slug IS NOT NULL' --dry-run
opngw db fk add app-production-db --table posts --columns author_id --references users --on-delete cascade
opngw db rls app-production-db posts --enable --force
opngw db policy create app-production-db --table posts --name "read live" --command select \
  --roles shop_app --using 'live'
opngw db policy alter app-production-db posts "read live" --using 'live AND author_id IS NOT NULL'
```

| Endpoint (below `/api/v1/tenants/{tenant}`) | Engines | Purpose |
| --- | --- | --- |
| `GET …/editor/schema?schema=&table=` | both | Tables with columns, indexes, foreign keys, row level security, policies; PostgreSQL also the instance's `roles` |
| `POST …/editor/indexes` | both | `{table, columns, unique?, where?, method?, name?, schema?, dry_run?}` |
| `PATCH …/editor/indexes/{schema}/{name}` | PostgreSQL | Rename: `{name, dry_run?}` |
| `DELETE …/editor/indexes/{schema}/{name}` | both | Drop (`main` is SQLite's schema) |
| `POST …/editor/foreign-keys` | PostgreSQL | `{table, columns, references: {table, columns?, schema?}, on_delete?, on_update?, name?}` |
| `PATCH …/editor/foreign-keys/{schema}/{table}/{name}` | PostgreSQL | New definition (dropped and added in one statement) |
| `DELETE …/editor/foreign-keys/{schema}/{table}/{name}` | PostgreSQL | Drop |
| `PUT …/editor/tables/{schema}/{table}/row-security` | PostgreSQL | `{enabled, forced?}` |
| `POST …/editor/policies` | PostgreSQL | `{table, name, command?, permissive?, roles?, using?, with_check?}` |
| `PATCH …/editor/policies/{schema}/{table}/{name}` | PostgreSQL | `{name?, roles?, using?, with_check?}`; `using`/`with_check`: absent keeps, `null` removes, a string sets |
| `DELETE …/editor/policies/{schema}/{table}/{name}` | PostgreSQL | Drop |

`…` is `…/databases/{id}` for SQLite and `…/postgres/{instance}` for PostgreSQL.

- A change answers `{sql, statements, dry_run, applied, duration_ms}`. Several statements run as
  one transaction (PostgreSQL: one `DO` block), so a change applies wholly or not at all.
- Reading and dry runs need `config:read`; applying needs `config:deploy`, as the editor's
  `write`. PostgreSQL changes run as the owner role. Applied changes are audited
  (`database.schema`, `postgres.schema`) with their statements.
- Names are always quoted; `where`, `using` and `with_check` are SQL expressions, put in
  parentheses as given.
- Changing a policy: a field left out stays as it is; `"using": null` or `"with_check": null`
  removes that expression. PostgreSQL's `ALTER POLICY` can only replace an expression, so a
  removal reads the policy and answers `DROP POLICY` and `CREATE POLICY` with its command,
  `permissive`, roles and the remaining expression, in one transaction (a dry run shows both; a
  comment on the policy is not kept). A policy must keep an expression its command takes: a
  `select` or `delete` policy keeps `using`, an `insert` policy keeps `with_check`, others keep
  one of them; otherwise drop the policy.

  ```sh
  curl -X PATCH "$OPNGW_URL/api/v1/tenants/$TENANT/postgres/$INSTANCE/editor/policies/public/posts/own" \
    -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
    -d '{"using": null, "dry_run": true}'
  ```

- Actions are `no_action` (default), `restrict`, `cascade`, `set_null` and `set_default`.
  Commands are `all` (default), `select`, `insert` (only `with_check`), `update` and `delete`
  (only `using`). Roles are role names (the schema lists the owner and application roles),
  `public` (default), `current_user` or `session_user`.
- SQLite cannot add or drop a foreign key of an existing table without rebuilding it; declare
  foreign keys in `CREATE TABLE` in a migration. SQLite has no row level security.
- Errors: `400 invalid` for input that makes no statement, `400 sql_error` (with `sqlstate`) when
  the database refuses it, `409 not_running` while a PostgreSQL instance is down.

### In the console

A SQLite database's **Schema** tab, and the **Schema** tab of a PostgreSQL instance (also linked
from its overview), show the schema's structure:

- A filter bar with the schema (PostgreSQL) and a table name; more than 500 tables are cut off
  with a note to filter. Tables are paged ten at a time (`?page=`).
- **Relations**: every foreign key of the schema as `table(columns) → table(columns)` with its
  `ON DELETE` and `ON UPDATE` actions.
- One card per table with its kind, its row level security state (PostgreSQL: off, enabled or
  forced), its columns (type, nullable, default; the primary key marked), its indexes (columns,
  unique, method, partial `WHERE`) and, on PostgreSQL, its policies (command, roles, `USING`,
  `WITH CHECK`).

The actions follow what the engine can do: **Create index** and dropping an index on both
engines; renaming an index, **Add foreign key**, editing and dropping foreign keys, the table's
**Row level security** (enable, force) and **Create policy**, editing and dropping policies on
PostgreSQL only. SQLite shows a note instead, since it cannot change foreign keys of an existing
table and has no row level security. The primary key's index has no actions.

Every action works in two steps:

1. Fill in the dialog (table, columns separated by commas, references, actions, roles and
   expressions) and choose **Preview SQL**. The console sends the change as a dry run and shows
   the generated statements; nothing has changed yet. **Back** returns to the fields.
2. **Apply** sends the same change without `dry_run`. It runs in one transaction; the dialog then
   shows the applied SQL and its duration, and closing it reloads the schema.

Previewing needs `config:read`, so every member can see what a change would run. Applying needs
`config:deploy` (operators and admins): for other roles **Apply** stays disabled with a note, and
a `403` from the API keeps the preview and says that deploy rights are needed. SQL errors of a
preview or an apply are shown in the dialog with the database's message. A new policy's roles
start with the application's role; the dialog lists the owner and application roles of the
instance.

## Manual database branches

Previews branch their databases by themselves ([Previews](previews.md#database-branches)). To try
a migration or a fix by hand, branch one database of an application environment without a
preview
([ADR-0120 addendum](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0120-database-branches-for-previews.md#addendum-manual-branches-without-a-preview-2026-12-06)):

```sh
opngw db branch create shop-production-db try-index             # SQLite: schema and migration history
opngw db branch create app-production-db big-fix --postgres --mode copy
opngw db branch ls app-production-db --postgres                 # name, mode, status, where to reach it
opngw db branch rm shop-production-db try-index
```

- Modes as in the manifest's `branch`: `schema` (default: the schema and the migration history,
  no rows), `copy` (everything; PostgreSQL bases up to 5 GiB) or `empty`.
- **SQLite:** the branch is a new database (`database_id`) you query in the editor and reach with
  tokens like any other. `copy` needs agent 0.1.6 or later on every database node.
- **PostgreSQL:** the branch is a standalone database named after the branch (`postgres_instance`,
  `postgres_database`) on the runner with the fewest workloads, with the base's major version.
  It is filled by an export of the base and an import; the base's roles exist there too, so its
  policies keep working. Reach it with the editor, `POST …/postgres/{instance}/connection`, or a
  binding `{ kind: postgres, database: <branch name> }`.
- Names have 1–30 lowercase letters, digits and `-` and start with a letter; a PostgreSQL branch's
  name must also be free among the tenant's standalone databases.
- `status` goes `pending` → `copying` → `ready` (or `failed` with a `message`; remove the branch
  and create it again). A branch not ready within 10 minutes (SQLite) or 60 minutes (PostgreSQL)
  fails.
- An application has at most 10 previews and manual branches with database branches together
  (`422 branch_quota`). Only databases of application environments can be branched (`422
  not_supported` for a standalone database or a branch); copy those with an export and an import.
- Removing a branch deletes its database. A PostgreSQL branch an environment binds is refused
  (`409 in_use`); its backups expire after seven days.
- Listing needs `config:read`; creating and removing need `config:write`.

The API is `GET|POST …/databases/{id}/branches`, `GET|POST …/postgres/{instance}/branches` and
`DELETE …/branches/{name}`; `POST` takes `{name, mode?}`.

A database's `application` (`GET …/databases` and `GET …/databases/{id}`) tells whether it can be
branched: `{id, environment, resource}` for an application's database, `null` otherwise.
PostgreSQL instances say it with `kind` (`application` or `standalone`).

In the console, a SQLite database of an application has a **Branches** tab; a PostgreSQL instance of an application
has one too (also linked from its overview), a standalone database has none. The tab lists the
branches (name, mode, status with its progress or failure message, the `branch-<name>`
environment, when the data was taken and, on PostgreSQL, the dump's size) and follows a branch
that is still being made. **Create branch** asks for the name and the content (schema and
migration history, full copy, or empty); **Open database** in a ready branch's menu leads to the
branch's own database, and **Delete branch** removes it after a confirmation. The API's refusals
are shown in plain words: a taken name (`409`), the 10 branches shared with previews
(`422 branch_quota`), a database that is not an application's (`422 not_supported`) and a branch
an environment still binds (`409 in_use`). Creating and deleting need `config:write` (editors and
admins).

## Advisors and query logs

As Supabase's advisors, opngw looks for common mistakes in a database's catalog
([ADR-0126 addendum](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0126-pgvector-extensions-and-vectorize.md#addendum-advisors-and-query-logs-2026-12-06)).
Nothing is stored: every request reads the catalog again.

In the console, a SQLite database's **Advisors** tab and a PostgreSQL instance's **Advisors &
queries** button list the findings with their severity, what was found and the remediation,
filtered by category. For a PostgreSQL instance, **Query stats** shows `pg_stat_statements`
(sortable by total, mean, longest time and calls) and **Slow query log** the logged five-minute
windows, newest first, filtered by a minimum mean time.

```sh
opngw db advisors shop                                  # a SQLite database
opngw db advisors app-production-db --postgres          # a PostgreSQL instance (opngw db ls --postgres)
opngw db advisors app-production-db --postgres --category security --json
```

| Finding | Level | Engines | What it means |
| --- | --- | --- | --- |
| `rls_disabled_in_public` | error | PostgreSQL | The application role can use the table, and row level security is off |
| `policy_exists_rls_disabled` | error | PostgreSQL | Policies exist, but row level security is off, so they do nothing |
| `rls_enabled_no_policy` | info | PostgreSQL | Row level security without a policy: the application role sees no rows |
| `duplicate_index` | warn | both | Two indexes of a table with the same definition |
| `unindexed_foreign_keys` | info | both | No index starts with the foreign key's columns |
| `unused_index` | info | PostgreSQL | An index never scanned since the statistics were reset |
| `no_primary_key` | info | PostgreSQL | A table without a primary key |

Each finding names `schema`, `table` and the `object` (index, constraint or columns) with a
`detail` and a `remediation`. The API is `GET …/databases/{id}/advisors` and
`GET …/postgres/{instance}/advisors`, with `category`, `level`, `offset` and `limit`.

PostgreSQL instances also collect statement statistics (`pg_stat_statements`, loaded in every
instance opngw runs; an instance started before needs a redeployment, until then the answer is
`409 query_stats_unavailable`):

```sh
opngw db query-stats app-production-db --order mean     # live, since the statistics were reset
opngw db query-logs app-production-db --min-mean-ms 250 # slow windows of the last 7 days
```

- `GET …/postgres/{instance}/query-stats?order=total|mean|calls|max`: the 200 most expensive
  statements of the owner and application roles, with calls, total, mean and longest time and
  rows. Statements are normalized (constants become `$1`), so your data does not show.
- `GET …/postgres/{instance}/query-logs`: every five minutes opngw samples the statistics; a
  statement whose mean time within those five minutes reached 100 ms is logged with its window,
  calls and times, and kept for 7 days. Filter with `min_mean_ms` and `since`, page with `offset`
  and `limit`.

SQLite databases have advisors but no query log yet.

## Backups and point-in-time restore

Backups are continuous and kept for seven days.

- **SQLite:** every commit is shipped to the object storage
  ([ADR-0067](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0067-continuous-database-backups.md)):
  a snapshot when a database opens and whenever its WAL passes 64 MiB, then the WAL of each
  commit. At least the two newest generations are kept.
- **PostgreSQL:** the runner keeps every finished WAL segment (at least every five minutes when
  something was written) and a base backup a day
  ([ADR-0069](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0069-postgresql-backups.md)).

Restore to a point in time on the database's page in the console, or through the API with
`{"at": "<RFC 3339 time>"}`:

```sh
# SQLite
curl -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/databases/$DATABASE/restore" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"at": "2026-12-01T10:15:00Z"}'

# PostgreSQL instance of an application environment
# (a standalone database: POST …/postgres/{instance}/restore)
curl -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/applications/$APP/postgres/production/db/restore" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"at": "2026-12-01T10:15:00Z"}'
```

> [!WARNING]
> Every change after the chosen time is lost. For SQLite, the later changes remain in older
> backups for a while, so a restore can be undone; queries fail for a moment while it runs. For
> PostgreSQL the environment is rolled out again, the database stops, its data is rebuilt from the
> backups as of that time, and it continues from there
> ([ADR-0070](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0070-postgresql-point-in-time-restore.md)).

## Export and import PostgreSQL

A PostgreSQL database can be exported (`pg_dump -Fc`) and replaced by an import of a dump on the
console's **Databases** page or through `/api/v1/tenants/{tenant}/postgres/{instance}/exports`
and `…/imports`
([ADR-0080](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0080-postgresql-export-and-import.md)).
External databases (`provider: external`) have no backups by opngw.

## Minor upgrades of PostgreSQL

Each PostgreSQL database keeps the image it runs, even after the installation's update brings a
newer image for the same major version. An upgrade to the newer image is planned per database
([ADR-0106](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0106-postgresql-minor-upgrades.md)):

```sh
curl "$OPNGW/api/v1/tenants/$TENANT/postgres/$INSTANCE/upgrades" \
  -H "authorization: Bearer $TOKEN"     # current_image, configured_image, upgrade_available
curl -X POST "$OPNGW/api/v1/tenants/$TENANT/postgres/$INSTANCE/upgrades" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"confirm": "db", "at": "2026-12-06T03:00:00Z"}'
```

- `confirm` is the resource or database name; `at` (optional, up to 30 days ahead) plans it.
- An export runs first and stays downloadable for seven days; if it fails, nothing changes.
- Then the database restarts with the new image on the same data. If it does not come up within
  15 minutes (or fails), the previous image runs again and the upgrade ends as `rolled_back`.
- `DELETE …/upgrades/{id}` cancels an upgrade that has not started. Major versions are not
  upgraded in place: export, create a database of the new version, import.
