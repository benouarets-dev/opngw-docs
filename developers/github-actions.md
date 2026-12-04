---
title: Deploy from GitHub Actions
description: Deploy and open previews from GitHub Actions without a stored secret - the workflow exchanges its OIDC ID token for a short-lived deploy token of one application.
updated: 2026-12-04
audience: developers
tags: [github, github-actions, oidc, ci, deployments, previews]
---

A GitHub Actions workflow can deploy an application without an opngw token in the repository's
secrets. GitHub signs an ID token for the run; opngw checks it against rules you set on the
application and hands back a deploy token that lasts one hour and reaches only that application.
Background: [ADR-0113](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0113-reserved-domains-and-ci-deploys.md).

## Trust a repository

Open the application › **Settings** › **Deploy from GitHub Actions** and add a rule. A rule names
what GitHub puts into the ID token's `sub`:

| Rule | Who gets a token |
| --- | --- |
| `repo:acme/shop:ref:refs/heads/main` | runs on the branch `main` |
| `repo:acme/shop:ref:refs/tags/v*` | runs on tags `v…` |
| `repo:acme/shop:environment:production` | jobs that use the GitHub environment `production` |
| `repo:acme/shop:pull_request` | runs of pull requests: only that pull request's preview |

`*` matches within one part; the repository itself has no wildcard. For branch, tag and
environment rules you can limit the opngw environments the token may deploy; empty means every
environment except previews. The page also shows the **audience** and the **token endpoint** the
workflow needs.

The tokens act as the person who created the rule, limited to the application. When that person
leaves, the rule goes too. The first exchange pins GitHub's ids of the repository and its owner, so
a repository deleted and recreated under the same name is not trusted; create the rule again in
that case.

Prefer protected branches, tags or GitHub environments with required reviewers: whoever can run a
workflow on a trusted ref can deploy.

## The workflow

The opngw action [`benouarets-dev/opngw-action`](https://github.com/benouarets-dev/opngw-action)
does the exchange, the deploy and the preview. One workflow covers pushes and pull requests:

```yaml title=".github/workflows/deploy.yml"
name: deploy

on:
  push:
    branches: [main]
  pull_request:
    types: [opened, synchronize, reopened, closed]

permissions:
  contents: read
  id-token: write # lets the job ask GitHub for an ID token
  pull-requests: write # the preview comment

jobs:
  deploy:
    # Pull requests from forks get no ID token.
    if: github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    concurrency:
      group: deploy-${{ github.event.pull_request.number || github.ref }}
      cancel-in-progress: ${{ github.event_name == 'pull_request' }}
    steps:
      - uses: actions/checkout@v4
      - id: opngw
        uses: benouarets-dev/opngw-action@v1
        with:
          application: 0193f5c2-7d1e-7c55-a3b1-1c2d3e4f5a6b
      - run: echo "Live at ${{ steps.opngw.outputs.url }}"
```

| Event | What the action does |
| --- | --- |
| push (and every other event but `pull_request`) | deploys `environment` (default `production`) and waits for it |
| `pull_request` opened, synchronize, reopened, ready_for_review | opens or updates the pull request's preview and comments its address |
| `pull_request` closed | removes the preview |
| other `pull_request` activity | nothing |

With a connected repository opngw builds the components itself. To build in the workflow instead,
push the image and pass it by digest; components without an image are still built by opngw:

```yaml
      - id: image
        uses: docker/build-push-action@v6
        with:
          push: true
          tags: ghcr.io/acme/shop:${{ github.sha }}
      - uses: benouarets-dev/opngw-action@v1
        with:
          application: 0193f5c2-7d1e-7c55-a3b1-1c2d3e4f5a6b
          images: web=ghcr.io/acme/shop@${{ steps.image.outputs.digest }}
```

The image must be pullable by opngw's runners (a public package, or registry credentials on
opngw). A repository with several applications, one per folder, runs one job per changed folder
with `manifest: apps/<name>/opngw.yaml`; the action's repository has that and other examples.

### Inputs

| Input | Default | Meaning |
| --- | --- | --- |
| `server` | `https://app.opngw.com` | The console's address; the ID token's audience. |
| `application` | (required) | The application's id. With `token` also `<tenant>/<name>` or `<organization>/<tenant>/<name>`. |
| `manifest` | `opngw.yaml` | Sent before a deploy when the application has no connected repository and the file differs from the stored manifest. Empty: never. |
| `environment` | `production` | The environment a push deploys. |
| `mode` | `auto` | `auto` (table above), `deploy`, `preview` or `cleanup`. |
| `images` | | `component=registry/name@sha256:…`, one per line: images built in the workflow. |
| `token` | | A management token (`opngw_pat_…`) or CLI login (`opngw_rt_…`) from a secret, for runs without OIDC. |
| `wait` | `true` | Follow the deployment until it succeeded, failed or was superseded, with the build output in the log. |
| `timeout` | `30` | Minutes to wait. |
| `comment` | `true` | One comment per application on the pull request with the preview's address, updated on every push. |
| `github-token` | `${{ github.token }}` | Token for the comment; the job needs `pull-requests: write`. |

### Outputs

| Output | Meaning |
| --- | --- |
| `deployment-id` | The deployment's id. |
| `status` | `succeeded`, `failed`, `superseded`, or the first status with `wait: false`. |
| `environment` | The deployed environment, `<base>-pr-<number>` for a preview. |
| `url` | The environment's first address. |
| `preview-url` | The preview's first address (pull requests only). |

The step fails when the deployment fails, and prints the end of the failed builds' output. A
deployment superseded by a newer one is a warning.

## Previews

Previews need one environment of the manifest with `pull_requests: true`
(see [Previews](previews.md)); without one the action warns and opens nothing. A pull request
token reads the application's **stored** manifest: a changed `opngw.yaml` in the pull request
takes effect with the next deploy of the default branch, and the action warns about the
difference. The preview's builds read the pull request's branch from the connected repository,
or use the images passed in. When the [GitHub app](github.md) already opens previews for the
repository, use one of the two, not both.

## What happens

1. The job asks GitHub for an ID token with the audience set to the console's address exactly,
   e.g. `https://app.opngw.com` (no trailing slash).
2. It exchanges the token:

   ```http
   POST /api/v1/github/oidc/token
   Content-Type: application/json

   {"id_token": "<GitHub ID token>", "application_id": "<application id>"}
   ```

   The answer holds `access_token` (`opngw_gh_…`, valid 3600 s), `scope` (`deploy` or `preview`),
   `tenant_id`, `application_id`, `pull_request` and `environments`.
3. With `Authorization: Bearer opngw_gh_…` it deploys like `opngw deploy`: `PUT
   /api/v1/tenants/{tenant}/applications/{id}` with the `opngw.yaml` when the application has no
   connected repository, then `POST …/deployments` with `{"environment": "production"}` (and
   `images` for images built in the workflow), and follows `GET …/deployments/{deployment}/events`.

For pull requests a token opens or updates only its own preview: `PUT …/previews/{number}` with
`{"branch": "<head branch>", "base": "<base branch>", "title": "<title>"}`, and `DELETE
…/previews/{number}` when the pull request closes. Tokens of runs triggered by
`pull_request_target` are refused, and GitHub gives no ID tokens to pull requests from forks.

Every ID token is accepted once, must be at most 15 minutes old and must come from
`https://token.actions.githubusercontent.com`. Each exchange is in the audit log
(`application.github_token.exchange`) with the repository, ref, commit, run and actor.

## Troubleshooting

The action prints the error code, opngw's message and what to do; for a rejected ID token also the
claims of the run (`sub`, repository, ref, event), which is what a rule has to match.

| Error | Meaning | What to do |
| --- | --- | --- |
| no ID token | The job lacks `permissions: id-token: write`, or the pull request comes from a fork. | Add the permission; forks cannot deploy this way. |
| `invalid_token` (401) | Not a GitHub ID token, wrong audience, expired or too old, missing claims, or `pull_request_target`. The message says which. | Set `server` to the console's address exactly; trigger on `pull_request`. |
| `token_replayed` (401) | The ID token was exchanged before. | Re-run the job. |
| `untrusted` (403) | Wrong application id, no rule matches the token's `sub`, or the rule is pinned to another repository. | Compare the printed `sub` with the rules; recreate the rule for a recreated repository. |
| `github_unavailable` (503) | GitHub's signing keys could not be loaded. | The action retries twice; re-run later. |
| `github_scope` (403) | The deploy token may not do this: an environment outside the rule, a preview with a push token, a deploy with a pull request token. | Check the rule's environments and the `environment` and `mode` inputs. |
| `unauthorized` (401) | The deploy token expired (one hour) or its rule was deleted; or the `token` input is invalid. | Re-run; check the rule or the secret. |
| `no_previews` (422) | No environment takes pull requests. | Add `pull_requests: true` to one and deploy the default branch (a warning only). |
| `reserved_domain` (403) | A host of the manifest belongs to the installation's own domains. | See [Reserved domains](../administrators/reserved-domains.md). |

## Other CI systems

Management tokens and CLI logins keep working: store one as `OPNGW_TOKEN` and run
`opngw deploy` (see [Command line tool](cli.md)), or pass it to the action as `token`.

## Related pages

- [GitHub](github.md)
- [Previews](previews.md)
- [Deployments](applications/deployments.md)
