---
title: Previews
description: One environment per pull request, with its own hosts, database branches, buckets and user directory, deployed from the pull request and removed when it closes.
updated: 2026-12-06
audience: developers
tags: [previews, pull-requests, environments, database-branches, buckets, sign-in]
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
  secrets and variables. Generated secrets are its own.
- **Databases:** every SQLite database and PostgreSQL instance of the preview is a
  [branch](#database-branches) of the base environment's.
- **Buckets and sign-in:** the preview gets [its own buckets](#buckets) (empty, or a copy) and
  [its own user directory](#sign-in) (or its own client of the base's).
- **Everything else** is the preview's own and starts empty: [other resources](#other-resources).
- **Closed or merged:** the preview goes, with its containers, routes, secrets, variables,
  database branches, buckets, user directory and volumes.
- **Forks:** pull requests from forks are never deployed; their code would run with your secrets.

## Database branches

A preview never writes into the data of another environment. Each `kind: sqlite` and
`kind: postgres` resource (run by opngw) gets a branch
([ADR-0120](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0120-database-branches-for-previews.md)):

- **From where:** the database of the environment the pull request's base branch deploys —
  usually `production` — at the moment the preview first deploys. Later pushes keep the branch; a
  reopened pull request gets a new one.
- **Migrations:** the preview's deployment waits in `pending` until its branches are ready, so its
  release step runs the pull request's migrations on the branch, just as they will run on the base
  after the merge. Nothing written in a preview flows back.
- **What it gets:** set per resource with `branch`:

```yaml title="opngw.yaml"
resources:
  db: { kind: sqlite }                  # branch: schema (the default)
  analytics: { kind: postgres, branch: copy }
  scratch: { kind: sqlite, branch: empty }
```

| `branch` | The branch gets |
| --- | --- |
| `schema` (default) | tables, indexes, views and triggers, plus the rows of migration history tables (`_prisma_migrations`, `__drizzle_migrations`, `d1_migrations`, `_sqlx_migrations`, `schema_migrations`, `knex_migrations`, `goose_db_version`, `flyway_schema_history`, `alembic_version`, `django_migrations`, `__EFMigrationsHistory`, `SequelizeMeta`, `atlas_schema_revisions`, `migrations`); no other rows |
| `copy` | every row of the base, consistent at one moment |
| `empty` | an empty database; the release step builds it (and may seed it) |

> [!IMPORTANT]
> Production rows are usually personal data. A preview runs unreviewed code under a public
> address, so copying them there needs its own justification under the GDPR (data minimisation,
> security of processing). That is why `schema` is the default (data protection by default,
> Art. 25(2)); choose `copy` deliberately, and seed test data in the release step instead where
> you can.

- **How:** SQLite copies are taken by the database node with SQLite's online backup while the base
  keeps serving (needs agent 0.1.6 on database nodes); PostgreSQL branches are a `pg_dump` of the
  base restored into the preview's own instance with `pg_restore`, through the instance's export
  and import jobs. A `copy` of PostgreSQL is limited to 5 GiB.
- **Waiting:** SQLite branches must be ready within 10 minutes, PostgreSQL branches within 60
  minutes; otherwise the deployment fails with the reason, and the next push tries again.
- **Credentials:** the preview's bindings point at its branch, with its own token and passwords;
  the base's never reach the preview.
- **Removal:** closing the preview deletes its SQLite branches with their backups; PostgreSQL
  branches are dropped first, then the environment and the instance's backups go.
- **Quota:** at most 10 previews with database branches per application (`422 branch_quota`).

Resources bound by reference (`database: <name>`) and external resources are not branched; a
preview uses them like its base does.

To branch a database by hand, without a pull request, see
[Manual database branches](databases.md#manual-database-branches): they use the same modes and
count against the same limit of 10 branched environments per application.

## Buckets

Each `kind: bucket` resource of a preview is a bucket of its own, `<app>-<preview>-<resource>`,
with its own access key that reaches only it
([ADR-0120 addendum](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0120-database-branches-for-previews.md#addendum-buckets-sign-in-and-every-other-resource-in-previews-runner-volumes-2026-12-04)).
The preview's bindings and `${files-bucket}`, `${files-access-key-id}`, `files-secret-access-key`
name it; the base's key never reaches the preview.

```yaml title="opngw.yaml"
resources:
  uploads: { kind: bucket }               # branch: empty (the default)
  catalog: { kind: bucket, branch: copy } # the base's objects, copied
```

| `branch` | The preview's bucket gets |
| --- | --- |
| `empty` (default) | nothing; the release step may seed it |
| `copy` | the base bucket's current objects with their content type and metadata, copied on the storage node before the release step |

- Uploads are often more personal than rows (avatars, documents, invoices), so a bucket starts
  empty unless you ask for a copy. There is no `schema` for buckets.
- A `copy` takes the objects listed when the preview first deploys, one by one: an object changed
  meanwhile arrives in its newer version. Earlier versions, delete markers and the base's
  versioning and lifecycle settings are not copied.
- **Limit:** a `copy` takes at most 1 GiB and 10,000 objects; a larger base fails the deployment
  with its size. Use `empty` and seed the preview instead.
- **Removal:** the bucket, its objects and its key go with the preview.

## Sign-in

A sign-in resource (`kind: oidc`) in a preview never hands people's accounts of the base's user
directory to code nobody has reviewed:

```yaml title="opngw.yaml"
resources:
  auth: { kind: oidc, directory: Shop, domain: id.example.com } # branch: empty (the default)
```

| `branch` | The preview gets |
| --- | --- |
| `empty` (default) | its own empty user directory `<directory>-<app>-pr-<n>` on `pr-<n>-<app>-id.example.com`, with a client whose redirect URIs are the preview's hosts |
| `shared` | its own client in the base's directory, redirecting only to the preview's hosts: your real accounts sign in to the preview |

- The preview's directory takes sign-up, passwords and the MFA policy from the base's directory,
  but no people, groups, organizations, identity providers or SCIM. Its domain is verified when
  the base directory's is; the wildcard record of the previews (`*.example.com`) serves it. Invite
  testers there, or turn sign-up on.
- `shared` is for internal applications whose testers sign in with company accounts. Anyone
  signed in to the base directory who opens the preview link is signed in to the preview, and the
  preview's code receives their tokens: choose it only when you trust every pull request's author.
- There is no `copy`: copying people would copy their passwords, passkeys and second factors.
- **Removal:** the preview's directory with everything in it, or its client, goes with the
  preview; the base's directory and clients are never touched.

## Other resources

| Resource | In a preview | When the preview goes |
| --- | --- | --- |
| `kv`, `queue` | its own, empty | deleted |
| `durable_object` | its own storage on the runner, empty (object ids depend on the environment, so a copy would not match) | its objects, records and backups are deleted |
| `workflow` | its own instances | its instances are deleted |
| cron triggers | run as written, against the preview's own resources | their run records go |
| email (`triggers.email`) | mail arrives only through a routing rule that names the preview | rules naming it stay and reject mail |
| `service` | reaches the other application like the base does | — |
| external, `database: <name>` | shared with the base | — |

Volumes of the preview's components and its PostgreSQL instance are removed from the runner once
the preview is gone (a PostgreSQL volume after its backups are deleted); runners need agent 0.1.6
for that.

## See and remove previews

The application's **Environments** tab lists every environment and open preview with its branch
or pull request, its addresses and its newest deployment; a preview can be removed there by hand.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/v1/tenants/{tenant}/applications/{id}/environments` | environments and open previews with URLs and deployments |
| `PUT /api/v1/tenants/{tenant}/applications/{id}/previews/{number}` | open or update a preview without a pull request: `{"branch", "base"?, "title"?, "images"?}`, deployed with the stored manifest (`config:deploy`) |
| `DELETE /api/v1/tenants/{tenant}/applications/{id}/previews/{number}` | remove a preview (`config:deploy`) |

A preview's entry in the environments list carries its `databases` (SQLite and PostgreSQL) and
its `resources` (buckets and sign-in): `resource`, `kind`, `mode`, `status` (`pending`,
`copying`, `ready`, `failed`, `removing`), `source_environment`, `created_at`, `branched_at`
(when its data was taken), `message`, `bytes` (the PostgreSQL dump, or the bytes a bucket copy
copied) and `target` (the preview's bucket, user directory or client) — "branched from
production at 14:02".

Audit actions: `application.preview.set`, `application.preview.remove`,
`application.database.branch`, `application.database.unbranch`.

## GitHub Apps created before previews

Previews need the app's **Pull requests: Read** permission and the **Pull request** event. Apps
created from now on ask for both. For an older app, add them under *Permissions* and *Subscribe
to events* in the app's settings on GitHub; each installation then accepts the new permission.
