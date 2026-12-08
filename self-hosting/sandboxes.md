---
title: Sandboxes (gVisor)
description: Run hosted components under gVisor, a user-space kernel between the workload and the host, with a verified runner, a policy and clear limits.
updated: 2026-12-07
audience: operators
tags: [runners, security, gvisor, isolation, sandbox]
---

Runners start hosted containers with the Docker Engine's default runtime, `runc`. Those
containers are hardened, but they share the host's kernel. With gVisor (`runsc`), a component runs
on a user-space kernel instead: a kernel bug the workload can reach no longer reaches the host.
Background:
[ADR-0169](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0169-gvisor-sandboxes-for-hosted-components.md).

## Install gVisor on a runner

```sh
./install.sh --sandbox gvisor
```

`install.sh` installs gVisor and keeps the setting for later runs (`--update` keeps it):

1. It downloads the gVisor release pinned in `install.sh` for the host's architecture (x86_64
   or aarch64) and checks the SHA-256 pinned next to it. A mismatch installs nothing.
2. It unpacks the release to `/usr/local/lib/opngw/gvisor/<release>`.
3. It registers the release as the Docker Engine runtime `runsc` and reloads the Engine. Running
   containers keep running.

Run the command on every runner host that should take sandboxed components.

## The probe

A runner trusts gVisor only after it has seen it work. The probe runs the runner's own image under
`runsc` with no network, no capabilities and a read-only root, and checks that the container sees
gVisor's kernel. The probe runs:

- at start, so after every agent update;
- every 6 hours.

The runner sends the outcome with every report. The control plane treats a runner as verified
while its last report says the probe passed. The changes appear in the audit log.

When a verified runner fails its probe:

- the audit log records `runner.sandbox_unverified`;
- new sandboxed deployments go to other verified runners;
- the runner creates no new sandboxed containers.

Sandboxed containers that are already running keep running under gVisor. **A sandboxed component
never runs with `runc` instead.** When the probe passes again, the audit log records
`runner.sandbox_verified`.

## Ask for it in the manifest

```yaml
components:
  web:
    kind: api
    image: ghcr.io/acme/api@sha256:…
    port: 8080
    isolation: sandboxed   # standard (default) or sandboxed
```

The component's services, release steps and Durable Object class host run under gVisor.

## Policy

`[hosting] sandbox` in `control.toml` (`install.sh --sandbox-policy`, kept) decides when components
run under gVisor:

| Policy | Sandboxed | Without a verified runner |
| --- | --- | --- |
| `available` (default) | Components with `isolation: sandboxed` | The deployment is refused |
| `required` | Every container component | The deployment is refused |
| `preferred` | Components with `isolation: sandboxed` | They run on `runc`; the control plane logs a warning |

With the default, nothing changes for existing applications.

## Errors

### sandbox_unavailable

A component needs gVisor and no approved runner has a verified sandbox. The deployment's
`runtime_incompatible` answer (422) lists one diagnostic per component on
`components.<name>.isolation`. To fix it, run `./install.sh --sandbox gvisor` on a runner and wait
for its probe, or remove `isolation: sandboxed`. Under `preferred` this is a warning only.

When the environment's live deployment or its Durable Objects are on a runner without a verified
sandbox, the start answers 409 `no_sandboxed_runner`. In that case, install gVisor on that runner.

### sandbox_unsupported

`isolation: sandboxed` on an isolate component. See [Limits](#limits).

## Limits

Tested with gVisor 20261130.0:

| Workload | Under gVisor |
| --- | --- |
| Containers (Node.js, Python, Go and other Linux images) | Yes |
| PostgreSQL (`kind: postgres`, components with `postgres: true`) | Yes |
| Isolate components (workerd) | Not yet. They run as V8 isolates in a hardened workerd host shared per tenant. `isolation: sandboxed` on one is the error `sandbox_unsupported`, and `required` leaves them on the default runtime. |
| GPU, `io_uring`, host networking | No (opngw offers none of them to hosted components) |

Workloads that make many system calls or do a lot of I/O run noticeably slower under gVisor.

**Process limits.** A component's process limit means the same under gVisor: a fork beyond it
fails inside the sandbox, as without gVisor. Two differences:

- Inside the sandbox the limit is per user (`ulimit -u`), and `/sys/fs/cgroup/pids/pids.max`
  reads `max`. A component that runs processes as several users can pass its limit. The
  sandbox's own limit on the host then ends the whole component, which restarts by its policy.
  That limit is up to three times the component's, plus a share for gVisor.
- On the host, a component under gVisor takes two to three process IDs per process, plus
  gVisor's own threads (more on hosts with more CPUs). The runner sets the host's limit itself.

## Users on the host

Runner workloads that opngw builds itself run as a fixed unprivileged user, never as root:

| Workload | User and group |
| --- | --- |
| Isolate hosts (workerd) and class hosts | `65534:65534` (nobody) |
| Container jobs (such as the Stream transcoder) | `65534:65534`, whatever user the job image names |
| Browser sessions (Chromium) | `65534:65534`; the image runs as root, the session does not |
| Your application containers | The user your image names |

Container jobs mount nothing: they read input and write results over the runner's job API, and
work in `/tmp`. A browser session writes only to `/tmp` and `/dev/shm`. A custom job or browser
image must not expect to run as root or to own files outside `/tmp`.

**Shared uid (known limit).** These workloads of every tenant run as the same host uid. If a
process escaped its container, or gVisor, it would be that uid on the host and could reach the
other tenants' processes running as that uid. The boundary is the container isolation: no
capabilities, `no-new-privileges`, seccomp and, where configured, gVisor. The shared uid adds
nothing to it. A separate uid range per tenant (user namespaces) is planned and not available
yet.

## Update gVisor

The release and the SHA-256 values are pinned in one place, `install.sh`. Maintainers renew them
with `scripts/gvisor-bump.sh <release>`, which checks the SHA-512 values gVisor publishes. A new
opngw release then installs the new gVisor with `./install.sh --update`.

## Related pages

- [Runners](runners.md)
- [Security hardening](security.md)
- [Application manifest](../reference/manifest.md)
