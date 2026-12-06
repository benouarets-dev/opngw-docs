# Control plane database: SQLite or PostgreSQL

The control plane keeps everything it knows (accounts, tenants, configuration, deployments,
certificates, the audit log) in one database. It supports two engines:

| Engine | Use it for | Instances |
|---|---|---|
| **SQLite** (default) | single-host installations | exactly one `opngw-control` |
| **PostgreSQL** 14 or newer | a database on its own server, managed or replicated | one `opngw-control` |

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

## Backups

- SQLite: `opngw-control --backup <file>` writes a consistent copy (see [Backups](backups.md)).
- PostgreSQL: use `pg_dump` or your provider's backups; `--backup` refuses a PostgreSQL store.
