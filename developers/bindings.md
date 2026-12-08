---
title: Bindings
description: Declare buckets, SQLite and PostgreSQL databases, sign-in and external services as resources that components reach by name.
updated: 2026-12-04
audience: developers
tags: [bindings, resources, databases, storage, postgres, sqlite, oidc]
---

The `resources` section of `opngw.yaml` declares what opngw provides to each environment of an
application: buckets, SQLite databases, PostgreSQL, sign-in through a user directory, or services
that live elsewhere. opngw creates them on the first deployment of an environment and hands the
connection details to the components as variables and secrets.

Buckets, SQLite and standalone PostgreSQL databases are **bindings**
([ADR-0083](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0083-bindings-and-internal-data-services.md)):
they are reachable only inside the installation, under the resource's name in the environment's
private network. A container that wasn't given a binding has no route to the data service, and
nothing data-related listens on the internet.

```yaml title="opngw.yaml"
resources:
  files: { kind: bucket }               # object storage
  cache: { kind: sqlite }               # SQLite database
  db: { kind: postgres, version: "18" } # PostgreSQL instance of the environment
  auth: { kind: oidc, directory: Shop } # sign-in through a user directory
```

Rules for names:

- One resource per name, lower-case, at most 32 characters.
- Binding names share the component namespace: no component may have a resource's name.
- Names starting with `opngw` are reserved.

## Buckets

A bucket of opngw's [object storage](storage.md) with an access key that reaches only that bucket
([ADR-0063](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0063-buckets-in-the-application-manifest.md)):

```yaml title="opngw.yaml"
resources:
  files: { kind: bucket }
components:
  api:
    env:
      S3_BUCKET: "${files-bucket}"             # shop-production-files
      S3_ENDPOINT: "${files-endpoint}"         # http://files, the binding
      AWS_REGION: "${files-region}"            # auto
      AWS_ACCESS_KEY_ID: "${files-access-key-id}"
    secrets:
      AWS_SECRET_ACCESS_KEY: files-secret-access-key
```

- The first deployment of an environment creates the bucket (`<application>-<environment>-<name>`,
  with a random suffix if the name is taken) and the key; later deployments reuse both.
- A revoked key is replaced at the next deployment; a deleted bucket is created again (empty).
- Removing the application keeps buckets and keys as resources of the tenant (**Hosting →
  Storage**), so no data disappears with it.
- S3 clients need path-style addressing. Writes beyond the tenant's quota fail with
  `403 QuotaExceeded`.
- With the SDKs the bucket is `env.files` (TypeScript) or `env.Bucket("files")` (Go), shaped like
  R2: no keys in your code, conditional reads and uploads like R2's `onlyIf` (see [SDKs](sdk.md)).

## SQLite

A SQLite database of opngw ([Databases](databases.md);
[ADR-0066](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0066-sqlite-in-the-installation-and-manifest.md))
with a token for its query API:

```yaml title="opngw.yaml"
resources:
  db: { kind: sqlite }
components:
  api:
    env:
      DATABASE_URL: "${db-url}"     # http://db/v1/databases/<id>/query
    secrets:
      DATABASE_TOKEN: db-token      # Authorization: Bearer <token>
```

`${db-database-id}` is the id alone. Creation, reuse and removal work as for buckets; the database
is named `<application>-<environment>-<name>` and starts with a 1 GiB limit. How to query it is
described in [Databases](databases.md#query-a-sqlite-database).

## PostgreSQL

### An instance per environment

A resource of `kind: postgres` runs PostgreSQL for each environment inside its private network
([ADR-0068](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0068-managed-postgresql.md)),
with an owner role for migrations and an application role that row-level security applies to:

```yaml title="opngw.yaml"
resources:
  db: { kind: postgres, version: "18" }   # 16, 17 or 18
components:
  api:
    depends_on: [db]
    release: { command: shop migrate }     # runs with MIGRATIONS_URL before new instances
    secrets:
      DATABASE_URL: db-url                 # postgres://<app>_app:…@db:5432/<app>
      MIGRATIONS_URL: db-owner-url         # postgres://<app>_owner:…@db:5432/<app>
```

| Variables | Secrets |
| --- | --- |
| `${db-host}`, `${db-port}`, `${db-database}`, `${db-user}`, `${db-owner-user}` | `db-url`, `db-owner-url`, `db-password`, `db-owner-password`, `db-superuser-password` |

- The owner owns the database and the `public` schema. Tables, sequences and functions it creates
  are usable by the application role, which has no `BYPASSRLS`. Data lives in a volume of the
  environment.
- `depends_on: [db]` makes a component wait for the instance.
- **`grants: explicit`** gives the application role no rights on what the owner creates, only the
  connection and the `public` schema; the migrations grant each right
  (`GRANT SELECT, INSERT ON audit_events TO <app>_app`). Use it when tables must be append-only
  for the application or `SECURITY DEFINER` functions must stay private. It applies when the
  instance is created; an existing instance keeps its rights.
- **`owner: bypass-rls`** lets the owner role bypass row-level security, for migrations and
  administrative commands across tenants. The application role never does. It is applied on every
  start, so it also reaches an existing instance; removing the option does not take the right back
  (`ALTER ROLE <app>_owner NOBYPASSRLS` does).

Backups, point-in-time restore, export and import are described in
[Databases](databases.md#postgresql).

### A standalone database

`database: <name>` binds a standalone PostgreSQL database of the tenant (console → **Databases**)
instead of running an instance in the environment
([ADR-0081](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0081-standalone-postgresql.md)):

```yaml title="opngw.yaml"
resources:
  db: { kind: postgres, database: orders }
```

It provides the same values as an own instance except `db-superuser-password`, with
`${db-host}` = `db` (the binding). It takes no `version`, `grants` or `owner`: the database has
them. Connections go through a pooling proxy (transaction pooling, like Hyperdrive), so session
state such as `SET` without `LOCAL`, `LISTEN` or temporary tables does not survive between
transactions. A client that prepares named statements keeps its server connection for its
session; with pgx use `default_query_exec_mode=exec` or `cache_describe` to get pooling. A bound
database cannot be deleted.

## Services

A component of another application of the same tenant, reached without a public route
([ADR-0087](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0087-workflows-cron-and-service-bindings.md)):

```yaml
resources:
  payments:
    kind: service
    application: billing      # an application of this tenant
    component: api            # its component with an HTTP port (or an isolate)
    environment: production   # optional; default: the caller's environment name
```

- Call `http://payments/…` from the environment's network, or `env.payments.fetch(request)`
  with the [SDK](sdk.md#service-bindings) (TypeScript, also in isolates) and
  `env.Service("payments")` (Go), which use the bindings RPC `/v1/service/payments/…`;
  `${payments-url}` is `http://payments`.
- The request goes through the bindings proxy and the gateways' mutual-TLS listener to a ready
  instance of the target, never through a public route. The target sees `host: api` and
  `x-opngw-caller: <application id>/<environment>` (set by opngw; a caller cannot forge it).
- Bindings never cross tenants. The target may limit its callers with
  `components.api.callers: [shop]` (or `shop/web` for one component, which the target checks with
  [caller tokens](applications/components.md#identities-and-caller-tokens)); a deployment of an
  application not in the list is refused
  with `422 cannot_prepare`, as is a binding to an unknown application, environment or
  component.
- A target that is not running (or sleeping) answers `503 unavailable`; waking a sleeping
  target through a service binding comes later.
- HTTP/2 and gRPC: a client that speaks HTTP/2 with prior knowledge (any plaintext gRPC
  channel) to `payments:80` reaches the target over HTTP/2, trailers included, so a component
  with `protocol: grpc` or `http2` can be called across applications. A target with
  [`mtls`](applications/components.md#mutual-tls-between-components) gets it over TLS from the
  gateway. HTTP/1.1 requests and the SDK's `fetch` stay HTTP/1.1. HTTP/2 calls share a few
  connections through the gateways (up to 8 per binding); HTTP/1.1 calls open their own.

  ```go
  conn, err := grpc.NewClient("payments:80",
      grpc.WithTransportCredentials(insecure.NewCredentials()))
  ```

  The channel is plaintext only inside the environment's network; from the bindings proxy on,
  the connection is mutual TLS.

## KV namespaces and queues

`kind: kv` and `kind: queue` resources are reached only through the SDK's bindings RPC (no native
protocol, no variables): see [KV](kv.md) and [Queues](queues.md)
([ADR-0090](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0090-kv-and-queues.md)).

```yaml
resources:
  config: { kind: kv }
  jobs: { kind: queue }
```

## Analytics Engine datasets

A `kind: analytics_engine` resource writes data points into a dataset of the tenant with
`writeDataPoint`, queried with Cloudflare's SQL API: see [Analytics Engine](analytics-engine.md)
([ADR-0140](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0140-analytics-engine.md)).

```yaml
resources:
  events: { kind: analytics_engine, binding: EVENTS, dataset: page_views }
```

## Workflows

A `kind: workflow` resource starts and steers instances of a workflow component of the same
manifest from code, through the SDK's bindings RPC: see
[Starting workflows from code](applications/workflows.md#starting-workflows-from-code)
([ADR-0091](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0091-durable-objects-and-workflows-from-code.md)).

```yaml
resources:
  checkout-flow: { kind: workflow, workflow: checkout }
```

## Durable Objects

A `kind: durable_object` resource is a namespace of a class that an isolate component exports or
an `api`, `application` or `worker` component registers with its SDK (in any language). Every
component of the environment reaches it: isolates through workerd's binding, containers through
the bindings proxy, which routes each call to the object's one instance. See
[Durable Objects](durable-objects.md)
([ADR-0091](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0091-durable-objects-and-workflows-from-code.md),
[ADR-0121](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0121-durable-objects-in-every-language.md)).

```yaml
resources:
  rooms: { kind: durable_object, class_name: ChatRoom, component: chat }   # an isolate
  counters: { kind: durable_object, class_name: Counter, component: api }  # a Go api with a port
```

## Sign-in through a user directory

A resource of `kind: oidc` signs people in through a user directory of the tenant
([ADR-0076](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0076-sign-in-resources.md)):

```yaml title="opngw.yaml"
resources:
  auth:
    kind: oidc
    directory: Shop            # default: the application's name; created if the tenant has none
    domain: id.shop.example    # sign-in pages of a directory opngw creates
    component: web             # default: the only component with a route on a host
    redirect: /auth/callback   # default
    scopes: [shop:api]         # API scopes the client may ask for
    organizations: optional    # tokens carry org_id: none (default), optional or required
components:
  web:
    env:
      OIDC_ISSUER: "${auth-issuer}"
      OIDC_CLIENT_ID: "${auth-client-id}"
    secrets:
      OIDC_CLIENT_SECRET: auth-client-secret
```

At the first deployment opngw takes the tenant's directory of that name or creates it on `domain`
(verified at once when the organization has verified that domain or a parent, otherwise with the
TXT record shown in the console), registers a web client with `https://<host><redirect>` for
every route host of the component (not `*.` hosts) and keeps its secret. Nothing has to be
entered by hand. Later deployments add new hosts and scopes to the client. In the application's
settings another directory, with a new or an existing web client, can be chosen; an existing
client then gets a new secret. `${auth-directory-id}` is the directory's id.

`organizations` decides whether tokens are for an organization of the person (`org_id`,
[Organizations](sign-in.md#organizations-b2b)): `none` never, `optional` when the person belongs to
one (they choose when there are several), `required` always, so people without an organization
cannot sign in. An application that picks its tenant or customer from `org_id` needs `optional` or
`required`. When the key is set, every deployment puts the client back to it; without the key a new
client gets `none` and an existing one keeps what was set in the console.

How the application signs people in is described in [Sign people in](sign-in.md).

## External resources

A bucket or database elsewhere (Supabase, a self-hosted PostgreSQL or MySQL, any S3) takes
`provider: external`
([ADR-0073](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0073-external-resources.md)).
opngw creates nothing; the connection details are asked for once per environment, and the
components get them under the **same names** as with opngw, so switching is one line:

```yaml title="opngw.yaml"
resources:
  db: { kind: postgres, provider: external }   # asks for the secret db-url
  legacy: { kind: mysql, provider: external }  # MySQL only as external
  files: { kind: bucket, provider: external }  # asks for files-bucket, -endpoint, -region,
                                               # -access-key-id and files-secret-access-key
```

- For a database only the URL is entered (`postgres://user:password@host:5432/database?sslmode=require`
  or `mysql://…`); a broken URL is refused when it is set. opngw derives `${db-host}`,
  `${db-port}`, `${db-database}`, `${db-user}` and the secret `db-password` from it at every
  deployment.
- An external PostgreSQL database has one role: `db-owner-url`, `db-owner-password` and
  `${db-owner-user}` equal the application's. There is no `db-superuser-password`, no version,
  no instance to depend on, and no backups or point-in-time restore by opngw. MySQL gives no
  owner values.
- SQLite is always opngw's.
- External services are reached over the internet; applications cannot reach private addresses.

Values are set in the console, with `opngw env add <NAME>`, or with
`PUT /api/v1/tenants/{tenant}/applications/{id}/variables/{environment}/{name}`.

## Bindings in the environment

With bindings or PostgreSQL, every component also gets (runners from agent 0.1.5 on):

| Variable | Value |
| --- | --- |
| `OPNGW_BINDINGS_URL` | `http://opngw-bindings`, the SDK endpoint; no credentials needed |
| `OPNGW_BINDINGS` | `{"<name>": {"kind", …}}`; PostgreSQL entries with `host`, `port`, `database`, `user` |
| `OPNGW_BINDING_<NAME>_PASSWORD` | Password of each PostgreSQL resource (name in upper case, `-` as `_`) |

Prefer the [SDK](sdk.md) (`env.<name>`) over hand-written calls. Native drivers (S3 SDKs,
PostgreSQL drivers, HTTP clients for the SQLite query API) work through the same names.

Bindings belong to the environment, not to one component: every component gets all of them,
Durable Object namespaces included (workflow components excepted). The application view of the API shows this
for each resource as `reach` (`environment`, or `variables` for resources such as an external
database that only the components referring to them use) with the components in
`reachable_by`; a Durable Object namespace is `environment`, reachable by every component but
workflows, whatever kind hosts its class; each component lists what it can reach in `reaches`. `used_by` and a
component's `bindings` stay the references through variables and secrets.
