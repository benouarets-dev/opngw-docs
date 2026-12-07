---
title: Data nodes
description: Run storage nodes, database nodes and the organizations' image registry, with install.sh or on other hosts, and configure quotas and backups.
updated: 2026-12-07
audience: operators
tags: [storage, databases, registry, nodes, backups, quotas, replication]
---

Data services keep tenant data on dedicated nodes: **storage nodes** serve S3-compatible object
storage, **database nodes** serve SQLite databases, and the control plane serves each
organization's **image registry** in front of an internal registry. The control plane owns buckets,
databases, keys and tokens and hands them to the nodes.

How developers use these services is described in [Object storage](../developers/storage.md),
[Databases](../developers/databases.md), [Image registry](../developers/registry.md) and
[Bindings](../developers/bindings.md).

## With `install.sh`

The single-host installation runs a storage node (`storage` service), a database node (`database`
service) and the registry; the nodes join by themselves.

- **Bindings.** Applications reach buckets and databases only inside the installation, through their
  bindings: the `bindings` service is attached to every application network and reaches the
  gateways' bindings listener (`gateway:7443`, mutual TLS)
  ([ADR-0083](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0083-bindings-and-internal-data-services.md)).
  Inside the `opngw` network the storage node is `http://storage:9000`.
- **Public endpoints.** `--public-storage` also serves the S3 API on `https://s3.<domain>`
  (`--storage-domain` changes it), and `--public-database` the SQLite query API on
  `https://db.<domain>` (`--database-domain`), for tools outside the installation. The names need
  DNS records pointing at the server; certificates come from opngw's ACME client. `--update` drops
  them unless you give the flags again.
- **Registry.** The control plane serves the registry on `registry.<domain>` (`--registry-domain`
  changes it; the name needs a DNS record) and forwards every request to the internal registry that
  builds and runners use; nothing else is exposed.

```mermaid title="Names on the internal network" alt="Inside the Docker network opngw, services find each other by container name: the bindings proxy reaches gateway:7443, the gateway passes bindings to storage:9000 and database:9100, and the runner pulls from registry:5000. Inside an environment network, components reach their bindings by the binding's name, such as files or db, which the bindings proxy answers."
flowchart TB
  subgraph envnet[Environment network]
    comp[Component] -->|files, db| proxy[opngw-bindings]
  end
  subgraph opngw[Docker network opngw]
    gw[gateway:7443]
    st[(storage:9000)]
    db[(database:9100)]
    reg[(registry:5000)]
    run[runner]
  end
  proxy -->|name.binding.opngw| gw
  gw --> st
  gw --> db
  run --> reg
```

The platform routes allow large requests:

| Route | Body limit | Time to the response |
| --- | --- | --- |
| Object storage | 5.5 GiB (a 5 GiB part plus the framing of signed chunks) | 5 minutes |
| SQLite query API | gateway default | 60 seconds |
| Image registry | 10 GiB (a single layer must be uploaded within the time) | 5 minutes |

## A storage node on another host

> [!WARNING]
> Several storage nodes need replication (below): every node started with `--advertise-url`. A node
> without it keeps its own data, so two such nodes behind one endpoint would split it.

1. In the platform console open **Nodes → Setup keys** and create a key with the role **Storage**.
2. On the host, start the node with the key; it enrolls on the first start:

   ```sh
   OPNGW_SETUP_KEY_FILE=/run/secrets/opngw-setup-key \
   opngw-agent storage \
     --endpoint https://control.example.com:8444 \
     --ca /etc/opngw/sync-ca.pem \
     --state-dir /var/lib/opngw-storage \
     --data-dir /var/lib/opngw-storage/data \
     --listen 10.0.0.7:9000
   ```

The node token and certificate land in the state directory (mode `0600`); objects are encrypted in
the data directory. Bucket data keys and access key secrets are kept in memory only: after a restart
the node answers requests once the control plane has sent them again.

`--listen` should be a private address. The S3 API speaks plain HTTP and is meant to be reached
through the gateway or from the private network. Background:
[ADR-0061](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0061-storage-nodes-buckets-and-access-keys.md).

### Replication

With more than one storage node, every bucket is kept on several nodes of its region (the tenant's
region; platform buckets and tenants without a region use the nodes without one). Start each node
with the URL the other storage nodes reach it at:

```sh
opngw-agent storage … \
  --listen 10.0.0.7:9000 \
  --advertise-url http://10.0.0.7:9000 \
  --replication-listen 10.0.0.7:9001
```

The nodes talk to each other on the replication port (default: the listen address with port 9001;
`--replication-advertise-url` if they reach it under another address). Calls are signed with a
secret the control plane hands out; keep the port on the private network all the same. Point the
gateway's platform route at every storage node (`upstream = ["10.0.0.7:9000", "10.0.0.8:9000", …]`):
any node takes any request and forwards it where it belongs.

```toml title="control.toml"
[storage]
replication_factor = 3     # replicas per bucket (fewer while the region has fewer nodes)
failover_after_secs = 30   # a silent primary is replaced by a ready replica
replace_after_secs = 900   # a silent replica is replaced by another node
```

How it behaves:

- **Writes** go to the bucket's primary, which copies the object to the other replicas and answers
  once a majority of them has it. With three replicas, one node can fail without losing an
  acknowledged write and without stopping writes.
- **Reads** of a bucket see every acknowledged write, on whichever node they arrive. Replicas in
  sync answer from their own copy; while the primary is unreachable, single-object reads still work
  when a majority of the replicas answers, while listings and writes wait for the failover.
- **Repair:** a node that was down catches up on its own when it returns.
- **Failover:** when a primary stops reporting for `failover_after_secs`, another replica becomes
  primary. Unfinished multipart uploads of that bucket are lost; S3 clients start them again.
- **Replacement:** a replica that stays silent for `replace_after_secs`, or whose node is removed,
  is replaced by another storage node of the region, which copies the bucket before it counts.

`GET /api/v1/storage/replication` shows each bucket's replicas:
`replicated`, `degraded` (fewer replicas than asked, or one copying or behind), `unavailable` (no
primary serves) or `unplaced` (no storage node replicates yet). Tenants see their buckets' state
under `GET /api/v1/tenants/{tenant}/storage/buckets/{name}/replication`.

In the platform console, **Infrastructure → Storage replication** lists every bucket by name, the
platform's backup buckets marked **Platform backup**: its owner, status, replication factor, how
many replicas are ready and in sync, and the epoch (which increases with every primary change). The
list is paged (`?page=`). A tenant sees the same for a single bucket on its **Replication** tab in
the tenant console.

Background and the exact
consistency statement:
[ADR-0139](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0139-object-storage-replication.md).

### Deduplication and scrub

Storage nodes keep each bucket's metadata in its own database
(`<data dir>/buckets/<bucket id>/meta.db`). Buckets from older versions move there on their first
use, and the rest move in the background after the node starts; the node does not wait for it.

**Deduplication.** New objects are stored as content-addressed chunks of about 1 MiB, cut at
content-defined boundaries. Data a bucket already holds is not stored again:

- a copy of an object within the bucket costs no space and no copying;
- completing a multipart upload does not copy the parts;
- versions of an object share their unchanged chunks.

Each bucket has its own chunk key. The same file in two buckets, or two tenants, is stored twice,
and nobody can tell from the files on disk that the contents are equal. Objects written before the
upgrade stay as they are.

A bucket starts writing chunks once every node in its replica set runs a storage engine that
supports them, so update all storage nodes first. Buckets without replication (`unplaced`) keep
the old format.

**Scrub.** Every node reads all of its chunks once per pass and checks them: the default pass is
30 days, set with `--scrub-days` or `OPNGW_SCRUB_DAYS`. A damaged or missing chunk is fetched again
from another replica of the bucket. `GET /api/v1/storage/replication` shows the findings per
replica:

- `stored_bytes`: bytes on the node's disk;
- `scrub_repaired`: chunks fetched again;
- `scrub_failed`: chunks no replica could supply. Reads of objects that need them answer
  `500 InternalError`: check the node's disk.

Details:
[ADR-0161](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0161-content-addressed-chunks-and-bucket-shards.md).

### Storage quotas

`[hosting] storage_quota_bytes` limits what each tenant keeps in its buckets: objects and the parts
of unfinished multipart uploads together.

```toml title="control.toml"
[hosting]
storage_quota_bytes = 107374182400   # 100 GiB per tenant; no limit without it
```

A write that would pass the limit is refused with `403 QuotaExceeded`. Replacing an object counts
only the difference, and deleting objects makes room again. Multipart uploads that nobody completes
are removed after a week.
Quotas count what clients stored, not the smaller size on disk after deduplication. Writes to
several buckets of a tenant at the same moment can pass the limit by what is still in flight.

## A database node on another host

1. In the platform console open **Nodes → Setup keys** and create a key with the role **Database**.
2. On the host, start the node with the key; it enrolls on the first start:

   ```sh
   OPNGW_SETUP_KEY_FILE=/run/secrets/opngw-setup-key \
   opngw-agent database \
     --endpoint https://control.example.com:8444 \
     --ca /etc/opngw/sync-ca.pem \
     --listen 10.0.0.8:9100
   ```

State and database files live in `/var/lib/opngw-database` (`--state-dir`, `--data-dir`); the default
listen address is `127.0.0.1:9100`. Background:
[ADR-0065](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0065-database-nodes-and-tokens.md).

### Read replicas

With more than one database node, the oldest approved node keeps every database (the primary)
and the others keep read replicas of the databases whose `read_replication.mode` is `auto`
([ADR-0125](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0125-sqlite-read-replicas-and-sessions.md)).
Replicas pull the primary's WAL over the nodes' API, so every node needs an address the others
reach:

```sh
opngw-agent database … --listen 10.0.0.9:9100 --advertise-url http://10.0.0.9:9100
```

(`OPNGW_ADVERTISE_URL`). Every database node must run agent 0.1.6 or later; older nodes receive
every database as their own, as before. A replica takes a full copy when it starts and when it
missed a new generation of the primary, then follows commit by commit. Queries can reach any
database node: a replica answers read-only queries of sessions and forwards the rest to the
primary. When the primary's node is removed, the next oldest node becomes the primary and restores
the databases from their backups (or, without backups, keeps its replica's copy). Replicas never
ship or restore backups.

Database nodes take the region of their setup key. A database can name the region of its primary
and the regions of its replicas (ADR-0125 addendum); the oldest node of a region keeps the
primaries placed there, and the gateways send a binding's queries to the copies in their own
region first (plain `http://` advertise URLs only, since the gateways pass the bytes on), then
to `[hosting.bindings] database`. Give every database node a setup key with its region when the
installation spans regions.

### Database backups

Every commit is shipped to object storage (bucket `opngw-backups`): a snapshot when a database opens
and whenever its WAL passes 64 MiB, then the WAL of each commit
([ADR-0067](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0067-continuous-database-backups.md)).
A database node that misses a database file (new disk, new node) restores it before serving it.
Backups are kept for seven days (at least the two newest generations). PostgreSQL databases of
hosted applications are backed up to the same object storage.

`install.sh` points the backups at the local storage node. To keep backups off the host, set another
S3 address:

```toml title="control.toml"
[hosting]
backup_endpoint = "https://s3.backup.example.com"   # no database backups without it
```

Tenants restore their databases to a point in time themselves (see
[Databases](../developers/databases.md)). The same object storage lets
[tenant exports](../administrators/tenant-export.md) include data.

## The image registry

Each organization pushes and pulls images under `<registry host>/<organization>/<path>`
([ADR-0077](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0077-organization-registry.md)).
The control plane checks the person's or token's rights and forwards to the internal registry.
`install.sh` writes this section:

```toml title="control.toml"
[registry]
address = "0.0.0.0:5080"                    # own listener (the registry needs /v2/ at the root)
# tls = { cert = "…", key = "…" }          # without it plain HTTP behind the gateway
public_host = "registry.example.com"        # host[:port] the docker CLI uses
upstream = "https://registry:5000"          # the internal registry
upstream_ca = "/etc/opngw/registry-ca.crt"  # CA of its certificate
upstream_username = "opngw"                 # its htpasswd login (default opngw)
upstream_password_env = "OPNGW_REGISTRY_PASSWORD"   # or upstream_password_file
token_seconds = 300                         # lifetime of access tokens (60–3600)

[[platform_route]]                          # large layers, long uploads
host = "registry.example.com"
upstream = ["control:5080"]
max_body_bytes = 10737418240
timeout_ms = 300000
```

Endpoints on the registry host: `GET /token` (basic auth), `POST /token` (OAuth 2.0 grants
`password`, `refresh_token` and `urn:ietf:params:oauth:grant-type:device_code`), `POST /device`
(RFC 8628; approved at `<console>/device`), `POST /revoke` (RFC 7009) and `/v2/`.

Deleting a manifest removes every tag pointing to it. The storage is freed by the registry's garbage
collection, which opngw does not schedule yet.

## Platform routes for public endpoints

Without `install.sh`, publish the data services with platform routes yourself:

```toml title="control.toml"
[[platform_route]]               # object storage; may exceed the gateways' body limit
host = "s3.example.com"
upstream = ["storage:9000"]
max_body_bytes = 5905580032
timeout_ms = 300000

[[platform_route]]               # SQLite query API
host = "db.example.com"
upstream = ["database:9100"]
timeout_ms = 60000

[hosting.bindings]               # data services only inside the installation
address = "gateway:7443"
storage = "storage:9000"
database = "database:9100"
```

With `[hosting.bindings]` set, applications reach buckets, SQLite databases and standalone
PostgreSQL through bindings; without it, buckets and SQLite keep the public endpoints.

## Related pages

- [Runners](runners.md)
- [Backups](backups.md)
- [Configuration](configuration.md#hosted-applications)
