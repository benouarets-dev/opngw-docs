---
title: GitHub
description: Connect GitHub to an organization or your own account, import repositories and deploy on every push.
updated: 2026-12-04
audience: developers
tags: [github, repositories, builds, continuous-deployment]
---

opngw builds and deploys applications straight from GitHub repositories. Connect GitHub once and
pick repositories without tokens, or import a single repository with a token.

## How the connection works

opngw talks to GitHub through **one GitHub App per installation**
([ADR-0059](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0059-connect-github.md),
[ADR-0084](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0084-github-connections-of-organizations-and-persons.md)).
The app reads repository contents, metadata and pull requests with short-lived credentials and
receives `push` and `pull_request` events (the latter for [previews](previews.md)).

- The **platform's administrators** create the app once. It belongs to a GitHub organization, not
  to a person.
- **Organization owners and admins** connect GitHub once for every tenant of the organization.
- **Every person** can also connect their own GitHub account and then pick its repositories in
  every tenant they work in.

```mermaid title="GitHub connections" alt="The platform's administrators create one GitHub App. Organization owners and admins install it for the organization, and that connection serves every tenant of the organization. Every person can also install it on their own GitHub account; that personal connection serves the tenants the person works in."
flowchart TB
  admin([Platform administrators]) -->|create once| ghapp[GitHub App<br/>of opngw]
  ghapp --> orgconn[Organization connection<br/>installed by owners and admins]
  ghapp --> personal[Personal connection<br/>installed by a person]
  orgconn -->|every tenant| ta[Tenants of the organization]
  personal -->|tenants the person works in| tb[Tenants of that person]
```

## Connect GitHub

1. In the tenant console open **Account → GitHub** (or **Hosting → GitHub**) and choose
   **Install the GitHub App**.
2. On GitHub, pick the account or organization and the repositories the app may read.
3. After GitHub's redirect, confirm with **Connect**.

**Applications → From a connected repository** then lists the repositories of the organization's
connection and your own, and **Deploy on every push** builds and deploys each push to the branch.

> [!IMPORTANT]
> Deployments through a personal connection stop when that person leaves the tenant: pushes no
> longer deploy, and deploying answers `409 installation_unavailable` until the repository is
> connected again. Use the organization's connection for production applications.

A connection that applications still use is only disconnected with `force=true`; its applications
then stop deploying on push.

## Share a deploy link

A "Deploy" link for a repository opens the tenant console with the repository filled in:

```text
https://app.example.com/deploy?repository=https://github.com/acme/shop
```

## Import with a token

Without a connection, import a repository with a token (for private repositories: read access to
contents):

```sh
opngw app import https://github.com/acme/shop --branch main --token-file token.txt
opngw app deploy shop --environment production --wait
```

or **Hosting → Applications → Import from GitHub** in the console. The token is stored sealed and
only handed to the build, as a BuildKit secret.

## What a build does

- opngw reads `opngw.yaml` from the repository. Every deployment reads it again from the branch,
  so manifest changes are pushed, not edited in the console. Without `opngw.yaml` the console
  suggests a [framework preset](applications/components.md#detection) and creates the
  application from it.
- Every deployment builds the components that have a `build` section before it rolls them out,
  from their Dockerfile or the one their [preset](applications/components.md#presets) generates.
- Build status and the end of the output appear on the application page; `opngw logs --build`
  shows the build output in the terminal.

Builds run with BuildKit and push to the internal image registry.

> [!NOTE]
> **Self-hosting:** a platform administrator creates the GitHub App in the platform console
> (**GitHub → Create on GitHub**). The single-host installation includes BuildKit and the internal
> registry; see [Installation](../self-hosting/installation.md).

## API

| Endpoint | Purpose |
| --- | --- |
| `POST /api/v1/tenants/{tenant}/applications/import` | `{ "repository", "branch", "path", "token" }`: application from a GitHub repository |
| `GET/PUT/DELETE /api/v1/tenants/{tenant}/applications/{id}/source` | Repository to build from (token write-only) |
| `GET /api/v1/tenants/{tenant}/github` | Whether the app exists and the connections usable in the tenant |
| `GET /api/v1/tenants/{tenant}/github/repositories` | Repositories of the organization's and your own connections |
| `GET /api/v1/organizations/{org}/github` | The organization's connections |
| `POST /api/v1/organizations/{org}/github/installations` | Connect for the organization (owners and admins) |
| `DELETE /api/v1/organizations/{org}/github/installations/{id}` | Disconnect (`?force=true` while in use) |
| `GET /api/v1/me/github` | Your own connections |
| `POST /api/v1/me/github/installations` | Connect your own account |
| `DELETE /api/v1/me/github/installations/{id}` | Disconnect your own account |
