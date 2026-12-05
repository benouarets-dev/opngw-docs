---
title: The application manifest
description: Describe an application, its components, environments and resources in opngw.yaml.
updated: 2026-12-04
audience: developers
tags: [applications, manifest, opngw.yaml, hosting]
---

opngw builds and runs applications from a repository. The repository describes the application in
an `opngw.yaml` at its root: which components it has, how they are built, where they are routed,
which environments exist and which secrets, settings, databases and buckets they need. This page
describes format version 1. Background:
[ADR-0052](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0052-application-manifest.md).

> [!NOTE]
> Application hosting is in active development. Cron triggers and workflows run on demand; see
> [Cron and workflows](workflows.md).

## A monorepo example

```yaml title="opngw.yaml"
version: 1
name: shop                      # DNS label
components:
  web:
    kind: application           # api | application | worker | workflow | isolate
    preset: nextjs              # generates the Dockerfile, default port 3000
    build:
      context: apps/web
    depends_on: [api]
    env:
      API_URL: http://api       # internal name of the api component
    routes:
      - host: shop.example.com
        access: { public: true }
  api:
    kind: api
    build:
      context: services/api
      dockerfile: Dockerfile    # relative to the context
    port: 8080
    protocol: grpc              # http (default) | http2 | grpc | tcp, for internal calls
    replicas: 2
    resources: { cpu: 500m, memory: 512Mi }
    health: { path: /healthz, interval: 10s, timeout: 2s }
    volumes:
      - { name: uploads, path: /data/uploads, size: 10Gi }
    secrets:
      DATABASE_URL: shop-database-url   # the name of a secret, never its value
    routes:
      - host: shop.example.com
        prefix: /api
        access: { api_key: {} }
        rate_limits:
          - { key: ip, requests: 100, window_seconds: 60 }
  nightly:
    kind: workflow              # runs only while the workflow engine has work for it
    build:
      context: workflows
      dockerfile: Dockerfile
    port: 8080                  # the engine calls it here (or isolate: …)
    triggers:
      cron: ["0 3 * * *"]       # five fields, UTC; each fire starts an instance
    workflow:
      api: true                 # can be started through the management API
      retries: 2
      timeout: 30m
environments:
  production:                   # the default branch
    components:
      api: { replicas: 3 }
  staging:
    branch: develop
  preview:
    pull_requests: true         # one preview per pull request
    components:
      web:
        env: { NEXT_PUBLIC_BANNER: preview }
```

The sections of the manifest:

| Section | What it holds | Page |
| --- | --- | --- |
| `version`, `name` | Format version (`1`) and the application's name (a DNS label) | – |
| `components` | What runs: kinds, builds, ports, replicas, health checks, routes | [Components](components.md) |
| `environments` | Branches, overrides per environment, hosts, scale to zero | [Environments](environments.md) |
| `secrets`, `variables` | Generated, computed and asked-for values | [Secrets and settings](secrets-and-settings.md) |
| `resources` | Buckets, SQLite, PostgreSQL, sign-in, external services | [Bindings](../bindings.md) |

Every field is listed in the [manifest reference](../../reference/manifest.md).

## Check a manifest

```sh
opngw app validate              # reads ./opngw.yaml
opngw app validate -f apps/opngw.yaml
```

The command needs no server. It prints every problem with line, column and path, and exits with
status 1 if there is any:

```text
opngw.yaml:7:11: components.web.port: must be 1–65535
opngw.yaml:9:23: components.web.resources.cpu: cores as "0.5", "2" or "500m" (10m–64 cores)
error: opngw.yaml: 2 problems
```

A file with `format: 1` is a tenant configuration for `opngw config apply`
([Declarative configuration](../declarative-configuration.md)), not an application manifest; the
command says so. If one repository needs both, name the tenant configuration differently, for
example `opngw-config.yaml`.

## Applications in the console

**Hosting → Applications** lists the tenant's applications (searchable, paged).

![The applications list of a tenant with name, environment, branch, status, replicas and time of the last deployment, a search field and paging](../../assets/screenshots/developers/applications-list-light.webp "Applications of a tenant")

- **New application** asks for a name, the type (API, application or workflow) and optionally a
  framework, and creates a starter manifest with one component and a SQLite database `db`
  ([SQLite first](../databases.md#sqlite-first-postgresql-when-you-need-it)).
- **Import opngw.yaml** takes an existing manifest.
- **Import from GitHub** and **From a connected repository** create the application from a
  repository ([GitHub](../github.md)).

![The first step, General, of the New application flow: a name field, an environment selector and the steps Source, Route and Review](../../assets/screenshots/developers/create-application-light.webp "Creating an application in the console")

The manifest can be edited on the application's page; every save is checked like
`opngw app validate`, and the application's name follows the manifest.

![The overview of the application shop: its domains and routes lead to the components web, api and queue, each with kind, image, replicas and exposure, and the bindings of the components to a bucket, a PostgreSQL database and an external OIDC provider](../../assets/screenshots/developers/application-overview-light.webp "An application's overview: routes, components and bindings")

An application with a connected repository follows its `opngw.yaml`: every deployment (by hand or
on a push) reads the manifest of the branch again and stores it when it changed (audited as
`application.update`); an unreadable or invalid manifest refuses the deployment. Edits in the
console are replaced by the repository's version at the next deployment, so push manifest
changes instead of editing them in the console. A redeploy of an earlier deployment (rollback)
keeps that deployment's manifest.

## Applications in the API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/tenants/{tenant}/applications?q=&offset=&limit=` | Page of applications with components and environments |
| `POST /api/v1/tenants/{tenant}/applications` | `{ "manifest": "…" }` or `{ "starter": { "name", "kind", "preset", "database" } }`; `database` is `sqlite` (default), `postgres` or `none` |
| `POST /api/v1/tenants/{tenant}/applications/validate` | `{ "manifest": "…" }` → `{ valid, diagnostics: [{ line, column, path, message }] }` |
| `GET /api/v1/tenants/{tenant}/applications/{id}` | One application with its manifest |
| `PUT /api/v1/tenants/{tenant}/applications/{id}` | Replace the manifest |
| `DELETE /api/v1/tenants/{tenant}/applications/{id}` | Delete |

Reading needs `config:read`, changing `config:write` (tenant editor, operator or admin). An
invalid manifest is refused with `422 invalid_manifest` and one problem per line in the message.
Changes are recorded in the audit log as `application.create`, `application.update` and
`application.delete`. The full list is in the [API reference](../../reference/api/applications.md).
