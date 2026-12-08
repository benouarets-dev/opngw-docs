---
title: Manifest schema
description: Every field of the application manifest opngw.yaml, format version 1.
updated: 2026-12-08
audience: developers
tags: [reference, manifest, opngw.yaml, schema]
---

This page lists every field of the application manifest `opngw.yaml` (format version 1). The
guides explain how to use them: [The application manifest](../developers/applications/manifest.md),
[Components](../developers/applications/components.md),
[Environments](../developers/applications/environments.md),
[Secrets and settings](../developers/applications/secrets-and-settings.md) and
[Bindings](../developers/bindings.md). Unknown fields are rejected; check a file with
`opngw app validate`.

Names of the application, components, environments and resources are DNS labels: lower-case
letters, digits and `-`, 1–63 characters, starting with a letter. Names starting with `opngw`
are reserved.

## Top level

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `version` | integer | yes | Format version, `1` |
| `name` | string | yes | Name of the application (DNS label) |
| `components` | map | yes | Components by name, at most 32 ([Component](#component)) |
| `environments` | map | no | Environments by name; default: `production` from the default branch ([Environment](#environment)) |
| `secrets` | map | no | Secrets by name ([Secret](#secret)) |
| `variables` | map | no | Settings by name, used as `${NAME}` ([Variable](#variable)) |
| `resources` | map | no | Resources by name, at most 16 ([Resource](#resource)) |

A manifest is at most 256 KiB.

## Component

| Field | Applies to | Description |
| --- | --- | --- |
| `kind` | all | `api`, `application`, `worker`, `workflow` or `isolate` |
| `preset` | all but `isolate` | Generated Dockerfile and default port ([presets](../developers/applications/components.md#presets)); not with `image` |
| `build.context` | all | Build context, default `.` |
| `build.dockerfile` | all | Dockerfile relative to the context; a Dockerfile or a preset is needed |
| `build.command`, `build.args` | all | Build command and build arguments |
| `image` | all | Prebuilt image instead of `build` |
| `start` | all but `isolate` | Replaces the start command of the image or preset |
| `release.command` | `api`, `application`, `worker` | Runs once per rollout before new instances start |
| `release.timeout` | `api`, `application`, `worker` | Default `10m`, at most `1h` |
| `port` | `api`, `application`, `worker` | 1–65535; required unless the preset has one |
| `protocol` | `api`, `application`, `worker` | `http` (default), `http2`, `grpc` or `tcp` |
| `replicas` | all but `workflow` | 1–100, default 1; `isolate`: only 1; `worker`: 0 builds the image without starting it, for other components (`${OPNGW_IMAGE_<component>}`) |
| `resources.cpu` | all | Cores: `"500m"`, `"0.5"`, `"2"` (10m–64) |
| `resources.memory` | all | `"512Mi"`, `"2Gi"`; default 1 GiB; `isolate`: 128Mi–512Mi, default 128Mi (less is raised to 128Mi with a [warning](../developers/applications/deployments.md#isolate-memory-raised), rejected from v0.3) |
| `health.path` | `api`, `application`, `worker` | Readiness check path (HTTP) |
| `health.interval`, `health.timeout` | `api`, `application`, `worker` | Defaults `10s` and `2s` |
| `volumes[]` | all but `isolate` | `name`, absolute `path`, `size`; each path once |
| `env` | all | Variables; values may use `${NAME}` |
| `secrets` | all | Variable name → name of a declared or provided secret |
| `depends_on` | all | Component or PostgreSQL resource names; no cycles |
| `routes[]` | `api`, `application`, `isolate` | [Route](#route) |
| `openapi` | `api` | Path, or `{ path, validation }` with `block` (default), `monitor`, `off`; at most 2 MiB |
| `scale_to_zero` | `api`, `application`, `isolate`, `worker` | `true` / `false`; see [Environment](#environment) |
| `workflow` | `workflow` | [Workflow](#workflow) |
| `isolate` | `isolate` | [Isolate](#isolate) |
| `isolation` | all but `isolate` | `standard` (default) or `sandboxed`: runs under gVisor on a verified runner ([Sandboxes](../self-hosting/sandboxes.md)) |

Variables starting with `OPNGW_` are reserved.

### Route

| Field | Description |
| --- | --- |
| `host` | Fully qualified host, or one wildcard level (`*.example.com`) |
| `prefix` | Path prefix, default `/` |
| `access` | Required: `{ public: true }`, `api_key`, `oauth`, `mtls` or `zero_trust` (see [Publish an API](../developers/apis/publish.md#access-rules)) |
| `rate_limits[]` | `{ key, requests, window_seconds }`; `key` is `ip`, `credential` or `route` |
| `timeout` | `1s`–`300s`, retries included |
| `retries` | 1–5 more attempts, requests without a body only |
| `max_body` | `1Ki`–`1Gi`, never above the gateway's own limit |
| `websocket` | `true` forwards WebSocket upgrades |
| `cors` | `origins`, `credentials`, `methods`, `headers`, `expose_headers`, `max_age_seconds` |

### Workflow

| Field | Description |
| --- | --- |
| `entry` | Entry point relative to the build context |
| `schedules` | Cron expressions (five fields, UTC) |
| `events` | Event names that start a run |
| `api` | `true`: can be started through the management API |
| `retries` | Retries of a failed run, at most 10 |
| `timeout` | Longest run, at most 24h |

At least one trigger is required. Workflows are accepted but not run yet.

### Isolate

| Field | Description |
| --- | --- |
| `main` | Module in `/worker` of the image, default `index.js` |
| `compatibility_date` | Required; a past date (`YYYY-MM-DD`) |
| `compatibility_flags` | workerd compatibility flags, at most 32 |

## Environment

| Field | Description |
| --- | --- |
| `branch` | Branch that deploys here; none: the default branch (only one environment) |
| `pull_requests` | `true`: one [preview](../developers/previews.md) per pull request (only one environment) |
| `components.<name>` | Overrides: `replicas`, `resources`, `env`, `secrets` |
| `scale_to_zero` | `{ idle: 15m }` (1m–24h, default 15m), or absent: always running |

## Secret

| Field | Description |
| --- | --- |
| `generate` | `password`, `hex` or `base64`: created once per environment |
| `length` | 16–128, default 32 |
| `value` | Template computed at every deployment from declared secrets and variables |
| `description` | Shown when the value is asked for |

A secret without `generate` or `value` is asked for once per environment.

## Variable

| Field | Description |
| --- | --- |
| `description` | Shown when the value is asked for |
| `default` | Used when no value is set; without it the value is asked for |

Provided in component values: `${OPNGW_IDENTITY_AUDIENCE}`, `${OPNGW_APPLICATION}`,
`${OPNGW_ENVIRONMENT}`, `${OPNGW_COMPONENT}`, and `${OPNGW_IMAGE_<component>}`: the image the
deployment runs for a component of the application, pinned by digest (built or given). `$${` is a
literal `${`.

## Resource

| Field | Applies to | Description |
| --- | --- | --- |
| `kind` | all | `bucket`, `sqlite`, `postgres`, `mysql` (external only), `oidc`, `vectorize`, `browser` ([Browser Run](../developers/browser.md)), `images` ([images](../developers/images.md)), `stream` or `media` ([Stream](../developers/stream.md)), `management_access` ([management access](../developers/sign-in.md#manage-people-from-the-application)) |
| `provider` | `bucket`, `postgres`, `mysql` | `opngw` (default) or `external` |
| `version` | `postgres` run by opngw | `"16"`, `"17"` or `"18"` (default) |
| `database` | `postgres` | Binds the tenant's standalone database of that name |
| `grants` | `postgres` run by opngw | `explicit`: the application role gets no rights on the owner's objects |
| `owner` | `postgres` run by opngw | `bypass-rls`: the owner role bypasses row-level security |
| `extensions` | `postgres` run by opngw | Extensions from the [allow-list](../developers/databases.md#extensions), e.g. `[vector, postgis, pg_trgm]` |
| `changes` | `sqlite`, `postgres` run by opngw | `true` or `{ tables, retention, webhooks, realtime }`: a [change stream](../developers/database-changes.md) of the database; `realtime` pushes it to browsers ([realtime database changes](../developers/realtime-database-changes.md)) |
| `dimensions` | `vectorize` | 1–1536; without it the first write fixes them ([vector search](../developers/vectorize.md)) |
| `metric` | `vectorize` | `cosine` (default), `euclidean` or `dot-product` |
| `store` | `vectorize` | The `kind: postgres` resource (run by opngw) that stores the index; default the only one |
| `metadata_indexes` | `vectorize` | At most 10 properties (`a.b` for nested ones) with their type: `string`, `number` or `boolean` |
| `origins` | `images` | Remote hosts URL transformations may fetch sources from (`cdn.example.net`, `*.example.net`); default none ([images](../developers/images.md#url-transformations)) |
| `branch` | `sqlite`, `postgres` run by opngw, `bucket`, `oidc` | What a preview gets: databases `schema` (default), `copy` or `empty` ([branches](../developers/previews.md#database-branches)); buckets `empty` (default) or `copy` ([buckets](../developers/previews.md#buckets)); sign-in `empty` (default, an own user directory) or `shared` ([sign-in](../developers/previews.md#sign-in)) |
| `directory` | `oidc`, `management_access` | `oidc`: user directory by name; default: the application's name. `management_access`: the `oidc` resource whose directory the token is limited to |
| `domain` | `oidc` | Domain of a directory opngw creates |
| `component` | `oidc` | Component whose route hosts become redirect URIs |
| `redirect` | `oidc` | Redirect path, default `/auth/callback` |
| `scopes` | `oidc`, `management_access` | `oidc`: API scopes the client may ask for. `management_access`: `people:read`, `people:manage` |
| `organizations` | `oidc` | `none`, `optional` or `required`: whether tokens are for an organization of the person ([organizations](../developers/sign-in.md#organizations-b2b)); without it a new client gets `none` and an existing one keeps the console's setting |
| `roles` | `oidc` | Roles the deployment defines in the directory: `name`, `description`, `kind` (`organization` (default) or `directory`), `permissions`, `manage_members`; at most 100 ([directory schema](../developers/sign-in.md#roles-groups-and-profile-fields-in-the-manifest)) |
| `groups` | `oidc` | Group names the deployment defines in the directory; at most 100 |
| `attributes` | `oidc` | Custom profile fields the deployment defines in the directory: `key`, `label`, `kind` (`text` (default), `integer`, `boolean`); at most 32 |

Resource names are at most 32 characters and may not equal a component's name.

### Provided values

For a resource named `r`:

| Kind | Variables `${r-…}` | Secrets `r-…` |
| --- | --- | --- |
| `bucket` | `bucket`, `endpoint`, `region`, `access-key-id` | `secret-access-key` |
| `sqlite` | `url`, `database-id` | `token` |
| `postgres` | `host`, `port`, `database`, `user`, `owner-user` | `url`, `owner-url`, `password`, `owner-password`, `superuser-password` (own instance only) |
| `mysql` | `host`, `port`, `database`, `user` | `password`, `url` |
| `oidc` | `issuer`, `client-id`, `directory-id` | `client-secret` |
| `management_access` | `url` (the management API's origin), `tenant-id` | `token` |
