---
title: Management API
description: Base address, authentication, versions, scopes and the OpenAPI document of the opngw management API.
updated: 2026-12-05
audience: [developers, administrators, operators]
tags: [reference, api, openapi, tokens]
---

Everything the consoles and the CLI do goes through the management API of the control plane. You
can automate the same with any HTTP client, the [CLI](../../developers/cli.md), the
[Terraform provider](https://github.com/benouarets-dev/terraform-provider-opngw) or
[declarative configuration](../../developers/declarative-configuration.md).

## Base address

The tenant console passes `/api/v1` on to the control plane, so the console's address is all a
client needs. On the managed service that is:

```text
https://app.opngw.com/api/v1/…
```

> [!NOTE]
> **Self-hosting:** use your own console's address, `https://<your-console>/api/v1/…`.

## OpenAPI document

The API describes itself, for the version that runs, at:

```sh
curl -s https://app.opngw.com/api/v1/openapi.json
```

It is an OpenAPI 3.1 document grouped by tags. The pages in this section are generated from it
(`scripts/gen-api-reference.mjs` in the documentation repository), so when in doubt, the document
of your installation wins. Workflows, queues, KV and database changes of an application
environment carry the tag `applications` in the document and have pages of their own here.

| Tag | Contents |
| --- | --- |
| [account](account.md) | Setup, sign-in and own account |
| [organizations](organizations.md) | Organizations, tenants, members, audit |
| [configuration](configuration.md) | Gateway configuration, deployments, nodes |
| [pki](pki.md) | Certificate authority and certificates |
| [acme](acme.md) | ACME accounts, orders and the internal ACME server |
| [firewall](firewall.md) | Custom firewall rules and named lists |
| [apis](apis.md) | APIs and their versions |
| [applications](applications.md) | Hosted applications and their manifests |
| [workflows](workflows.md) | Workflow instances of an environment |
| [queues](queues.md) | Queues of an environment: messages, deliveries, purge, redrive |
| [kv](kv.md) | KV namespaces of an environment: keys and values |
| [changes](changes.md) | Database change streams, pending events and database webhooks |
| [storage](storage.md) | Object storage buckets and access keys |
| [databases](databases.md) | SQLite databases and tokens, managed PostgreSQL |
| [registry](registry.md) | Image registries of the organizations |
| [email](email.md) | Email sending: domains, sending keys, messages |
| [billing](billing.md) | Plans, subscriptions, invoices and payment providers |
| [email-routing](email-routing.md) | Email routing: routing domains, rules, destination addresses, activity |
| [logs](logs.md) | Traffic log, retention periods and log export |
| [browser](browser.md) | Browser Run: limits, egress, sessions and Live View |
| [sso](sso.md) | Console single sign-on and SCIM |
| [user directories](user-directories.md) | User directories, applications and people |
| [platform](platform.md) | Platform administration (platform console) |

## Authentication

| Client | Credential |
| --- | --- |
| Consoles | Session cookie after a passkey or SSO sign-in |
| CLI on your machine | Browser login with `opngw login` (device code, RFC 8628) |
| Pipelines and automation | Management token `opngw_pat_…` as `Authorization: Bearer` |
| Applications sending email | Sending key `opngw_mail_…` as `Authorization: Bearer`; reaches only `…/email/sending/send`, `…/email/sending/send_raw` and `…/email/messages` of its tenant ([Send email](../../developers/email.md)) |

Create management tokens in the tenant console under **Settings → API tokens**: choose the tenant,
the scopes and a lifetime of 1–365 days. The token is shown once. A token works for its tenant
only and never beyond its owner's rights; members, single sign-on and the owner's account are
out of its reach.

| Scope | Allows |
| --- | --- |
| `config:read` | Reading configuration, exports, dry runs, pending changes |
| `config:write` | Changing configuration, applications, secrets, API keys |
| `config:deploy` | Deployments, application logs, writes in the database editor |
| `audit:read` | The tenant's audit log |
| `people:read`, `people:manage` | People and organizations of user directories |
| `registry:pull`, `registry:push` | The organization's image registry |
| `pipelines:send` | Sending records to the tenant's [pipeline](../../developers/pipelines.md) streams only |

```sh
curl -s -H "Authorization: Bearer $OPNGW_TOKEN" \
  "https://app.opngw.com/api/v1/tenants/$TENANT/applications?limit=20"
```

## Versions

The API version is part of the path (`/api/v1/…`). The same operations are also served below
`/api/…` with the query parameter `?api-version=1`. New fields can appear within a version;
clients must ignore fields they do not know.

## Conventions

- JSON in UTF-8 in both directions; times are RFC 3339 in UTC.
- Lists that can grow are paged with `offset` and `limit` (some with `page` and `per_page`), and
  many take a search query `q`.
- Secrets (token values, keys, passwords) are returned once, when they are created, and never
  again.
- Every change is recorded in the tenant's audit log.
- Errors are `{"error": "<code>", "message": "…"}`; see [Error codes](../errors.md).
