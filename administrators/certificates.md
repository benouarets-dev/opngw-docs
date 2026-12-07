---
title: Certificates
description: Request public certificates for your hosts through ACME, issue target and client certificates from the tenant CA, and secure the connection from gateways to targets with mTLS.
updated: 2026-12-07
audience: administrators
tags: [certificates, tls, acme, mtls, lets-encrypt, dns-01]
---

opngw issues and renews the certificates of a tenant: public certificates for the hosts that clients
reach, and certificates from the installation's own CA for the connection between gateways and your
targets. This page covers what tenant administrators do. How the CAs are set up and protected is
described in [PKI](../self-hosting/pki.md). Background:
[ADR-0012](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0012-pki.md),
[ADR-0013](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0013-acme-client.md),
[ADR-0014](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0014-internal-acme-server.md).

## Overview

| Connection | Certificate | Issued by | Lifetime | Renewal |
| --- | --- | --- | --- | --- |
| Client → gateway | Public listener certificate | Public ACME CA (for example Let's Encrypt) | CA's choice (90 days) | Automatic when a third is left |
| Gateway → target | Gateway client certificate | Tenant CA | 30 days | Automatic when a third is left |
| Gateway → target | Target certificate from the console | Tenant CA | up to 397 days (default 90) | Manual |
| Gateway → target | Target certificate through the [internal ACME server](internal-acme.md) | Tenant CA | 30 days | The target's ACME client |
| API consumer → gateway | Client certificate from the console | Tenant CA | up to 397 days (default 90) | Manual |

Rules that hold for every certificate:

- **Names always come from opngw, never from a CSR.** From a CSR only the public key is used, and its
  signature is checked (proof of possession).
- **The control plane never stores private keys of leaf certificates**, with one exception: keys of
  public listener certificates must reach every gateway, so they are kept sealed.
- **Everything is audited**, for example `certificate.issue`, `certificate.revoke` and
  `public_certificate.*`.

## Public certificates for your hosts

For host names that clients reach over the internet. Hosted applications need no request: opngw
obtains certificates for every route host of a live application, through HTTP-01 for a host and
through the tenant's DNS provider for a wildcard such as `*.example.com`.

### Request a certificate

In the console open **Certificates → Public certificates**, or call the API with a token that has
`config:write`:

```sh
curl -s -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/public-certificates" \
  -H "Authorization: Bearer $OPNGW_TOKEN" -H "Content-Type: application/json" \
  -d '{"hosts": ["api.example.com"]}'
```

The request is checked:

- The installation has an ACME client configured (ask your operator).
- 1 to 20 fully qualified names; wildcards (`*.example.com`) only with `dns-01`.
- **Every name is the host of one of the tenant's own routes.** All tenants' DNS points at the same
  gateways, so a passed HTTP-01 check alone does not prove which tenant owns a name. A wildcard
  `*.example.com` needs a route host directly below `example.com`.
- The validation method: `"challenge": "http-01"` (default), `"tls-alpn-01"` or `"dns-01"` with
  `"dns_provider_id"`.
- No name is already part of another certificate.

The certificate starts as `pending` (`202 Accepted`) and becomes `valid` once issued.

### What happens next

1. The control plane orders the certificate at the ACME CA with an account per directory.
2. It publishes the challenges to every gateway and tells the CA to validate only after the
   gateways have the new configuration.
3. The CA validates, the control plane generates a fresh key, finalizes the order and downloads the
   chain.
4. The chain goes to every gateway; each gateway fetches the key once over its authenticated
   connection and stores it with file mode `0600`.
5. Per TLS handshake the gateway picks a certificate by SNI: exact host, then `*.parent` wildcard,
   then the gateway's default certificate. Certificates are swapped without a restart.
6. When two thirds of the lifetime have passed, the steps repeat with a new key.

A failure is stored as `last_error` and shown in the console. A valid certificate stays in use, and
the next attempt follows after 15 minutes.

> [!TIP]
> Test against the CA's staging directory first; production rate limits are strict.

**Delete** (`DELETE …/public-certificates/{id}`) removes a certificate; its hosts fall back to the
default certificate. Public certificates cannot be revoked through opngw: delete them and let them
expire.

### Validation methods

| Method | Needs | Wildcards | How |
| --- | --- | --- | --- |
| `http-01` | Port 80 on the gateways | no | Every gateway answers `GET /.well-known/acme-challenge/<token>`; other plain HTTP requests get `308` to HTTPS. |
| `tls-alpn-01` | Port 443 | no | Every gateway answers TLS handshakes with ALPN `acme-tls/1` for the host with a validation certificate. |
| `dns-01` | A DNS provider of the tenant | yes | The control plane writes `_acme-challenge.<name>` TXT records, waits the propagation time, lets the CA validate and removes the records. |

Background: [ADR-0018](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0018-acme-dns01-tls-alpn01.md).

### DNS providers

For `dns-01`, create a DNS provider under **Certificates → Public (ACME) → New DNS provider**, or
with `POST /api/v1/tenants/{tenant}/dns-providers`:

```json
{ "name": "cloudflare-prod", "kind": "cloudflare", "secret": "<API token>", "propagation_seconds": 30 }
```

```json
{ "name": "own-dns", "kind": "webhook", "url": "https://dns-hook.example.com/acme", "secret": "<bearer token>" }
```

```json
{ "name": "lan-dns", "kind": "technitium", "url": "http://10.0.0.10:5380", "secret": "<API token>", "propagation_seconds": 5 }
```

```json
{ "name": "hetzner-dns", "kind": "hetzner", "secret": "<API token>", "propagation_seconds": 60 }
```

- `cloudflare`: an API token with **Zone → DNS → Edit** for the zones. The zone is found by walking up
  the name.
- `webhook`: the control plane calls `POST {url}/present` and `POST {url}/cleanup` with
  `{"fqdn": "_acme-challenge.example.com.", "value": "<TXT value>"}` and, if a secret is set,
  `Authorization: Bearer <secret>`. Any `2xx` answer is success. The URL must start with a prefix
  your operator allows.
- `technitium`: a [Technitium DNS Server](../self-hosting/providers.md#technitium-dns-server):
  the base URL of its web service and an API token of a user that may edit the zones. The zone is
  the longest primary zone the token can see that contains the name. The URL must start with a
  prefix your operator allows in `[dns.technitium] allowed_urls`.
- `hetzner`: [Hetzner DNS](../self-hosting/providers.md#hetzner-dns) through the Hetzner Cloud
  API, with an API token of the Hetzner Console project that holds the zones (**Read & Write**).
  No URL. The zone is found by walking up the name.
- Cloudflare, Technitium and Hetzner providers also create the route records of deployments and the
  records of [automatic email DNS](../developers/email.md); webhooks answer DNS-01 only. opngw
  marks every record it creates with `opngw-managed:<operation id>` in the record's comment and
  only ever changes or deletes records with its own marker and the value it wrote.
- Credentials are sealed and never returned. A provider that a certificate uses cannot be deleted.

## Target and client certificates from the console

For targets of pools with mTLS, or for API consumers that authenticate with a client certificate.

1. A person with configuration write permission opens **Certificates**, or calls
   `POST /api/v1/tenants/{tenant}/certificates`:

   ```json
   { "profile": "server", "common_name": "orders", "names": ["orders.internal", "10.0.0.7"],
     "validity_days": 90, "csr": null, "pkcs12_password": null }
   ```

   - `profile`: `server` (server authentication) or `client` (client authentication).
   - `names`: DNS names and IP addresses; `validity_days`: 1 to 397, default 90.
   - **With `csr`** (PEM), the key stays with you; only the public key is used.
   - **Without `csr`**, opngw generates a key pair (ECDSA P-256) and returns it **once**; with
     `pkcs12_password` (at least 8 characters) also as PKCS#12.

2. The tenant CA signs the certificate. The answer contains the certificate, the chain (leaf and
   tenant CA), the root, and the key or PKCS#12 if generated. opngw stores the certificate, not the
   key.
3. Install the chain and key on the target. Trust the **root** for incoming client certificates if
   the target authenticates the gateway (recommended).
4. Later, download it again without the key (`GET …/certificates/{serial}/pem`), or revoke it with
   **Revoke** (`POST …/certificates/{serial}/revoke`). A revocation shows up in the tenant CRL and
   immediately in OCSP.

Renewal is manual: issue a new certificate. For automatic renewal use the
[internal ACME server](internal-acme.md).

## mTLS from gateways to targets

Mark a pool with `tls` and the gateway connects to its targets over TLS 1.3, verifies them against
the opngw root and presents its own client certificate:

```yaml title="opngw-config.yaml"
format: 1
pools:
  - name: orders
    targets: ["orders.internal:8443"]
    tls: true
```

The gateway's client certificate is fully automatic: each gateway generates its key locally, gets a
30-day certificate from the tenant CA and renews it when a third of its lifetime is left. Open
connections finish with the old certificate. If issuance fails, traffic to plain pools is
unaffected and the gateway retries hourly.

The target needs:

1. A server certificate for exactly the name in `targets`, from the console or the
   [internal ACME server](internal-acme.md).
2. The opngw root as trust anchor for client certificates, **required**, so only gateways connect.

mTLS proves that a gateway connects. It does not replace verifying the
[identity header](../developers/identity-header.md).

## Check a certificate

```sh
openssl s_client -connect api.example.com:443 -servername api.example.com </dev/null 2>/dev/null |
  openssl x509 -noout -subject -issuer -enddate -ext subjectAltName
```

| Symptom | Cause |
| --- | --- |
| Self-signed certificate for a host | No valid public certificate yet; look at `last_error`. |
| `503` `no_healthy_target` after `tls: true` | The target has no certificate for its name, or does not trust the root. |
| Issuing rejected | The host is not the host of a route, or the name is not a target. |

> [!WARNING]
> Never turn off certificate verification to get past an error.

## Related pages

- [Internal ACME server](internal-acme.md)
- [PKI](../self-hosting/pki.md)
