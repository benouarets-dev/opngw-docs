---
title: Backups
description: Back up the control plane consistently, verify backups and the audit log, and restore onto a replacement host.
updated: 2026-12-04
audience: operators
tags: [backups, restore, sqlite, disaster-recovery]
---

The control plane holds the state of the whole installation. Gateways and edges keep their last
signed snapshot and need no backup. Data of hosted applications is backed up separately into object
storage (see [Data nodes](data-nodes.md#database-backups)).

## What to back up

```mermaid title="What is backed up where" alt="opngw-control's state, control.db plus the signing key and the master key, is backed up with opngw-control --backup to a place you choose, together with .env and .opngw/config of an install.sh host. SQLite databases of applications stream continuously into the bucket opngw-backups of object storage, and PostgreSQL of hosted applications is backed up to the same object storage. Gateways and edges need no backup; they get everything from the next snapshot."
flowchart TB
  ctl[opngw-control<br/>control.db and keys] -->|opngw-control --backup| off[(Your backup<br/>location)]
  env[.env and .opngw/config] --> off
  sqlite[(SQLite databases)] -->|snapshot and WAL<br/>per commit| bucket[(Bucket opngw-backups<br/>in object storage)]
  pg[(PostgreSQL of<br/>applications)] --> bucket
  gw[Gateways and edges] -.->|nothing to back up,<br/>state comes from snapshots| ctl
```

Three files form the complete state of `opngw-control`:

| File | Config key | Why it is required |
| --- | --- | --- |
| `control.db` | `[database] url` | Tenants, routes, deployments, users, sealed CA keys, audit chain |
| `sync-signing.pk8` | `signing_key` | Ed25519 key that every node pins; also signs audit checkpoints |
| `pki-master.key` | `[pki] master_key` | AES-256-GCM key that unseals CA keys, webhook and OTLP secrets, and OIDC secrets |

> [!CAUTION]
> Never copy `control.db` with `cp` while `opngw-control` is running. SQLite runs in WAL mode, and a
> raw file copy can miss committed frames or tear pages.

With `install.sh`, also keep `.env` (mode `0600`) and the configuration in `.opngw/config`; the
Docker volumes hold the master key and the signing key.

## Take a consistent online backup

`opngw-control --backup` runs SQLite `VACUUM INTO`, sets mode `0600`, and checks the result with
`PRAGMA integrity_check` and `PRAGMA foreign_key_check`:

```sh
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
DIR="/var/backups/opngw/$STAMP"
mkdir -p -m 0700 "$DIR"

opngw-control --config /etc/opngw/control.toml --backup "$DIR/control.db"
install -m 0600 /var/lib/opngw/sync-signing.pk8 "$DIR/sync-signing.pk8"
install -m 0600 /var/lib/opngw/pki-master.key   "$DIR/pki-master.key"
```

Encrypt the backup directory before you move it off the host, for example with `age`, `restic` or
`borg`. Where your policy requires split knowledge, store `pki-master.key` and `sync-signing.pk8`
with access controls separate from the database dumps.

## Verify backups and audit integrity

Test restores regularly on an isolated host:

1. Restore `control.db`, `sync-signing.pk8` and `pki-master.key` (mode `0600`).
2. Start `opngw-control` against the restored files, with loopback ports, and confirm that it starts
   without errors.
3. Export and verify the audit log offline against the pinned public key:

   ```sh
   opngw audit export -o audit.jsonl
   opngw audit verify -f audit.jsonl --public-key "<base64-signing-public-key>"
   ```

## Restore onto a replacement host

1. Stop `opngw-control` on the target host and remove stale `control.db-wal` and `control.db-shm`
   files.
2. Place `control.db`, `sync-signing.pk8` and `pki-master.key` at the paths configured in
   `/etc/opngw/control.toml`, with mode `0600` and owned by `opngw:opngw`.
3. Start `opngw-control`. Gateways and edges reconnect over the sync API by themselves, because the
   pinned signing key and the node tokens are preserved.

## Related pages

- [Updates](updates.md): back up before every update.
- [Incidents](incidents.md)
- [Moving a tenant](../administrators/tenant-export.md): export single tenants.
