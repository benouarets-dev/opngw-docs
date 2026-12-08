---
title: Database changes
description: Change streams of SQLite and PostgreSQL resources, with the events of every insert, update and delete.
updated: 2026-12-08
audience: developers
tags: [databases, sqlite, postgres, changes, events, data]
---

A change stream records every insert, update and delete of a database resource as an event, in
commit order, with a cursor you can resume from
([ADR-0128](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0128-database-change-streams-and-webhooks.md)).
It works for `kind: sqlite` resources and for `kind: postgres` resources that opngw runs for the
environment. The events use the names of Supabase's Database Webhooks.

## Turn it on

```yaml
resources:
  db:
    kind: postgres            # or kind: sqlite
    changes:
      tables: [orders, customers]   # optional; default every table
      retention: 1d                 # optional; 1h–7d, default 1d
```

`changes: true` takes the defaults. PostgreSQL tables are `schema.table` or `table` (`public`);
SQLite tables are their names. Tables starting with `opngw_` or `sqlite_`, SQLite's virtual and
shadow tables and PostgreSQL's system schemas are never captured. Every environment has its own
stream, previews included.

To push the events to browsers and apps over WebSockets, with every row checked against the
subscriber's row-level security, add `changes.realtime`: see
[Realtime database changes](realtime-database-changes.md).

## Events

```json
{
  "id": "db:0000000000000042",
  "cursor": "0000000000000042",
  "database": "db",
  "engine": "sqlite",
  "type": "UPDATE",
  "schema": "main",
  "table": "orders",
  "commit_timestamp": "2026-12-05T10:00:00.123Z",
  "primary_key": { "id": 42 },
  "record": { "id": 42, "status": "paid", "total": 1200 },
  "old_record": { "id": 42 }
}
```

| Field | Meaning |
| --- | --- |
| `type` | `INSERT`, `UPDATE`, `DELETE`, or `TRUNCATE` (PostgreSQL only, without rows) |
| `cursor` | Orders the events of a stream: a larger string is a later event. Treat it as opaque |
| `id` | `<resource>:<cursor>`, unique per environment: use it to ignore an event you already handled |
| `record` | The row after the change; null for `DELETE` |
| `old_record` | The primary key before the change (`UPDATE`, `DELETE`); the whole old row on PostgreSQL tables with `REPLICA IDENTITY FULL` |
| `primary_key` | The row's primary key columns; null for a table without one |
| `too_large` | `true` when the event would exceed 64 KiB: `record` and `old_record` are then null |

Values follow the [bindings](bindings.md) rules: `bigint`, `numeric` and integers beyond
±(2^53 − 1) are strings, `json`/`jsonb` are JSON, SQLite blobs are `{"blob": "<base64>"}`.

### The two engines

- **PostgreSQL** reads the write-ahead log through a logical replication slot: `record` is the row
  as committed. Columns stored out of line (TOAST) that an `UPDATE` did not touch are left out.
  Tables without a primary key send inserts with their rows, and updates and deletes without the
  old row.
- **SQLite** writes the table, the operation and the primary key into a table `opngw_changes`
  in the same transaction (triggers named `opngw_changes_…`), and opngw reads the row when it reads
  the event, usually within seconds: a row changed again meanwhile shows its newer state, a row
  deleted meanwhile has `record: null`. The triggers name only key columns, so `ALTER TABLE … DROP
  COLUMN` keeps working. A table created by a migration is captured from the next pass (about two
  seconds) on.

### How long events stay

An event stays in the source until every [webhook](#webhooks) delivered it, and at most
`retention`. Without webhooks events stay for the retention. A PostgreSQL slot that falls more
than 1 GiB of WAL behind is invalidated by PostgreSQL instead of filling the volume: opngw creates
it again and marks the stream `reset`.

## Read a stream from the API

```sh
# State of the streams of an environment
curl -H "authorization: Bearer $TOKEN" \
  "$OPNGW/api/v1/tenants/$TENANT/applications/$APP/environments/production/changes"
# Events still in the source, oldest first; pass the answer's cursor as after=
curl -H "authorization: Bearer $TOKEN" \
  "$OPNGW/api/v1/tenants/$TENANT/applications/$APP/environments/production/changes/db/events?limit=50"
```

Both need `config:read`. Reading consumes nothing. The stream's `status` is `starting`, `active`,
`reset` or `error` (with `error`); `pending` counts the events in the source.

## Webhooks

A webhook delivers the events of some tables and types to a [queue](queues.md) or a
[workflow](applications/workflows.md) of the same manifest, at least once and in order:

```yaml
resources:
  order-events: { kind: queue }
  db:
    kind: postgres
    changes:
      webhooks:
        - name: new-orders            # a-z, 0-9 and '-', at most 40 characters
          tables: [orders]            # optional; default every captured table
          events: [insert, update]    # optional; insert, update, delete, truncate (PostgreSQL)
          queue: order-events
        - name: audit
          workflow: audit             # a kind: workflow component
components:
  audit:
    kind: workflow
    # …
```

- **Queue:** one message per event (`content_type: json`), the event plus `"webhook": "<name>"`
  as its body, written like a send (the queue's `delivery_delay` applies, consumers are woken).
  Consume it with a push consumer (`triggers.queues`) or pull it from a long-running worker.
- **Workflow:** one instance per event with the event as its `params` and the instance id
  `<webhook>-<cursor>`. The webhook counts as the workflow's trigger.
- **At least once.** A webhook moves past a batch only after every matching event was written.
  A failure (the queue database or the workflow is missing, the target refuses) retries after
  1 s, doubling up to 5 minutes, for as long as the events stay in the source; after the stream's
  `retention` they are counted as `dropped`. Queue message ids and instance ids derive from the
  cursor, so a retried batch adds no duplicates while the first copies exist; handlers that must
  not run twice keep the event's `id`.
- Each webhook has its own position: a failing one does not hold back the others. A new webhook
  starts at the stream's newest event; a removed one loses its position and history.

At most 10 webhooks per resource. The SDKs parse a delivered event: `parseDatabaseChange(body)`
(TypeScript), `ParseDatabaseChange` (Go), `parse_database_change` (Python),
`DatabaseChange::parse` (Rust), `DatabaseChange.Parse` (C#), `DatabaseChange.parse` (Java):

```ts
import { parseDatabaseChange } from "@opngw/sdk"

export default {
  async queue(batch) {
    for (const message of batch.messages) {
      const change = parseDatabaseChange(message.body)
      if (change.type === "INSERT") await notify(change.record)
      message.ack()
    }
  },
}
```

### Webhooks in the API

`GET …/changes` lists each stream's webhooks with `cursor`, `delivered`, `dropped`, `attempts`,
`next_attempt_at`, `last_error` and `last_delivery_at`. Further, under
`…/environments/{environment}/changes/{resource}/webhooks/{webhook}`:

| Method | Path | |
| --- | --- | --- |
| `GET` | `…/deliveries?limit=&cursor=` | Batches, newest first (`delivered`, `failed` or `dropped`, the first and last cursor, the error); the 100 newest are kept (`config:read`) |
| `POST` | `…/retry` | A failing webhook tries again at the next pass instead of after its backoff (`config:deploy`, audited) |

## In the console

Under an application's **Environments** tab, an environment with a SQLite or
PostgreSQL resource links **Database changes** among its data stores; a PostgreSQL instance's page
of an application links it as well (**Changes**).

- **Database changes** shows each stream's state (status, engine, tables, retention, events kept,
  oldest event, newest cursor, last pass) and a **live tail** from the stream's newest event on:
  newest first, filtered by table and operation, with **Pause**, **Resume** and **Clear**; open an
  event for its `record` and `old_record`. The tail reads the events API like any client and
  consumes nothing.
- **Database webhooks** lists every webhook of the environment with its target, tables and
  events, state (delivering, failing with attempts and the next try, no events yet) and the
  delivered and dropped counts. A webhook's name opens its delivery log (paged); **Retry now**
  lets a failing webhook try again at the next pass (`config:deploy`).

Webhooks are part of the manifest, so the console does not create, edit or delete them: change
`changes.webhooks` in `opngw.yaml` and deploy. They deliver into queues and workflows, not to
HTTP endpoints, so there is no signing secret and no test delivery; to see one arrive, change a
row and watch the live tail and the target queue.

## PostgreSQL instances

Every PostgreSQL instance opngw runs starts with `wal_level=logical` and a role
`<database>_changes` (replication only, no password, reachable only inside the instance's
container). Instances started before this get both at their next deployment, which restarts them
once. The slot exists only while the resource has `changes`.
