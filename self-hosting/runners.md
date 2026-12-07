---
title: Runners
description: Join runner nodes that run the containers of hosted applications, and what a runner enforces on every container.
updated: 2026-12-07
audience: operators
tags: [runners, hosting, docker, nodes, isolation]
---

A runner runs the containers of hosted applications. It is a host with the Docker Engine and
`opngw-agent run`, connected to the control plane like a gateway. The control plane decides what
runs; the runner checks everything it receives. Background:
[ADR-0053](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0053-runner-nodes.md).

With `install.sh`, a runner, an internal registry and BuildKit are set up on the same host and the
runner joins by itself
([ADR-0057](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0057-single-host-hosting-stack.md)).
The steps below are for additional runners. How applications are deployed to runners is described
in [Deployments](../developers/applications/deployments.md).

## Join

1. In the platform console open **Nodes → Setup keys** and create a key with the role **Runner**.
2. On the host, enroll with the key and the CA of the control plane's sync API:

   ```sh
   opngw-agent enroll \
     --endpoint https://control.example.com:8444 \
     --ca /etc/opngw/sync-ca.pem \
     --setup-key-file /run/secrets/opngw-setup-key \
     --state-dir /var/lib/opngw-agent
   ```

The node token, the control plane's signing key and the node certificate land in the state
directory (mode `0600`). A key that requires approval keeps the runner waiting until an
administrator approves it under **Nodes**.

## Run

```sh
opngw-agent run \
  --endpoint https://control.example.com:8444 \
  --ca /etc/opngw/sync-ca.pem \
  --state-dir /var/lib/opngw-agent \
  --publish-address 10.0.0.5 \
  --allow-registry ghcr.io/acme \
  --allow-registry docker.io/library/postgres \
  --registry-auth /etc/opngw-agent/registries.json
```

| Option | Default | Meaning |
| --- | --- | --- |
| `--endpoint`, `--ca` | – | Sync API of the control plane (also `OPNGW_ENDPOINT`, `OPNGW_CA`) |
| `--state-dir` | `/var/lib/opngw-agent` | Files from `enroll`, plus the last verified assignment |
| `--docker-socket` | `/var/run/docker.sock` | Docker Engine API |
| `--publish-address` | `127.0.0.1` | Private address that published ports are bound to; the gateway connects there. `0.0.0.0` is refused. |
| `--allow-registry` | none | Image repositories the runner pulls from (prefix of `registry/path`; Docker Hub images are `docker.io/library/<name>`). Without one, every image is refused. |
| `--registry-auth` | none | `{ "ghcr.io": { "username": "…", "password": "…" } }` for private registries |
| `--tenant-subnets` | `10.234.0.0/16` | Pool for the networks of application environments (also `OPNGW_TENANT_SUBNETS`) |
| `--buildkit-addr` | none | BuildKit for builds from repositories |
| `--build-secrets-dir` | `/run/opngw-agent/builds` | Directory on tmpfs for the registry login of each build for an external registry; emptied at start |
| `--workerd-image` | none | The `workerd` image (pinned by digest) for isolate hosts (also `OPNGW_WORKERD_IMAGE`); without it the runner hosts no isolates. `install.sh` pins the release's image. |
| `--bindings-volume` | none | Docker name of the volume at `--bindings-dir` (also `OPNGW_BINDINGS_VOLUME`; `opngw_bindings` in the compose file); isolate hosts mount its `sockets/<tenant>` for their bindings |
| `--isolate-host-idle` | `30m` | How long a tenant's isolate host keeps running after all its isolates went to sleep (scale to zero); `90s`, `30m`, `2h`, or `0` to stop it at once (also `OPNGW_ISOLATE_HOST_IDLE`). See [Isolate hosts](#isolate-hosts). |
| `--class-host-idle` | `30m` | How long the class host of a container component (its Durable Object classes) keeps running while its environment sleeps, after the last event of its objects; it starts again for the next event and 15 s before an alarm (`90s`, `30m`, `2h`; at least 10 s after it started; also `OPNGW_CLASS_HOST_IDLE`, agent 0.1.6). See [Durable Objects](../developers/durable-objects.md#how-it-runs). |
| `--pretty` | off | Human-readable logs instead of JSON |

On a single host with opngw and the runner together, keep `--publish-address 127.0.0.1`.

## Isolate hosts

A runner with `--workerd-image` runs the `kind: isolate` components of each tenant in one workerd
process per tenant, the tenant's isolate host
([ADR-0086](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0086-isolate-runtime.md)).

When an environment with [scale to zero](../developers/applications/environments.md#scale-to-zero)
goes to sleep, its isolates stay loaded in the host and only stop getting requests, so the next
request wakes them in milliseconds without starting anything (measured: 13 ms through the
gateway, against about 0.6 s for a container). The host itself stops once all of its isolates
have slept for `--isolate-host-idle`; the next wake then starts a new host, which takes about a
second.

A warm host costs about 10 MiB for the workerd process plus about 2 MiB per loaded small
isolate (asleep or not), plus whatever their code keeps in memory. Lower `--isolate-host-idle`
on a runner that is short of memory and has many tenants whose isolates sleep; raise it where
wake latency matters more.

## Host firewall

Hosted applications and builds are tenant code. Install the host firewall on every runner:
`opngw-firewall.service` keeps the networks of application environments away from other tenants,
the platform's services, the host and private ranges; they reach the internet and the
installation's public domains
([ADR-0072](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0072-tenant-network-isolation.md)).

`install.sh` installs it. On other hosts copy
[`deploy/host/opngw-firewall.sh`](https://github.com/benouarets-dev/opngw/blob/main/deploy/host/opngw-firewall.sh)
and
[`deploy/systemd/opngw-firewall.service`](https://github.com/benouarets-dev/opngw/blob/main/deploy/systemd/opngw-firewall.service),
and use the same pool as `--tenant-subnets`. It needs iptables and systemd.

## What the runner enforces

- Each application environment gets its own network, a `/24` of `--tenant-subnets`. Components
  reach each other by name (`http://api:8080`, `db:5432`).
- Images must be pinned by digest and come from an allowed repository.
- Containers run without privileges, host network or host paths, with reduced capabilities,
  `no-new-privileges`, a process limit, bounded logs and the manifest's memory and CPU limits.
- Containers without `resources` in the manifest get 1 GiB of memory (no swap on top) and one CPU
  core, so one of them cannot take the whole host.
- The runner only touches containers, networks and volumes labelled `com.opngw.managed=true` (or
  `io.opngw.managed=true`, from before the move to opngw.com).
- Secret values are fetched from the control plane when a container is created and passed as
  variables; the runner does not store them.
- Volumes are never removed automatically.

## How it runs containers

- Containers receive `OPNGW_APPLICATION`, `OPNGW_ENVIRONMENT`, `OPNGW_COMPONENT` and `OPNGW_REPLICA`.
  `start` from the manifest replaces the image's `CMD`; its `ENTRYPOINT` stays.
- A changed component is replaced without a gap: the new container starts next to the old one, which
  is removed 30 seconds after the new one passes its readiness check.
- The last verified assignment is kept on disk. After a restart the runner keeps running what it
  ran, even while the control plane is unreachable.
- The runner reports every container (state, published address, exit code) every 10 seconds and
  after each change. It never sends container output or variables.

## Builder nodes

Builds run tenant code. A builder node takes them off the runners: a host with rootless BuildKit
and `opngw-agent build` that receives build jobs and nothing else — no workloads, no tenant
secrets, no configuration, no node certificate
([ADR-0167](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0167-builder-nodes-and-external-registries.md)).

1. In the platform console open **Nodes → Setup keys** and create a key with the role **Builder**.
2. On the builder host, with a copy of the opngw repository (for `install.sh` and
   `deploy/compose/builder.yml`) and the control plane's `sync-ca.pem`:

   ```sh
   ./install.sh --role builder \
     --join https://control.example.com:8444 \
     --join-ca /etc/opngw/sync-ca.pem \
     --setup-key-file /run/secrets/opngw-builder-key \
     --node-name builder-1
   ```

| Option | Meaning |
| --- | --- |
| `--join`, `--join-ca` | Sync API of the control plane and its CA (required) |
| `--setup-key-file` | The builder setup key (or `OPNGW_SETUP_KEY` in the environment; never on the command line) |
| `--node-name` | Name the builder suggests when it enrolls |
| `--registry-auth` | The builder's login for the installation's registry, `{ "registry.example.com:5000": { "username": "…", "password": "…" } }`; builds for external registries need none |
| `--registry-ca` | CA BuildKit trusts for the installation's registry |
| `--agent-image` | The agent image (default `ghcr.io/benouarets-dev/opngw/agent:<release>`) |

The builder runs as its own compose project (`opngw-builder`): BuildKit and the agent, which
enrolls once with the key. Builds go to the online builder with the fewest builds; while no
builder is online, the deployment's runner builds as before. A builder that stops answering for
two minutes loses its unfinished builds to another builder or the runner. Each build stops after
55 minutes.

A build for an [external registry](../developers/applications/components.md#external-registries)
carries the registry's login for that build only: the agent writes it to a directory on tmpfs
(`--build-secrets-dir`, default `/run/opngw-builder`), passes it to BuildKit as `DOCKER_CONFIG`
and removes it when the build ends, fails or times out; at start it empties the directory. The
login never appears in arguments or logs. Runners pull such images with the tenant's login, which
they ask the control plane for at the pull and keep in memory; `--allow-registry` still decides
which repositories they pull at all.

## Related pages

- [Nodes](nodes.md)
- [Data nodes](data-nodes.md)
- [Sandboxes (gVisor)](sandboxes.md): components under gVisor, `install.sh --sandbox gvisor`
- [Application manifest](../developers/applications/manifest.md)
