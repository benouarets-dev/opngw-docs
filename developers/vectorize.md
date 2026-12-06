---
title: Vector search
description: Vector indexes like Cloudflare Vectorize, stored with pgvector in your application's PostgreSQL, reached through a binding.
updated: 2026-12-06
audience: developers
tags: [vectorize, pgvector, embeddings, bindings, sdk, data]
---

A vector index stores embeddings with an id, an optional namespace and metadata, and answers
nearest-neighbour queries, with the API of Cloudflare Vectorize
([ADR-0126](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0126-pgvector-extensions-and-vectorize.md)).
On opngw it is a [pgvector](https://github.com/pgvector/pgvector) table in a PostgreSQL resource
of your application: backups, point-in-time restore, [previews](previews.md) and the database
editor cover it like every other table. There is no shared vector database.

For vectors inside your own tables (joins, transactions, typed queries), use pgvector directly
with [Strata](sdk.md) and `extensions: [vector]` (see [Databases](databases.md#extensions)).

## Declare an index

```yaml
resources:
  db:
    kind: postgres
  embeddings:
    kind: vectorize
    binding: VECTORIZE        # optional: the name in env (isolates), as for every binding
    dimensions: 768           # optional: without it the first write fixes the dimensions
    metric: cosine            # cosine (default), euclidean or dot-product
    store: db                 # optional when the application has one PostgreSQL resource
    metadata_indexes:         # optional, at most 10: string, number or boolean
      genre: string
      year: number
```

The index lives in the PostgreSQL resource named by `store` (an instance opngw runs for the
environment, not `provider: external` and not a standalone `database:`). Without any PostgreSQL
resource the manifest is refused; Workers projects get one named `vectorize` automatically (see
[Wrangler](#wrangler)). The store gets the `vector` extension without listing it.

In the store the index is the table `opngw_vectorize."<resource>"` (`id`, `namespace`, `vector`,
`metadata`) with an HNSW index for the metric and a B-tree index per metadata index. The bindings
proxy creates them on the first call as the owner role; the application role has no rights on the
schema. A changed `metric` rebuilds the HNSW index on the next call. The dimensions never change:
a different `dimensions` is refused until you drop the table in the database editor.

## Use it

TypeScript, in containers and in [isolates](applications/components.md), with Cloudflare's API:

```ts
import { env, vectorize } from "@opngw/sdk"

const index = vectorize("embeddings")     // or env.embeddings; env.VECTORIZE in isolates

await index.upsert([
  { id: "doc-1", values: embedding, namespace: "en", metadata: { genre: "drama", year: 1999 } },
])
const { matches } = await index.query(queryEmbedding, {
  topK: 5,
  namespace: "en",
  returnMetadata: "all",               // "none" (default), "indexed" or "all"
  filter: { genre: "drama", year: { $gte: 1990, $lt: 2000 } },
})
await index.queryById("doc-1", { topK: 3 })
await index.getByIds(["doc-1"])          // values, namespace and all metadata
await index.deleteByIds(["doc-1"])
const info = await index.describe()      // { dimensions, vectorCount, processedUpToMutation, … }
```

Go, Python, Rust, C# and Java have the same calls:

```go example
index, err := env.Vectorize("embeddings")
matches, err := index.Query(ctx, embedding, opngw.VectorQuery{TopK: 5, ReturnMetadata: "all",
    Filter: map[string]any{"genre": "drama"}})
```

```py example
index = env.vectorize("embeddings")
matches = index.query(embedding, top_k=5, return_metadata="all", filter={"genre": "drama"})
```

```rs example
let index = env.vectorize("embeddings")?;
let matches = index.query(&embedding, &VectorQuery { top_k: Some(5), ..Default::default() }).await?;
```

```cs example
var index = env.Vectorize("embeddings");
var matches = await index.QueryAsync(embedding, new VectorQuery
{
    TopK = 5, ReturnMetadata = ReturnMetadata.All, Filter = new { genre = "drama" },
});
```

```java example
VectorizeIndex index = env.vectorize("embeddings");
VectorMatches matches = index.query(embedding, VectorQuery.defaults().withTopK(5)
    .withReturnMetadata(VectorQuery.ReturnMetadata.ALL).withFilter(Map.of("genre", "drama")));
```

`insert` keeps a vector whose id exists; `upsert` replaces it in full (values, namespace and
metadata). Mutations answer `{ mutationId, count, ids }`; `count` and `ids` are opngw's additions
(the vectors inserted, replaced or deleted).

### Scores

Matches come best first, with Vectorize's scores:

| Metric | Score | Best |
| --- | --- | --- |
| `cosine` | cosine similarity, −1 to 1 | highest |
| `euclidean` | L2 distance | lowest |
| `dot-product` | negative dot product | lowest |

### Metadata filters

Keys are property paths (`a.b` for nested values) and combine with AND; a plain value means
`$eq`. Operators: `$eq`, `$ne`, `$in`, `$nin` (strings, numbers, booleans, `null`), `$lt`,
`$lte`, `$gt`, `$gte` (numbers in numeric order, strings in byte order). One key takes one
equality operator, or a lower and/or an upper bound. A vector without the property matches `$ne`
and `$nin`. The filter applies before `topK`, so a filtered query still returns `topK` matches
when that many exist.

Unlike Vectorize, **every property can be filtered**, not only those with a metadata index.
Metadata indexes make filters on those properties fast, apply to vectors written before the
index was declared, and decide what `returnMetadata: "indexed"` returns (strings cut to 64
bytes).

## Limits

The same as Vectorize's; see [Limits](../reference/limits.md#vector-indexes).

| What | Limit |
| --- | --- |
| Dimensions | 1–1536 |
| Vector id, namespace | 64 bytes |
| Metadata per vector | 10 KiB |
| Vectors per `insert` / `upsert` | 1000 |
| Ids per `getByIds` / `deleteByIds` | 1000 |
| `topK` | 1–100, at most 50 with `returnValues` or `returnMetadata: "all"`; default 5 |
| Filter | under 2048 bytes |

The number of vectors and namespaces is bounded by the store's size, not by a count.

## Differences from Vectorize

- Mutations are synchronous: a mutation is visible to the next query (`processedUpToMutation`
  equals the last `mutationId`). Code written for Vectorize's eventual consistency keeps working.
- `mutationId` is the index's mutation counter as text, not a UUID.
- Filters work on every property; metadata indexes are optional.
- Recall and latency are pgvector's HNSW (`m = 16`, `ef_construction = 64`; `ef_search` grows
  with `topK`, filtered queries scan on until they have `topK` matches).

## Local development

`opngw dev` and the SDKs' dev runtimes keep vectors in memory and search them exhaustively, with
the same scores, filters and limits.

## Wrangler

A Workers project's `vectorize` bindings become `kind: vectorize` resources named after
`index_name`, with the `binding` name, metric `cosine` and dimensions fixed by the first write
(Wrangler's configuration does not carry them; set them in `opngw.yaml` to fix them up front).
Without a PostgreSQL resource the translation adds one, `vectorize`. See
[Wrangler compatibility](../reference/wrangler.md).
