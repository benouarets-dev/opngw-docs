---
title: Security hardening
description: Complete the first setup, harden a production installation and keep the network boundaries between public, private and admin interfaces.
updated: 2026-12-05
audience: operators
tags: [security, hardening, network, setup, passkeys]
---

This page lists what to do after an installation and which interfaces must stay private. The full
threat model is in the repository:
[docs/security/threat-model.md](https://github.com/benouarets-dev/opngw/blob/main/docs/security/threat-model.md).

## First setup

1. Read the one-time `setup_token` from the control plane's log (`install.sh` prints it):

   ```sh
   docker compose logs control | grep setup_token
   ```

   It is logged once, when it is created, and stays valid across restarts until the first
   administrator exists; only its SHA-256 is stored. `docker compose exec control opngw-control
   setup-token --rotate` replaces it and prints the new one (on the host only: there is no API for
   it before the first user exists). The setup deletes it.

2. Open `/setup` on the **platform console** and enter the token. Register a hardware or platform
   passkey.
3. Store the generated recovery codes in an offline password manager.
4. Create the first organization and tenant (see
   [Organizations and tenants](../administrators/tenants-and-organizations.md)).

## Hardening checklist

1. **Initialize the PKI.** In the platform console under **Nodes**, set up the root, infrastructure
   and tenant CAs, unless `auto_setup` did it (see [PKI](pki.md)).
2. **Move the root key offline.** Export the root CA as a password-protected PKCS#12 file and store
   it offline on two separate encrypted media. This deletes the root key from the control plane and
   publishes a root CRL valid for one year. Bring the key online before the CRL expires to sign a
   fresh one (see [PKI](pki.md#take-the-root-key-offline)).
3. **TLS everywhere.** Serve the tenant console, the platform console and the sign-in pages over
   HTTPS, so that `__Host-` cookies, WebAuthn and HSTS work in every browser. Set `public_origin` and
   `platform.public_origin` to exact `https://` origins.
4. **Lock down files.** `signing_key`, `pki.master_key` and `control.db` must have mode `0600`, be
   owned by the `opngw` service user and live on an encrypted file system.
5. **Keep admin interfaces private.** See the network boundaries below.
6. **Isolate hosted applications.** Run `opngw-firewall.service` on every runner (see
   [Runners](runners.md#host-firewall)).
7. **Back up** the three files that make up the control plane's state (see [Backups](backups.md)).
8. **Bind administrators to single sign-on** if your organization has an identity provider (see
   [Members and roles](../administrators/members-and-roles.md#single-sign-on-for-members)).

## Network boundaries

| Interface | Port (default) | Exposure |
| --- | --- | --- |
| Gateway and edge HTTPS | `:8443` (behind `:443`) | Public |
| Gateway HTTP for ACME HTTP-01 | `:80` | Public, only if needed |
| Sync API | `:8444` | Reachable by the nodes; TLS 1.3 |
| Tenant console | `:3000` | Tenant administrators over HTTPS |
| Tenant API | `:8080` | Loopback, or a private network with TLS |
| Sign-in API and sign-in pages | `:8082`, `:3002` | Private; the pages are reached only through the gateways |
| Platform console and platform API | `:3001`, `:8081` | **Private network or VPN only** |
| Gateway and edge admin | `:9090`, `:9091` | **Private only** |

> [!CAUTION]
> Never expose the admin endpoints (`:9090`, `:9091`) or the platform console and API (`:3001`,
> `:8081`) to the internet. With `install.sh`, use `--no-platform-letsencrypt` to keep the platform
> console on a local address and reach it through a VPN such as WireGuard.

The containers built by opngw run as a non-root user on distroless base images. The Compose examples
run every service with a read-only root file system, no capabilities and `no-new-privileges`; the
systemd units are hardened as well.

## Report a vulnerability

Do **not** report security vulnerabilities through public issues, pull requests or discussions. Use
GitHub Private Vulnerability Reporting in the
[`benouarets-dev/opngw`](https://github.com/benouarets-dev/opngw) repository (**Security → Report a
vulnerability**). Include the affected component and version, a description, steps to reproduce and
your assessment of the impact.

| Step | Target |
| --- | --- |
| Acknowledgement | within 3 business days |
| Initial assessment | within 10 business days |
| Fix and coordinated disclosure | by agreement, usually within 90 days |

Until release 1.0 there are no supported versions; security fixes land on `main`. The full policy is
in [SECURITY.md](https://github.com/benouarets-dev/opngw/blob/main/SECURITY.md).
