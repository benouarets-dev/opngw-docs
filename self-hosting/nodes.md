---
title: Nodes
description: Join gateways and edges with setup keys, roll out configuration to canary regions first, and how nodes identify each other.
updated: 2026-12-04
audience: operators
tags: [nodes, gateways, edges, setup-keys, rollout, cluster]
---

Every node of an installation connects to the control plane's sync API (TLS 1.3, port `8444`) and
receives what it needs: gateways and edges get signed routing snapshots, runners get signed
assignments, storage and database nodes get their buckets, databases and keys. Background:
[ADR-0022](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0022-cluster-topology.md),
[ADR-0023](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0023-setup-keys-and-node-join.md).

| Role | Runs | Guide |
| --- | --- | --- |
| `gateway` | `opngw-gateway`, the data plane of a region | this page |
| `edge` | `opngw-edge`, an optional load balancer in front of the gateways | this page |
| `runner` | `opngw-agent run`, hosted applications | [Runners](runners.md) |
| `storage` | `opngw-agent storage`, object storage | [Data nodes](data-nodes.md) |
| `database` | `opngw-agent database`, SQLite databases | [Data nodes](data-nodes.md) |
| `builder` | `opngw-agent build`, image builds only (build jobs, nothing else) | [Builder nodes](runners.md#builder-nodes) |

```mermaid title="Node roles" alt="opngw-control and its sync API sit at the center. Gateways and edges receive signed routing snapshots, runners receive signed assignments, and storage and database nodes receive their buckets, databases and keys. Every node joins with a setup key and keeps a stream to the sync API over mTLS."
flowchart LR
  ctl[opngw-control<br/>sync API :8444] -.->|routing snapshots| gw[gateway<br/>opngw-gateway]
  ctl -.->|routing snapshots| edge[edge<br/>opngw-edge]
  ctl -.->|assignments| run[runner<br/>opngw-agent run]
  ctl -.->|buckets and keys| st[(storage<br/>opngw-agent storage)]
  ctl -.->|databases and keys| db[(database<br/>opngw-agent database)]
```

## Setup keys

Nodes join with a setup key. Create one in the platform console under **Nodes → Setup keys**: it is
bound to a role and optionally a region, valid for a limited time and a number of joins, and may
require approval. A node that joins with a key that requires approval waits until an administrator
approves it under **Nodes**.

For unattended starts, declare setup keys in `control.toml`. The secret comes from a file or an
environment variable and has at least 32 characters:

```toml title="control.toml"
[[setup_key]]
name = "gateways eu"
role = "gateway"
region = "eu"
secret_env = "OPNGW_SETUP_KEY_EU"   # or secret_file = "/run/secrets/setup-key-eu"
max_uses = 1000                      # default
valid_days = 365                     # default
requires_approval = false            # default
```

A declared key is created once, keyed by the hash of its secret. Revoking it in the console sticks:
the next start finds the hash and leaves it alone.

## Join a gateway

```toml title="gateway.toml"
[listener]
address = "0.0.0.0:8443"
http_address = "0.0.0.0:80"

[admin]
address = "127.0.0.1:9090"

[sync]
endpoint = "https://control.example.com:8444"
ca = "/etc/opngw/sync-ca.pem"
setup_key_file = "/run/secrets/opngw-setup-key"   # or OPNGW_SETUP_KEY
node_name = "gw-eu-1"                             # defaults to the host name
state_dir = "/var/lib/opngw"
```

Check the file with `opngw-gateway --check --config gateway.toml`, then start the node. It enrolls
with the setup key, stores its node token in `state_dir` and receives the control plane's signing
key over the pinned TLS connection. A missing `sync.ca` file is retried like a connection error,
because the control plane may write it after the nodes start. With `[sync]`, the file must not
contain pools or routes.

Edges join the same way with a key of the role `edge`; see
[`deploy/config/edge.example.toml`](https://github.com/benouarets-dev/opngw/blob/main/deploy/config/edge.example.toml).
An edge sends traffic only to healthy gateways
([ADR-0024](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0024-edge-tier.md)).

## Static stability

Gateways and edges keep serving from their last verified signed snapshot when the control plane is
unreachable, and load the persisted snapshot from `state_dir` after a restart. See
[Incidents](incidents.md#control-plane-outage).

## Staged rollouts

New configuration versions can reach some regions first
([ADR-0027](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0027-staged-rollout.md)):

```toml title="control.toml"
[rollout]
canary_regions = ["eu"]
bake_seconds = 60
```

Deployments roll out to the canary regions first and wait until every connected canary node has
activated the version and the bake time has passed. If any node reports a failure (NACK), the
rollout halts automatically. The console shows the rollout per node.

## Node identities

Nodes authenticate each other with certificates of the infrastructure CA; no operator action is
needed.

1. After subscribing, every node creates a key pair, sends a CSR and gets the identity
   `spiffe://opngw/<edge|gateway>/<node id>` for 14 days (in `state_dir/node-identity.pem` and
   `.key`, key with mode `0600`). Renewal starts when a third is left.
2. The snapshot lists the infrastructure CA and the IDs of all registered edge and gateway nodes.
   Registering or removing a node publishes a new version.
3. A gateway with `listener.edge_address` accepts TLS 1.3 connections there only from edges in that
   list; edges accept only gateways in the list. A removed node is rejected with the next version,
   even though its certificate has not expired.

Together with the gateway's client certificate towards targets and ACME for the public listener,
the path client → edge → gateway → target is encrypted end to end, and every certificate on it is
renewed automatically. See [PKI](pki.md).

## Remove a node

Delete the node in the platform console under **Nodes**. Republishing drops it from the cluster
membership list, so edges stop forwarding to it. If the node was compromised, also revoke its
certificate (see [Incidents](incidents.md#compromised-credential-or-node)).
