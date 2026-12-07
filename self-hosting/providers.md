---
title: Infrastructure providers
description: Store provider credentials and read provider catalogs for Hetzner Cloud and Proxmox VE, run nodes as containers with the local Docker provider, and set up a Technitium DNS Server or Hetzner DNS as a tenant DNS provider.
updated: 2026-12-07
audience: operators
tags: [providers, hetzner, proxmox, docker, infrastructure, dns, technitium, hetzner-dns]
---

Infrastructure providers let the platform manage machines for an installation: store provider
records with sealed credentials, read the choices a provider offers, and create gateways, edges
and runners through provisioning jobs on the local Docker host or on Hetzner Cloud.

> [!NOTE]
> Proxmox VE can only read its catalog so far; set up machines there by hand and join them with
> setup keys (see [Nodes](nodes.md)).

## Provider records

Platform administrators manage providers in the platform console. The setup wizard has four steps:
provider, credentials, settings and review.

- Credentials are platform secrets. They are sealed, write-only and never returned or logged; you
  can replace a value or switch the secret a provider uses.
- In the settings step, **Load choices from provider** reads current options through the platform
  API. The API returns only option names and IDs, never a stored credential or the provider's raw
  response.

## Provisioning jobs

A provisioning job creates one node. In the platform console, **Infrastructure → Deployments →
Deploy nodes** asks for provider, role, location, size, region and count and then shows each
node's progress; **Drain and remove** takes a node away again. Or request nodes with the platform
API (provider, role
`gateway`, `edge` or `runner`, region, location, size and a count of 1–20):

```sh
curl -X POST https://platform.example.com/api/v1/platform/infrastructure/provisioning-jobs \
  -H 'content-type: application/json' \
  -d '{"provider_id": "…", "role": "gateway", "region": "eu", "location": "local", "size": "small", "count": 2}'
```

The control plane works through each job every 10 seconds:

| State | Meaning |
| --- | --- |
| `requested` | waiting for the worker |
| `creating` | a single-use setup key (valid for one hour) exists; the provider creates the machine |
| `enrolling` | the machine runs; the control plane waits up to 15 minutes for its node to join and report |
| `ready` | the node joined with the job's key and reported |
| `draining` | the node was removed from the edges' gateway list and finishes what is in flight |
| `failed` | something went wrong (`error` says what); cleanup follows |
| `cleaned` | setup key revoked, machine and node deleted |

The node finds the control plane through provider settings, next to the provider's own ones:

| Setting | Meaning | Default |
| --- | --- | --- |
| `sync_endpoint` | sync API the nodes connect to | `https://control:8444` |
| `sync_server_name` | name in the sync API's certificate | host of `sync_endpoint` |
| `sync_ca_pem` | CA that signed the sync API's certificate | the installation's infrastructure CA |
| `images` | node images per role, e.g. `{"gateway": "…"}` | `ghcr.io/benouarets-dev/opngw/<gateway, edge or agent>:<version>` |

On Hetzner Cloud the node starts from cloud-init user data: choose an image with Docker (for
example `docker-ce`) as `image` in the provider settings and a `sync_endpoint` the machine can
reach. The user data holds the setup key, which is single-use and expires after an hour.

`DELETE …/provisioning-jobs/{id}` removes a job's node again: a ready node drains for five minutes
first. Every provider call is in the audit log as `provider.create_machine`,
`provider.list_machines` or `provider.delete_machine`, without credentials or user data.
With node pools (below) you set how many nodes you want instead of requesting each one.

## Node pools

A node pool keeps a number of nodes of one role running: provider, role, region, location, size,
`desired_count` (0–50) and `drain_seconds` (default 300). Provider, role and region are fixed;
change the count to scale.

```sh
curl -X POST https://platform.example.com/api/v1/platform/infrastructure/node-pools \
  -H 'content-type: application/json' \
  -d '{"name": "eu gateways", "provider_id": "…", "role": "gateway", "region": "eu", "location": "fsn1", "size": "cx22", "desired_count": 3}'
```

Every 10 seconds the control plane compares desired and actual state:

- Fewer active jobs than `desired_count`: new provisioning jobs.
- More: nodes that are not serving yet are cancelled first, then the newest ready nodes drain.
  A draining node is unapproved, so the next configuration leaves it out of the edges' gateway
  list; after `drain_seconds` its machine and node are removed.
- Each provider's opngw-labelled machines are listed. A leftover machine of a finished job is
  deleted. A machine with an unknown opngw label may belong to another installation using the
  same account; it is only reported (`provider.orphan` in the audit log), never deleted.
- A ready node whose machine disappeared at the provider fails (`machine_missing`) and is
  replaced.

Delete a pool after setting `desired_count` to 0 and waiting until its nodes are gone. Jobs of a
pool cannot be deleted one by one.

## Hetzner Cloud

Store a JSON secret:

```json
{"api_token": "…"}
```

The catalog reads locations, server types, system images and project networks from the Hetzner
Cloud API. Network selections save the numeric network ID.

## Docker (local socket)

The Docker provider runs gateways, edges and runners as containers on the Docker Engine of the
control plane host. It is single-host, so it suits labs and small installations. It needs no
credentials.

> [!WARNING]
> The control plane talks to the Docker socket, and access to it is root on the host. Only enable
> it on a host you dedicate to opngw.

1. Give the control plane the socket:

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.docker-provider.yml up -d
   ```

2. Add a provider of kind **Docker** in the platform console. Its settings:

   | Setting | Meaning | Default |
   | --- | --- | --- |
   | `socket_path` | Docker socket | `/var/run/docker.sock` |
   | `network` | Docker network the node containers join | `opngw_opngw` (the compose network) |
   | `allow_runner` | allow runner containers, which get the Docker socket themselves | `false` |
   | `docker_gid` | group of the socket for runner containers | none |
   | `images` | node images per role, e.g. `{"gateway": "opngw/gateway:local"}` | the release images |
   | `sync_endpoint` | sync API the nodes connect to | `https://control:8444` |

Each node is one container `opngw-node-<name>` with a volume of the same name for its state. The
containers run like the compose services: read-only root file system, no capabilities,
`no-new-privileges`, restart `unless-stopped`. Sizes are `small` (512 MiB, 0.5 CPU), `medium`
(1 GiB, 1 CPU) and `large` (2 GiB, 2 CPU); the only location is `local`. No ports are published:
the nodes reach the control plane and each other over the Docker network. opngw only lists and
removes containers labelled `com.opngw.resource`.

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

## Technitium DNS Server

A [Technitium DNS Server](https://technitium.com/dns/) can be a tenant's DNS provider, like
Cloudflare: for DNS-01 certificates (also wildcards from [your own ACME directory](pki.md#platform-acme-directory)), the
route records of deployments, [records of every usual type and automatic domain
verification](../developers/dns.md) and [automatic email DNS](../developers/email.md). opngw writes
`opngw-managed:<operation id>` into each record's **Comments** and only changes or deletes records
with its own marker and the value it wrote; Technitium has no record IDs, so opngw derives one
from that marker.

1. **Create a user for opngw.** In the Technitium web console, **Administration → Users → Add
   User**, e.g. `opngw` with a long random password. Do not use the `admin` account: its token
   could change every zone and the server's settings.
2. **Give it the zones.** For every zone opngw may write (e.g. `example.lan`, `app.example.lan`):
   **Zones → the zone → Permissions**, add the user with **View**, **Modify** and **Delete**. The
   user does not need permissions on other sections.
3. **Create a non-expiring API token.** Sign in as that user, then **(user menu) → Create API
   Token** (or as administrator **Administration → Sessions → Create Token** for the user) and
   name it e.g. `opngw`. API tokens do not expire like sign-in sessions; delete the session under
   **Administration → Sessions** to revoke it. Copy the token once.
4. **Allow the server in `control.toml`** (operators only; see
   [Configuration](configuration.md#technitium-dns-servers)):

   ```toml title="control.toml"
   [dns.technitium]
   allowed_urls = ["http://10.0.0.10:5380/"]
   ```

   Restart `opngw-control`. The control plane calls `POST <url>/api/…` with the token in the form
   body, never in the URL. Use `http://` inside a trusted network, or `https://` with a certificate
   from a public CA: the client does not accept self-signed certificates.
5. **Add the provider in the tenant** under **Certificates → Public (ACME) → New DNS provider**,
   provider **Technitium DNS Server**, URL `http://10.0.0.10:5380`, the token as secret and a short
   propagation wait (records are live at once on a single server; use the time your secondaries need
   otherwise). Or through the API:

   ```sh
   curl -X POST "$CONSOLE/api/v1/tenants/$TENANT/dns-providers" \
     -H "Authorization: Bearer $OPNGW_TOKEN" -H 'Content-Type: application/json' \
     -d '{"name":"lan-dns","kind":"technitium","url":"http://10.0.0.10:5380","secret":"<API token>","propagation_seconds":5}'
   ```

The zone of a name is the longest primary (or forwarder) zone the token can see that contains it.
Records opngw creates get a TTL of 60 seconds. If DNS-01 validation should use this server, point
the ACME directory's resolver at it (`[acme_directory] resolver = "10.0.0.10:53"`).

## Hetzner DNS

Zones in Hetzner DNS can be a tenant's DNS provider too (kind `hetzner`), for the same records as
Cloudflare and Technitium: DNS-01 certificates, the route records of deployments, [records of every
usual type](../developers/dns.md) and [automatic email DNS](../developers/email.md). opngw uses the
Hetzner Cloud API (`https://api.hetzner.cloud/v1`), which holds Hetzner's DNS zones; the old DNS
Console API (`dns.hetzner.com`) is not supported. The operator configures nothing: the API address
is fixed.

Hetzner keeps records as record sets per name and type, with a comment per value. opngw writes
`opngw-managed:<operation id>` into the comment of each value it creates, derives the record's ID
from that marker, and only adds or removes its own values: values you created in the same record
set stay as they are.

1. **Create an API token.** In the [Hetzner Console](https://console.hetzner.com/), open the
   project that holds the zones, then **Security → API tokens → Generate API token**, with the
   permission **Read & Write**. A token belongs to one project, so keep opngw's zones in one
   project (or create one provider per project). Copy the token once.
2. **Add the provider in the tenant** under **Certificates → Public (ACME) → New DNS provider**,
   provider **Hetzner DNS**, the token as secret and a propagation wait of about 60 seconds. Or
   through the API:

   ```sh
   curl -X POST "$CONSOLE/api/v1/tenants/$TENANT/dns-providers" \
     -H "Authorization: Bearer $OPNGW_TOKEN" -H 'Content-Type: application/json' \
     -d '{"name":"hetzner-dns","kind":"hetzner","secret":"<API token>","propagation_seconds":60}'
   ```

The zone of a name is the longest primary zone of the project that contains it. Record sets opngw
creates get a TTL of 60 seconds. Rate limits (`429`) and server errors are retried three times with
a growing wait; an error names Hetzner's status and error code, never the token.

> [!WARNING]
> A token in a file on a server (for example for an unattended installation) is read once, sent to
> the control plane, sealed there and then deleted: the control plane never needs the file again,
> and the token is never returned by the API.
