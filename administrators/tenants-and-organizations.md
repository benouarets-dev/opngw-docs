---
title: Organizations and tenants
description: How opngw separates customers and environments into organizations and tenants, and what each level owns.
updated: 2026-12-08
audience: administrators
tags: [tenants, organizations, tenancy, data-regions, deletion]
---

opngw organizes access in two levels. An **organization** is the company or team that uses the
installation; a **tenant** is an isolated space inside it, for example one per product or per
environment (`acme/production`, `acme/staging`). Everything that serves traffic belongs to exactly
one tenant.

## What an organization owns

An organization owns:

- its tenants;
- its members and their organization roles (see [Members and roles](members-and-roles.md));
- verified e-mail domains, which decide where unknown addresses of the domain sign in;
- single sign-on identity providers for the console ([SAML](saml.md) or OpenID Connect);
- its image registry (see [Image registry](../developers/registry.md));
- the billing scope.

Organization owners and admins act as tenant admins on every tenant of their organization.

## What a tenant isolates

A tenant isolates:

- applications and their deployments;
- databases, buckets and other data services;
- firewall rules, lists and the managed WAF (see [Firewall and WAF](firewall-waf.md));
- API keys and management tokens;
- certificates and the tenant's DNS providers (see [Certificates](certificates.md));
- user directories for the people of your applications (see [User directories](user-directories.md));
- traffic logs, security events and their retention periods (see
  [Audit log and data retention](audit-and-retention.md)).

A management token always belongs to one tenant and never reaches beyond its owner's rights.

```mermaid title="Organizations, tenants and members" alt="An organization owns its tenants, verified domains, single sign-on and image registry. A person is a member of the organization with one organization role (owner, admin, compliance or member) and can additionally hold a tenant role (admin, editor, operator, viewer or auditor) in individual tenants. Each tenant isolates its applications, data services, keys and logs."
flowchart TB
  person([Person]) -->|organization role<br/>owner, admin, compliance, member| org[Organization<br/>domains, SSO, registry]
  org --> t1[Tenant production]
  org --> t2[Tenant staging]
  person -.->|tenant role<br/>admin, editor, operator, viewer, auditor| t2
  t1 --> r1[Applications, data services,<br/>keys, logs]
  t2 --> r2[Applications, data services,<br/>keys, logs]
```

## Create organizations and tenants

Platform administrators create organizations in the platform console. Where the installation
allows it (`[organizations] self_service`, see
[Configuration](../self-hosting/configuration.md#self-service-organizations)), signed-in people
create their own with the command line tool or the API and become their owner (the tenant
console has no form for it yet):

```sh
opngw org create "Acme GmbH"            # slug acme-gmbh; --slug <slug>, --json
```

The API is `POST /api/v1/organizations` with `{"name", "slug"}`. Only interactive sign-ins may
(a console session, the CLI login, the mobile app); management tokens get 403. With
self-service off the answer is 403 `self_service_disabled`; a person who already owns
`max_per_user` organizations gets 403 `organization_limit`; a taken slug gives 409. Every
creation is audited as `organization.create`. Marking an organization as a platform organization
stays in the platform console. Organization owners and admins then manage everything inside them.

> [!NOTE]
> **Self-hosting:** on your own installation, platform administrators create organizations in the
> platform console; the first platform administrator is set up during installation. See
> [Installation](../self-hosting/installation.md).

Organization owners and admins create tenants in the tenant console under **Settings → Tenants**.
The same page exports and imports tenants (see [Moving a tenant](tenant-export.md)).

## Data regions

opngw can run gateways in several regions. Organization owners and admins can pin a
tenant to a data region that has at least one approved gateway (**Settings → Tenants**, or
`PUT /api/v1/organizations/{org}/tenants/{tenant}/region`; `GET /api/v1/regions` lists the
candidates).

- The region is set **once**. Moving data between regions is not supported.
- Every route of a pinned tenant needs a `host`, because edges decide by host. This is checked
  when you pin the tenant and on every deployment.
- Traffic of a pinned tenant is served only by gateways of its region. A gateway in another region
  answers `421` with `wrong_region`; if no gateway of the region is healthy, the tenant gets `503`
  instead of being served elsewhere.
- Traffic records and security events of a pinned tenant stay on the gateways of its region. Log
  queries ask those gateways; the header `x-opngw-partial: <n>` on an answer means that `n`
  gateways did not answer.
- The audit log, usage counters and live metrics stay central.

Background: [ADR-0042](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0042-data-regions.md).

## Delete an organization

Deleting an organization removes it for good; there is no undo. A platform administrator can
instead schedule the deletion for a date, which gives the owners time (see
[Delete a tenant or an organization on a date](#delete-a-tenant-or-an-organization-on-a-date)).

**Who may:** an owner of the organization, or a platform administrator. Organization admins and
everyone else get `403`.

**Where:** platform administrators delete organizations in the platform console. Owners use
`opngw org delete <org>` (see [CLI commands](../reference/cli.md#opngw-org-delete)), or through the
API: `GET /api/v1/organizations/{org}/deletion` lists what is left,
`DELETE /api/v1/organizations/{org}` with `{"confirm": "<org slug>", "cascade": false}` deletes. The
slug in `confirm` must match the organization's slug, otherwise the request fails with
`400 confirmation_mismatch`.
On the platform surface, deleting at once also needs a fresh confirmation in the opngw app. The
first request answers `428 mfa_confirmation_required`; its `diagnostics.step_up` holds the
`challenge` and the `number` to approve in the app. Send the request again with
`"mfa_challenge": "<challenge>"` once you have approved it. An approval counts once, from the
same browser session, within 10 minutes. Administrators without a connected app get
`403 mfa_enrollment_required`.

### Blockers

An organization is deleted right away only if it holds none of these resources (in any of its
tenants):

| Kind | Resources |
|---|---|
| `applications` | Applications and their deployments |
| `postgres` | Standalone PostgreSQL databases |
| `databases` | SQLite databases |
| `buckets` | Buckets and their objects |
| `pipelines` | Pipelines |
| `pipeline_sinks` | Pipeline sinks |
| `pipeline_streams` | Pipeline streams |
| `iceberg_catalogs` | Iceberg catalogs of buckets (R2 Data Catalog) |
| `storage_keys` | Access keys of the object storage (catalog keys included) |
| `managed_dns_records` | DNS records that opngw manages at a DNS provider |
| `registry_repositories` | Repositories of the image registry |
| `github_installations` | Bound GitHub App installations |
| `domains` | Verified domains |

If any are left, the deletion fails with `409 organization_not_empty`, and the answer lists each
kind with its count (`diagnostics.blockers`). Remove them first, or delete with `cascade: true`
(`opngw org delete <org> --cascade`).

### Cascade

With `cascade`, opngw removes the resources itself, in this order:

1. applications (their workloads are stopped first);
2. standalone PostgreSQL databases;
3. pipelines, then their sinks and streams;
4. Iceberg catalogs of buckets;
5. storage access keys;
6. SQLite databases;
7. buckets;
8. DNS records managed at a provider;
9. registry repositories, with all their manifests;
10. GitHub installations (unbound, even while applications still referred to them);
11. verified domains;
12. the organization itself.

If a cascade stops midway, for example because a provider does not answer, the resources not yet
removed stay and the organization remains. Run the same deletion again; it continues where it
stopped.

### What goes and what stays

The last step removes the organization with its tenants, members, invitations, management tokens,
billing account and the rest of its tenants' configuration.

**Users stay.** People keep their accounts and their memberships in other organizations.

**Billing:** opngw charges invoices itself through recurring payments or mandates, so there is no
provider subscription to cancel. The billing account goes with the organization, so no further
charges are started. Invoices already issued stay in the books. Usage of the current, not yet
invoiced period is not invoiced. The customer record at Stripe or Mollie stays there. An
organization that is read-only for unpaid invoices (`402 billing_read_only`, see
[Usage and billing](usage-and-billing.md#dunning)) can only be deleted by a platform administrator,
from the platform console.

**Audit:** every cascade step writes its own audit entry. The final entry, `organization.delete`,
records the actor, the organization's id, slug and name, whether it cascaded and the counts per
kind. It is kept after the organization is gone (see [Audit log and data retention](audit-and-retention.md)).

## Delete a tenant or an organization on a date

Platform administrators delete a single tenant or a whole organization from the platform console:
at once, or on a date at least one hour ahead.

**Scheduled.** Owners of the organization get an e-mail when the deletion is scheduled, and
another one 24 hours before. If the date is less than a day ahead, they get only the first one.
Until the run starts, both consoles show "Scheduled for deletion" with a countdown, and an
administrator can cancel. After the run starts, a cancel fails with `409 deletion_running`.

**Suspended meanwhile** (on by default, optional):

- The tenant's routes and public buckets leave the gateway.
- Its applications and databases stop. Their volumes and data stay.
- Its API on the tenant surface answers `423 scheduled_for_deletion`. Reading the tenant, the
  organization and the deletion itself still works.

Cancelling ends the suspension. An organization's deletion covers all its tenants.

**At once.** Type the tenant's name (or the organization's slug), then confirm in the opngw app.
This works the same way as the organization deletion above.

**The last tenant.** Deleting an organization's last tenant leaves the organization without
tenants. The console says so before you confirm. Delete the organization instead to remove it as
well.

**On the date** a control plane instance claims the deletion and runs the same cascade as an
organization deletion. For a single tenant, it removes only that tenant's applications,
databases, buckets, DNS records and settings. With several control plane instances only one runs
it. If that instance stops halfway, another one takes over after 15 minutes and finishes.

**API** (platform surface, platform administrators):

| Request | Purpose |
| --- | --- |
| `GET /api/v1/platform/deletions` | Scheduled and running deletions. |
| `GET /api/v1/platform/deletions/preview?tenant_id=…` or `?organization_id=…` | What goes, the name to type, and whether the organization stays. |
| `POST /api/v1/platform/deletions` | `{"tenant_id" \| "organization_id", "at": "<RFC 3339>", "suspend": true}` schedules; `{"…_id", "now": true, "confirm": "<name>", "mfa_challenge": "<id>"}` deletes at once. |
| `DELETE /api/v1/platform/deletions/{id}` | Cancels. |

Members read the deletion that covers them with `GET /api/v1/tenants/{tenant}/deletion` and
`GET /api/v1/organizations/{org}/deletion-schedule`.

**CLI** (after `opngw login --platform`, see
[Sign in as platform administrator](../developers/cli.md#sign-in-as-platform-administrator)):

```sh
opngw platform tenant delete acme/staging --at +2d            # or RFC 3339; suspended until then
opngw platform tenant delete acme/staging --at +2d --no-suspend
opngw platform tenant delete acme/staging --cancel
opngw platform tenant delete acme/staging --now               # type the name, approve in the app
opngw platform deletions
```

`--now` shows the number to approve in the opngw app and waits until you approved or denied it.
In scripts, `--confirm-name <tenant name> --yes` replaces the question; `--yes` alone is refused.

**Audit:** the log records `tenant.delete.schedule`, `tenant.delete.cancel` and `tenant.delete`,
or `organization.delete.schedule`, `organization.delete.cancel` and `organization.delete`.

## Related pages

- [Concepts](../get-started/concepts.md)
- [Members and roles](members-and-roles.md)
- [Moving a tenant](tenant-export.md)
- [Usage and billing](usage-and-billing.md)
