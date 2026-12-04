---
title: Previews
description: One environment per pull request, with its own hosts, deployed from the pull request and removed when it closes.
updated: 2026-12-04
audience: developers
tags: [previews, pull-requests, environments]
---

A preview environment runs an application once per pull request, so reviewers can try a change
before it is merged ([ADR-0100](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0100-pull-request-previews.md)).

## Declare a preview environment

```yaml title="opngw.yaml"
environments:
  production: {}
  preview:
    pull_requests: true          # one environment per pull request
    scale_to_zero: { idle: 15m } # previews sleep while nobody looks at them
    components:
      web:
        env: { NEXT_PUBLIC_BANNER: preview }
```

At most one environment has `pull_requests: true`. It is the template of every preview: its
`components` overrides apply, and [scale to zero](applications/environments.md#scale-to-zero)
keeps idle previews cheap.

## How previews run

With a [connected repository](github.md) and **Deploy on every push**, every pull request against
the connected branch gets its own environment `<name>-pr-<number>`, e.g. `preview-pr-42`:

- **Opened, reopened or pushed to:** opngw builds and deploys the pull request's head branch, with
  the head's `opngw.yaml`. The application's stored manifest stays the default branch's.
- **Hosts:** each route host `shop.example.com` is served as `pr-42-shop.example.com`. One wildcard
  DNS record `*.example.com` pointing at the gateway covers every preview; certificates are
  requested automatically. Wildcard route hosts (`*.example.com`) have no preview.
- **Secrets and variables:** a preview starts with copies of the template environment's asked
  secrets and variables. Generated secrets and an own PostgreSQL instance are its own.
- **Closed or merged:** the preview goes, with its containers, routes, secrets and variables.
- **Forks:** pull requests from forks are never deployed; their code would run with your secrets.

> [!NOTE]
> Applications with buckets, SQLite databases or sign-in resources get no previews yet: those
> would be created per pull request and outlive it. Database branching comes later.

## See and remove previews

The application's **Environments** tab lists every environment and open preview with its branch
or pull request, its addresses and its newest deployment; a preview can be removed there by hand.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/tenants/{tenant}/applications/{id}/environments` | environments and open previews with URLs and deployments |
| `DELETE /api/v1/tenants/{tenant}/applications/{id}/previews/{number}` | remove a preview (`config:deploy`) |

Audit actions: `application.preview.set`, `application.preview.remove`.

## GitHub Apps created before previews

Previews need the app's **Pull requests: Read** permission and the **Pull request** event. Apps
created from now on ask for both. For an older app, add them under *Permissions* and *Subscribe
to events* in the app's settings on GitHub; each installation then accepts the new permission.
