---
title: Components
description: Component kinds, builds and presets, ports, replicas, health checks, volumes, isolates and routes in opngw.yaml.
updated: 2026-12-06
audience: developers
tags: [applications, components, routes, isolates, presets]
---

A component is one deployable part of an application: an API, a web application, a background
worker, a workflow or a V8 isolate. Each component except an isolate runs as one container per
replica on a runner node.

## Kinds

| Kind | Runs | Routes |
| --- | --- | --- |
| `api` | A container that serves an API | Yes; may name an [OpenAPI document](#openapi-and-request-validation) |
| `application` | A container that serves a web application | Yes |
| `worker` | A container that runs continuously: a queue consumer, or an internal TCP service | No |
| `workflow` | Durable steps, called by the engine only while it has work ([Cron and workflows](workflows.md)) | No |
| `isolate` | A Workers-style JavaScript or WebAssembly module in workerd | Yes |

## Fields

| Field | `api` / `application` | `workflow` | Notes |
| --- | --- | --- | --- |
| `kind` | required | required | `worker`, `isolate`: see below |
| `preset` | optional | optional | must match the kind; see [Presets](#presets) |
| `build` | `context` (default `.`), `dockerfile`, `command`, `args` | same | `dockerfile` or a preset is needed |
| `image` | instead of `build` | instead of `build` | no preset with an image |
| `start` | optional | optional | replaces the start command of the image or preset |
| `release` | `command`, `timeout` | – | runs once per rollout before new instances start (migrations); default 10m, at most 1h |
| `port` | required unless the preset has one | required to deploy (or `isolate`) | 1–65535; the engine calls a workflow on it |
| `protocol` | `http`, `http2`, `grpc`, `tcp` | – | for calls by internal name; `tcp` is never routed and has no HTTP check |
| `replicas` | 1–100, default 1 | – | |
| `resources` | `cpu`, `memory` | same | `"500m"`, `"0.5"`; `"512Mi"`, `"2Gi"` |
| `health` | `path`, `interval`, `timeout` | – | defaults 10s / 2s |
| `volumes` | `name`, `path`, `size` | same | absolute paths, each once |
| `env`, `secrets` | variables | same | `OPNGW_` is reserved |
| `depends_on` | component names | same | no cycles |
| `routes` | `host`, `prefix`, `access`, `rate_limits`, `timeout`, `retries`, `cors`, `max_body`, `websocket` | – | see [Routes](#routes) |
| `openapi` | `kind: api` only | – | see [OpenAPI](#openapi-and-request-validation) |
| `scale_to_zero` | `true` / `false` | – | see [Scale to zero](environments.md#scale-to-zero) |
| `workflow` | – | `api`, `retries`, `timeout` (`schedules`, `entry`, `events` from before still parse) | a trigger: `triggers.cron` or `api: true` |
| `triggers` | `cron`: up to 8 expressions | same | see [Cron and workflows](workflows.md) |
| `mtls` | `optional` or `required`: serve TLS with the component's identity | – | see [Mutual TLS](#mutual-tls-between-components) |
| `acme` | `true`: a key for the internal ACME server | – | see [Certificates](#certificates-from-the-internal-acme-server) |
| `callers` | who may call it: `<application>` or `<application>/<component>` | – | service bindings check the application (default: every application of the tenant, see [Bindings](../bindings.md#services)); caller tokens check the component (default: only its siblings, see [Identities](#identities-and-caller-tokens)) |
| `isolate` | – | optional | `kind: isolate` (or a workflow run in workerd): `main`, `compatibility_date`, `compatibility_flags` |

Without `resources` a container gets 1 GiB of memory and one CPU core.

## What a container gets

- Images are pinned by digest and run without privileges.
- Each application environment has its own private network; components reach each other by
  name (`http://api`).
- Internal DNS (opngw ADR-0118) also names them with their application and environment:
  `api.<application>.internal` in the same environment, `api.<environment>.<application>.internal`
  in another environment of yours on the same runner (`db.production.shop.internal`). Binding
  names resolve the same way. Other tenants' names do not exist for you, and `smtp.opngw` names
  opngw's [SMTP submission](../email.md). Names change with deployments: their TTL is 5 seconds.
  Containers created before the installation enabled internal DNS get it with the next deployment.
  Public names resolve through the same resolver, by default through Cloudflare (the operator may
  choose other resolvers); workers, jobs and builds use it as well.
- `OPNGW_COMPONENTS` describes the other components the container reaches by name, with their
  port and protocol (opngw ADR-0162), so code does not repeat them:

  ```json
  {"version": 1, "components": {
    "api":   {"host": "api",   "port": 8080, "protocol": "http", "url": "http://api:8080"},
    "rpc":   {"host": "rpc",   "port": 9000, "protocol": "grpc", "url": "http://rpc:9000"},
    "cache": {"host": "cache", "port": 6379, "protocol": "tcp"}
  }}
  ```

  Listed are components with a `port` that run as containers; workflows, isolates, workers that
  are only built (`replicas: 0`) and databases (reached through their [bindings](../bindings.md))
  are not. Every SDK reads it: `component("api").url`, or `.address` (`host:port`) as a gRPC
  target ([SDK](../sdk.md#components)). The names exist only inside the environment's network:
  browser code calls a public route or a same-origin proxy instead. Runners pass the variable from
  opngw-agent 0.1.6.

- `start` replaces the image's `CMD`.
- `OPNGW_APPLICATION`, `OPNGW_ENVIRONMENT`, `OPNGW_COMPONENT` and `OPNGW_REPLICA` are set.
- Listen on the declared port on all interfaces of the container.
- Readiness checks pass on any 2xx or 3xx answer and must not depend on the `Host` header; they
  come from the runner's internal address.
- With the host firewall an environment reaches its own components, the internet and public
  addresses, but not other tenants, the host or private address ranges. Other applications are
  reached only through the gateway.

### Identities and caller tokens

Every component has its own identity, `spiffe://opngw/component/<application id>/<environment>/<component>`
(opngw ADR-0162):

- Containers find it in `/etc/opngw-identity` (`OPNGW_IDENTITY_DIR`): `tls.crt` (certificate
  and workload CA), `tls.key` (its private key) and `ca.pem` (the installation's root CA).
  Isolates get the same as the bindings `OPNGW_IDENTITY_CERT`, `OPNGW_IDENTITY_KEY` and
  `OPNGW_IDENTITY_CA`.
- The runner generates the key on its node; the control plane only signs it and never sees it.
  Certificates are valid for 7 days and are renewed with a new key two days before they expire;
  the SDKs pick up the new files by themselves. Isolate hosts restart with the new identity.
- A component proves who it is with a caller token: the SDK signs it with the component's key for
  one target (valid 5 minutes) and sends it as `Authorization: Opngw-Identity <token>` or in the
  gRPC metadata `opngw-identity`. The target verifies it with `verifyCaller`
  ([SDK](../sdk.md#caller-identity)).
- `OPNGW_CALLERS` tells `verifyCaller` who may call, from `callers`: `<application>` admits every
  component of that application, `<application>/<component>` one component, your own
  application's name your siblings. Without `callers` only the siblings are admitted. Callers are
  always matched in the receiver's environment: a preview never reaches production.
- **This is enforced by the receiving code, not by the network.** Components of one environment
  can still open connections to each other; only a component that checks `verifyCaller` refuses
  a caller. The certificates also serve for mutual TLS between components.

### Mutual TLS between components

`mtls: optional | required` on a component makes it serve TLS with its identity:

```yaml title="opngw.yaml"
components:
  pay:
    kind: api
    image: ghcr.io/acme/pay@sha256:…
    port: 8080
    mtls: required
```

- The component gets `OPNGW_MTLS`; its server opens the port with the SDK's server helper
  ([SDK](../sdk.md#mutual-tls)). With `optional` it asks for a client certificate, with
  `required` a handshake without one fails.
- A client certificate is accepted only from a component of the installation (through the
  workload CA) or from one of the gateways. `peerCaller` names the component (with
  `OPNGW_CALLERS` applied, as for caller tokens) or says that a gateway called.
- Siblings see `"tls": true` and an `https://` URL in `OPNGW_COMPONENTS`; the SDK's client
  helper presents the caller's certificate and checks the component's name.
- Public routes, readiness checks and service bindings keep working: the gateways speak TLS to
  the component with their own client certificate and check the component's name, and the runner
  checks readiness over TLS with the component's identity.
- `mtls` and `acme` need a container with a port; isolates, workflows and workers with
  `replicas: 0` are refused at validation.

### Certificates from the internal ACME server

Software that brings its own ACME client (Caddy, Traefik, certbot) asks with `acme: true`:

- Every environment, previews included, gets its own binding key. Only components with
  `acme: true` receive it: `OPNGW_ACME_DIRECTORY`, `OPNGW_ACME_EAB_KID` and the secret
  `OPNGW_ACME_EAB_HMAC`. The key is never shown, not in the console, the API or the logs.
- Orders may name only `<component>.<environment>.<application>.internal` of that environment's
  components, so a preview can never get a certificate for a production name. Certificates come
  from the workload CA and are valid for 30 days.
- `POST …/environments/{environment}/acme-key/rotate` makes a new key (`"restart": true` deploys
  the environment at once, otherwise the next deployment passes it); the previous key keeps
  working for 24 hours. `DELETE …/environments/{environment}/acme-key` ends the key at once. Both
  are in the audit log; certificates already issued are revoked under certificates.

## Workers

A `worker` runs continuously without a public route: a queue consumer without a port, or, with
`port` and `protocol: tcp`, a service only other components reach, such as a database with a
volume. It takes replicas, resources, variables, secrets, volumes, `start` and `release`, and
the API presets (`go`, `fastapi`, `hono`, `express`) but no default port. An HTTP readiness
check needs an HTTP port.

```yaml title="opngw.yaml"
components:
  db:
    kind: worker
    image: postgres:18-alpine
    port: 5432
    protocol: tcp
    volumes:
      - { name: data, path: /var/lib/postgresql, size: 20Gi }
    secrets:
      POSTGRES_PASSWORD: shop-db-password
  queue:
    kind: worker
    build: { context: services/api, dockerfile: Dockerfile }
    start: shop worker        # same image as the API, other command
    depends_on: [db]
```

> [!TIP]
> For PostgreSQL prefer a managed `kind: postgres` resource with backups and point-in-time
> restore over a worker; see [Bindings](../bindings.md#postgresql).

## Isolates

An `isolate` runs JavaScript, compiled TypeScript or WebAssembly as a V8 isolate in workerd on
the runner instead of a container
([ADR-0086](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0086-isolate-runtime.md)). Many isolates share one process per tenant, an idle one
costs about 2 MiB, and it starts in milliseconds. It serves HTTP routes like an `api`, with a
Workers-style module:

```yaml title="opngw.yaml"
components:
  edge:
    kind: isolate
    build: { context: apps/edge, dockerfile: Dockerfile }   # the image's /worker holds the bundle
    isolate:
      main: index.js                   # module in /worker, default index.js
      compatibility_date: 2026-11-01   # required: a past date, as in wrangler
      compatibility_flags: [nodejs_compat]
    resources: { memory: 128Mi }       # 128Mi–512Mi, default 128Mi
    env: { GREETING: hello }
    routes:
      - { host: edge.example.com, access: { public: true } }
```

```js title="apps/edge/src/index.js"
// bundled to /worker/index.js
export default {
  async fetch(request, env) {
    const { results } = await env.cache.prepare("SELECT 1 AS one").all()  // a SQLite binding
    return Response.json({ greeting: env.GREETING, results })
  },
}
```

- The image is only a carrier: the runner copies `/worker` out of it and never runs it. A
  Dockerfile that bundles with esbuild and copies the output into a `scratch` stage is enough:
  `FROM scratch` / `COPY --from=build /src/dist/ /worker/`. Modules by extension: `.js`/`.mjs`
  ES modules, `.cjs` CommonJS, `.wasm`, `.json`, `.txt`/`.html` text, anything else data.
- `env` holds the variables, secrets and bindings: SQLite (`prepare`/`bind`/`all`, like D1)
  and buckets (`get`/`put`/`list`, like R2). PostgreSQL bindings are not available in isolates
  yet.
- Not allowed: `port`, `protocol`, `start`, `release`, `health`, `volumes`, `preset`,
  `workflow` and `replicas` other than 1.
- There is no per-request CPU limit. A request that runs away for 10 s blocks the tenant's other
  isolates on that runner until the runner replaces the process.
- Isolates sleep with their environment like routed APIs
  ([Scale to zero](environments.md#scale-to-zero)), but stay loaded in the runner's isolate host
  meanwhile, without traffic: waking one starts nothing and takes milliseconds plus the gateway's
  round trip. Once all of a tenant's isolates on a runner have slept for the runner's host idle
  time (30 minutes by default) the host stops, and the next wake takes about a second.
- An environment with isolates needs a runner from agent 0.1.5 on, started with
  `--workerd-image` (and `--bindings-volume` for bindings); otherwise the deployment is refused
  with `409 no_isolate_runner` or the isolates report why they can't run.
- `opngw logs` shows an isolate's `console.log` lines and uncaught exceptions.

## Presets

Presets generate the Dockerfile for common stacks. With a Dockerfile or an image any stack works.

| Preset | Kind | Default port | Build | Start |
| --- | --- | --- | --- | --- |
| `nextjs` | application | 3000 | install, `build` script | `npm start` |
| `astro` | application | 4321 | install, `build` script | `node ./dist/server/entry.mjs` (Node adapter) |
| `vinext` | application | 3000 | install, `build` script | `npm start` |
| `angular` | application | 4000 | install, `build` script | the SSR `dist/*/server/server.mjs` |
| `static` | application | 8080 | `build` script if any | BusyBox `httpd` serving `dist`, `build`, `out` or `public` |
| `go` | api | 8080 | `go build` (static binary, distroless) | the binary |
| `fastapi` | api | 8000 | `requirements.txt` or `pyproject.toml` | `uvicorn main:app` |
| `hono` | api | 3000 | install, `build` script | `npm start` |
| `express` | api | 3000 | install, `build` script | `npm start` |
| `python`, `typescript` | workflow | – | – | – |

- Node presets install with the package manager of the lock file (pnpm, yarn or npm) on
  `node:22-alpine` and set `PORT`, `HOST` and `NODE_ENV=production`.
- `build.command` replaces the build step and `start` the start command; `build.dockerfile` or
  `image` replace the preset entirely.
- Builds with a generated Dockerfile need a runner from agent 0.1.6 on; on an older runner the
  deployment is refused and names the component
  ([ADR-0101](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0101-framework-presets.md)).

### Detection

Importing a GitHub repository without `opngw.yaml` suggests a preset: the console reads
`package.json` (`vinext`, `next`, `astro`, `@angular/core`, `hono`, `express`, else `vite` →
`static`), `go.mod`, FastAPI in `requirements.txt` or `pyproject.toml`, and `index.html`, and
offers to create the application from a starter manifest with that preset. A checked-in
`opngw.yaml` always wins. API:
`POST /api/v1/tenants/{tenant}/applications/detect` with `{ "repository", "branch", "path",
"installation_id" }` (or `"token"`, never stored) → `{ manifest, preset, kind, port, starter }`.

## Routes

Routes of a component use the normal route model of the gateway. They are default-deny like
hand-made routes: choose `access: { public: true }` or `api_key`, `oauth`, `mtls` or
`zero_trust`. WAF, rate limits and the identity header apply as usual.

- A route host is fully qualified or one wildcard level under a domain (`*.example.com`, for
  example for customer portals).
- opngw requests the certificates of live applications itself: HTTP-01 for a host, DNS-01 through
  the tenant's DNS provider for a wildcard. The proven domains of the tenant's user directories
  (sign-in pages, issuer of `kind: oidc`) get theirs the same way.
- `oauth` and `zero_trust` name the tenant's user directory by name (or id). A route whose
  directory the tenant does not have stays offline (the control log names it); other applications
  and tenants are not affected.
- A route whose host and prefix the tenant configuration already routes is left out.

Access rules, rate limits and protection are described in [Publish an API](../apis/publish.md).

### Route options

Routes take the options the gateway offers per route
([ADR-0082](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0082-applications-expose-services.md)); without them the gateway's defaults apply:

```yaml title="opngw.yaml"
components:
  api:
    kind: api
    openapi: ./openapi.yaml          # or { path: spec/api.json, validation: monitor }
    routes:
      - host: shop.example.com
        prefix: /api
        access: { api_key: {} }
        timeout: 60s                 # 1s–300s, retries included; default: the gateway's limit
        retries: 2                   # 1–5 more attempts, requests without a body only
        max_body: 20Mi               # 1Ki–1Gi, never above the gateway's own limit
        websocket: true              # forward WebSocket upgrades
        cors:
          origins: ["https://shop.example.com"]
          credentials: true          # methods, headers, expose_headers, max_age_seconds as on routes
```

## OpenAPI and request validation

- `openapi` names a YAML or JSON OpenAPI 3 document relative to the component's build context
  (for a component with an `image`: relative to the directory of `opngw.yaml`).
- Every deployment reads it from the repository at the deployed branch; a missing or invalid
  document refuses the deployment, and so does an application without a connected repository.
- `validation`: `block` (default) answers requests the document does not allow with `400`,
  `monitor` only records them as security events, `off` keeps the document without checking.
- The document as an environment runs it:
  `GET /api/v1/tenants/{tenant}/applications/{id}/environments/{environment}/openapi/{component}`;
  an earlier version with `?version=<info.version>`.

### Versions and the developer portal

The version of an API is the `info.version` of its document. When a deployment goes live, each of
its documents is recorded as a version of its environment, with the newest deployment that carried
it; a document that changes without a new `info.version` counts as another revision of the same
version, so a changed contract under an old version number shows up.

- **Console:** the application's **APIs** tab lists every `api` component with a document: its
  title and description, the version and URLs per environment, its versions, the rendered
  reference (operations by tag with parameters, request body and responses) of an environment or
  of an earlier version, and the version history of an environment a page at a time.
- **API:**
  - `GET /api/v1/tenants/{tenant}/applications/{id}/apis` — the portal listing: per component
    `title`, `description`, `path`, `validation`, `environments` (`version`, `deployment`,
    `deployed_at`, `urls`, `operations`, `openapi_path`) and the 20 newest `versions`
    (`version`, `live_in`, `environments`, `last_deployed_at`, `revisions`).
  - `GET /api/v1/tenants/{tenant}/applications/{id}/apis/versions?environment=&component=&offset=&limit=`
    — every recorded version, newest deployment first, with `live`, `digest`, `revisions` and its
    `openapi_path`.
- Deployments that went live before versions were recorded are recorded the first time the
  listing reads their environment.
