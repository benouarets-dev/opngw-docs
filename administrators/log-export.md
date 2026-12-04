---
title: Log export
description: Send a tenant's traffic log, security events and audit records to webhooks, syslog servers and OpenTelemetry collectors.
updated: 2026-12-04
audience: administrators
tags: [logs, export, siem, syslog, otlp, webhooks]
---

A tenant's traffic log, security events and audit records can be sent to your SIEM or log
platform. Tenant admins set up destinations in the console under **Manage → Log export → New
destination**. Background:
[ADR-0040](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0040-log-export.md).

## Destinations

| Kind | Endpoint | Format |
| --- | --- | --- |
| Webhook | `https://logs.example.com/opngw` | JSON batches, HMAC-signed |
| Syslog | `tls://syslog.example.com:6514` | RFC 5424 over TLS (RFC 5425 framing) |
| OTLP | `https://otel.example.com:4318/v1/logs` | OTLP/HTTP, JSON encoding |

New records go out every few seconds, at least once. Deduplicate by `id` (traffic, security
events) or `seq` (audit). A failing destination shows its error in the console and is retried with
growing pauses.

For tenants pinned to a data region, the export reads the records from the gateways of the region;
they pass through the control plane without being stored (see
[Organizations and tenants](tenants-and-organizations.md#data-regions)).

## Webhook body

```json
{"tenant_id": "…", "stream": "traffic", "records": […]}
```

`stream` is `traffic`, `security_events` or `audit`. The records look like those of the management
API (`/traffic`, `/security-events`, `/audit`; see [Management API](../reference/api/index.md)).

## Verify webhook signatures

Each request carries `x-opngw-signature: t=<unix time>,v1=<hex>`. `v1` is HMAC-SHA-256 over
`<t>.<raw body>` with the signing key shown when you created the destination. Verify over the raw
body, compare in constant time, and reject requests whose `t` is older than a few minutes:

```js
import crypto from "node:crypto"

export function verify(secret, header, rawBody) {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? "")
  if (!match || Math.abs(Date.now() / 1000 - Number(match[1])) > 300) return false
  const expected = crypto.createHmac("sha256", secret).update(`${match[1]}.`).update(rawBody).digest()
  return crypto.timingSafeEqual(expected, Buffer.from(match[2], "hex"))
}
```

## Related pages

- [Audit log and data retention](audit-and-retention.md)
- [Monitoring](../self-hosting/monitoring.md)
