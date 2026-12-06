---
title: "Control plane database: SQLite or PostgreSQL"
description: Run the control plane on SQLite or PostgreSQL, migrate between them, and run several control plane instances.
updated: 2026-12-06
audience: operators
tags: [control-plane, database, sqlite, postgresql, high-availability]
---

The control plane keeps everything it knows (accounts, tenants, configuration, deployments,
certificates, the audit log) in one database. It supports two engines:

| Engine | Use it for | Instances |
|---|---|---|
| **SQLite** (default) | single-host installations | exactly one `opngw-control` |
| **PostgreSQL** 14 or newer | highly available installations | one or more `opngw-control` |

Both engines run the same code and the same schema (ADR-0150). Nothing else changes: gateways keep
their last signed configuration while the control plane is unavailable, whichever engine it uses.

## Choosing the engine

The scheme of `[database] url` in `control.toml` selects the engine:

```toml
[database]
url = "sqlite:///var/lib/opngw/control.db"
```

```toml
[database]
url = "postgres://opngw@db.internal:5432/opngw?sslmode=verify-full"
max_connections = 16   # optional, PostgreSQL only
```

- The password can stay out of the file: set `OPNGW_DATABASE_PASSWORD` in the service's
  environment (or a compose secret) and leave it out of the URL.
- Create the database empty and owned by the user in the URL. `opngw-control` creates its tables
  and applies schema updates at start; several instances starting at once are safe.
- opngw stores every column as text, 64-bit integers, floats or bytes and compares text bytewise
  (`COLLATE "C"`), so the database's locale does not matter.

## Moving an existing installation from SQLite to PostgreSQL

The move is offline and takes as long as copying the database (seconds for typical
installations). Gateways and nodes keep serving traffic with their last configuration meanwhile.

1. Create an empty PostgreSQL database and a user that owns it.
2. Stop every `opngw-control` instance.
3. Run the copy with the SQLite configuration still in place:

   ```sh
   opngw-control --config /etc/opngw/control.toml --migrate-to 'postgres://opngw:…@db:5432/opngw' --dry-run
   opngw-control --config /etc/opngw/control.toml --migrate-to 'postgres://opngw:…@db:5432/opngw'
   ```

   The command first writes a backup next to the SQLite file
   (`control.db.pre-postgres-<time>`), keeps the SQLite file locked while it runs, copies every
   table in one PostgreSQL transaction and compares row counts and a SHA-256 checksum of every
   table on both sides before it commits. `--dry-run` does all of that and rolls back. The report
   is printed and written to `control.db.migrated-to-postgres.json`.
4. Set `[database] url` to the PostgreSQL URL and start the control plane.

Secrets stay sealed: the copy moves the encrypted values byte for byte and never needs the vault
key, which stays where it is. The audit log's hash chain is preserved for the same reason.

To go back, set the URL to the SQLite file again, as long as nothing was written to PostgreSQL
since.

## Several control plane instances

With PostgreSQL you can run two or more `opngw-control` instances with the same configuration
file, the same signing key, vault key and sync CA files (ADR-0151):

- Every instance serves the console, the management API and the sync API.
- Exactly one instance runs the background jobs (rollouts, audit checkpoints, retention, log
  export, ACME, e-mail delivery, reconcilers). It holds the `jobs` lease in the database and renews
  it every 5 seconds; when it stops or loses the database, another instance takes over within
  about 20 seconds. The logs say `jobs lease taken` on the instance that runs them.
- Put the instances behind one name: a load balancer for the console and API ports, and a DNS
  name with all instances (or a TCP load balancer) as the gateways' `[sync] endpoint`. Gateways
  reconnect to another instance when theirs goes away.
- A deployment or any other change made through one instance reaches the nodes connected to
  the others at once: the instances tell each other through PostgreSQL (`LISTEN`/`NOTIFY` on the
  channel `opngw_hub`) and compare their state with the database every 5 seconds in case a
  notification was missed. A staged rollout (canary regions) is decided by the instance that runs
  the background jobs and followed by the others.
- The platform console lists the instances seen in the last minute on its Updates page, with
  their version, the nodes connected to each and the one that runs the background jobs
  (`GET /api/v1/platform/control-instances`).
- Measured on a test installation (`install.sh --postgres --control-replicas 2`): after a hard
  `docker kill` of the instance running the jobs, the other one took them over after 16 to 31
  seconds.
- PostgreSQL itself must be highly available for the control plane to be; use your provider's
  managed PostgreSQL or your own replication.

With `install.sh`, `--postgres` (bundled `postgres:17`) or `--database-url postgres://…` moves the
control plane database to PostgreSQL and `--control-replicas 2` adds `control-2`: it shares the
configuration and the key volume, publishes no host ports and answers under the name `control`
next to `control-1`, so gateways, nodes and the bindings proxy reach whichever instance runs.
The consoles and the login service stay with `control-1`. The settings are kept in `.env` for
`./install.sh --update`; the generated `.opngw/compose.control.yml` holds the extra services.
Moving an existing installation: stop it, run the copy (see above) with `--migrate-to`, then run
`install.sh` again with the new flags.

Without `install.sh`, `deploy/compose/ha/` in the opngw repository runs two instances
(`control-1`, `control-2`) on one PostgreSQL service: both share the volume with the keys
`control-1` creates at its first start, so `control-2` starts once `control-1` is healthy. The
health check is `opngw-control --config /etc/opngw/control.toml ready`, which exits 0 when the
instance answers `/readyz` (the database is reachable).

SQLite installations run exactly one instance; a second instance on the same file never gets the
lease and runs no jobs.

## Backups

- SQLite: `opngw-control --backup <file>` writes a consistent copy (see [Backups](backups.md)).
- PostgreSQL: use `pg_dump` or your provider's backups; `--backup` refuses a PostgreSQL store.
