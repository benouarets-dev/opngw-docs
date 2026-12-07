---
title: Pipelines
description: Send records over HTTP, transform them with SQL and get Parquet or JSON files or Iceberg tables in your bucket, and query them with SQL, with the APIs of Cloudflare Pipelines, R2 Data Catalog and R2 SQL.
updated: 2026-12-07
audience: developers
tags: [pipelines, streams, sinks, parquet, iceberg, sql, storage, data]
---

Pipelines turn records your services send into files in one of your buckets, with the API of
Cloudflare Pipelines ([ADR-0159](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0159-pipelines-as-tables.md)):

- a **stream** receives records: a JSON array posted to its HTTP ingest endpoint;
- a **sink** says where files go: a bucket of your tenant, as Parquet or newline-delimited JSON,
  or an Iceberg table of the bucket's catalog;
- a **pipeline** connects them with SQL: `INSERT INTO <sink> SELECT … FROM <stream> …`.

Streams, sinks and pipelines belong to the tenant, not to an application. (The `pipelines`
binding of a Workers project is a different, older mapping: see
[Deploy a Workers project](applications/workers.md).)

## Create them

The API is Cloudflare's `pipelines/v1` API, under your tenant:

```sh
API=https://console.example.com/api/v1/tenants/$TENANT/pipelines/v1
# or, as Cloudflare's tools expect it: https://console.example.com/client/v4/accounts/$TENANT/pipelines/v1

curl -X POST "$API/streams" -H "Authorization: Bearer $OPNGW_TOKEN" -H 'Content-Type: application/json' -d '{
  "name": "events",
  "schema": { "fields": [
    { "name": "id", "type": "int64", "required": true },
    { "name": "user", "type": "string" },
    { "name": "at", "type": "timestamp", "unit": "millisecond" } ] },
  "http": { "enabled": true, "authentication": true }
}'

curl -X POST "$API/sinks" -H "Authorization: Bearer $OPNGW_TOKEN" -H 'Content-Type: application/json' -d '{
  "name": "lake", "type": "r2",
  "format": { "type": "parquet", "compression": "snappy" },
  "config": { "bucket": "analytics", "path": "events",
              "rolling_policy": { "interval_seconds": 300 } }
}'

curl -X POST "$API/pipelines" -H "Authorization: Bearer $OPNGW_TOKEN" -H 'Content-Type: application/json' -d '{
  "name": "events_to_lake",
  "sql": "INSERT INTO lake SELECT id, user, at FROM events WHERE id > 0"
}'
```

Wrangler's `wrangler pipelines streams|sinks|pipelines …` commands work with
`CLOUDFLARE_API_BASE_URL=https://console.example.com/client/v4`, an opngw token as
`CLOUDFLARE_API_TOKEN` and your tenant id as `CLOUDFLARE_ACCOUNT_ID`.

Reading needs `config:read`, creating and deleting `config:write`. Names are SQL identifiers
(letters, digits and `_`, not starting with a digit). A stream or sink that a pipeline uses
cannot be deleted: delete the pipeline first. Streams accept `PATCH` of `http` and
`worker_binding`; everything else is fixed after creation.

### Schemas

Fields take Cloudflare's types: `bool`, `int32`, `int64`, `uint32`, `uint64`, `float32`,
`float64`, `decimal128` (`precision`, `scale`), `string`, `timestamp` (`unit`: `second`,
`millisecond` (default), `microsecond`, `nanosecond`), `json`, `binary` (base64 in records),
`list` (`items`) and `struct` (`fields`), each optionally `required`. A stream without a schema
is unstructured: each record becomes one `json` column named `value`.

## Send records

The stream's `endpoint` (in every answer about it) takes a JSON array of objects, up to 5 MiB:

```sh
curl -X POST "https://console.example.com/api/v1/pipelines/streams/$STREAM/ingest" \
  -H "Authorization: Bearer $SEND_TOKEN" -H 'Content-Type: application/json' \
  -d '[{ "id": 1, "user": "ann", "at": "2026-12-07T10:00:00Z" }]'
# {"result":{"committed":1},"success":true,"errors":[],"messages":[]}
```

- With `http.authentication: true` (the default) the request needs a token of the tenant with
  the scope `pipelines:send` (or `config:write`). With `false` anyone who knows the endpoint can
  send. `http.enabled: false` turns the endpoint off.
- `http.cors.origins` lets browsers on those origins send (`*` for any).
- Records that do not match the schema are **accepted and dropped**, as on Cloudflare;
  `committed` counts the ones that were kept. Timestamps are RFC 3339 text or a number in the
  field's unit; unknown fields are dropped.
- When the answer arrives, the records are stored in the sink's bucket (under `__pipelines/`)
  for every pipeline that reads the stream. A stream no pipeline reads drops them.

## Files

Every few seconds opngw looks at each pipeline's waiting records and writes a file when the
oldest has waited `rolling_policy.interval_seconds` (default 300) or the waiting bytes reach
`rolling_policy.file_size_bytes`. One file holds at most 64 MiB of records.

- **Key:** `<path>/<partition>/<prefix><time>-<id><suffix>.<ext>`; the partition comes from
  `partitioning.time_pattern` (default `year=%Y/month=%m/day=%d`; `%Y %m %d %H %M %S` in UTC),
  `prefix` and `suffix` from `file_naming`. DuckDB, Spark and Trino read the Hive-style
  partitions as they are.
- **Parquet** (the default) with `compression` `uncompressed`, `snappy`, `gzip` or `lz4`.
  `zstd` (Wrangler's default) is written as snappy: opngw builds only pure-Rust code and the
  Parquet library has no pure-Rust zstd encoder. Each file names its codec, so readers do not
  notice. The sink reports the codec it writes (`"compression": "snappy"`) and, for a configured
  `zstd`, the warning `zstd not supported, written as snappy` in `warnings`; without a `format`
  a sink writes snappy Parquet. `row_group_bytes` bounds row groups.
- **JSON**: one object per line, `compression` `uncompressed` or `gzip` (`.json.gz`);
  timestamps as RFC 3339 or, with `timestamp_format: unix_millis`, milliseconds; decimals as
  numbers or, with `decimal_encoding: string`, text.
- Delivery is at least once: if opngw stops between writing a file and removing the records it
  wrote, the next attempt writes the same file again.
- The sink's `credentials`, `token` and `account_id` are accepted and ignored: opngw writes with
  your tenant's own key and never returns secrets.

## SQL

The pipeline's `SELECT` runs on SQLite over each batch, in a table named after the stream:
projections, `WHERE`, `CASE`, functions and `GROUP BY` within one batch work. Timestamps are
integers in their unit, `json`, `list` and `struct` values JSON text (use `json_extract`),
booleans 0 and 1. Cloudflare runs pipelines on DataFusion; syntax only DataFusion knows is not
translated. `POST …/validate_sql` with `{ "sql" }` checks a statement against the stream.

Output columns that are stream columns keep their type; computed columns take the type of their
first value. A sink with its own `schema` checks every output row against it and drops the rows
that do not fit.

A pipeline whose files fail three times in a row shows `status: "failed"` with the
`failure_reason`; it keeps trying and turns `running` again after the next file.

## Iceberg tables

A bucket can be an Apache Iceberg warehouse, as with Cloudflare's R2 Data Catalog: opngw keeps
the catalog, the files stay in the bucket under `__r2_data_catalog/`.

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" \
  https://console.example.com/api/v1/tenants/$TENANT/r2-catalog/lake/enable
# {"result":{"id":"…","name":"<tenant>_lake","bucket":"lake","status":"active",
#            "catalog_uri":"https://console.example.com/api/v1/tenants/<tenant>/iceberg/lake"},…}
```

`GET …/r2-catalog/lake` shows it, `POST …/r2-catalog/lake/disable` forgets the tables (the
files stay); `basin-catalog` works as well, and `/client/v4/accounts/<tenant>/r2-catalog/…`
for Wrangler's `r2 bucket catalog` commands.

Any Iceberg REST client connects with the catalog URI, the warehouse name and a token
(`config:read` to read, `config:write` to change):

```python
from pyiceberg.catalog.rest import RestCatalog

catalog = RestCatalog("lake", uri=CATALOG_URI, warehouse="<tenant>_lake", token=TOKEN)
catalog.create_namespace("web")
print(catalog.load_table("web.clicks").scan().to_arrow())
```

Loading a table answers with the S3 endpoint and an access key for the bucket, so clients read
and write the files directly. The endpoint is the installation's public object storage: on a
self-hosted installation the operator publishes it with `install.sh --public-storage`
(`https://s3.<domain>`). Without it the catalog never hands out the internal endpoint, which
clients outside cannot reach: creating, registering and loading a table answer `422` naming
`--public-storage`, while namespaces, listings, pipelines into tables and R2 SQL keep working. Namespaces, tables (create, load, commit, rename, register, drop
with or without purge) and every commit requirement of format version 2 work; a commit whose
requirements no longer hold answers `409` and the client retries.

### Pipelines into tables

A sink of type `r2_data_catalog` appends each batch to a table:

```json
{ "name": "clicks_table", "type": "r2_data_catalog",
  "config": { "bucket": "lake", "namespace": "web", "table_name": "clicks",
              "rolling_policy": { "interval_seconds": 60 } } }
```

The bucket's catalog must be enabled. The first batch creates the namespace (default
`default`, dots separate levels) and the table from the pipeline's output columns: unpartitioned,
unsigned integers as `long`, timestamps as `timestamptz` in microseconds. Into an existing table,
output columns go by name, and rows whose values do not fit its columns are dropped; the table
must be unpartitioned. Each batch is one Parquet file (snappy, whatever the sink's `format`
says; the sink reports snappy) and one append snapshot; a batch
written again after an interruption is not appended twice.

opngw reads manifests in Avro with the null or deflate codec (Iceberg's default); manifests
other writers compressed with snappy are not read.

## R2 SQL

Query a catalog's tables with SQL, as with Cloudflare's R2 SQL:

```bash
curl -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  https://console.example.com/api/v1/accounts/$TENANT/r2-sql/query/lake \
  -d '{"warehouse":"<tenant>_lake","query":"SELECT id, at FROM web.clicks ORDER BY at DESC LIMIT 10"}'
# {"result":{"request_id":"…","schema":[{"name":"id","type":"Int64"},…],"rows":[{"id":3,…}],
#            "metrics":{"r2_requests_count":5,"files_scanned":2,"bytes_scanned":1834}},…}
```

The same path works below `/api/v1/tenants/<tenant>/` and `/client/v4/accounts/<tenant>/`, and
`basin-sql` for `r2-sql`. A token needs `config:read`.

- `SHOW DATABASES` (or `NAMESPACES`), `SHOW TABLES [IN <namespace>]` and
  `DESCRIBE <namespace>.<table>` answer from the catalog.
- A `SELECT` (or `WITH …`) names tables as `<namespace>.<table>`: opngw reads their current
  data files and runs the statement on SQLite. Joins, subqueries, CTEs, window functions and
  aggregates work; syntax only DataFusion knows (`ILIKE`, `::`, `QUALIFY`) fails with a `400`.
  Namespaces in SQL are one level and SQL identifiers.
- Without its own `LIMIT` a query answers at most 500 rows, with one at most 10,000. A query
  reads at most 256 MiB or 2 million rows of data files (`413` beyond) and runs at most 30 s.
  Tables with delete files (row-level deletes) answer `422`.
- Timestamps come back as RFC 3339 text, decimals as text.

## Not yet

- Worker bindings to a stream (`pipelines: [{ binding, stream }]`).
