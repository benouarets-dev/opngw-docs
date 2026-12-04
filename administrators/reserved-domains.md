---
title: Reserved domains
description: Keep the installation's own domains for the platform's organizations, mark the organization that runs your own services, and find hosts claimed before a domain was reserved.
updated: 2026-12-04
audience: administrators
tags: [domains, platform, organizations, routes, certificates, email]
---

An installation's own domains (for the managed service, `opngw.com` and every name below it)
belong to the operator. Platform administrators keep them for **platform organizations**: every
other organization is refused when it claims a host under a reserved domain. Background:
[ADR-0113](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0113-reserved-domains-and-ci-deploys.md).

## Which domains are reserved

Without a setting, opngw reserves the parent domains of the installation's own hosts: the tenant
console (`public_origin`), every `[[platform_route]]` and the registry. The parent is the host
without its first label when it has three or more labels:

| Host in `control.toml` | Reserved |
| --- | --- |
| `app.opngw.com` | `opngw.com` |
| `console.example.co.uk` | `example.co.uk` |
| `opngw.com` | `opngw.com` |
| `localhost:3000`, `127.0.0.1`, `*.localhost`, `*.test` | nothing |

A reserved domain covers itself and every name below it. A wildcard covers it too: with
`opngw.com` reserved, `*.com` is refused.

Change the list in the platform console under **Reserved domains**: one domain per line. **Use
defaults** goes back to the derived list; an empty list reserves nothing. The change is recorded
in the audit log (`platform.reserved_domains.set`).

## Mark your own organization

Organizations that run the installation's own services (the website, the status page, the
documentation) must be marked, or their new routes and deployments under the reserved domains are
refused like everyone else's:

1. Open the platform console › **Organizations** › your organization.
2. Under **Platform organization**, choose **Mark as platform organization** and confirm.

The organizations list shows a **Platform** badge. Only platform administrators can mark or unmark
an organization (`PUT /api/v1/platform/organizations/{org}/platform`), and every change is audited
(`organization.platform.set`).

## Where claims are refused

Tenants of other organizations get `403` with the error `reserved_domain` and a message naming the
host and the reserved domain:

- routes (console, API, `opngw config apply` and the OpenAPI import),
- applications: creating them, storing `opngw.yaml`, and every deployment, including pushes and
  previews of pull requests (route hosts and the `sign_in.domain` of user directories),
- user directories (sign-in domain),
- public certificates and DNS names of certificates from the tenant CA,
- email sending domains (and so email routing),
- DNS zones,
- verified domains of organizations.

## Hosts claimed before a domain was reserved

Existing routes, applications and other resources are never deleted. **Reserved domains** lists
every host of an organization that is no platform organization under a reserved domain, with the
organization, tenant, kind and id. Ask the organization to move, or mark it as a platform
organization when it belongs to you.

## Related pages

- [Organizations and tenants](tenants-and-organizations.md)
- [Certificates](certificates.md)
- [Audit log and retention](audit-and-retention.md)
