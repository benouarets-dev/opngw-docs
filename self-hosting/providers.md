---
title: Infrastructure providers
description: Store provider credentials and read provider catalogs for Hetzner Cloud and Proxmox VE in the platform console.
updated: 2026-12-04
audience: operators
tags: [providers, hetzner, proxmox, infrastructure]
---

Infrastructure providers let the platform manage machines for an installation. Today you can store
provider records with sealed credentials and read the choices a provider offers; one-click
deployment of gateways and edges is not available yet.

> [!NOTE]
> Provider support is in progress. Machines are still set up by hand and joined with setup keys
> (see [Nodes](nodes.md)).

## Provider records

Platform administrators manage providers in the platform console. The setup wizard has four steps:
provider, credentials, settings and review.

- Credentials are platform secrets. They are sealed, write-only and never returned or logged; you
  can replace a value or switch the secret a provider uses.
- In the settings step, **Load choices from provider** reads current options through the platform
  API. The API returns only option names and IDs, never a stored credential or the provider's raw
  response.

## Hetzner Cloud

Store a JSON secret:

```json
{"api_token": "…"}
```

The catalog reads locations, server types, system images and project networks from the Hetzner
Cloud API. Network selections save the numeric network ID.

## Proxmox VE

Store a JSON secret:

```json
{"api_token_id": "user@realm!token-name", "api_token_secret": "…"}
```

Set the provider endpoint to its HTTPS origin without a path, for example
`https://pve.example.com:8006`. The catalog reads cluster nodes and the storages configured for VM
images; storage availability can still differ by node. VM provisioning is not available yet.

The control plane only contacts approved origins. List them, comma separated, in the environment of
`opngw-control`:

```sh
OPNGW_PROXMOX_CATALOG_ORIGINS=https://pve.example.com:8006
```

Exact origin matching prevents an address edited in the form from receiving a stored token. The
Proxmox server must present a certificate that the control plane trusts; certificate verification is
never disabled.
