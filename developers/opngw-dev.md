---
title: Run an application locally with opngw dev
description: opngw dev runs an application with all its bindings on your machine without Docker, like wrangler dev — isolates in a local workerd, containers as processes, state kept between runs.
updated: 2026-12-06
audience: developers
tags: [local-development, cli, isolates, bindings, workers, wrangler]
---

`opngw dev` runs your application on your machine the way opngw runs it: isolate components in a
local [workerd](https://github.com/cloudflare/workerd), container components as plain processes,
and every binding — buckets, SQLite, KV, queues, workflows, cron, Durable Objects and email — from
the SDK's local runtime. It needs neither Docker nor an opngw installation, and it works the same
for projects with an `opngw.yaml` and for Cloudflare Workers projects with a Wrangler
configuration.

```sh
cd my-app
opngw dev
```

```text
✓ ready  http://127.0.0.1:8787   (opngw.yaml, environment dev)
  web     isolate     http://web.localhost:8787
  api     container   http://api.localhost:8787
  bindings: db (sqlite), files (bucket), jobs (queue), counter (durable_object)
```

Open the address, change a file and the component reloads. Stop with Ctrl-C.

## What it reads

1. `opngw.yaml` in the project directory (or the directory given with the global `--cwd`).
2. Without one, `wrangler.json`, `wrangler.jsonc` or `wrangler.toml` — translated on your machine
   exactly as a deployment would translate it ([Deploy a Workers project](applications/workers.md)).
   Bindings opngw doesn't offer stop the start with the same diagnostic as a deployment.

## How components run

| Component kind | Locally |
|---|---|
| `isolate` (Workers code, frameworks with a Cloudflare adapter) | A local workerd with the same configuration the runner generates. |
| `api`, `application`, `worker` (containers) | A process with the preset's dev command, e.g. `next dev` or `npm run dev`. |
| Durable Object classes in Go, Python, Rust, C#, Java or TypeScript on Node | A class host process, like on a runner. |

A component can bring its own command with `dev:` in the manifest; it replaces the preset's local
steps. `watch: false` means the command reloads by itself, so `opngw dev` doesn't restart it:

```yaml
components:
  api:
    kind: api
    dev: { command: "pnpm dev", watch: false }
```

An isolate's dev command writes its bundle to `$OPNGW_DEV_OUT`.

Processes get the environment they would get on a runner: `PORT` (the manifest's port when it's
free), `HOST=127.0.0.1`, `OPNGW_BINDINGS_URL`, `OPNGW_BINDINGS`, `OPNGW_INVOCATION_TOKEN`,
`OPNGW_APPLICATION`, `OPNGW_ENVIRONMENT` and `OPNGW_COMPONENT`, plus `OPNGW_DEV_OUT`. Class hosts
also get `OPNGW_OBJECT_HOST=1` and `OPNGW_OBJECTS_DIR`.

## Bindings and state

Every binding comes from the SDK's local runtime and keeps its state in `.opngw/dev` (change it with
`--persist-to`): bucket objects, SQLite files, KV entries, queue messages, workflow instances,
Durable Object storage and captured email survive a restart. Delete the directory to start over.

PostgreSQL isn't emulated: point a binding at a database with
`--var <BINDING>_DATABASE_URL=postgres://…`.

Variables and secrets come from `.dev.vars` (dotenv, by variable or secret name) and from
`--var KEY=VALUE`, which wins.

## Triggering cron, queues and email

| Path | Does |
|---|---|
| `GET` or `POST /__scheduled?cron=<expr>&component=<name>` | Runs a cron trigger now. |
| `POST /__queues/<queue>` | Sends the request body as one message (JSON, text or bytes by content type). |
| `GET /__email` | Lists the mail your application sent. |
| `GET /__email/<binding>/<id>` | Returns one message as `.eml`. |
| `GET /__opngw` | Components, their states and the routes. |

`<component>.localhost:<port>` reaches one component directly.

## Using a real environment's bindings

`--remote` sends binding calls to a real environment of your application through the installation
you're signed in to (or `OPNGW_TOKEN` in CI); Durable Objects stay local. `--remote-env` picks the
environment (default: `--env`, else the first non-production one), and `--app` the application
when the directory isn't linked. Production is used only when you name it with
`--remote-env production`; `--env production` alone is refused.

```sh
opngw dev --remote                       # the first environment other than production
opngw dev --remote --remote-env staging
```

Each call goes through the installation to the runner of the environment's live deployment, and
from there to the environment's bindings proxy, which holds the credentials — your machine never
sees a password, key or token of the environment. You need the permission to deploy the
application, and every call is recorded in the audit log (`application.binding_call`: binding,
method, status, no data).

- Durable Objects, their containers and the PostgreSQL accessor stay local (`501 not_supported`
  for the accessor: its connection values are the environment's, for its own network).
- Request and answer bodies have at most 4 MiB each; a call takes at most two minutes.
- Errors keep the bindings RPC's form with the code in the `x-opngw-error` header:

| Code | Status | Meaning |
|---|---|---|
| `not_deployed` | 409 | The environment has no live deployment. |
| `not_bound` | 409 | The environment's bindings haven't reached its runner yet. |
| `runner_unavailable` | 503 | The runner isn't connected, or its agent predates `--remote`. |
| `production_not_named` | 403 | Production without `--remote-env production`. |
| `timeout` | 504 | The binding didn't answer in time. |
| `too_large` | 413 / 502 | A body over 4 MiB. |
| `not_supported` | 501 | An installation without `--remote` (before v0.2.0), or a call that stays local. |

## workerd

`opngw dev` downloads the pinned workerd release (`@cloudflare/workerd-<platform>` from the npm
registry, checked by SHA-256) once and caches it:

- `--workerd <path>` (or `OPNGW_WORKERD`) uses your own binary; a version other than the pinned one
  gets a warning.
- `--workerd-cache <dir>` (or `OPNGW_WORKERD_CACHE`) moves the cache. The default is
  `$XDG_CACHE_HOME/opngw`, `~/Library/Caches/opngw` on macOS, `%LOCALAPPDATA%\opngw` on Windows,
  else `~/.cache/opngw`.
- `--npm-registry <url>` (or `OPNGW_NPM_REGISTRY`, else `npm_config_registry`) uses a mirror.
- `--offline` (or `OPNGW_OFFLINE=1`) never downloads; a missing binary is an error that names the
  path to fill — for machines without Internet access, copy the binary there.

## Flags

| Flag | Default | |
|---|---|---|
| `--port <port>` | `8787` (`OPNGW_DEV_PORT`) | Port of the local gateway. |
| `--ip <address>` | `127.0.0.1` | Listen address. |
| `--env`, `-e <name>` | `dev` | Applies that environment's overrides; sets `OPNGW_ENVIRONMENT`. |
| `--var KEY=VALUE` | | A variable or secret, repeatable; wins over `.dev.vars`. |
| `--persist-to <dir>` | `.opngw/dev` | Local state. |
| `--workerd <path>` | pinned download | See [workerd](#workerd). |
| `--workerd-cache <dir>` | per platform | See [workerd](#workerd). |
| `--npm-registry <url>` | `registry.npmjs.org` | See [workerd](#workerd). |
| `--offline` | off | Never download. |
| `--no-watch` | watching | No live reload. |
| `--remote` | off | Binding calls to a real environment. |
| `--remote-env <env>` | see above | Environment for `--remote`. |
| `--app <name or id>` | the link | Application for `--remote`. |
| `--json` | off | One JSON object per line (below). |

## Machine-readable output

With `--json`, every line is one event: `ready` (url, bindings, state, source, environment,
remote, components; then one per component with its address), `build`, `log` (component, stream,
message), `request` (component, method, path, status, duration_ms), `scheduled`, `queue`,
`reload`, `info`, `error` and `stopped`.

Exit codes: `0` after a clean stop (Ctrl-C or SIGTERM), `1` when the project can't run (manifest or
translation errors, workerd unavailable, port taken), `2` for a usage error.

## Related

- [Local development](local-development.md) — starters and a local gateway.
- [Deploy a Workers project](applications/workers.md)
- [The opngw CLI](cli.md)
