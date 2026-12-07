---
title: Environments
description: Branches per environment, overrides, DNS records for the hosts, replica changes without a commit, and scale to zero.
updated: 2026-12-07
audience: developers
tags: [applications, environments, dns, replicas, scale-to-zero]
---

An environment is one running copy of an application, such as `production` or `staging`, with its
own secrets, settings, resources, private network and deployments.

## Branches and overrides

Without an `environments` section the application has one environment, `production`, deployed
from the default branch. Each environment deploys either a `branch`, the default branch (one
environment without `branch`), or pull request previews (`pull_requests: true`, one environment).

```yaml title="opngw.yaml"
environments:
  production:                   # the default branch
    components:
      api: { replicas: 3 }
  staging:
    branch: develop
  preview:
    pull_requests: true         # one preview per pull request
    components:
      web:
        env: { NEXT_PUBLIC_BANNER: preview }
```

`components` changes `replicas`, `resources`, `env` and `secrets` of single components in that
environment.

The environment with `pull_requests: true` is the template of the pull request previews: each
open pull request runs as `<name>-pr-<number>` with its own hosts. See [Previews](../previews.md).

## Hosts of an environment

`hosts` serves an environment under other domains, e.g. staging or a lab installation, from the
same manifest. A route host or the `domain` of a `kind: oidc` resource equal to a key or under it
is served with that part replaced; the longest key wins:

```yaml title="opngw.yaml"
environments:
  production: {}
  lab:
    branch: lab
    hosts:
      example.com: example.lab      # api.example.com → api.example.lab, *.example.com → *.example.lab
    components:
      web:
        env: { PUBLIC_URL: https://example.lab }   # values in env are not rewritten
```

- Keys and values are domains without wildcards. A host already under the value stays as it is,
  so `example.com: staging.example.com` works too.
- The sign-in client's redirect URIs, certificates, routing and the user directory opngw creates
  (`id.example.com` → `id.example.lab`) follow the moved hosts. Previews of the environment add
  their `pr-<n>-` prefix to the moved hosts.
- URLs in `env` are not rewritten: override them under `components`, or take them from
  `variables`.
- Deploy such an environment explicitly (`opngw deploy --env lab`); its `branch` only decides
  which pushes deploy it.

On an installation whose own PKI issues the route certificates (lab and private installations),
application containers trust its root CA: `NODE_EXTRA_CA_CERTS` and `SSL_CERT_DIR` point to
`/etc/opngw-trust/opngw-root-ca.pem` unless the application sets them, so Node.js and Go reach
the application's own hosts over HTTPS. Other runtimes can read that file.

## Publish the hosts in DNS

An environment can publish its route hosts through a DNS provider of the tenant
([ADR-0165](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0165-hetzner-dns-and-the-deployment-dns-binding.md)):
after every successful deployment opngw writes one record per host, pointing at the
installation's gateways.

```yaml title="opngw.yaml"
environments:
  production:
    dns:
      provider: cloudflare         # name of a DNS provider of the tenant
      zone: example.com            # the zone the hosts are published in
```

- Only the environment's own route hosts are published, after the `hosts` mapping above. Each
  host must lie in the zone and belong to the tenant ([DNS records](../dns.md#which-names-you-can-write));
  otherwise its row says `conflict` and nothing is written for it. Wildcard hosts are skipped.
- A host becomes a `CNAME` to the gateways' name, or `A`/`AAAA` records to their addresses,
  whichever the operator configured. The zone apex needs addresses.
- A redeploy with the same hosts writes nothing. Hosts that are gone are deleted, but only
  records opngw wrote and whose value is still its own; records written by hand are never
  changed. Removing the binding deletes them the same way.
- DNS problems never fail a deployment. The deployment carries a DNS status
  (`synced`, `pending`, `conflict` or `error`) with one row per record; the next deployment, the
  console's **Sync DNS** button or `opngw deployments dns-sync <id>` try again.
- Pull request previews are not published.

Without `dns` in the manifest, the binding can be set in the console (**Environments → DNS**) or
through the API; while the manifest declares one, the API refuses changes with
`409 dns_in_manifest`:

```http
PATCH /api/v1/tenants/{tenant}/applications/{id}/environments/{environment}
Content-Type: application/json

{ "dns": { "provider": "cloudflare", "zone": "example.com" } }
```

- `provider` is the provider's name or id; a provider of another tenant is `404`.
- `"dns": null` removes the binding; a body without `dns` changes nothing.
- It needs `config:write` and is audited as `application.dns_binding.set` and
  `application.dns_binding.delete`; each record write as `dns.record.write` and
  `dns.record.delete`.
- `422 dns_target_missing`: the installation has no `[hosting] dns_target` or
  `dns_addresses` ([configuration](../../self-hosting/configuration.md#hosted-applications)).
- `422 invalid_dns_binding`: the zone is not a domain, or the provider cannot manage records
  (webhook providers only answer DNS-01 challenges).

## Change replicas without a commit

Replicas can be changed from the console, the mobile app or the API
([ADR-0082](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0082-applications-expose-services.md)):

```http
PUT /api/v1/tenants/{tenant}/applications/{id}/replicas
Content-Type: application/json

{ "environment": "production", "component": "api", "replicas": 4 }
```

- The change reaches the live version right away (a sleeping environment takes it when it wakes)
  and wins over `opngw.yaml` in later deployments.
- `"replicas": null` hands the decision back to the manifest.
- `GET …/replicas` lists the manifest's value, the override and what runs, per environment and
  component.
- It needs `config:deploy` and is audited as `application.replicas.set`.

## Scale to zero

`scale_to_zero` lets an environment stop its containers while nobody calls it
([ADR-0085](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0085-scale-to-zero.md)).
It is off unless an environment turns it on:

```yaml title="opngw.yaml"
environments:
  staging:
    branch: develop
    scale_to_zero: { idle: 15m }   # idle: 1m–24h, default 15m
```

- After `idle` without a request to any of its sleeping components, the environment stops them.
  The next request waits while they start again (a cold start of a few seconds) and then goes
  through. If they aren't ready within 30 s the gateway answers `503` with `Retry-After: 5`.
- **Which components sleep:** by default every `api`, `application` and `isolate` with routes and
  without volumes. `scale_to_zero: true` on a component adds it even with volumes (the volumes are
  kept) or without routes (an internal service that wakes with the environment);
  `scale_to_zero: false` keeps it running. PostgreSQL instances, buckets and SQLite databases
  never sleep.
- All sleeping components of the environment stop and start together, so they can keep calling
  each other by name. Use [cron triggers](workflows.md) instead of an in-process scheduler: a
  fire wakes the environment, which sleeps again 30 seconds after its calls end unless a request
  arrives. A queue consumer should keep `scale_to_zero: false`: nothing runs in a sleeping
  container.
- A container starts fresh after a sleep: files written inside it (outside volumes) and its
  earlier logs are gone, as after a deployment. Deploying always starts every component.
- An isolate stays loaded while it sleeps (it only gets no requests), so it wakes in
  milliseconds. Don't rely on its module state surviving a sleep, though: its host restarts with
  other deployments of your isolates and stops after a longer idle time of the runner.
- An environment with `scale_to_zero` needs at least one routed component that sleeps;
  `scale_to_zero: true` isn't allowed on workflows.

### Watch it

- The state of each environment (`running`, `stopping`, `idle`, `starting`), its last request and
  its cold starts: `GET /api/v1/tenants/{tenant}/applications/{id}/scale`.
- Gateways count held requests in the metrics `opngw_cold_start_requests_total` and
  `opngw_cold_start_wait_seconds`.

Runners from agent 0.1.5 on start a woken container within a fraction of a second of its readiness
check passing; older runners take 10–20 s longer. Measured on a small host, a request to a
sleeping Python application was answered after 0.6 s (p95 0.63 s), its own start included.
