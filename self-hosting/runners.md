---
title: Runners
description: Join runner nodes that run the containers of hosted applications, and what a runner enforces on every container.
updated: 2026-12-08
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
| `--engine` | `docker` | `docker` or `containerd` (also `OPNGW_ENGINE`); see [containerd engine](#containerd-engine). A runner keeps the engine it was enrolled with. |
| `--containerd-socket` | `/run/containerd/containerd.sock` | containerd's API, with `--engine containerd` (also `OPNGW_CONTAINERD_SOCKET`) |
| `--publish-address` | `127.0.0.1` | Private address that published ports are bound to; the gateway connects there. `0.0.0.0` is refused. |
| `--allow-registry` | none | Image repositories the runner pulls from (prefix of `registry/path`; Docker Hub images are `docker.io/library/<name>`). Without one, every image is refused. |
| `--registry-auth` | none | `{ "ghcr.io": { "username": "…", "password": "…" } }` for private registries |
| `--tenant-subnets` | `10.234.0.0/16` | Pool for the networks of application environments (also `OPNGW_TENANT_SUBNETS`) |
| `--buildkit-addr` | none | BuildKit for builds from repositories |
| `--workerd-image` | none | The `workerd` image (pinned by digest) for isolate hosts (also `OPNGW_WORKERD_IMAGE`); without it the runner hosts no isolates. `install.sh` pins the release's image. |
| `--bindings-volume` | none | Docker name of the volume at `--bindings-dir` (also `OPNGW_BINDINGS_VOLUME`; `opngw_bindings` in the compose file); isolate hosts mount its `sockets/<tenant>` for their bindings |
| `--isolate-host-idle` | `30m` | How long a tenant's isolate host keeps running after all its isolates went to sleep (scale to zero); `90s`, `30m`, `2h`, or `0` to stop it at once (also `OPNGW_ISOLATE_HOST_IDLE`). See [Isolate hosts](#isolate-hosts). |
| `--class-host-idle` | `30m` | How long the class host of a container component (its Durable Object classes) keeps running while its environment sleeps, after the last event of its objects; it starts again for the next event and 15 s before an alarm (`90s`, `30m`, `2h`; at least 10 s after it started; also `OPNGW_CLASS_HOST_IDLE`, agent 0.1.6). See [Durable Objects](../developers/durable-objects.md#how-it-runs). |
| `--pretty` | off | Human-readable logs instead of JSON |

On a single host with opngw and the runner together, keep `--publish-address 127.0.0.1`.

## containerd engine

A runner can use containerd instead of the Docker Engine (ADR-0169). `install-runner.sh` from an
opngw checkout installs it on the host:

```sh
sudo deploy/host/install-runner.sh --engine containerd \
  --endpoint https://control.example.com:8444 --ca ./sync-ca.pem \
  --setup-key-file ./setup-key --agent-binary ./opngw-agent \
  --publish-address 10.0.0.5 --allow-registry registry.example.com \
  --sandbox gvisor
```

- **What it installs.** runc, containerd with a systemd unit, the CNI plugins in `/opt/cni/bin`
  and tini in `/usr/libexec/opngw/tini`. With `--sandbox gvisor` it also installs the gVisor
  release in `/usr/local/lib/opngw/gvisor/<release>` with opngw's `opngw-runsc` next to it
  (linked as `/usr/local/bin/opngw-runsc`). Every download is a pinned release, checked against
  its SHA-256 before anything is installed.
- **Services.** The host firewall of application networks runs as `opngw-runner-firewall.service`
  on the `FORWARD` hook. The agent runs as `opngw-agent.service` (root, for CNI and network
  namespaces) with `opngw-agent run --engine containerd`. It enrolls with the setup key on its
  first start.
- **Settings.** They are kept in `/etc/opngw/runner.env`, the agent's environment file. Run it
  again with `--update`, or with single flags to change them. A flag wins, then the environment,
  then the file, then the default.
- **Removing.** `--uninstall` removes every installed file and unit. The settings and the
  agent's state (its node token) stay for a reinstall. `--uninstall --purge` removes them too,
  with containerd's data.

- **What it runs.** So far applications (services, release steps, health checks, published
  ports) and builds (they run in BuildKit). PostgreSQL, isolates, class and object hosts,
  container jobs, browser sessions and the containers of Durable Objects follow. The runner
  reports the kinds it runs to the control plane. A workload of another kind that reaches it is
  not started: it shows as failed with the reason, for example `this runner (containerd) does
  not run postgres yet`.
- **Do not mix yet.** Until the control plane places workloads by the kinds a runner reports,
  use containerd runners only for applications, and do not give them other workloads. Keep a
  Docker runner for the rest.
- **State.** The engine keeps its volumes, logs and network state in `containerd/` below the
  agent's state directory. The engine's own data stays in containerd's root.
- **No fallback.** If containerd is not reachable, the agent stops with the reason. It never
  switches to the Docker Engine.

A runner changes its engine only by being drained and enrolled again.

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

## Memory budget

Every five minutes a runner reports the memory its workloads may use (its cgroup's limit, else
the machine's) and how much is available. The control plane places by it (ADR-0171):

- **Demand.** A container needs its `resources.memory` (1 GiB without it) per replica; a
  sleeping container needs nothing. An isolate needs its budget (at least 128 MiB), and each
  isolate host on the runner (one per tenant and heap class) 96 MiB on top. Deployments still in
  progress count too.
- **Budget.** The runner's memory minus a reserve for the system and the agent: the larger of
  512 MiB and a tenth, or `[hosting] memory_reserve_bytes` in `control.toml`.
- **Placement.** A new environment goes to the runner with the most room left. A deployment that
  would take its runner over the budget is refused with `409 no_runner_capacity`; a redeploy that
  needs no more than before is placed and only warned about (`runner_memory`, see
  [Deployments](../developers/applications/deployments.md#runner-memory)). Raising replicas is
  checked the same way.
- **Unknown.** A runner that has not reported for 15 minutes, or runs an older agent, is placed
  on without checking, with a warning.

The node list (`GET /api/v1/nodes`, the console's nodes page) shows each runner's `memory`:
`total_bytes`, `available_bytes`, `measured_at`, `reserve_bytes`, `budget_bytes`,
`assigned_bytes`, `free_bytes`, and `stale` and `over`. The numbers are budgets, not
measured use: a runner whose workloads stay below their limits has more room than shown.

```toml title="control.toml"
[hosting]
memory_reserve_bytes = 2147483648   # keep 2 GiB on every runner for the system
```

## Disk space

- Every pass the runner checks the free space of its state directory and of the container
  engine's data. Under 5 % free, or under 1 GiB, is a runner error.
- Every five minutes it measures its file systems and the space each volume uses. The node list
  (`GET /api/v1/nodes`, the console's nodes page) shows the last measurement, with the largest
  volumes first.
- A runner that becomes low on space is a platform event (`runner.disk_low` in the audit log;
  `runner.disk_recovered` once it has room again). With a mail server configured, the platform
  admins also get an e-mail.

**Known limit:** the runner does not enforce a size limit per volume. One application can fill
the file system its volumes live on, and every other volume on it with them. Until per-volume
quotas exist, put the volumes directory on its own file system, or give each volume path a
quota of the file system underneath, such as a ZFS dataset with a `quota` per volume path.

## Related pages

- [Nodes](nodes.md)
- [Data nodes](data-nodes.md)
- [Sandboxes (gVisor)](sandboxes.md): components under gVisor, `install.sh --sandbox gvisor`
- [Application manifest](../developers/applications/manifest.md)
