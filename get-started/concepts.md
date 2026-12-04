---
title: Concepts
description: Organizations, tenants, roles, drafts and deployments, and the objects a tenant holds.
updated: 2026-12-04
audience: [developers, administrators, operators]
tags: [concepts, tenancy, roles, organizations]
---

This page explains the model behind opngw: who owns what, what a tenant contains, and how changes
go live.

This documentation describes **the managed service** at opngw.com unless a page says otherwise:
the tenant console is `https://app.opngw.com`, the image registry `registry.opngw.com`, and the
`opngw` command line tool signs in there by default. opngw can also run on your own servers with
the same features; what differs is described under [Self-hosting](../self-hosting/index.md).

## Organizations and tenants

opngw organizes access in two levels:

- **Organizations** own tenants, verified e-mail domains, single sign-on identity providers, and
  the image registry. A person can belong to several organizations.
- **Tenants** are the unit of isolation. Applications, databases, storage, firewall rules, API
  keys, certificates, user directories, traffic logs and retention periods belong to exactly one
  tenant. Management tokens and API keys work for one tenant only.

```text
Organization ─ members, verified domains, SSO, image registry
└─ Tenant ─ the unit of isolation; tokens and API keys belong to one tenant
   ├─ Pool ─ targets (host:port) with health checks
   ├─ API ─ versions and OpenAPI documents
   ├─ Route ─ host + path prefix → pool, with access, limits, rewrites, CORS
   ├─ Rules, lists, WAF ─ the tenant's firewall
   ├─ User directories ─ people, applications, sign-in pages on an own domain
   ├─ Token issuers and API keys ─ who may call
   ├─ Applications ─ manifest, environments, secrets, deployments on runner nodes
   └─ Buckets and databases ─ object storage, SQLite; PostgreSQL per application environment
```

## Roles

| Level | Roles |
| --- | --- |
| Organization | `owner`, `admin`, `compliance`, `member` |
| Tenant | `admin`, `editor`, `operator`, `viewer`, `auditor` |

Every administrator signs in with a **passkey** (WebAuthn with user verification) or through the
organization's **OIDC or SAML 2.0** identity provider. Details: [Members and roles](../administrators/members-and-roles.md).

## Routes, pools and access

A **route** matches a host and a path prefix and sends the request to a **pool** of targets.
Every route requires an explicit access rule; there is no implicit default:

- **Public**: open without authentication, an explicit decision.
- **API key**: validates `opngw_live_*` keys, optionally with required scopes.
- **OAuth / OIDC**: validates tokens from a token issuer or a built-in user directory, optionally
  with scopes, permissions and an organization binding.
- **mTLS** and **zero trust** access for clients with certificates or signed-in people.

After authentication the gateway removes the caller's credential and sends a signed
[identity header](../developers/identity-header.md) to the target.

## Applications and components

An **application** is described by an `opngw.yaml` manifest. It has **components** (`api`,
`application`, `worker`, `workflow`, `isolate`), **environments** (for example `production` and
`staging`), and **resources** such as buckets and databases. Each component runs as one container
per replica on a **runner** node, or as a V8 isolate. Routes declared in the manifest are served
by the gateway like any other route. See [Applications](../developers/applications/manifest.md).

```mermaid title="Application model" alt="An application, described by opngw.yaml, has several environments such as production and staging, plus one preview environment per pull request. Each environment runs the application's components and gets its own bindings to the resources the manifest declares, for example a bucket and a database of that environment."
flowchart TB
  app[Application<br/>opngw.yaml] --> prod[Environment<br/>production]
  app --> stg[Environment<br/>staging]
  app --> pr[Preview environment<br/>one per pull request]
  prod --> comps[Components<br/>api, application, worker, isolate]
  prod --> binds[Bindings<br/>by name, e.g. files, db]
  binds --> res[(Resources of the environment<br/>bucket, SQLite, PostgreSQL)]
```

## Drafts and deployments

- **Tenant configuration** (pools, APIs, routes defined outside applications) goes to the tenant's
  **draft** first. Nothing is live before a **deployment**, and a deployment can be rolled back.
- **Firewall rules, lists and the managed WAF** go live as soon as they are saved.
- **API keys, token issuers, user directories and certificates** are live at once.
- **Applications** have their own deployments per environment, with history and rollback,
  independent of the tenant's draft.

## Control plane and gateways

The **control plane** holds the configuration and pushes signed, versioned snapshots to every
gateway and edge node in real time. Gateways keep serving the last valid snapshot when the control
plane is down. A gateway can also run alone from a TOML file, which is what local development
uses. See [How opngw works](architecture.md).

## The console

The **tenant console** at `https://app.opngw.com` is where you manage organizations, tenants,
applications, security and people.

> [!NOTE]
> **Self-hosting:** an installation also has a private **platform console** for its operators
> (nodes, organizations, updates and settings of the installation), reached only through a VPN.
> See [Self-hosting](../self-hosting/index.md).

## Moving a tenant

A tenant exports into one encrypted archive and imports into another installation. See
[Tenant export](../administrators/tenant-export.md).
