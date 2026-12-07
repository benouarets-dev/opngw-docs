---
title: Deploy a Workers project
description: Deploy a Cloudflare Workers project with its wrangler.jsonc, wrangler.json or wrangler.toml as it is, what opngw translates on every deployment, and what it refuses.
updated: 2026-12-07
audience: developers
tags: [applications, workers, wrangler, frameworks, isolates, deployments]
---

A repository that deploys to Cloudflare Workers with `wrangler deploy` deploys to opngw as it is:
no `opngw.yaml` to write, no Dockerfile, no step to run. opngw reads the Wrangler configuration
(`wrangler.jsonc`, `wrangler.json` or `wrangler.toml`) on every deployment and translates it into
an application with one isolate component `worker`, its resources and its routes
([ADR-0122](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0122-workers-projects-without-manual-steps.md)).
What opngw cannot run fails before anything is built, with a message that names the key and the
reason.

> [!NOTE]
> `opngw.yaml` always wins. When a directory has one, the Wrangler file is not read: that is the
> way out when you want to change what the translation produces (see
> [Keep the translation as opngw.yaml](#keep-the-translation-as-opngwyaml)).

## Connect the repository

1. [Connect GitHub](../github.md#connect-github) once.
2. Open **Applications → New** and pick the repository and branch. In a monorepo, set the
   directory of the Worker (the one with its Wrangler file); every Wrangler file is an application
   of its own, as every Worker is on Cloudflare.
3. When the directory has a Wrangler file and no `opngw.yaml`, the console shows **Workers project
   recognized**: the Wrangler file it read, the detected framework and its Cloudflare adapter, the
   generated `opngw.yaml` and every diagnostic with its level and a link to its explanation.
4. Warnings and notes leave **Create** enabled. Errors disable it and say what to change in the
   Wrangler file; push the fix and try again.

An application already connected to a repository shows the same read-only panel in its
**Settings** under **Wrangler configuration**, and its **Deploy** page shows the errors before
you deploy.

## What happens on every deployment

1. **Find the configuration.** The control plane reads `opngw.yaml` of the connected directory;
   without one it reads the Wrangler file, in Wrangler's order `wrangler.json`, `wrangler.jsonc`,
   `wrangler.toml`, together with `package.json` (framework detection) and `.dev.vars.example`
   (secret names only, never values).
2. **Translate.** The Wrangler file is translated again on every deployment, so it stays the
   source: change a binding in `wrangler.jsonc`, push, and the next deployment has it. The stored
   manifest starts with a comment naming the file it came from.
3. **Build.** The `worker` component uses the build preset `wrangler`: it installs with the lock
   file's package manager, runs the framework's build (or the `build` script, unless that script
   runs `wrangler deploy` itself), then runs `wrangler deploy --dry-run` with the project's own
   Wrangler. Every bundling key (`main`, `rules`, `alias`, `define`, `nodejs_compat` polyfills, a
   framework's generated configuration) means exactly what it means on Cloudflare. opngw then packs
   the bundle, the static assets and the D1 migrations into the image.
4. **Run.** The runner starts the bundle in workerd with the bindings under Cloudflare's names,
   serves the static assets, applies D1 migrations before the first request and runs `Workflow`
   classes.

A configuration with errors is refused: the deployment answers `422 wrangler_unsupported` with
every error diagnostic, one per line, `<key path>: <message> (<docs link>)`. Nothing is built and
the previous version keeps serving.

## Binding names stay Cloudflare's

The code reads its bindings under the names in the Wrangler file. The translation gives every
resource a `binding:` with that name, while the resource itself keeps a lower-case name for the
console and for containers:

```json title="wrangler.json"
{
  "name": "shop",
  "main": "src/index.ts",
  "compatibility_date": "2026-11-01",
  "compatibility_flags": ["nodejs_compat"],
  "d1_databases": [{ "binding": "DB", "database_name": "shop", "migrations_dir": "migrations" }],
  "kv_namespaces": [{ "binding": "CACHE", "id": "0f2a…" }],
  "r2_buckets": [{ "binding": "MEDIA", "bucket_name": "shop-media" }],
  "vars": { "API_URL": "https://api.example.com", "FEATURES": { "beta": true } }
}
```

```ts example
export interface Env {
  DB: D1Database
  CACHE: KVNamespace
  MEDIA: R2Bucket
  API_URL: string
  FEATURES: { beta: boolean }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cached = await env.CACHE.get("products", "json")
    if (cached) return Response.json(cached)
    const { results } = await env.DB.prepare("select id, name from products").all()
    await env.CACHE.put("products", JSON.stringify(results), { expirationTtl: 300 })
    return Response.json(results)
  },
} satisfies ExportedHandler<Env>
```

```js example
export default {
  async fetch(request, env) {
    const cached = await env.CACHE.get("products", "json")
    if (cached) return Response.json(cached)
    const { results } = await env.DB.prepare("select id, name from products").all()
    await env.CACHE.put("products", JSON.stringify(results), { expirationTtl: 300 })
    return Response.json(results)
  },
}
```

The translation of this file declares, among others:

```yaml title="opngw.yaml (generated, shortened)"
# Generated from wrangler.json by opngw (ADR-0122) on every deployment; wrangler.json is the source.
# Add an opngw.yaml to the repository to take over.
version: 1
name: shop
components:
  worker:
    kind: isolate
    preset: wrangler
    build:
      context: .
      args: { WRANGLER_CONFIG: wrangler.json, WRANGLER_MAIN: src/index.ts, … }
    isolate:
      main: index.js
      compatibility_date: "2026-11-01"
      compatibility_flags: [nodejs_compat]
    env:
      API_URL: https://api.example.com
      FEATURES: '{"beta":true}'
      OPNGW_JSON_VARS: FEATURES
    triggers:
      email: true
resources:
  shop: { kind: sqlite, binding: DB }
  cache: { kind: kv, binding: CACHE }
  shop-media: { kind: bucket, binding: MEDIA }
```

Each environment gets its own database, namespace and bucket; the ids in the Wrangler file
(`database_id`, `id`, `preview_id`) are not used. Non-string `vars` reach the code as the value
(`env.FEATURES.beta`), as on Cloudflare.

## Deploy from the CLI

In a directory with a Wrangler file and no `opngw.yaml`, the [CLI](../cli.md) translates through
the same dry run and writes nothing to disk:

```sh
opngw link --yes         # creates the application named in wrangler.jsonc, or links it
opngw deploy --prod --wait
```

Both commands print the diagnostics grouped by level, each with its key path, code and docs link.
Any error stops them with exit code 1 before anything is stored or deployed:

```text
./wrangler.jsonc (Astro, adapter @astrojs/cloudflare) cannot run on opngw: 1 error, 1 warning.
Errors (1):
  ai: Workers AI is not available on opngw [unsupported_binding]
    https://developers.opngw.com/reference/wrangler#unsupported_binding
Warnings (1):
  limits.cpu_ms: workerd has no per-request CPU limit [not_enforced]
    https://developers.opngw.com/reference/wrangler#not_enforced
error: ./wrangler.jsonc cannot run on opngw (1 error, 1 warning); nothing was deployed
```

Without errors, `opngw deploy` stores the translation as the application's manifest when it
changed and starts the deployment. An application built from a connected repository translates
the Wrangler file of its branch, so push your change; a deployment that the control plane refuses
there (`422 wrangler_unsupported`) is printed the same way. [Environments](environments.md) of
the Wrangler file (`[env.staging]`) are deployed with `opngw deploy --env staging`.

Secrets named in `secrets.required` are asked for per environment; names in `.dev.vars.example`
are listed as a note. Set them before the first deployment:

```sh
opngw env ls -e production
printf %s "$STRIPE_KEY" | opngw env add STRIPE_KEY -e production
```

## Preview the translation

`opngw translate` shows, field by field, what each Wrangler key becomes in `opngw.yaml`, then the
`opngw.yaml` a deployment would use and every diagnostic, without storing or deploying anything:

```sh
opngw translate                          # mapping, manifest, then the diagnostics by level
opngw translate --host shop.example.com  # the host for a Worker without routes
opngw translate --json                   # the API's answer, with the build's Dockerfile
```

```text
Mapping (wrangler -> opngw.yaml):
  $schema               not imported [no_effect]
  ai                    not imported [unsupported_binding]
  compatibility_date    -> components.worker.isolate.compatibility_date
  d1_databases[0]       -> resources.shop-db  (binding DB)
  env.staging           -> environments.staging  (deploys the branch staging)
  env.staging.routes    not imported [env_key_ignored]
  main                  -> components.worker.build.args.WRANGLER_MAIN  (bundled by Wrangler in the build)
  name                  -> name
  routes[0]             -> components.worker.routes[0]  (no DNS change: point the host at opngw yourself)
  secrets.required[0]   -> secrets.STRIPE_KEY  (the name only; set the value with opngw app secret set)
  services[0]           -> resources.auth  (service binding AUTH to the application auth)
  triggers.crons[0]     -> components.worker.triggers.cron[0]
  vars.API_URL          -> components.worker.env.API_URL
```

Every key of the file has a line: either the `opngw.yaml` path it became, or `not imported` with
the code that says why. Nothing is dropped silently, no secret value is imported (only the names
from `secrets.required` and `.dev.vars.example`; `.dev.vars` is never read), and nothing touches
DNS: a route's host becomes a route, and you point the name at opngw yourself.

`--host` stands in for `workers.dev`: a configuration without `routes` gets it as its only route
(without it there is a `no_route` warning). The exit code is 1 when there are errors.

The dry run is an API call (scope `config:read`) the console and the CLI share. It takes either
the files or a repository:

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"repository": "acme/shop", "branch": "main", "path": "apps/web", "host": "shop.example.com"}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/applications/translate"
```

```json
{
  "source": "wrangler.jsonc",
  "framework": { "id": "astro", "name": "Astro", "adapter": "@astrojs/cloudflare" },
  "ok": true,
  "manifest": "# Generated from wrangler.jsonc …\nname: web\n…",
  "dockerfiles": { "worker": "FROM node:22-alpine AS build\n…" },
  "diagnostics": [
    {
      "level": "warning",
      "path": "limits.cpu_ms",
      "code": "not_enforced",
      "message": "…",
      "docs": "https://developers.opngw.com/reference/wrangler#not_enforced"
    }
  ]
}
```

- `files` holds paths relative to the project directory: the Wrangler file, `package.json` and
  `.dev.vars.example` (at most 16 files, 1 MiB together). `repository`, `branch`, `path`,
  `installation_id` and `token` read them from GitHub instead; the token is not stored.
- The answer is `200` also when the translation has errors: `ok` is then `false`, and `manifest`
  and `dockerfiles` are `null`. `source` is `null` when there is no Wrangler file (one error
  `no_wrangler_config`); `framework` is `null` for a plain Worker. A malformed request is `400`, an
  unreachable repository `502 repository_unreachable`.
- `path` is the key in Wrangler's notation (`d1_databases[0].binding`, `env.staging.vars.API_URL`),
  empty for the whole file.
- `mapping` is the field-by-field preview, ordered by key path: `wrangler` (the key path),
  `opngw` (the `opngw.yaml` path, `null` when not imported), `code` (the diagnostic on that path),
  `note`, and for service bindings and tail consumers `application` (the application they reach).

### Monorepos: several Wrangler files

A repository with several Workers (`apps/web/wrangler.jsonc`, `apps/api/wrangler.toml`, …) is
several applications, one per directory, each connected with its `path`, as it is several
Workers on Cloudflare. `opngw translate --all` finds them all from the current directory and
translates each:

```sh
opngw translate --all                    # one section per directory
opngw translate --all --json             # [{path, name, translation}, …]
opngw translate --all --write            # each directory's opngw.yaml
```

```text
== ./apps/api (application api) ==
Mapping (wrangler -> opngw.yaml):
  …
./wrangler.toml runs on opngw.

== ./apps/web (application web) ==
Mapping (wrangler -> opngw.yaml):
  services[0]  -> resources.api  (service binding API to the application api); in this repository at ./apps/api
  services[1]  -> resources.pay  (service binding PAY to the application payments); not in this repository: payments must exist in the tenant
  …
```

- Files `.gitignore` excludes are skipped (git lists the files), and so are `node_modules`,
  `.wrangler`, `dist`, `build`, `.open-next`, `.svelte-kit`, `.next`, `.output` and `.vercel`.
  Paths are relative to the repository's root, also when you run it in a subdirectory.
- A service binding names the Worker it calls; when a sibling directory is that Worker, the line
  says where. Deploy the called application first.
- Two directories whose Workers have the same `name` are an error that names both paths; give
  each Worker its own name.
- `--write` writes nothing unless every directory translates; an existing `opngw.yaml` in any of
  them needs `--force`.

### Keep the translation as opngw.yaml

`opngw translate --write` writes the result to `./opngw.yaml` (`--force` replaces an existing
one). From then on that file wins: deployments use it as it is and no longer read the Wrangler
file, so edit it like any [manifest](manifest.md). Delete it to go back to the translation.

## Compatibility

### Bindings and features

| Wrangler | On opngw | Notes |
| --- | --- | --- |
| `d1_databases` | [SQLite database](../databases.md) per environment, `env.<binding>` with the D1 API | `migrations_dir` is applied automatically before the first request of every new version, in name order, tracked in `d1_migrations` (or `migrations_table`); no `wrangler d1 migrations apply` |
| `r2_buckets` | [Bucket](../storage.md), the R2 API with ranges, conditionals, metadata and multipart uploads | `jurisdiction` is ignored (warning [`not_enforced`](../../reference/wrangler.md#not_enforced)) |
| `kv_namespaces` | [KV namespace](../kv.md) with `get`, `getWithMetadata`, `put`, `delete`, `list` | Strongly consistent |
| `queues.producers`, `queues.consumers` | [Queue](../queues.md) with `send` and `sendBatch`; consumers become queue triggers | Batch size, wait, retries, dead letter queue, retry delay and concurrency carry over; `type: http_pull` is a pull consumer |
| `durable_objects` + `migrations` | [Durable Objects](../durable-objects.md) hosted by the worker: SQLite storage, alarms, WebSocket hibernation | `renamed_classes` keep a class's objects; `transferred_classes` from another Worker take over its objects ([moved classes](../../reference/wrangler.md#durable-object-classes-moved-between-applications)); `script_name` of another Worker is refused ([`cross_script_object`](../../reference/wrangler.md#cross_script_object)) |
| `workflows` | [Workflow](workflows.md) component running the exported `WorkflowEntrypoint` class: `step.do`, `step.sleep`, `step.sleepUntil`, `step.waitForEvent`, `NonRetryableError` | Same bundle as the worker |
| `services` | Service binding to the application of that name: `fetch` and RPC methods of its `WorkerEntrypoint` | `entrypoint` names a `WorkerEntrypoint` class the target exports (requests and RPC reach it); `environment` picks the target's environment |
| `hyperdrive` | A PostgreSQL instance of the environment through workerd's `hyperdrive` binding | |
| `triggers.crons` | [Cron triggers](workflows.md#cron-triggers), `scheduled()` as on Workers | At most 8 ([`too_many`](../../reference/wrangler.md#too_many)) |
| `assets` | Served by the runner before the Worker: `html_handling`, `not_found_handling` (`404-page`, `single-page-application`), `run_worker_first`, `_headers`, `_redirects`, ETags | At most 20 000 files and 25 MiB per file; Workers Sites (`site`) are refused ([`workers_sites`](../../reference/wrangler.md#workers_sites)) |
| `vars` | Variables of the component; numbers, booleans, objects and arrays arrive as values | `[env.<name>].vars` override per environment |
| `secrets.required` | [Secrets](secrets-and-settings.md) asked for per environment | Names in `.dev.vars.example` are a note ([`secret_names`](../../reference/wrangler.md#secret_names)), never values |
| `routes`, `route` | Routes with host and prefix; `*.example.com/*` is a wildcard host | Any other `*` is refused ([`route_pattern`](../../reference/wrangler.md#route_pattern)); without routes the console's or `--host`'s host is used |
| `compatibility_date`, `compatibility_flags` | Passed to workerd unchanged | A missing date is an error ([`missing_compatibility_date`](../../reference/wrangler.md#missing_compatibility_date)); a date newer than opngw's workerd runs at workerd's date ([`compatibility_date_clamped`](../../reference/wrangler.md#compatibility_date_clamped)); unknown and experimental flags are errors |
| `[env.<name>]` | An [environment](environments.md) of the application | Deployed with `opngw deploy --env <name>` or the API; bindings are the union by name |
| `email()` handler | The worker is called for mail that an [email routing](../email.md#handle-mail-in-your-application) rule with the action `worker` sends to its application | Every Worker with `main` declares `triggers.email` |
| `send_email` | Refused until the email binding exists ([`unsupported_binding`](../../reference/wrangler.md#unsupported_binding)) | Send through the [email API](../email.md) instead |
| `limits.cpu_ms` | Not enforced ([`not_enforced`](../../reference/wrangler.md#not_enforced)) | A stalled isolate host is replaced by the watchdog |
| `observability`, `logpush`, `placement`, `usage_model`, `account_id`, `workers_dev` with routes, … | No effect ([`no_effect`](../../reference/wrangler.md#no_effect)) | Logs are in `opngw logs` |
| `dispatch_namespaces` | [Workers for Platforms](../../reference/wrangler.md#dispatch-namespaces): user Workers uploaded through the dispatch API, run with `env.<binding>.get(name)`, outbound Workers and `limits.subRequests` | User Workers get variables only; `limits.cpuMs` is not enforced; at most 10 MiB per user Worker |
| `pipelines` | [Pipelines](../../reference/wrangler.md#pipelines): `send(records)` into a hidden queue whose batches become gzip NDJSON files in a hidden bucket | JSON files only, at least once; Parquet, transformations and the HTTP ingest endpoint: [Pipelines](../pipelines.md) |
| `containers` | [Containers](../../reference/wrangler.md#containers): a container per Durable Object from a registry image, `@cloudflare/containers` unchanged | No images built from a Dockerfile yet; no outbound interception; at most 20 instances per class |
| `ai`, `vpc_services`, `unsafe` | Refused ([`unsupported_binding`](../../reference/wrangler.md#unsupported_binding)) | The message names what opngw has instead, if anything |
| `node_compat: true` | Refused ([`node_compat_legacy`](../../reference/wrangler.md#node_compat_legacy)) | Use the `nodejs_compat` flag |
| `wasm_modules`, `text_blobs`, `data_blobs`, service-worker syntax | Refused ([`service_worker_format`](../../reference/wrangler.md#service_worker_format)) | Use ES modules with `export default` |

### Frameworks

A framework deploys to Workers through its Cloudflare adapter, which produces the Wrangler
configuration. opngw runs the adapter's build and lets Wrangler pack its output, so no framework
needs code of opngw's. The framework is detected from `package.json`; the first match wins.

| Framework | Detected by | Build |
| --- | --- | --- |
| vinext | `vinext` | `vinext build` (the `build` script) |
| Next.js via OpenNext | `@opennextjs/cloudflare` | `opennextjs-cloudflare build` |
| Astro | `astro` + `@astrojs/cloudflare` | `build` script |
| SvelteKit | `@sveltejs/kit` + `@sveltejs/adapter-cloudflare` | `build` script |
| Nuxt | `nuxt` | `build` script with `NITRO_PRESET=cloudflare_module` unless set |
| Analog | `@analogjs/platform` | as Nuxt |
| SolidStart | `@solidjs/start` | as Nuxt |
| React Router, Remix | `react-router` or `@remix-run/*` + `@cloudflare/vite-plugin` | `build` script |
| TanStack Start | `@tanstack/react-start` or `@tanstack/solid-start` | `build` script |
| RedwoodSDK | `rwsdk` | `build` script |
| Qwik | `@builder.io/qwik-city` or `@qwik.dev/router` | `build` script |
| Angular | `@angular/ssr` | `build` script |
| Waku | `waku` | `build` script |
| Vike | `vike` | `build` script |
| Hono | `hono` | none: Wrangler bundles `main` |
| Vite SPA (React, Vue, Svelte, Solid, Preact) | `vite` | `build` script |
| Docusaurus, Gatsby | `@docusaurus/core`, `gatsby` | `build` script |
| Any other | | `build` script if there is one |

A framework project without a Wrangler file is built as a container with the presets of
[Components](components.md) instead.

### Angular: allow your hosts

Angular's Cloudflare template (from `npm create cloudflare`) constructs the server with
`AngularAppEngine({ allowedHosts: ['localhost'] })`. `@angular/ssr` then answers **400** to every
request whose host is not `localhost`: on Cloudflare's `workers.dev` exactly as on opngw, so this
is not an opngw limitation. Before deploying, list the hosts the app is served on in `angular.json`
under `security.allowedHosts` (or pass them to `AngularAppEngine`), for example:

```json
{
  "projects": {
    "app": {
      "architect": {
        "build": {
          "options": {
            "security": { "allowedHosts": ["shop.example.com", "*.app.example.com"] }
          }
        }
      }
    }
  }
}
```

Include the environment hostnames opngw assigns (see [Environments](environments.md)) if you open
preview deployments.

## Diagnostics

Every diagnostic has a level, the key path, a code and a link to the code's entry in the
[reference](../../reference/index.md):

- **Errors** refuse the translation: the console disables **Create**, `opngw deploy` and
  `opngw link` stop, and a deployment answers `422 wrangler_unsupported`. Besides the codes in the
  table above: [`no_wrangler_config`](../../reference/wrangler.md#no_wrangler_config) (neither `opngw.yaml` nor a
  Wrangler file), [`invalid_config`](../../reference/wrangler.md#invalid_config) (the file does not parse, with line
  and column), [`unknown_compatibility_flag`](../../reference/wrangler.md#unknown_compatibility_flag),
  [`experimental_compatibility_flag`](../../reference/wrangler.md#experimental_compatibility_flag) and
  [`binding_conflict`](../../reference/wrangler.md#binding_conflict) (one binding name for two kinds, or used twice).
- **Warnings** are shown and do not stop anything: [`not_enforced`](../../reference/wrangler.md#not_enforced),
  [`no_route`](../../reference/wrangler.md#no_route), [`compatibility_date_clamped`](../../reference/wrangler.md#compatibility_date_clamped)
  and [`unknown_key`](../../reference/wrangler.md#unknown_key) (a key Wrangler does not know either, usually a
  typo).
- **Notes** (`info`) explain what was left out: [`no_effect`](../../reference/wrangler.md#no_effect) and
  [`secret_names`](../../reference/wrangler.md#secret_names).
