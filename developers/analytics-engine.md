---
title: Analytics Engine
description: Write events from your code with writeDataPoint and query them with SQL, like Cloudflare Workers Analytics Engine.
updated: 2026-12-06
audience: developers
tags: [analytics-engine, events, sql, bindings, sdk, data]
---

Analytics Engine stores events your code writes without waiting (`writeDataPoint`) and answers
SQL over them, with the binding and the SQL API of Cloudflare Workers Analytics Engine
([ADR-0140](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0140-analytics-engine.md)).
Use it for usage counts per customer, request timings, feature use: many small rows that you
aggregate later.

A dataset belongs to the tenant, not to one application: every application that binds the same
dataset writes into the same table, and the SQL API sees all of them. opngw keeps a tenant's
datasets in one SQLite database on the database nodes, which the first deployment that binds a
dataset creates.

## Declare a dataset

```yaml
resources:
  events:
    kind: analytics_engine
    binding: EVENTS        # optional: the name in env (isolates), as for every binding
    dataset: page_views    # optional: default the resource's name; 1–64 letters, digits, _ and -
```

### Wrangler

`analytics_engine_datasets` in `wrangler.jsonc` / `wrangler.toml` translates one to one:

```jsonc
{
  "analytics_engine_datasets": [{ "binding": "EVENTS", "dataset": "page_views" }]
}
```

becomes a `kind: analytics_engine` resource named after the dataset with the binding's name.
Without `dataset`, the binding's name is the dataset, as on Cloudflare.

## Write data points

In a Worker (an isolate) the binding is Cloudflare's:

```ts
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    env.EVENTS.writeDataPoint({
      blobs: [url.pathname, request.headers.get("user-agent") ?? ""],
      doubles: [1, performance.now()],
      indexes: [request.headers.get("x-customer") ?? "anonymous"],
    })
    return new Response("ok")
  },
}
```

`writeDataPoint` returns nothing and never waits: the points of one request are sent together
after the response (`ctx.waitUntil`). In the other SDK languages the call checks the point, sends
it in the background and logs failures; `flush()` waits for what was sent so far, for example
before a short-lived job exits:

| Language | Binding | Write | Wait |
|---|---|---|---|
| TypeScript | `analyticsEngine("events")` | `writeDataPoint({ blobs, doubles, indexes })` | `await flush()` |
| Go | `env.AnalyticsEngine("events")` | `WriteDataPoint(opngw.DataPoint{…})` | `Flush(ctx)` |
| Python | `env.analytics_engine("events")` | `write_data_point(blobs=…, doubles=…, indexes=…)` | `flush()` |
| Rust | `env.analytics_engine("events")?` | `write_data_point(DataPoint { … })` | `flush().await` |
| Java | `env.analyticsEngine("events")` | `writeDataPoint(…)` | `flush()` |
| .NET | `env.AnalyticsEngine("events")` | `WriteDataPoint(…)` | `await FlushAsync()` |

### Limits

The same limits and errors as Cloudflare's; a point that breaks one is refused before anything
is sent (a `TypeError` in isolates, the SDK's invalid-request error elsewhere):

| Limit | Error |
|---|---|
| 20 blobs | `writeDataPoint(): Maximum of 20 blobs supported.` |
| 16,000 bytes of blobs in one point | `writeDataPoint(): Cumulative size of blobs exceeds 16000 bytes).` |
| 20 doubles | `writeDataPoint(): Maximum of 20 doubles supported.` |
| 1 index | `writeDataPoint(): Maximum of 1 indexes supported.` |
| 96 bytes per index | `writeDataPoint(): Size of indexes[0] exceeds 96 bytes).` |
| 250 data points per request (invocation) | further points are dropped with a logged warning |

Blobs and indexes are strings or bytes; `null` is an empty value. Doubles are finite numbers.

## Query with SQL

The SQL API is Cloudflare's, at Cloudflare's path below your installation's API origin, with an
API token that has `config:read` on the tenant (the tenant id is the account id):

```sh
curl "https://<api origin>/client/v4/accounts/<tenant id>/analytics_engine/sql" \
  --header "Authorization: Bearer <token>" \
  --data "SELECT blob1 AS path, count() AS views, avg(double2) AS ms
          FROM page_views
          WHERE timestamp > now() - INTERVAL '1' DAY
          GROUP BY path ORDER BY views DESC LIMIT 10"
```

The same endpoint is `POST /api/v1/tenants/<tenant id>/analytics_engine/sql`, which also takes
`?page=&per_page=` (applied when the query has no `LIMIT` or `OFFSET`). Datasets are tables;
`SHOW TABLES` lists them.

**Columns:** `timestamp` (`DateTime`, when the proxy stored the point), `index1`, `blob1`…`blob20`
(`String`, `''` when not written), `double1`…`double20` (`Float64`, `0` when not written),
`_sample_interval` (always `1`), `dataset`.

**Supported:** `SELECT [DISTINCT] … [FROM <dataset>] [WHERE] [GROUP BY] [HAVING] [ORDER BY … ASC|DESC]
[LIMIT n|ALL] [OFFSET n] [FORMAT JSON|JSONEachRow|TabSeparated]`; aliases anywhere;
`+ - * / %`, comparisons, `AND OR NOT`, `IN (…)`, `LIKE` (case-sensitive), `ILIKE`, `IS [NOT] NULL`;
`count()`, `count(DISTINCT x)`, `sum`, `avg`, `min`, `max`, `countIf`, `sumIf`, `avgIf`,
`argMax`, `argMin`, `quantileExactWeighted(q)(x, w)`, `quantileWeighted(q, x, w)`, `quantile(q)(x)`;
`toStartOfInterval(t, INTERVAL 'n' MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)`,
`toStartOfMinute`…`toStartOfYear`, `toDateTime`, `now()`, `today()`, `toUnixTimestamp`, `toYear`,
`toMonth`, `toDayOfMonth`, `toDayOfWeek`, `toHour`, `toMinute`, `toSecond`, `toYYYYMM`,
`intDiv`, `abs`, `round`, `floor`, `ceil`, `lower`, `upper`, `length`, `concat`, `if`,
`toString`, `toFloat64`, `toInt64`, `toUInt64`. A string compared with a time is read as a time
(`timestamp > '2026-12-01 00:00:00'`).

**Answers:** `FORMAT JSON` (default) is `{"meta": [{"name", "type"}], "data": [{…}], "rows",
"rows_before_limit_at_least"}`; `UInt64` and `Int64` values (such as `count()`) are quoted
strings, as ClickHouse prints them. `JSONEachRow` is one object per line, `TabSeparated` one
line per row. At most 10,000 rows per answer.

**Errors** are plain text with status `422` (a query outside the subset, an unknown dataset or
column, with its position), `400` (an empty body), `403`/`404` (access), `503`/`504` (the
database node). Everything outside the list is refused, never passed through.

## In the console

**Analytics → Datasets** lists the tenant's datasets with the applications that write them;
**Analytics → SQL** runs a query and shows the result as a table, page by page.

## Local development

`opngw dev` and the SDKs' dev runtimes accept the binding and keep the points in the runtime's
`state.sqlite`, table `data_points` with the columns above, so you can read them with any SQLite
tool. The SQL API is the control plane's and is not served locally.

## Differences from Cloudflare

- No sampling: every point is stored and `_sample_interval` is always 1.
- Retention is set by the installation (`[analytics_engine] retention_days`, default 92 days,
  Cloudflare's three months); older points are deleted every hour.
- Only UTC; a time zone argument other than UTC is refused.
- Quantiles and `argMax`/`argMin` may be a whole column of the select list and be ordered by,
  but not be used in `HAVING` or inside another expression. `topK`, `first_value` and
  `last_value` are not supported yet.
- Binary blobs are stored as their UTF-8 text (invalid bytes become replacement characters).
