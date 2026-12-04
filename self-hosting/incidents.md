---
title: Incidents
description: What happens when gateways or the control plane fail, and how to respond to compromised credentials, nodes or accounts.
updated: 2026-12-04
audience: operators
tags: [incidents, failover, recovery, security, availability]
---

opngw is built so that the data plane keeps working when parts fail. This page describes what to
expect and what to do.

## Gateway failure

- `opngw-edge`, or an external load balancer that polls `/readyz`, removes a failed gateway after
  failed health checks and sends traffic to the remaining healthy gateways of the region.
- If every gateway of a region fails, traffic fails over to healthy gateways in another region.
  Tenants pinned to a data region get `503` instead, so that no data leaves their region
  ([ADR-0042](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0042-data-regions.md)).

## Control plane outage

Gateways and edges are statically stable:

- They keep serving traffic indefinitely from their last verified signed snapshot in memory, and
  load the persisted snapshot from `state_dir` after a restart.
- Runners keep running their last verified assignment.
- Configuration changes, ACME renewals, new node joins and sign-ins to user directories pause until
  `opngw-control` returns. Traffic records and security events wait in bounded memory buffers and
  are sent after the reconnect.

Restore the control plane from a backup if its host is lost (see
[Backups](backups.md#restore-onto-a-replacement-host)).

## Compromised credential or node

| What | Do |
| --- | --- |
| API key | Revoke it at once in the console under **Access → API keys**; this takes effect without a deployment. Optionally erase its recorded traffic and usage (see [Audit log and data retention](../administrators/audit-and-retention.md#callers-of-your-apis)). |
| Management token (`opngw_pat_…`) | Revoke it under **Settings → Security**. |
| Gateway or edge node | Delete the node in the platform console under **Nodes** and revoke its certificate. Republishing drops it from the cluster membership list, so edges stop forwarding to it and other nodes reject it. |
| Administrator account | End all sessions under **Settings → Sessions** (or as platform administrator), and deactivate the account in the identity provider or through SCIM. |

For error codes that gateways return to clients, see [Errors](../reference/errors.md).
