---
title: Developers
description: Build applications and APIs on opngw, describe them in opngw.yaml, deploy them and use data services.
updated: 2026-12-04
audience: developers
tags: [overview, developers]
---

This area is for people who build and ship applications and APIs on opngw. New here? Start with
the [Quick start](../get-started/quickstart.md), and see the bindings at work in the
[demos](../demos/index.md): a shop, a help desk, a document library and a chat with their code.

## Build and deploy

| Page | What you learn |
| --- | --- |
| [The application manifest](applications/manifest.md) | Describe an application in `opngw.yaml` and check it |
| [Components](applications/components.md) | Kinds, builds, presets, isolates, routes and OpenAPI |
| [Environments](applications/environments.md) | Branches, overrides, replicas and scale to zero |
| [Secrets and settings](applications/secrets-and-settings.md) | Generated, computed and asked-for values |
| [Deployments](applications/deployments.md) | Deploy, follow, read logs, roll back |
| [GitHub](github.md) | Connect repositories and deploy on every push |
| [Previews](previews.md) | Pull request environments |
| [Local development](local-development.md) | Starters and a local gateway |

## Data

| Page | What you learn |
| --- | --- |
| [Bindings](bindings.md) | Buckets, SQLite, PostgreSQL, sign-in and external services as resources |
| [Databases](databases.md) | SQLite query API, PostgreSQL, editor, backups and restore |
| [Object storage](storage.md) | S3-compatible buckets and access keys |
| [SDK and Strata](sdk.md) | `@opngw/sdk` and the Strata ORM |
| [Strata documentation](https://strata.opngw.com) | The ORM's own site: schemas, queries, migrations, Go code generation |

## APIs and identity

| Page | What you learn |
| --- | --- |
| [Publish an API](apis/publish.md) | Routes, access rules, API keys, token issuers, protection |
| [API versions](apis/versions.md) | Versions side by side, deprecation and sunset |
| [Identity header](identity-header.md) | Verify `X-Opngw-Identity` in your application |
| [Sign people in](sign-in.md) | OpenID Connect with a user directory of opngw |

## Tools

| Page | What you learn |
| --- | --- |
| [The opngw CLI](cli.md) | Install, sign in, link, deploy, logs and secrets |
| [Image registry](registry.md) | Push and pull with docker, deploy by digest |
| [Declarative configuration](declarative-configuration.md) | Tenant configuration in Git with `opngw config apply` |

Coding agents (Claude Code, Codex, Cursor and others) can use the
[opngw agent skills](https://github.com/benouarets-dev/opngw-skills), which cover everything from
an empty folder to a deployed, protected API:

```sh npm
npx skills add benouarets-dev/opngw-skills
```
