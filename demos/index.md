---
title: Demos
description: Real applications on opngw - a shop, a help desk, a document library and a realtime chat - with their manifests, code and deploy steps.
updated: 2026-12-04
audience: developers
tags: [demo, example, nextjs, isolates, workflows, durable-objects, bindings]
---

The demos are small but complete applications, built the way you would build them on opngw.
Each one has its own `opngw.yaml`, deploys on its own and runs locally. The bindings appear where
the application needs them: a cart in KV, an order on a queue, a ticket's SLA as a durable
workflow, live updates through a Durable Object.

The code is in [benouarets-dev/opngw-demo](https://github.com/benouarets-dev/opngw-demo) (MIT),
one folder per demo under `apps/`. Every excerpt on these pages is copied from there.

| Demo | What it is | opngw features |
| --- | --- | --- |
| [Shop](shop.md) | Storefront, cart, checkout, order tracking, admin | Next.js container, SQLite with Strata, KV, bucket, queue, workflow, cron, release step |
| [Help desk](tickets.md) | Request form and API, inbox, conversation, SLAs, no e-mail | Next.js container, SQLite with Strata, bucket, KV, workflow with events, Durable Objects, service binding, cron, API keys |
| [Documents](documents.md) | Folders, uploads, versions, search, processing, sharing | Next.js container, PostgreSQL with Strata and full-text search, bucket, KV, queue, worker and workflow containers, cron, secrets |
| [Chat](chat.md) | Rooms, messages, presence, typing, archiving | Static export, isolate, Durable Objects with hibernating WebSockets, SQLite with Strata, workflow, cron, previews |

## How the demos are built

- **Next.js runs in a container.** opngw's `nextjs` preset builds the app and starts
  `npm start`; Server Actions and route handlers use the bindings through `@opngw/sdk`. The
  chat's page is a static export served by the `static` preset.
- **Isolates do the background work.** Queue consumers, cron handlers, workflows and Durable
  Objects are Workers-style modules, bundled with esbuild and run in workerd. They share the
  domain code with the Next.js app. Where PostgreSQL is needed (documents), the pipeline is a
  container instead: PostgreSQL bindings work in containers only.
- **Strata for SQL.** The schema is TypeScript, migrations are generated SQL, and a release step
  applies them in every environment before new instances start.
- **The UI comes from a registry.** The components are installed from
  [@opngw/ui](https://ui.opngw.com) and get data, texts and Server Actions as props.

## Run them locally

Needs Node.js 22.18+ and pnpm. Until `@opngw/sdk` and `@opngw/strata` are on npm, checkouts of
opngw-sdk and opngw-strata next to opngw-demo stand in for them.

```sh
git clone https://github.com/benouarets-dev/opngw-demo
cd opngw-demo
pnpm install
pnpm dev:shop        # http://localhost:3100
pnpm dev:tickets     # http://localhost:3200
pnpm dev:documents   # http://localhost:3300
pnpm dev:chat        # http://localhost:3400
```

Without a runner, each demo starts the SDK's local runtime
([`@opngw/sdk/dev`](../developers/sdk.md#local-runtime-for-development-and-tests)): a SQLite file
in `.dev/`, KV, queues and buckets in memory, and the queue consumers, workflows and cron triggers
in the dev server's process on the real clock. `scripts/check.sh` runs format, lint, typecheck, tests and builds for all of them.

## Deploy one

Every demo deploys the same way: fork the repository, replace the example host in the demo's
`opngw.yaml`, then create the application in the console (**Applications → From a connected
repository**, with the demo's path such as `apps/shop`) or from a checkout:

```sh
cd apps/shop
opngw link
opngw deploy --prod --wait
```
