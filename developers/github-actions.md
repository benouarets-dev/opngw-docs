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

The opngw action (`benouarets-dev/opngw-action`, coming soon) does the steps below; until then they
fit into a few lines of script.

```yaml title=".github/workflows/deploy.yml"
on:
  push:
    branches: [main]
permissions:
  id-token: write   # lets the job ask GitHub for an ID token
  contents: read
jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: benouarets-dev/opngw-action@v1
        with:
          url: https://app.opngw.com
          application: 0193f5c2-7d1e-7c55-a3b1-1c2d3e4f5a6b
          environment: production
```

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
   `images` for images built in the workflow), and polls `GET …/deployments/{deployment}`.

For pull requests a token opens or updates only its own preview: `PUT …/previews/{number}` with
`{"branch": "<head branch>"}`, and `DELETE …/previews/{number}` when the pull request closes.
Tokens of runs triggered by `pull_request_target` are refused, and GitHub gives no ID tokens to
pull requests from forks.

Every ID token is accepted once, must be at most 15 minutes old and must come from
`https://token.actions.githubusercontent.com`. Each exchange is in the audit log
(`application.github_token.exchange`) with the repository, ref, commit, run and actor.

## Errors

| Error | Meaning |
| --- | --- |
| `invalid_token` (401) | Not a GitHub ID token, wrong audience, expired or too old, missing claims, or `pull_request_target`. The message says which. |
| `token_replayed` (401) | The ID token was exchanged before; request a new one. |
| `untrusted` (403) | No rule of the application matches the token's `sub`, or the rule is pinned to another repository. |
| `github_scope` (403) | The deploy token may not do this: another application, an environment outside the rule, or another pull request. |
| `github_unavailable` (503) | GitHub's signing keys could not be loaded; retry. |

## Other CI systems

Management tokens and CLI logins keep working: store one as `OPNGW_TOKEN` and run
`opngw deploy` (see [Command line tool](cli.md)).

## Related pages

- [GitHub](github.md)
- [Previews](previews.md)
- [Deployments](applications/deployments.md)
