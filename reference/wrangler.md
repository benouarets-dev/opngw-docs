---
title: Wrangler configuration
description: How opngw reads wrangler.jsonc, wrangler.json and wrangler.toml, key by key, and every diagnostic the translation can report.
updated: 2026-12-05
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
| `durable_objects.bindings`, `migrations` | `kind: durable_object` resource (SQLite-backed) |
| `workflows` | a `kind: workflow` component running the class, and a `kind: workflow` resource |
| `services` | `kind: service` resource: the application named `service`, component `worker` |
| `send_email` (`name`, `destination_address`, `allowed_destination_addresses`, `allowed_sender_addresses`) | `kind: email` resource named after `name`, the address fields as they are (opngw's email binding) |
| `images` (`binding`) | a pass-through Images binding: `info()` reads format and size, `output()` returns the image unchanged (warning `images_passthrough`) |
| `hyperdrive` | `kind: postgres` resource (an instance of the environment), workerd's hyperdrive binding |
| `assets` | served by the runner: `html_handling`, `not_found_handling`, `run_worker_first`, `_headers`, `_redirects` |
| `[env.<name>]` | environment `<name>` deployed from the branch `<name>`; its `vars` override, its bindings join the top level's |

Binding names stay as written (`env.DB`): each resource carries `binding:`.

## Frameworks

opngw runs the framework's own build, then Wrangler packs the output: vinext, Next.js (OpenNext:
`opennextjs-cloudflare build`), Astro, SvelteKit, Nuxt, Analog and SolidStart (Nitro preset
`cloudflare_module`), React Router, Remix, TanStack Start, RedwoodSDK, Qwik, Angular, Waku, Vike,
Hono, Vite single-page apps, Docusaurus, Gatsby. Any other project runs its `build` script.

## Diagnostics

Every diagnostic has `level` (`error`, `warning`, `info`), `path` (Wrangler's key path), `code`,
`message` and `docs` (a link to the entry below). Errors stop the deployment with
`422 wrangler_unsupported`, whose body lists them under `diagnostics`.

<a id="no_wrangler_config"></a>

### no_wrangler_config (error)

Neither `opngw.yaml` nor a Wrangler file is in the directory. Check the application's path.

<a id="cloudflare_config_ts"></a>

### cloudflare_config_ts (error)

The directory has only `cloudflare.config.ts` (the configuration of Cloudflare's `cf` CLI, used by
new vinext projects). opngw cannot run TypeScript to read it yet; add a `wrangler.jsonc` with the
same Worker next to it.

<a id="invalid_config"></a>

### invalid_config (error)

The file does not parse, or a required value is missing or malformed (a binding without a name,
a Worker without `name`, neither `main` nor `assets`, an unknown `html_handling`, an address of
`send_email` that is not `local@domain`, more than 100 addresses in one of its lists). The message
names the value.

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

The binding has no opngw equivalent: `ai`, `vectorize`, `browser`,
`analytics_engine_datasets`, `dispatch_namespaces`, `mtls_certificates`, `pipelines`,
`secrets_store_secrets`, `ratelimits`, `containers`, `version_metadata`,
`worker_loaders`, `vpc_services`, `media`, `tail_consumers`, `unsafe`. The message says what to use
instead.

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

<a id="durable_object_migration"></a>

### durable_object_migration (error)

`renamed_classes` and `transferred_classes`: the storage cannot follow a class to a new name yet.

<a id="named_entrypoint"></a>

### named_entrypoint (error)

Service bindings reach the target's default `fetch`; named entrypoints and bindings of another
environment's Durable Objects are not supported.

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

<a id="images_passthrough"></a>

### images_passthrough (warning)

opngw has no image transformations. `env.IMAGES.info()` reads the format and size from the
image's header and `input(…).transform(…).output(…)` returns the image unchanged, so Next.js and
other frameworks serve their original images instead of optimized ones.

<a id="no_route"></a>

### no_route (warning)

No routes and no host: set a host at import or add `routes`.

<a id="no_effect"></a>

### no_effect (info)

`observability`, `logpush`, `placement`, `usage_model`, `account_id`, `send_metrics`,
`keep_vars`, `upload_source_maps`, `dev`, `$schema`, `workers_dev`, `preview_urls`,
`compliance_region`, `limits.subrequests` and similar keys change nothing on opngw. Logs are
read with `opngw logs`.

<a id="secret_names"></a>

### secret_names (info)

Names from `.dev.vars.example` to set with `opngw app secret set`, or to list in
`secrets.required`.

<a id="unknown_key"></a>

### unknown_key (warning)

A key neither Wrangler nor opngw knows; check for a typo.
