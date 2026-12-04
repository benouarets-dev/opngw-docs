---
title: Internal ACME server
description: Let targets of mTLS pools fetch and renew their certificates from the tenant CA with certbot, lego or any other ACME client.
updated: 2026-12-04
audience: administrators
tags: [acme, certificates, mtls, certbot, lego]
---

Targets of pools with mTLS (`tls`) need a server certificate from the tenant CA. Instead of copying
one from the console, let the target fetch and renew it with standard tooling such as certbot, lego,
Caddy or cert-manager. The control plane runs an ACME server per tenant for this. Background:
[ADR-0014](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0014-internal-acme-server.md).

## Prerequisites

- The installation has a public URL for its PKI and the CA is set up (see
  [PKI](../self-hosting/pki.md)).
- The target's name or IP address is a target of a pool of the tenant, for example
  `orders.internal:8443`.
- The target trusts the control plane's TLS certificate (for certbot: `REQUESTS_CA_BUNDLE`).

## Set up a target

1. In the tenant console open **Certificates → Internal ACME server** and create a binding key
   (`POST /api/v1/tenants/{tenant}/acme-server/eab-keys` with `{ "name": "orders team" }`). Copy the
   directory URL, the key ID and the HMAC key; they are shown once.
2. Run your ACME client with these values, for example certbot:

   ```sh
   certbot certonly --standalone \
     --server https://control.example.com/acme/<tenant>/directory \
     --eab-kid <key id> --eab-hmac-key <hmac key> \
     -d orders.internal
   ```

   or lego:

   ```sh
   lego --server https://control.example.com/acme/<tenant>/directory \
     --eab --kid <key id> --hmac <hmac key> --email ops@example.com \
     --domains orders.internal --http run
   ```

3. Configure the target with the issued certificate, and with the root CA (**Certificates**) as
   trust anchor for client certificates.
4. Keep the client's renewal timer running (for example `certbot renew`) and reload the server after
   a renewal. Certificates last 30 days.

## How it works

1. **Account.** The ACME client creates an account with its own key (ES256, ES384, EdDSA or RS256)
   and the external account binding, signed with the HMAC key. The account belongs to the binding
   key's tenant.
2. **Order.** The client orders DNS names and IP addresses. Every identifier must be a target in
   one of the tenant's pools (the host part of `host:port` counts); otherwise the order is rejected
   with `rejectedIdentifier`. Wildcards are rejected.
3. **Authorization by policy.** The order is ready at once. No challenge server is contacted:
   internal targets are usually not reachable from the control plane, and the binding key plus the
   pool configuration already decide what may be issued. Clients that insist on a challenge plugin
   (`--standalone`, `--http`) never actually use it.
4. **Finalize.** The tenant CA issues a server certificate for 30 days with exactly the order's
   names (the first name is the common name). It is recorded and audited like a certificate issued
   in the console.
5. **Renewal.** The client's own timer repeats the order.

## End access

Delete the binding key: its accounts are deleted and further orders fail. Certificates that were
already issued stay valid until you revoke them on the **Certificates** page.

## Related pages

- [Certificates](certificates.md)
- [PKI](../self-hosting/pki.md)
