---
title: Monitoring
description: Health probes and Prometheus metrics of gateways and edges, and where to find logs for centralized monitoring.
updated: 2026-12-04
audience: operators
tags: [monitoring, metrics, prometheus, health, probes]
---

Every gateway and edge serves health probes and Prometheus metrics on its admin address. Tenants see
their own traffic in the console's live view and traffic log (see
[Audit log and data retention](../administrators/audit-and-retention.md)).

## Admin endpoints

Gateways serve them on `:9090`, edges on `:9091`, as plain HTTP on an internal interface:

| Endpoint | Answers |
| --- | --- |
| `GET /healthz` | Process liveness (`200 OK`). |
| `GET /readyz` | Readiness: `503` until a verified signed configuration is active; on edges, also until the edge holds its node certificate and at least one gateway is healthy. |
| `GET /metrics` | Prometheus exposition format. |

> [!WARNING]
> Keep the admin addresses internal. Never expose `:9090` or `:9091` to the internet.

Use `/readyz` for load balancer health checks and for rolling upgrades (see [Updates](updates.md)):

```sh
curl -sf http://127.0.0.1:9090/readyz
```

## Metrics

| Metric | Meaning |
| --- | --- |
| `opngw_requests_total` | Requests |
| `opngw_request_duration_seconds` | Request duration |
| `opngw_target_healthy` | Health of targets |
| `opngw_connections` | Open connections |
| `opngw_rejected_connections_total` | Connections rejected by limits |
| `opngw_rejected_connections_per_ip_total` | Connections rejected by the per-address limit |
| `opngw_isolate_host_refused_total` | Requests refused with `503 isolate_host_busy` by pool: their isolate host had 256 requests in flight |
| `opngw_auth_failures_total` | Failed authentications |
| `opngw_tls_handshake_failures_total` | Failed TLS handshakes |

## Control plane

- `opngw-control` logs `opngw-control started` after a successful start.
- `GET /api/v1/audit/verify` checks the audit chain and every signed checkpoint and reports the
  first problem, if any.

## Logs for a SIEM

Tenant administrators send traffic logs, security events and audit records to webhooks, syslog over
TLS or OTLP themselves (see [Log export](../administrators/log-export.md)).
