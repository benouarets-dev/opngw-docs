---
title: PKI
description: Set up opngw's certificate authorities, take the root key offline, and how node identities, CRLs and OCSP work.
updated: 2026-12-05
audience: operators
tags: [pki, certificates, ca, crl, ocsp, security]
---

opngw runs its own certificate authorities for node identities and for mTLS between gateways and
targets. This page describes the setup and protection of the CAs. How tenants request certificates
is described in [Certificates](../administrators/certificates.md). Background:
[ADR-0012](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0012-pki.md).

## Prerequisites in `control.toml`

```toml title="control.toml"
[pki]
master_key = "/var/lib/opngw/pki-master.key"   # created on first start, mode 0600
public_url = "https://control.example.com"     # CRL distribution point, OCSP, ACME server base URL
# auto_setup = true                            # create the CAs on the first start

[acme]                                          # only for public listener certificates
directory = "https://acme-v02.api.letsencrypt.org/directory"
contact = ["mailto:ops@example.com"]
accept_terms = true
```

Gateways that serve public certificates through HTTP-01 need `listener.http_address = "0.0.0.0:80"`
in `gateway.toml`.

Private keys are sealed with AES-256-GCM under the master key. The record ID is bound as associated
data, so a sealed value cannot be moved to another record.

> [!WARNING]
> Without the master key, sealed CA keys and secrets cannot be read. Back it up with the database
> (see [Backups](backups.md)).

## Set up the CAs

A platform administrator chooses **Set up certificate authority** in the platform console under
**Nodes** (API `POST /api/v1/pki/setup`). This is possible only once. With `[pki] auto_setup = true`
the control plane does it on its first start.

The control plane generates:

| CA | Key | Lifetime | Signs |
| --- | --- | --- | --- |
| Root CA | ECDSA P-384 | 10 years | Only CAs (path length 1) |
| Infrastructure CA | ECDSA P-256 | 3 years | Node identities |
| Tenant mTLS CA | ECDSA P-256 | 3 years | Target, client and gateway client certificates |

All three keys are sealed. The certificates are public at `GET /api/v1/pki/ca/{id}`. From the next
snapshot on, gateways trust the root for target certificates.

## Take the root key offline

The root key is only needed to sign intermediates and the root CRL, so it should not live in the
control plane. Do this right after setup.

1. In the platform console under **Nodes**, choose **Take the root key offline**. Enter a password
   (at least 12 characters) twice and confirm that you will store it safely. API:
   `POST /api/v1/pki/ca/root/offline` with `{ "password": "…" }`.
2. In one audited transaction, the control plane signs a **root CRL valid for one year** with the
   current revocations, exports root certificate and key as **PKCS#12** (PBES2/AES-256,
   HMAC-SHA256), and deletes the sealed root key.
3. The browser offers `opngw-root-ca.p12` **once**. Store the file and the password separately, for
   example on two encrypted offline media and in a password manager.

> [!CAUTION]
> Without both the file and the password, the root key is lost. Existing certificates keep working,
> but the root CRL cannot be renewed and no new intermediate can be signed.

While the key is offline, `GET /api/v1/pki/crl/root` serves the stored CRL and the console shows its
expiry (**root CRL valid until …**). Issuance of tenant and node certificates continues unchanged.

Inspect the file with OpenSSL:

```sh
openssl pkcs12 -in opngw-root-ca.p12 -nokeys
```

### Bring the root key online

Before the root CRL expires, or to revoke or sign an intermediate, bring the key online: **Nodes →
Bring the root key online** with file and password (API `POST /api/v1/pki/ca/root/online` with
`{ "pkcs12_base64": "…", "password": "…" }`). The control plane accepts it only if the certificate
equals the stored root and the key belongs to it. Afterwards the root CRL is signed on request again
(24 hours validity). Take the key offline again when you are done; this produces a new file.

## Node identities

Nodes get identities from the infrastructure CA automatically:
`spiffe://opngw/<edge|gateway>/<node id>`, valid for 14 days and renewed when a third is left.
Edges and gateways accept each other only if the other node is in the current node list. See
[Nodes](nodes.md#node-identities).

The gateway's client certificate towards targets comes from the tenant CA, lasts 30 days and is
renewed the same way. Static setups without a control plane use `[upstream_tls] ca`, `cert` and `key`
in `gateway.toml`.

## Revocation and CRLs

- Tenant certificates are revoked in the console or with
  `POST /api/v1/tenants/{tenant}/certificates/{serial}/revoke`.
- CRLs are public: `GET /api/v1/pki/crl/{root|infra|tenant}` (DER, `Cache-Control: max-age=300`),
  signed on request with 24 hours validity and an increasing CRL number. While the root key is
  offline, the root CRL is the stored one (one year).
- Issued certificates point to `{public_url}/api/v1/pki/crl/tenant` (CRL distribution point) and to
  the OCSP responder `{public_url}/api/v1/pki/ocsp/tenant` (authority information access).
- Public listener certificates are not revoked through opngw; delete them and let them expire.

## OCSP

The control plane answers OCSP requests (RFC 6960) for the CAs whose key is online:

- `POST /api/v1/pki/ocsp/{infra|tenant}` with an `application/ocsp-request` body, or
  `GET /api/v1/pki/ocsp/{infra|tenant}/{base64 request}` (cacheable for 5 minutes).
- Answers are signed by the issuing CA and valid for 4 hours; a nonce in the request is echoed.
- `good` means issued by this CA and not revoked, `revoked` comes with the revocation time,
  `unknown` means not issued by this CA. The offline root answers `unauthorized`; use its CRL.
- A revocation is visible in OCSP immediately, without a deployment.

Check a certificate by hand:

```sh
curl -so tenant.pem https://control.example.com/api/v1/pki/ca/tenant
curl -so root.pem https://control.example.com/api/v1/pki/ca/root
openssl ocsp -issuer tenant.pem -cert orders.pem \
  -url https://control.example.com/api/v1/pki/ocsp/tenant \
  -CAfile root.pem -verify_other tenant.pem
# Response verify OK
# orders.pem: good
```

## Platform ACME directory

Installations without a public CA can serve their own ACME directory (`[acme_directory]`, see
[Configuration](configuration.md#own-acme-directory) and
[ADR-0114](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0114-platform-acme-directory.md)).
Its certificates come from a fourth CA, the *listener* intermediate ("opngw public listener CA")
under the root:

- The listener CA is created when the directory issues its first certificate. The root key must be
  online then; afterwards it can be taken offline again.
- Certificates are valid for 30 days by default and renewed by their clients at about two thirds.
  They are listed with the other platform certificates, and the listener CA's CRL and OCSP cover
  them.
- Clients revoke through ACME (`revokeCert`) with the ordering account or the certificate's key.
- The directory's own TLS certificate comes from the infrastructure CA, like the sync API's.

To trust the installation's certificates, install its **root CA** on the devices and in the
browsers that use it: download it in the platform console under **PKI**, from
`/api/v1/pki/ca/root`, or copy `.opngw/config/sync-ca.pem` from the host. That one root covers the
consoles, the registry, tenant routes and the ACME directory itself.

## Where things are stored

| Item | Location | Protection |
| --- | --- | --- |
| CA keys | Control plane database (`certificate_authorities`) | Sealed with the master key |
| Root key while offline | Your PKCS#12 file | Your password |
| Issued certificates (no keys) | Database (`certificates`) | Public data |
| Public listener keys, ACME account | Database (`public_certificates`, `acme_account`) | Sealed |
| EAB HMAC keys of the internal ACME server | Database (`acme_eab_keys`) | Sealed |
| Accounts, orders and authorizations of the platform ACME directory | Database (`platform_acme_*`) | Public keys only |
| Gateway client key | `state_dir/upstream-client.key` on the node | File mode `0600` |
| Public listener keys on gateways | `state_dir/listener/*.key` | File mode `0600` |
| Node identity key | `state_dir/node-identity.key` | File mode `0600` |

Every PKI action is audited: `pki.setup`, `pki.root_offline`, `pki.root_online`, `certificate.issue`,
`certificate.revoke`, `public_certificate.*`, `acme_account.create` and `acme_eab_key.*`.
