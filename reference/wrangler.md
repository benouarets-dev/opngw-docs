---
title: Wrangler configuration
description: How opngw reads wrangler.jsonc, wrangler.json and wrangler.toml, key by key, and every diagnostic the translation can report.
updated: 2026-12-07
audience: [developers]
tags: [reference, workers, wrangler, isolates]
---

A repository directory with a Wrangler file and no `opngw.yaml` deploys as it is: opngw translates
the Wrangler configuration on every deployment into an application with one isolate component
`worker` (ADR-0122). This page lists what each key becomes and what each diagnostic code means.
The dry run is `POST /api/v1/tenants/{tenant}/applications/translate`.

## Which file

`opngw.yaml` wins. Without it opngw reads `wrangler.json`, `wrangler.jsonc`, then `wrangler.toml`
(Wrangler's order), plus `package.json` (framework detection) and the names in
`.dev.vars.example` (never values).

A directory with only `cloudflare.config.ts` (the `cf` CLI's configuration, used by new vinext
projects) is evaluated by its own build, as Wrangler and vinext evaluate it: the Cloudflare Vite
plugin writes the Wrangler configuration, the build prints it, and the deployment translates it
before it creates anything. Until the build ran, the dry run answers a provisional manifest
(`deferred: true`); give the build's output as `build_output` to get the final one. A project
without Vite needs a `wrangler.jsonc` (diagnostic [`cloudflare_config_ts`](#cloudflare_config_ts)).

## Keys

| Wrangler | opngw |
| --- | --- |
| `name` | application name (lower case, other characters become `-`) |
| `main`, `rules`, `no_bundle`, `find_additional_modules`, `base_dir`, `preserve_file_names`, `minify`, `keep_names`, `define`, `alias`, `tsconfig`, `jsx_*`, `build` | the build: Wrangler's own `deploy --dry-run` bundles, so they mean what they mean on Cloudflare |
| `compatibility_date`, `compatibility_flags` | `isolate.compatibility_date` / `compatibility_flags` |
| `vars` | `env` of the component; non-string values arrive as JSON values |
| `secrets.required` | secrets asked for per environment |
| `routes`, `route` | routes (`host/path*` → host and prefix; `*.example.com/*` → wildcard host) |
| no routes | the host given at import (the stand-in for `workers.dev`) |
| `triggers.crons` | `triggers.cron` |
| `d1_databases` | `kind: sqlite` resource; `migrations_dir` is applied before the first request |
| `kv_namespaces` | `kind: kv` resource |
| `r2_buckets` | `kind: bucket` resource |
| `queues.producers` / `queues.consumers` | `kind: queue` resource / `triggers.queues` |
| `durable_objects.bindings`, `migrations` | `kind: durable_object` resource (SQLite-backed); a class renamed by `renamed_classes` (or `transferred_classes` from the Worker itself) keeps its objects (`storage_class`); `transferred_classes` from another Worker (`from_script`) takes over that application's objects (`application`, [moved classes](#durable-object-classes-moved-between-applications)) |
| `workflows` | a `kind: workflow` component running the class, and a `kind: workflow` resource |
| `services` | `kind: service` resource: the application named `service`, component `worker`; `entrypoint` names the `WorkerEntrypoint` class requests and RPC calls reach |
| `version_metadata` | `{ id, tag, timestamp }`: the deployment's id and creation time, tag empty |
| `ratelimits` | `limit({ key })` → `{ success }`: `simple.limit` per `simple.period` (10 or 60 s) and key, counted per isolate as Cloudflare counts per location |
| `secrets_store_secrets` | the application secret named `secret_name`; `await env.X.get()` answers it |
| `analytics_engine_datasets` | a `kind: analytics_engine` resource named after the dataset with the binding's name: `writeDataPoint` with Cloudflare's limits into the tenant's dataset, queried with Cloudflare's SQL API ([Analytics Engine](../developers/analytics-engine.md)) |
| `mtls_certificates` | fetches present the certificate of the secrets `<BINDING>_MTLS_CERT` and `<BINDING>_MTLS_KEY` (PEM chain and key) |
| `send_email` (`name`, `destination_address`, `allowed_destination_addresses`, `allowed_sender_addresses`) | `kind: email` resource named after `name`, the address fields as they are (opngw's email binding) |
| `stream` (`binding`) | `kind: stream` resource named `stream` with the binding's name: the tenant's Stream videos through the binding ([Stream](../developers/stream.md#bindings)) |
| `media` (`binding`, `remote` ignored) | `kind: media` resource named `media` with the binding's name: Media Transformations run by opngw's transcoder ([Stream](../developers/stream.md#bindings)) |
| `images` (`binding`) | `kind: images` resource named `images` with the binding's name: Cloudflare's transformations through the binding and `/cdn-cgi/image/` on the application's hosts ([images](../developers/images.md)) |
| `hyperdrive` | `kind: postgres` resource (an instance of the environment), workerd's hyperdrive binding |
| `vectorize` (`binding`, `index_name`) | `kind: vectorize` resource named after `index_name`, metric `cosine`, dimensions fixed by the first write ([vector search](../developers/vectorize.md)); stored in the project's PostgreSQL resource, or in `vectorize` added for it (info `store_added`; with several, the first: warning `store_chosen`) |
| `browser` (`binding`) | `kind: browser` resource named after the binding: headless Chromium on the runners for `@cloudflare/puppeteer`, `@cloudflare/playwright` and quick actions ([Browser Run](../developers/browser.md)); `remote` is ignored |
| `worker_loaders` (`binding`) | workerd's Worker Loader binding: `env.LOADER.get(id, () => ({ compatibilityDate, mainModule, modules, env, globalOutbound }))` loads a Worker from code into the same isolate host ([Worker Loaders](#worker-loaders)) |
| `dispatch_namespaces` (`binding`, `namespace`, `outbound`) | Workers for Platforms: a hidden `kind: kv` resource `dispatch-<namespace>` holds the user Workers you upload through the [dispatch API](#dispatch-namespaces); `env.<binding>.get(name)` runs them; `outbound` becomes a hidden `kind: service` resource `dispatch-outbound-<service>` ([dispatch namespaces](#dispatch-namespaces)) |
| `containers` (`class_name`, `image`, `image_build_context`, `image_vars`, `instance_type`, `max_instances`) | the Durable Object class gets `ctx.container`: one container of `image` (a registry reference, or a Dockerfile opngw builds) per object, in the environment's network, with the instance type's memory and CPU (`OPNGW_CONTAINERS`; [containers](#containers)) |
| `pipelines` (`binding`, `pipeline`) | a hidden `kind: queue` resource `pipeline-<pipeline>` the Worker consumes itself and a hidden bucket `pipelines`: `env.<binding>.send(records)` ends up as gzip NDJSON files in the bucket ([pipelines](#pipelines)) |
| `tail_consumers` (`service`, `environment`) | a `kind: service` resource `tail-<service>` per consumer, kept out of `env`: after each invocation the runner sends the Worker's trace events (logs, exceptions, outcome, the event) to the consumer's `tail(events, env, ctx)` ([Tail Workers](#tail-workers)) |
| `opngw.memory` (opngw's own section, see [memory](#memory)) | `resources.memory` of the isolate and its workflow components |
| `assets` | served by the runner: `html_handling` (its redirects answer `308`, where Cloudflare answers `307`), `not_found_handling`, `run_worker_first`, `_headers`, `_redirects` |
| `[env.<name>]` | environment `<name>` deployed from the branch `<name>`; its `vars` override, its bindings join the top level's; its own `routes`, `triggers`, `name`, build and compatibility keys and queue consumers are not imported ([`env_key_ignored`](#env_key_ignored)) |

Binding names stay as written (`env.DB`): each resource carries `binding:`.

## Memory

An isolate runs with 128Mi unless the project asks for more. A Workers project has no
`opngw.yaml`, so it asks in a section of its own in the Wrangler file:

```jsonc
{
  "name": "site",
  "main": ".open-next/worker.js",
  "compatibility_date": "2026-11-01",
  "opngw": { "memory": "256Mi" },
}
```

In `wrangler.toml`:

```toml
[opngw]
memory = "256Mi"
```

The value is checked as `resources.memory` in a manifest: a size with a binary unit, 16Mi–512Mi
([`invalid_config`](#invalid_config) otherwise); below 128Mi it is raised to 128Mi at deployment.
It applies to the Worker and to its workflows. Other keys of the section are warned about
([`unknown_key`](#unknown_key)) and ignored, and in an `[env.<name>]` section it is
[`env_key_ignored`](#env_key_ignored): an environment cannot change the budget. Wrangler warns
`Unexpected fields found in top-level field: "opngw"` and ignores the section, so the same file
still deploys to Cloudflare. Cloudflare's own `limits` stays Cloudflare's.

At run time the bindings follow Cloudflare's APIs, including R2 multipart uploads, RPC to a
service binding's `WorkerEntrypoint` (values as JSON can carry them: no functions, `RpcTarget`
stubs or streams), and the Cache API (`caches.default`, `caches.open()`: one cache per
environment in the runner's memory, Cloudflare's rules for what is stored and for how long,
ranges and conditional matches; a cache may drop entries at any time). D1's `dump()` rejects with
`D1_DUMP_ERROR`, as on Cloudflare.

## Tail Workers

`tail_consumers: [{ service, environment? }]` (the top level's and every environment's, at most
8) names the Workers whose `tail()` handler receives this Worker's trace events. Each consumer is
the application named `service`, component `worker`, reached as a service binding (it must allow
the producer in `callers`, if it lists any). After every invocation of the producer (a request, a
cron fire, a queue batch, a received email, a service binding call) the runner's isolate
host sends the events as Cloudflare's `TraceItem` objects: `scriptName` (the producer's `name`),
`event` (`request` and `response` of a request, `{ cron, scheduledTime }`, `{ queue, batchSize }`,
`{ mailFrom, rcptTo, rawSize }`), `eventTimestamp`, `logs`, `exceptions`, `outcome`, `truncated`.

Like Cloudflare, `authorization`, `cookie`, `proxy-authorization`, `set-cookie` and `x-api-key`
read `REDACTED`. Limits: delivery is best effort (a consumer that is down or slow loses the
events, nothing is retried); a batch over 1 MiB of JSON keeps the outcome and drops the logs
(`truncated: true`); the events of a tail invocation are not passed on (no loops between tail
Workers); an RPC call through a service binding arrives as its request (`POST /.opngw/v1/rpc`),
not as `{ rpcMethod }`; `cpuTime` and `wallTime` are 0, as in workerd; `streaming_tail_consumers` has no effect.
In `opngw.yaml` the same is `OPNGW_TAIL_CONSUMERS` (service resources, comma-separated) and
`OPNGW_SCRIPT_NAME` in the component's `env`.

## Durable Object classes moved between applications

`transferred_classes: [{ from, from_script, to }]` with another Worker's name becomes
`application: <from_script>` and `storage_class: <from>` on the class `to`: the namespace keeps
that application's unique key, so every object keeps its id. The first deployment that carries
it, in each environment:

1. refuses while the application `from_script` still defines the class in that environment's
   live deployment: deploy it without the class (and its migration's `deleted_classes`, if you
   like) first;
2. takes that environment's newest Durable Object backup made after the class stopped running
   there; without one it requests a backup and fails with `waiting for a backup …` — deploy again
   a minute later;
3. copies only the class's objects from that backup into this environment, on the runner, before
   the object host starts; once.

Limits: writes the source made after the backup are not moved; the source keeps its files until
its backups' retention removes them from the bucket; both applications belong to one tenant. In
`opngw.yaml`: `resources.<r>: { kind: durable_object, class_name, component, application,
storage_class }`.

## Worker Loaders

`worker_loaders: [{ binding }]` gives the Worker workerd's own Worker Loader binding:
`env.LOADER.get(id, callback)` returns a stub of the Worker the callback describes
(`compatibilityDate`, `compatibilityFlags`, `mainModule`, `modules` as source text or
`{ js | cjs | text | data | json | wasm }`, `env`, `globalOutbound`), loaded once per `id` and
binding; `getEntrypoint()` reaches its default export or a named one. A loaded Worker runs as an
isolate of its own next to the Worker that loaded it, in the same isolate host: it sees only the
`env` it was given, and without its own `globalOutbound` it reaches what the Worker reaches (public
addresses only; `globalOutbound: null` cuts it off). Limits: the isolate host's memory limit
covers the loaded Workers too; there is no CPU limit per loaded Worker (as for every isolate on
opngw); workerd runs such hosts with `--experimental`, since workerd 1.20261113.1 marks the
binding experimental; a host restart (a new deployment) empties every cache. In `opngw.yaml` the
same is `OPNGW_WORKER_LOADERS` (binding names, comma-separated) in the component's `env`.

## Dispatch namespaces

`dispatch_namespaces: [{ binding, namespace, outbound? }]` (Workers for Platforms) lets a dispatch
Worker run Workers your customers upload. Each namespace is a KV namespace of the environment,
`dispatch-<namespace>` (the namespace as a label, at most 54 characters; two bindings of one
namespace share it), hidden from `env`.

Upload a user Worker with Cloudflare's script upload body (`multipart/form-data`: a `metadata`
part with `main_module`, `compatibility_date`, `compatibility_flags`, `bindings`, `tags`, and one
part per module, named after the module) to opngw's API (permission `config:deploy`, audited):

```sh
curl -X PUT -H "authorization: Bearer $OPNGW_TOKEN" \
  -F 'metadata={"main_module":"index.js","compatibility_date":"2025-06-01","bindings":[{"type":"plain_text","name":"PLAN","text":"pro"}]};type=application/json' \
  -F 'index.js=@index.js;type=application/javascript+module' \
  https://<console>/api/v1/tenants/<tenant>/applications/<app>/environments/production/dispatch/customers/scripts/customer-1
```

`GET …/dispatch` lists the environment's namespaces, `GET …/dispatch/<namespace>/scripts` its
user Workers (`cursor` = the last name, `limit` 1–1000), `GET` and `DELETE …/scripts/<script>` one.
Module parts by content type: `application/javascript+module` (ES module),
`application/javascript` (CommonJS), `text/plain`, `application/json`,
`application/octet-stream`, `application/wasm`. The environment must be deployed with the
namespace first.

In the dispatch Worker, `env.DISPATCHER.get(name, {}, { limits, outbound })` returns a stub:
`fetch()` and RPC methods of a default `WorkerEntrypoint` class run the newest upload (picked up
at the next call); an unknown name fails with `Worker not found.`. A user Worker sees only its
`plain_text`, `secret_text` and `json` bindings. Every subrequest it makes goes through the
dispatch Worker's isolate: `limits.subRequests` is enforced (`Too many subrequests.`), and with
`outbound: { service, environment?, parameters }` it reaches that Worker's `fetch()` with its
original URL and the call's `options.outbound` values of the declared `parameters` in `env`.
Without an outbound Worker it goes out as the dispatch Worker's own fetches do (public addresses
only).

Limits: a user Worker has at most 10 MiB (modules and variables), 200 modules, 64 bindings and 8
tags; script names are 1 to 63 lowercase letters, digits, `-` and `_`; at most 8 namespaces per
Worker. `limits.cpuMs` is not enforced; user Workers get no other bindings (KV, R2, services,
Durable Objects), no named entrypoints, no `scheduled`/`queue` events and no `connect()`;
service-worker syntax and Python are refused; secrets are stored in the namespace like the code.
`wrangler deploy --dispatch-namespace` (Cloudflare's own API) does not reach opngw: upload with
the API above. Hosts with a dispatch namespace run workerd with `--experimental`, as for Worker
Loaders. In `opngw.yaml` the same is the KV resource plus `OPNGW_DISPATCH`
(`{"<binding>": {"kv", "namespace", "outbound"?, "parameters"?}}`) in the component's `env`.

## Containers

`containers: [{ class_name, image, instance_type?, max_instances? }]` gives the objects of a
Durable Object class a container each, as Cloudflare Containers do; `@cloudflare/containers`
(`Container`, `getContainer`, `defaultPort`, `sleepAfter`, `envVars`, `entrypoint`) works
unchanged:

```jsonc
"durable_objects": { "bindings": [{ "name": "APP", "class_name": "AppContainer" }] },
"migrations": [{ "tag": "v1", "new_sqlite_classes": ["AppContainer"] }],
"containers": [{ "class_name": "AppContainer", "image": "ghcr.io/acme/app:1.4", "instance_type": "basic", "max_instances": 5 }]
```

`image` is an image reference the runner pulls (a public image, or one in a registry the
runner's Docker is logged in to), or a Dockerfile or build directory that opngw builds from the
repository with every deployment, like the Worker:

```json
"containers": [
  { "class_name": "AppContainer", "image": "./Dockerfile" },
  { "class_name": "Tools", "image": "./tools/Dockerfile", "image_build_context": ".", "image_vars": { "VERSION": "2" } }
]
```

A build path starts with `./` (or ends with `/`, or names a file containing `Dockerfile`) and stays
inside the project, relative to the Wrangler configuration; a directory holds a `Dockerfile`. The
build context is `image_build_context`, else the Dockerfile's directory, and contains the
Dockerfile; `image_vars` are build arguments. Each such class becomes a component
`container-<class>` (`kind: worker`, `replicas: 0`: built, never started), and
`OPNGW_CONTAINERS` names its image as `${OPNGW_IMAGE_container-<class>}`. A project configured
with `cloudflare.config.ts` gives an image reference instead (the configuration is only known
after the builds). `instance_type`: `lite` (256 MiB, 1/16 vCPU, the default),
`basic` (1 GiB, 1/4), `standard-1` (4 GiB, 1/2), `standard-2` (6 GiB, 1), `standard-3` (8 GiB, 2),
`standard-4` (12 GiB, 4), or `{ vcpu, memory_mib }` within those bounds. `max_instances` is 1 to
20 (default 10): a further object's start fails with `there is no container instance that can be
provided to this durable object`.

The runner starts the container when the object calls `ctx.container.start()` and removes it on
`destroy()` (the `Container` class does after `sleepAfter`), in the environment's network: it
reaches what the environment's components reach, and `getTcpPort(port).fetch()` reaches its port.

Limits: `enableInternet: false`, outbound interception
(`outboundByHost`, `interceptOutboundHttp…`), `connect()` to a port and WebSocket upgrades to a
port are not supported; disk sizes are not limited; rollout and scheduling settings have no
effect; containers run on the runner of the environment's Durable Objects. In `opngw.yaml` the
same is `OPNGW_CONTAINERS` (`{"<class>": {"image", "instance_type", "memory_mib", "cpu_millis",
"max_instances"}}`) in the component's `env`.

## Pipelines

`pipelines: [{ binding, pipeline }]` gives the Worker Cloudflare's stream binding:
`await env.STREAM.send([{ … }, { … }])` takes an array of JSON objects and resolves once they are
stored durably. Each pipeline is a queue of the environment, `pipeline-<pipeline>` (the name or
id as a label, at most 54 characters), that the Worker consumes itself in batches of up to 100
records or 30 s; each batch becomes one file in the bucket `pipelines` (or `pipelines-2`… when
the project has a resource of that name):

```text
<pipeline>/dt=2026-12-05/hr=14/<first record's time in ms>-<first message id>.json.gz
```

gzip-compressed newline-delimited JSON, one record per line, partitioned by UTC date and hour
(Hive style: DuckDB, Spark and Trino read it as a table). Read the files with the bucket's S3
API or the console. The Worker's own `queue()` handler never sees a pipeline's batches.

Limits: a record is a JSON object of at most 128 KiB, a `send()` at most 1 MiB; a send of more
than 100 records or 192 KiB is written in several queue batches (one failing leaves the earlier
ones sent). Delivery is at least once: a failed write is retried up to 5 times (the same file
again), then the batch is dropped (no dead-letter queue). Not on opngw yet: Parquet, Iceberg
tables, SQL over them, schemas, transformations, the HTTP ingest endpoint and Cloudflare's
Pipelines API (streams, sinks) — planned as ROADMAP M23 "Pipelines as tables". In `opngw.yaml`
the same is the queue and bucket resources, the queue consumer and `OPNGW_PIPELINES`
(`{"<binding>": {"queue", "resource", "pipeline", "bucket"}}`) in the component's `env`.

## Frameworks

opngw runs the framework's own build, then Wrangler packs the output: vinext, Next.js (OpenNext:
`opennextjs-cloudflare build`), Astro, SvelteKit, Nuxt, Analog and SolidStart (Nitro preset
`cloudflare_module`), React Router, Remix, TanStack Start, RedwoodSDK, Qwik, Angular, Waku, Vike,
Hono, Vite single-page apps, Docusaurus, Gatsby. Any other project runs its `build` script.

Next.js via OpenNext is bundled with `keep_names: false` unless your `wrangler.jsonc` sets
`keep_names` itself: with esbuild's `keepNames` (Wrangler's default) a library that inlines a
function into the page, such as `next-themes`' theme script, fails in the browser with
`ReferenceError: __name is not defined`. This is what OpenNext advises for Cloudflare as well.

OpenNext's incremental cache is populated for you: where `opennextjs-cloudflare deploy` runs
`populateCache`, opngw packs the build's `.open-next/cache` with the Worker and writes the entries
your configuration's KV or R2 incremental cache is missing before the first request (the static
assets cache goes into the assets, the D1 tag cache gets its table). Entries already present stay
as your app revalidated them. Up to 25 MiB of cache values are packed; pages beyond that are
rendered on their first request. `opngw dev` does the same with its local bindings.

Angular's Cloudflare template allows only `localhost` (`AngularAppEngine({ allowedHosts:
['localhost'] })`), and `@angular/ssr` answers 400 for every other host — on Cloudflare's
`workers.dev` as on opngw. List your hosts in `angular.json` (`security.allowedHosts`).

## Mapping preview

The dry run's `mapping` (and `opngw translate`) lists every key path of the file with what it
became, ordered by path: `wrangler` (`d1_databases[0]`, `vars.API_URL`, `env.staging`), `opngw`
(`resources.db`, `components.worker.env.API_URL`, `environments.staging`; `null` when not
imported), `code` (the diagnostic on that path, below), `note`, and `application` for service
bindings and tail consumers (the application they reach). Every top-level key, list element and
environment has a line, so nothing is dropped without one. Only secret names are imported, and the
import never changes DNS.

A monorepo is one application per directory with a Wrangler file: `opngw translate --all`
translates them all and resolves service bindings to sibling directories
([Monorepos](../developers/applications/workers.md#monorepos-several-wrangler-files)).

## Runtime compatibility

The diagnostics below check the **configuration**. Two more checks look at what the Worker
**runs with** (ADR-0166):

- **The build** reads the bundle's imports from esbuild's metafile (Wrangler's dry run with
  `--metafile`) and checks each `cloudflare:` and `node:` module against the workerd release opngw
  ships. A module it cannot run stops the build with
  `opngw: <code>: module:<specifier>: imported by <file>; <fix>`. The report is in the image at
  `/opngw/runtime.json`.
- **A new deployment** (and the translation, so `opngw translate` and the console's import) checks
  that the installation has what each binding needs: a storage node for R2 buckets, a database node
  for D1, the bindings proxy for KV, Queues and Analytics Engine, the bindings API for Workflows,
  Images, Stream, Media and Realtime, `[email]` for `send_email`. What is missing comes back at
  once as `422 runtime_incompatible` with `diagnostics`. Deployments that already run are never
  stopped by it.

## Diagnostics

Every diagnostic has `level` (`error`, `warning`, `info`), `path` (Wrangler's key path), `code`,
`message` and `docs` (a link to the entry below). Errors stop the deployment with
`422 wrangler_unsupported`, whose body lists them under `diagnostics`.

<a id="no_wrangler_config"></a>

### no_wrangler_config (error)

Neither `opngw.yaml` nor a Wrangler file is in the directory. Check the application's path.

<a id="cloudflare_config_ts"></a>

### cloudflare_config_ts (info, or error from the build)

The directory has only `cloudflare.config.ts` (the configuration of Cloudflare's `cf` CLI, used by
new vinext projects): the build evaluates it and the deployment translates what the build wrote
(info) — the cf CLI's Build Output (`.cloudflare/output/v1`, which the Cloudflare Vite plugin
writes) or a Wrangler configuration. The build fails with this code when it wrote neither — a
`cf` project without the Cloudflare Vite plugin; add a `wrangler.jsonc` with the same Worker next
to it. The
deployment fails with it when the build's output lacks the configuration.

<a id="framework_config"></a>

### framework_config (info, or error from the build)

The Wrangler file has neither `main` nor `assets`, and the framework's build writes the rest
(SolidStart, Nitro with `deployConfig`): as `wrangler deploy` does after such a build, opngw
translates the configuration the build wrote (a provisional manifest until then, as for
[`cloudflare_config_ts`](#cloudflare_config_ts)). The build fails with this code when it wrote
none; add `main` or `assets`.

<a id="invalid_config"></a>

### invalid_config (error)

The file does not parse, or a required value is missing or malformed (a binding without a name,
a Worker without `name`, neither `main` nor `assets`, an unknown `html_handling`, an address of
`send_email` that is not `local@domain`, more than 100 addresses in one of its lists, an
`opngw.memory` outside 16Mi–512Mi). The message names the value.

<a id="missing_compatibility_date"></a>

### missing_compatibility_date (error)

Add `compatibility_date`, as Wrangler requires.

<a id="unknown_compatibility_flag"></a>

### unknown_compatibility_flag (error)

The flag is not one of the workerd release opngw runs. Remove it or use one the release knows.

<a id="experimental_compatibility_flag"></a>

### experimental_compatibility_flag (error)

workerd runs experimental flags only with `--experimental`, which opngw does not use.

<a id="compatibility_date_clamped"></a>

### compatibility_date_clamped (warning)

The date is newer than opngw's workerd; the Worker runs with the behaviour of workerd's date.

<a id="unsupported_binding"></a>

### unsupported_binding (error)

The binding has no opngw equivalent yet. The message names the ROADMAP item that adds it, its
release, and what to use until then:

| Key | Planned |
| --- | --- |
| `ai` | an `ai` binding with an AI gateway to your own provider keys (M30, v0.2.3) |
| `vpc_services` | tunnels and backbone (M29, v0.2.2); until then a service binding to an opngw application |
| `unsafe` | — (Cloudflare internals) |

<a id="service_worker_format"></a>

### service_worker_format (error)

`wasm_modules`, `text_blobs`, `data_blobs` or a bundle without `export default`: opngw runs ES
module Workers only.

<a id="workers_sites"></a>

### workers_sites (error)

`site` (Workers Sites) is deprecated; serve the directory with `assets: { directory }`.

<a id="python_worker"></a>

### python_worker (error)

`main` is a Python module: Python Workers do not run in opngw's isolates yet. Run the Python code
as a container component with an `opngw.yaml`.

<a id="node_compat_legacy"></a>

### node_compat_legacy (error)

Replace `node_compat = true` with `compatibility_flags = ["nodejs_compat"]`.

<a id="cross_script_object"></a>

### cross_script_object (error)

A Durable Object or workflow class of another Worker (`script_name`). On opngw a class belongs to
the application that exports it.

<a id="named_entrypoint"></a>

### named_entrypoint (error)

A Durable Object binding with `environment` (another environment's namespace) is not supported.
Service bindings with `entrypoint` are supported (a `WorkerEntrypoint` class of the target).

<a id="route_pattern"></a>

### route_pattern (error)

A `*` is allowed only as `*.<domain>` or at the end of the path.

<a id="binding_conflict"></a>

### binding_conflict (error)

One binding name is used twice, as two kinds in two environments, or as a variable as well; or a
`send_email` binding sets both `destination_address` and `allowed_destination_addresses`.

<a id="too_many"></a>

### too_many (error)

More than 8 cron triggers or 16 Durable Object namespaces, more than 20 000 assets or an asset
larger than 25 MiB.

<a id="translation_failed"></a>

### translation_failed (error)

The translation produced a manifest opngw refuses; the message has the manifest's problem.

<a id="not_enforced"></a>

### not_enforced (warning)

The setting is accepted but has no effect: `limits.cpu_ms` (workerd has no per-request CPU
limit), `r2_buckets[].jurisdiction`, JSON values of an environment's `vars`.

<a id="store_chosen"></a>

### store_chosen (warning)

The project has vector indexes and several PostgreSQL resources: the indexes live in the first
one. Set `store` on the `kind: vectorize` resource in `opngw.yaml` to choose another.

<a id="no_route"></a>

### no_route (warning)

No routes and no host: set a host at import or add `routes`.

<a id="no_effect"></a>

### no_effect (info)

`observability`, `logpush`, `placement`, `usage_model`, `account_id`, `send_metrics`,
`keep_vars`, `upload_source_maps`, `dev`, `$schema`, `workers_dev`, `preview_urls`,
`compliance_region`, `limits.subrequests` and similar keys change nothing on opngw. Logs are
read with `opngw logs`.

<a id="store_added"></a>

### store_added (info)

The project has vector indexes and no PostgreSQL resource: the translation adds `vectorize`
(`kind: postgres`, an instance of each environment with pgvector) to store them.

<a id="secret_names"></a>

### secret_names (info)

Names from `.dev.vars.example` to set with `opngw app secret set`, or to list in
`secrets.required`.

<a id="env_key_ignored"></a>

### env_key_ignored (warning)

A key of `[env.<name>]` that opngw environments do not vary: its own `routes`/`route`,
`triggers`, `name`, `main`, build or compatibility keys, or queue consumers. An opngw environment
differs by branch, variables and bindings; the top level's value applies. Move what has to differ
into `vars`, or give the Worker its own directory and name.

<a id="unknown_key"></a>

### unknown_key (warning)

A key neither Wrangler nor opngw knows; check for a typo.

<a id="unsupported_runtime_module"></a>

### unsupported_runtime_module (error, build)

The bundle imports a `cloudflare:` module that the workerd release opngw ships does not have, or
one opngw does not offer yet (`cloudflare:ai`, until M30). The message lists the `cloudflare:`
modules opngw runs. Remove the import.

<a id="node_module_without_compat"></a>

### node_module_without_compat (error, build)

The bundle imports a Node.js module (`node:fs`, or a bare built-in such as `path`) without Node.js
compatibility. Set `compatibility_flags = ["nodejs_compat"]` in the Wrangler configuration
(`node:async_hooks` alone also works with `nodejs_als`).

<a id="unsupported_node_module"></a>

### unsupported_node_module (error, build)

The bundle imports a `node:` module that workerd does not have. Remove it, or use a package that
does not need it.

<a id="binding_unavailable"></a>

### binding_unavailable (error, deployment)

A binding needs something this installation does not have; the message names it and how to add
it: an approved storage node (R2), an approved database node (D1), `[hosting.bindings]` (KV,
Queues, Analytics Engine, standalone PostgreSQL), `[hosting.bindings] control` (Workflows, Images,
Stream, Media, Realtime, `send_email`), `[email]` (`send_email`) or the vault. The deployment is
refused with `422 runtime_incompatible` before anything is provisioned; what already runs keeps
running.
