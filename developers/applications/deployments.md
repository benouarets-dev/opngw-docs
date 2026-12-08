---
title: Deployments
description: Deploy an application environment, follow the rollout, read logs and roll back.
updated: 2026-12-08
audience: developers
tags: [applications, deployments, rollback, logs]
---

A deployment runs an application's `opngw.yaml` in one environment on a runner node
([ADR-0054](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0054-application-deployments.md)).
Images are either built by opngw from a connected repository or built elsewhere and referenced by
digest.

Prerequisites: an application with its [manifest](manifest.md) and everything the manifest asks for
([Secrets and settings](secrets-and-settings.md)).

> [!NOTE]
> **Self-hosting:** your installation also needs an approved [runner](../../self-hosting/runners.md).

## Deploy from a linked directory

The shortest way, after `opngw login` and `opngw link`:

```sh
opngw deploy --prod --wait
```

`deploy` stores a changed `./opngw.yaml` first (as `opngw app push` does), deploys to
`production` (`--prod`), the environment given with `--env`, or else the manifest's first, and
with `--wait` follows the status, new build output and the containers until the deployment is
live; then it prints the public addresses. It exits with 0 when live and 1 when the deployment
fails or is superseded. An application built from a connected repository reads `opngw.yaml` there,
so push manifest changes instead.

### Live, but routes withheld

A deployment can be `succeeded` while the gateways do not serve some of its routes. The
deployment (`GET …/deployments/{deployment}`, the list and the `events` stream) and the
environment (`GET …/environments`, for its live deployment) then carry `warnings`:

```json
{
  "status": "succeeded",
  "warnings": [{
    "code": "routes_withheld",
    "reason": "directory_unverified",
    "directory": "auth",
    "hosts": ["shop.example.com"],
    "routes": ["shop.example.com/account"],
    "message": "the domain of the user directory \"auth\" is not verified: …"
  }]
}
```

| `reason` | What the gateways do | Fix |
| --- | --- | --- |
| `directory_unverified` | A route admits people of a user directory (for example the one of a `resources.auth` sign-in resource) whose domain is not verified yet: the gateways answer those routes with 401 until it is (the application's other routes serve). | Verify the directory's domain (DNS record of the user directory). |
| `directory_missing` | A route names a user directory the tenant does not have: those routes are left out. | Create the directory or fix the name in `opngw.yaml`. |

The warnings follow the current state: once the domain is verified they are gone, without a new
deployment. `opngw deploy --wait` prints them instead of `Ready.` (`Live, but not every route is
served:`) and adds them to `--json`; the exit code stays 0.

### Isolate memory raised

An `isolate` component with `resources.memory` below 128Mi runs with 128Mi, the smallest budget:
an isolate under load needs about that much beside its share of the host. The deployment carries a
warning for each such component, and from v0.3 such a manifest is rejected, so set 128Mi or more:

```json
{
  "code": "isolate_memory_raised",
  "reason": "below_minimum",
  "directory": "",
  "hosts": [],
  "routes": [],
  "entries": ["component:web"],
  "message": "components.web.resources.memory is 64 MiB; an isolate runs with at least 128 MiB, …"
}
```

Isolates of one tenant share a host per memory class (up to 128Mi, 256Mi, 512Mi); the V8 heap of
each isolate follows its class (20, 41 and 84 MiB). An isolate that reaches its heap limit stops its
host, which restarts with reason `memory`. A host takes at most 256 requests in flight over all its
isolates; beyond that the gateway answers `503 isolate_host_busy` with `Retry-After: 1`.

### Runner memory

A deployment carries the warning `runner_memory` when its runner's memory budget (see
[Runners](../../self-hosting/runners.md#memory-budget)) could not be checked or is tight:

| `reason` | Meaning | Fix |
| --- | --- | --- |
| `memory_unknown` | The runner has not reported its memory (an older agent, or no report for 15 minutes); the deployment was placed without the check. | Update the runner's agent. |
| `over_budget` | The runner is over its budget, but the deployment needs no more than the one before it, so it was placed. | Lower `resources.memory`, reduce replicas, or add a runner. |
| `rollout_peak` | While the rollout runs old and new side by side, the runner needs more than its budget for a while. | Usually none; watch the runner, or deploy when it has more room. |

A deployment that needs more than the runner has free is refused with `409 no_runner_capacity`.
The message names what the deployment needs, what is free and the runner; `diagnostics` carries
the numbers (`needed_bytes`, `free_bytes`, `budget_bytes`, `components`, `isolate_hosts`).

A deployment that needs a kind of workload no approved runner runs is refused with the same
code, the message starting with `missing_feature: <kind>` (for example `missing_feature:
postgres`). Its `diagnostics` carry `reason` and `runners`, each with `runner`, `runner_name` and
the kinds it lacks in `missing`.

## Build from GitHub

With the single-host installation (BuildKit and registry included) opngw builds the components
itself:

```sh
opngw app import https://github.com/acme/shop --branch main --token-file token.txt
opngw app deploy shop --environment production --wait
```

Every deployment builds the components that have a `build` section (they need a Dockerfile for
now) before it rolls them out. Without a token, connect GitHub instead; see [GitHub](../github.md).

### One commit per deployment

When a deployment starts, opngw resolves the connected branch to a commit once. The manifest
(`opngw.yaml`), the OpenAPI documents of `api` components and every build read that same commit,
so a push that lands while a deployment starts cannot mix two versions. A deployment started by a
push deploys exactly the pushed commit, even if the branch has moved on since.

The deployment keeps the commit as `commit_sha` (shown in the deployment list and details, and in
the audit entry `application.deploy`), together with the manifest and the OpenAPI documents it
deployed. `commit_sha` is empty for applications without a connected repository and for
deployments made before opngw recorded commits.

Repositories on other Git hosts than GitHub work too: opngw resolves the branch over Git's HTTP
protocol (with the source's token) and builds that commit; their `opngw.yaml` is the one stored
with the application, because opngw reads files directly only from GitHub. The control plane
reaches such a host only on a public address with a publicly trusted certificate; for a server in
the operator's own network see
[Your own Git server](../../self-hosting/configuration.md#your-own-git-server).

## Deploy prebuilt images

Build and push the images, then deploy their digests:

```sh
opngw app push -f opngw.yaml      # creates the application or replaces its manifest
docker buildx build --push -t registry.opngw.com/acme/shop/api:1.4.0 services/api
DIGEST=$(docker buildx imagetools inspect registry.opngw.com/acme/shop/api:1.4.0 \
  --format '{{json .Manifest.Digest}}' | tr -d '"')
opngw app deploy shop --environment production \
  --image api=registry.opngw.com/acme/shop/api@$DIGEST \
  --image web=registry.opngw.com/acme/shop/web@sha256:… \
  --wait
```

Components with a pinned `image` in the manifest (for example a database) need no `--image`.
Images of your organization's [registry](../registry.md) are pulled by the runners from the
internal registry; images of another organization's registry are refused.

## What happens

```mermaid title="Deployment flow" alt="A push to the connected branch, opngw deploy or the console starts a deployment in opngw-control. Control sends a signed assignment to the runner. The runner builds components with a build section with BuildKit, which pushes the image to the internal registry, and pulls images by digest. The runner runs the release command, starts the new containers next to the old ones and reports them ready; control then publishes a gateway snapshot with the new targets, and the old containers are removed 30 seconds later."
sequenceDiagram
  participant Dev as Push or CLI
  participant Control as opngw-control
  participant Runner
  participant BK as BuildKit
  participant Reg as Registry
  participant GW as Gateway
  Dev->>Control: start a deployment
  Control->>Runner: signed assignment
  Runner->>BK: build, if a component has a build section
  BK->>Reg: push the image
  Runner->>Reg: pull by digest
  Note over Runner: release command, then new containers
  Runner-->>Control: replicas ready
  Control->>GW: snapshot with the new targets
  Note over Runner: old containers go after 30 s
```

1. **Release step.** Each `release` command runs once in the new image next to the running
   version (migrations). A non-zero exit fails the deployment.
2. **Rollout.** New containers start next to the old ones. When a new container passes its
   readiness check, the gateway gets it as a target; 30 seconds later the old one is removed.
3. **Live.** When every replica of the new version is ready. Routes from the manifest are served
   by the gateway with their access rules, rate limits, WAF and identity header.

A failed release step, or a new version that is not ready within 15 minutes, fails the deployment
and leaves the previous version running. The console shows the message and the last state of each
container.

## Logs

```sh
opngw logs --follow --since 1h          # output of every component's containers
opngw logs --component api --tail 200
opngw logs --build                      # build output of the newest deployment
```

The application page shows the same (**Logs**: component, lines per container). The control
plane asks the runner on request; it does not store logs. Reading logs needs `config:deploy`,
since output may contain personal data. API:
`GET /api/v1/tenants/{tenant}/applications/{id}/logs?component=api&environment=production&tail=200`.

### Live in the console

**Logs → Live** follows a component's output as it is written, and an unfinished deployment on
**Deployments** shows its status, containers and build output as they change
([ADR-0102](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0102-live-logs-and-health.md)).
Both are server-sent event streams you can also read yourself:

```sh
curl -N -H "authorization: Bearer $TOKEN" \
  "https://app.opngw.com/api/v1/tenants/$TENANT/applications/$APP/logs/stream?environment=production&component=api"
```

- `…/logs/stream?environment=&component=`: `event: line` with
  `{ component, replica, stream, time, text }`; the last 100 lines first, then new lines every
  two seconds. `event: error` ends it when the runner can't be reached; it ends after 30 minutes.
- `…/deployments/{deployment}/events`: `event: deployment` with the deployment (status,
  containers, builds) whenever it changes, until it succeeded, failed or was superseded.
  `event: build_output` carries a running build's output as it is written:
  `{ build, component, reset, text, truncated, capped }`. Append `text` to what you have for the
  build, or replace it when `reset` is true. Only the last 64 KiB and at most 1 MiB per build are
  streamed: `truncated` means earlier output is missing, `capped` that live output stopped. The
  stored end of the log (64 KiB) arrives with the build's result in `event: deployment`. Runners
  send live output from agent 0.1.6 on; with older ones the output arrives when the build ends.

### Health

**Environments → Health** shows per component how many containers of the live version run, are
ready and fail, with the newest problem the runner reported, and the environment's cold starts
when it scales to zero: `GET …/applications/{id}/metrics?environment=`.

### Request metrics

The gateways count every request a routed component answers: requests, status classes (2xx, 3xx,
4xx, 5xx) and the time to the response head in fixed latency buckets, per component and minute.
They report the counts every 2 seconds; the control plane adds up all gateways and keeps a
per-minute series for 2 days and a per-hour series for 30 days (ADR-0158). No path, client or
credential is part of the counts.

- **Console:** the application's **Overview** shows requests, server errors and p95 for an
  environment and a range (1 hour, 24 hours, 7 days, 30 days), a chart of requests by status
  class, the p50/p95/p99 latency per step and a table per component.
- **CLI:** `opngw app metrics shop -e production --since 6h --step 15m` prints the range per
  component and every step with requests; `--component api` narrows it, `--json` prints the
  answer.
- **API:** `GET …/applications/{id}/metrics?environment=&from=&to=&step=&component=` answers the
  health view above plus `requests`: `total`, `components` (one summary per routed component)
  and `points` (every step, empty ones included), each with `requests`, `status_2xx` …
  `status_5xx`, `mean_ms`, `p50_ms`, `p95_ms` and `p99_ms`.
  - `from` and `to` are RFC 3339 times or Unix seconds; the default is the last hour.
  - `step` is seconds or `30s`, `5m`, `1h`, `1d`, rounded up to a minute while the range starts
    within the last 2 days and to an hour before that; the default gives about 60 points.
  - A range is at most 30 days and an answer at most 1440 points (`400` beyond).

Percentiles come from the latency buckets (upper bounds 1, 2.5, 5, 10, 25, 50, 100, 250, 500 ms,
1, 2.5, 5, 10 s), interpolated within a bucket: exact to the bucket, and correct across gateways
and steps. Requests the gateway answers itself after choosing the route (`413`, `429`, firewall
blocks, `502` when no container answers) count; requests that match no route do not.

## Roll back

**Roll back** on an earlier deployment (console: Applications → Deployments),
`opngw deployments redeploy <id>` or `POST …/deployments/{id}/redeploy` rolls back to exactly what
that deployment ran: its images, its manifest, its OpenAPI documents and its commit. The
repository is not read, so a rollback works even when the branch has moved on or GitHub cannot be
reached.

To deploy the earlier images with the **current** configuration instead, use **Deploy again with
the current opngw.yaml** in the console, `opngw deployments redeploy <id> --current`, or send
`{ "source": "current" }`: the manifest and OpenAPI documents are read again from the commit the
branch points at now (else the manifest stored with the application). Before 2026-12-08 this was
what every redeploy did.

```sh
opngw deployments list                     # ID, environment, status, commit; --page 2 for more
opngw deployments redeploy 8f3c… --yes     # roll back without asking
opngw deployments redeploy 8f3c… --current # earlier images, current opngw.yaml
```

The console shows each deployment's commit with seven characters, linked to the commit page for
repositories on github.com. Both the console and the command line tool say what a rollback resets
before it starts; without a terminal the command line tool needs `--yes`.

> [!IMPORTANT]
> A rollback resets code and configuration only. Database schemas and data, bucket contents,
> secrets and variables stay as they are: a migration that the newer version ran is not undone,
> so the older version must still work with the newer schema. To go back in time with a
> PostgreSQL database, [restore it to a point in time](../databases.md#backups-and-point-in-time-restore) separately.

## API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/tenants/{tenant}/applications/{id}/inputs?environment=` | Declared secrets and variables, what is missing |
| `PUT /api/v1/tenants/{tenant}/applications/{id}/variables/{environment}/{name}` | `{ "value": "…" }` |
| `GET /api/v1/tenants/{tenant}/applications/{id}/secrets` | Names, environments and dates |
| `PUT /api/v1/tenants/{tenant}/applications/{id}/secrets/{environment}/{name}` | `{ "value": "…" }` |
| `DELETE /api/v1/tenants/{tenant}/applications/{id}/secrets/{environment}/{name}` | Delete |
| `GET /api/v1/tenants/{tenant}/applications/{id}/deployments?offset=&limit=` | History, newest first |
| `POST /api/v1/tenants/{tenant}/applications/{id}/deployments` | `{ "environment", "images": { "<component>": "<ref@sha256:…>" } }` |
| `GET /api/v1/tenants/{tenant}/applications/{id}/deployments/{deployment}` | Status, containers and, with a DNS binding, `dns` |
| `POST /api/v1/tenants/{tenant}/applications/{id}/deployments/{deployment}/redeploy` | Rollback to the deployment's snapshot; `{ "source": "current" }` uses the current `opngw.yaml` |
| `POST /api/v1/tenants/{tenant}/applications/{id}/deployments/{deployment}/dns-sync` | Publish a live deployment's hosts in DNS again; answers the DNS status ([Environments](environments.md#publish-the-hosts-in-dns)) |
| `GET /api/v1/tenants/{tenant}/applications/{id}/logs?component=&environment=&tail=` | Recent container output |
| `GET /api/v1/tenants/{tenant}/applications/{id}/logs/stream?component=&environment=` | Live container output (SSE) |
| `GET /api/v1/tenants/{tenant}/applications/{id}/deployments/{deployment}/events` | Deployment progress (SSE) |
| `GET /api/v1/tenants/{tenant}/applications/{id}/metrics?environment=&from=&to=&step=` | Containers per component, cold starts, request metrics |

Secrets need `config:write`, deployments `config:deploy`. Audit actions:
`application.secret.set`, `application.secret.delete`, `application.deploy`.

| Error | Meaning |
| --- | --- |
| `422 invalid_deployment` | One problem per line: unpinned or missing images, unknown environment, a workflow without a port |
| `422 missing_inputs` | One missing secret or variable per line |
| `409 no_runner` | No approved runner can take the environment |
| `409 no_isolate_runner` | The environment has isolates but no runner supports them |
| `409 no_runner_capacity` | The runner has not enough memory left for the deployment or the new replica count ([Runner memory](#runner-memory)); or, with the reason `missing_feature: <kind>`, no runner runs a kind of workload the deployment needs, such as `postgres` or `isolates` on a containerd-only pool ([Runners](../../self-hosting/runners.md#what-each-engine-runs)) |
| `409 not_live` | `dns-sync`: the deployment did not succeed |
| `409 no_dns_binding` | `dns-sync`: the environment has no DNS binding |
| `422 reference_not_found` | The connected branch does not exist (or the token cannot see the repository) |
| `502 repository_unreachable` | The repository could not be read (network, token) |

## Limits

- One runner per application environment; all replicas run there.
- A route whose host and prefix the tenant configuration already routes is left out.
