---
title: What is opngw?
description: opngw is a self-hosted, multi-tenant API gateway and application platform written in Rust.
updated: 2026-12-04
audience: [developers, administrators, operators]
tags: [overview, introduction]
---

opngw is an open-source API gateway and application platform you run yourself. All network
components are written in Rust; you manage everything through a web console, a command line tool,
a management API or configuration files in Git.

Your applications stay private. The gateway terminates TLS, authenticates the caller, filters
attacks, limits traffic and forwards the request with a signed identity that your application
verifies.

```text
client ──HTTPS + API key or token──▶ gateway ──signed identity──▶ your application
```

![The tenant console's overview with traffic metrics of the last 24 hours, the running applications and the busiest routes, next to the navigation sidebar](../assets/screenshots/get-started/console-overview-light.webp "The tenant console: overview of a tenant")

## What you can do with it

- **Put APIs behind a gateway.** Route by host and path, require API keys or OAuth/OIDC tokens,
  run several API versions side by side, and retire old ones on a schedule clients can see.
- **Host applications.** Describe an application in `opngw.yaml`, connect a GitHub repository or
  push images, and opngw builds and runs it on runner nodes with routes, secrets, databases and
  object storage.
- **Protect traffic.** A web application firewall with managed rulesets, custom rules, rate
  limits, quotas, bot and spam protection and OpenAPI request validation.
- **Sign people in.** Built-in user directories with passkeys, passwords, TOTP, organizations,
  roles and branded sign-in pages; console single sign-on with SAML 2.0 and OIDC, and SCIM 2.0.
- **Own your certificates.** A private CA with an offline root, mTLS to targets, public
  certificates through ACME and an internal ACME server.
- **Stay compliant.** A hash-chained audit log, pseudonymized client IPs, retention periods, data
  export and erasure, and data region pinning.

## Who this documentation is for

| You are | Start with |
| --- | --- |
| A **developer** building and deploying applications or APIs | [Quick start](quickstart.md), the [opngw tour](../demo/index.md), then [Developers](../developers/index.md) |
| An **administrator** running tenants, people and security policies | [Concepts](concepts.md), then [Administrators](../administrators/index.md) |
| An **operator** running opngw on your own servers | [Self-hosting](../self-hosting/index.md), starting with [Architecture of an installation](../self-hosting/architecture.md) |

Exact fields, commands and endpoints are in the [Reference](../reference/index.md).

> [!TIP]
> Building on opngw's databases? [Strata](https://strata.opngw.com), the opngw ORM, has its own
> documentation at **strata.opngw.com**: typed schemas, queries and migrations for SQLite and
> PostgreSQL, shared between TypeScript and Go.

## Defaults that always hold

1. **Denied by default.** Every route states who may call it. Public access is an explicit choice.
2. **Verify the identity header** in every application, also inside private networks.
3. **No secrets in files.** `opngw.yaml` names secrets, it never holds their values.
4. **Preview before you apply.** Configuration changes have a dry run; deployments can be rolled
   back.

## Status

opngw is before release 1.0. Hosting, data services and the developer tools are in active
development; pages say so where a feature is not finished. The plan and milestones are in the
[roadmap](https://github.com/benouarets-dev/opngw/blob/main/ROADMAP.md), and architecture
decisions are recorded as [ADRs](https://github.com/benouarets-dev/opngw/tree/main/docs/adr).

opngw is licensed under [AGPL-3.0-only](https://github.com/benouarets-dev/opngw/blob/main/LICENSE).
Starters and code samples for applications are MIT-licensed, so your applications keep their own
license.
