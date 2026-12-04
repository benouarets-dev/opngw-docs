---
title: Audit log and data retention
description: Watch traffic live, search the traffic log, verify the hash-chained audit log offline, set retention periods and answer data subject requests.
updated: 2026-12-04
audience: administrators
tags: [audit, retention, gdpr, privacy, traffic-log, observability]
---

opngw records what passes the gateways and every change anyone makes. This page describes where to
find these records, how to prove that the audit log is complete, how long data is kept and how to
answer requests under the GDPR.

## Live view and traffic log

- **Live view** (**Overview → Live**, or `GET /api/v1/tenants/{tenant}/live?window=60`): requests per
  second, latency percentiles, busiest routes and gateway health in real time. It lags 2 to 4
  seconds.
- **Traffic log** (**Manage → Traffic log**): filter by status class, prefix, API key or request ID.
  Filters are part of the URL, so you can share a view. Every answer of the gateway carries
  `X-Request-Id`; search for it to find one request.
- **Security events** (**Security → Security events**): what rules, the WAF, spam protection and
  request validation found (see [Firewall and WAF](firewall-waf.md)).

![The traffic log with filters for time range, status class and host on the left, a histogram of requests over time, and one row per request with time, status, method, host, path and duration](../assets/screenshots/administrators/traffic-log-light.webp "The traffic log, filtered to server errors")

The traffic log holds no bodies, queries or full client addresses: client IPs are pseudonymized on
the gateway to their `/24` (IPv4) or `/48` (IPv6) network.

## Audit log

**Manage → Audit log** lists every change in the tenant. The audit log is a hash chain: each record
contains the hash of the previous one. Every 10 minutes, when the log has grown, the control plane
signs a checkpoint with its Ed25519 signing key, which lives outside the database. A rewritten chain
therefore no longer matches the signed checkpoints. Background:
[ADR-0037](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0037-audit-checkpoints-and-export.md).

### Export and verify offline

Export the tenant's records with a token that has `audit:read`, and verify them without a server:

```sh
opngw audit export -o audit.jsonl
opngw audit verify -f audit.jsonl --public-key "$OPNGW_AUDIT_KEY"
```

Give `verify` the control plane's public key from a trusted place; platform administrators see it
in the platform console. Without `--public-key` the key inside the file is used, which proves
consistency but not the origin.

A tenant export lets you check each record's hash against its own fields. The chain links records
of all tenants, so the complete chain and its checkpoints are verified with the whole-log export,
which only platform administrators can download. See [CLI reference](../reference/cli.md) for all
options.

## Retention

Retention periods are set per tenant under **Manage → Data retention**
(`GET`/`PUT /api/v1/tenants/{tenant}/retention`):

| Data | Default | Range |
| --- | --- | --- |
| Traffic log | 14 days | 1–90 days |
| Security events | 90 days | 1–365 days |
| Requests per API version | 90 days | 30–400 days |

- Only tenant admins can change the periods, because shortening one deletes data. Editors and
  management tokens cannot.
- Every hour the control plane deletes expired records. Each deletion writes an audit record
  `retention.delete` with the kind, the cutoff and the count; the retention page lists them.
- The audit log is not deleted: it is evidence, and its chain spans all tenants. Quota counters are
  deleted 62 days after their last update.

Background: [ADR-0038](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0038-retention-per-tenant.md).

## Data subject requests

Background: [ADR-0039](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0039-data-subject-rights.md).

### Console accounts

- **Export.** People download everything stored about their account under **Settings → Your data**:
  account, memberships, passkeys (no key material), sessions, management tokens (no secrets) and
  the audit records about them. Platform administrators can export an account on request.
- **Erasure.** People delete their account on the same page by confirming their e-mail address.
  Sessions, passkeys, recovery codes, single sign-on identities, tokens, memberships and
  invitations are deleted; name and address are replaced and the account is disabled. Audit records
  keep a pseudonymous reference to the account ID. The only owner of an organization must hand over
  ownership first.

### Callers of your APIs

To erase the records of one API key or OAuth client, use **Erase recorded data** on the API key, or
`DELETE /api/v1/tenants/{tenant}/credentials/{credential}/data`. It deletes the traffic records,
usage per version and quota counters of that credential, needs a tenant admin and is audited.

> [!CAUTION]
> Erasure cannot be undone.

For the export of such a request, filter the traffic log by the credential.

### People of user directories

People of a [user directory](user-directories.md) download and delete their data themselves on the
directory's account page.

## Compliance material

The repository contains technical and organizational measures, records of processing and an
ISO 27001 / NIS2 / CRA mapping in
[docs/compliance](https://github.com/benouarets-dev/opngw/tree/main/docs/compliance), and the
threat model in
[docs/security/threat-model.md](https://github.com/benouarets-dev/opngw/blob/main/docs/security/threat-model.md).

## Related pages

- [Log export](log-export.md)
- [Organizations and tenants](tenants-and-organizations.md#data-regions)
