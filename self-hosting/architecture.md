---
title: Architecture of an installation
description: The components of a self-hosted opngw installation, how they talk to each other, and which ports they use.
updated: 2026-12-04
audience: operators
tags: [architecture, components, network, ports]
---

An opngw installation separates the **data plane** (edge and gateways that carry traffic) from
the **control plane** (configuration, management API, consoles). This page shows the full topology
you run when you host opngw yourself; how a request travels through it and how applications reach
their data is described in [How opngw works](../get-started/architecture.md). Installing the parts
is described in [Installation](installation.md).

## Overview

```mermaid title="Architecture overview" alt="Clients reach the gateways over HTTPS, optionally through edge load balancers. opngw-control pushes signed snapshots to gateways and assignments to runner, storage and database nodes; consoles, the CLI and Terraform talk to opngw-control over HTTPS. The gateway forwards requests over mTLS to the containers on runner nodes, which pull their images from the internal registry."
flowchart TB
  clients([Clients]) -->|HTTPS| edge[opngw-edge<br/>optional]
  tools([Consoles, CLI, Terraform]) -->|HTTPS| ctl[opngw-control<br/>and opngw-pki]
  edge -->|mTLS| gw[opngw-gateway<br/>per region]
  ctl -.->|signed snapshots| gw
  gw -->|mTLS| runner[Runner nodes<br/>application containers]
  ctl -.->|signed assignments| runner
  ctl -.->|buckets, databases, keys| data[(Storage and<br/>database nodes)]
  runner -->|pull by digest| reg[(Internal image<br/>registry)]
```

- Clients reach the **gateways** directly or through **edge** load balancers behind DNS round
  robin, or through any external load balancer (PROXY protocol).
- The **control plane** is the single source of truth. Edges and gateways hold a gRPC stream to
  its sync API; every change becomes an immutable, signed snapshot that is applied atomically.
- **Runner** nodes run the containers of hosted applications; **database** and **storage** nodes
  keep SQLite databases and buckets. All of them run `opngw-agent` and join with a setup key.

## Components

| Component | Responsibility |
| --- | --- |
| `opngw-edge` | Optional load balancer in front of the gateways. |
| `opngw-gateway` | Data plane: routing, authentication, protection, identity header, forwarding to targets. |
| `opngw-control` | Control plane: management API, sync API for all nodes, provisioning, audit log. |
| `opngw-pki` | Certificate authority (offline root, intermediates), revocation, ACME client and internal ACME server. |
| `opngw-agent` | Node agent: runner for hosted applications, storage and database nodes ([repository](https://github.com/benouarets-dev/opngw-agent)). |
| `opngw-storage`, `opngw-database` | Object storage and SQLite engines ([opngw-storage](https://github.com/benouarets-dev/opngw-storage), [opngw-database](https://github.com/benouarets-dev/opngw-database)). |
| Tenant console | Public web console for tenants ([opngw-console](https://github.com/benouarets-dev/opngw-console)). |
| Platform console | Private web console for operators ([opngw-platform](https://github.com/benouarets-dev/opngw-platform)). |
| Sign-in pages | Hosted pages of user directories ([opngw-login](https://github.com/benouarets-dev/opngw-login)). |
| `opngw` CLI | Command line tool ([opngw-cli](https://github.com/benouarets-dev/opngw-cli)). |
| Terraform / OpenTofu provider | [terraform-provider-opngw](https://github.com/benouarets-dev/terraform-provider-opngw). |

## Principles

- **Control plane ≠ data plane.** Gateways keep working with the last valid snapshot if the
  control plane fails (static stability).
- **Versioned configuration.** Every change produces an immutable, signed snapshot, which gives
  rollback, diff and audit.
- **Push instead of poll.** Updates reach every node within seconds.
- **Default-deny.** A route without an explicit access rule is unreachable.
- **Encrypted everywhere.** mTLS between all internal components.

## Ports and exposure

| Component | Ports (default) | Exposure |
| --- | --- | --- |
| `opngw-edge` (optional) | `:8443` HTTPS, `:9091` admin | Public on `:8443`; `:9091` private only |
| `opngw-gateway` | `:8443` HTTPS, `:80` HTTP-01 (optional), `:8444` edge/gossip mTLS, `:9090` admin | Public (or behind edge / external load balancer); `:9090` private only |
| `opngw-control` | `:8080` tenant API, `:8081` platform API, `:8082` login API, `:8444` gRPC sync | APIs on loopback or a private TLS network; `:8444` reachable by nodes (TLS 1.3) |
| Tenant console | `:3000` | Tenant administrators over HTTPS |
| Platform console | `:3001` | Private network or VPN only |
| Sign-in pages | `:3002` | Only through the gateway, never directly |

> [!WARNING]
> Never expose the admin endpoints (`:9090`, `:9091`) or the platform console and API (`:3001`,
> `:8081`) to the public internet.

The single-host installation (`install.sh`) puts all of this on one server behind the gateway on
ports 80 and 443; see [Installation](installation.md).
