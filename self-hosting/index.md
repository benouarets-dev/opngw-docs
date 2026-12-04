---
title: Self-hosting
description: Install, configure, scale, monitor, back up and update opngw on your own servers.
updated: 2026-12-04
audience: operators
tags: [overview, self-hosting, operations]
---

The rest of this documentation describes the managed service at opngw.com. This area is for
running opngw on your own servers instead: installing the control plane and the nodes, keeping the
keys safe, watching the health of the installation, backing it up and updating it, and administering
it in the private **platform console**. Everything inside a tenant (applications, data, security,
people) works the same as on the managed service and is covered in the other areas.

On your own installation, use your console's address wherever the other areas name
`app.opngw.com`, `registry.<domain>` instead of `registry.opngw.com`, and install the CLI from
your console:

```sh
curl -fsSL https://<your-console>/cli/install | sh
opngw login --server https://<your-console>
```

For a picture of the components and how they talk to each other, read
[Architecture of an installation](architecture.md) first.

## Components

| Component | Default ports | Exposure |
| --- | --- | --- |
| `opngw-edge` (optional) | `:8443` HTTPS, `:9091` admin | Public on `:8443`; `:9091` private only |
| `opngw-gateway` | `:8443` HTTPS, `:80` HTTP-01 (optional), `:8444` edge mTLS, `:9090` admin | Public (or behind `opngw-edge` or a load balancer); `:9090` private only |
| `opngw-control` | `:8080` tenant API, `:8081` platform API, `:8082` sign-in API, `:8444` sync API | `:8080`, `:8081`, `:8082` on loopback or a private network with TLS; `:8444` reachable by the nodes (TLS 1.3) |
| Tenant console | `:3000` | Tenant administrators over HTTPS |
| Platform console | `:3001` | **Private network or VPN only** |
| Sign-in pages | `:3002` | Only through `opngw-gateway`, never directly |

Runners, storage nodes and database nodes run `opngw-agent` and join the control plane like
gateways (see [Nodes](nodes.md)).

## Get started

- [Installation](installation.md): one server with `install.sh`, Docker Compose, Linux packages, and
  load balancers.
- [Configuration](configuration.md): the essential settings of `control.toml`.
- [Updates](updates.md): update an installation and roll back.
- [Releases](releases.md): how releases are built and how to verify them.

## Cluster

- [Nodes](nodes.md): join gateways and edges, staged rollouts, node identities.
- [Runners](runners.md): hosts that run hosted applications.
- [Data nodes](data-nodes.md): object storage, SQLite databases and the image registry.
- [Infrastructure providers](providers.md): provider records and catalogs for Hetzner Cloud and
  Proxmox VE.

## Security

- [Security hardening](security.md): first setup, hardening checklist and network boundaries.
- [PKI](pki.md): the certificate authorities, the offline root key, node identities, CRLs and OCSP.

## Day-to-day operations

- [Monitoring](monitoring.md): health probes and Prometheus metrics.
- [Backups](backups.md): back up, verify and restore the control plane.
- [Incidents](incidents.md): failure scenarios and recovery.
