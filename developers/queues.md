---
title: Queues
description: Durable queues like Cloudflare Queues, with consumers that run on demand, batches, retries and dead-letter queues.
updated: 2026-12-04
audience: developers
tags: [queues, bindings, sdk, workers, data]
---

Queues carry background work from producers to a consumer, like Cloudflare Queues
([ADR-0090](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0090-kv-and-queues.md)).
A message is stored durably when `send` returns and is delivered **at least once**, in batches,
to the component that consumes the queue. Nothing runs while a queue is empty: the consumer is
called when there is work, and an environment with
[scale to zero](applications/environments.md) wakes for it and sleeps again.

## Declare queues and a consumer

```yaml
resources:
  jobs:
    kind: queue
    delivery_delay: 0s   # optional: delay of messages sent without their own (up to 12h)
    retention: 4d        # optional: how long messages are kept (60s to 14d, default 4d)
  jobs-dlq:
    kind: queue

components:
  worker:
    kind: worker
    port: 8080           # or an isolate
    triggers:
      queues:
        - queue: jobs
          batch_size: 10       # 1–100, default 10
          max_wait: 5s         # 0–60s, default 5s: deliver a smaller batch after this wait
          retries: 3           # 0–100, default 3
          retry_delay: 30s     # 0–12h, default 0
          dead_letter: jobs-dlq
          concurrency: 1       # 1–10 batches at once, default 1
```

- Every component of the environment can send to a queue of the manifest (`env.jobs`).
- A queue has at most one consumer, a component with an HTTP port or an isolate (not a workflow).
  `triggers.queues: [jobs]` uses the defaults.
- `dead_letter` names another queue of the manifest. A message that failed its last retry moves
  there (with its id, attempts counted from zero); without one it is deleted.
- The queues of an environment share one database on a database node
  (`<application>-<environment>-queues`, 1 GiB), with continuous backups.

## Send messages

```ts
import { env } from "@opngw/sdk"

await env.jobs.send({ order: 7 })                              // JSON
await env.jobs.send("hello", { contentType: "text" })
await env.jobs.send(bytes, { delaySeconds: 60 })               // ArrayBuffer or Uint8Array
await env.jobs.sendBatch([{ body: { order: 8 } }, { body: { order: 9 } }], { delaySeconds: 5 })
```

```go
jobs, err := env.Queue("jobs")
id, err := jobs.Send(ctx, map[string]int{"order": 7}, nil)
ids, err := jobs.SendBatch(ctx, []opngw.QueueMessage{{Body: "hello", ContentType: opngw.ContentText}})
```

Content types are `json` (the default), `text` and `bytes`. Workers' `v8` is taken as `json`, or
`bytes` for binary bodies.

## Consume them

### Isolates

The module's `queue` handler is called as on Workers:

```ts
export default {
  async queue(batch, env, ctx) {
    for (const message of batch.messages) {
      try {
        await ship(message.body.order)
        message.ack()
      } catch {
        message.retry({ delaySeconds: 30 })
      }
    }
  },
}
```

### Containers

The runner sends `POST /.opngw/v1/queue` to the component's port with the environment's
invocation token, as for [cron](applications/workflows.md). The SDK answers it:

```ts
import { handleOpngw, withOpngw, opngwMiddleware, type MessageBatch } from "@opngw/sdk"

async function queue(batch: MessageBatch<{ order: number }>) {
  for (const message of batch.messages) await ship(message.body.order)
}

Bun.serve({ fetch: async (req) => (await handleOpngw(req, { queue })) ?? app.fetch(req) })
Bun.serve({ fetch: withOpngw(worker) })        // a Workers-style module with fetch and queue
app.use(opngwMiddleware({ queue }))            // node:http and Express
```

```go
http.ListenAndServe(":8080", &opngw.Invocations{
    Queue: func(ctx context.Context, b *opngw.MessageBatch) error {
        for _, m := range b.Messages {
            var job struct{ Order int }
            if err := m.Decode(&job); err != nil {
                m.Retry(30 * time.Second)
                continue
            }
            ship(ctx, job.Order)
        }
        return nil
    },
    Next: mux,
})
```

### Acknowledgements and retries

- `message.ack()` and `message.retry({ delaySeconds })` decide one message; `batch.ackAll()` and
  `batch.retryAll()` decide the rest. The first decision for a message counts.
- Messages that were not decided are **acknowledged when the handler returns** and **retried when
  it throws** (Go: returns an error). A batch the component does not answer (it is down, times
  out after 15 minutes, answers an error status) is retried as a whole.
- A message is delivered at most `retries + 1` times; `attempts` says which delivery this is.
- Messages are delivered in the order they were sent among those that are ready, so with
  `concurrency: 1` and no retries or delays a consumer sees them in order. There is no ordering
  guarantee otherwise.
- A batch goes out as soon as it is due: when `batch_size` messages are ready, or when the oldest
  ready message has waited `max_wait`. A send tells the dispatcher at once; messages that become
  ready later (a delay, a retry's delay) are found within about 2 seconds.

## Pull consumers

A long-running worker can pull instead of being called, like Cloudflare's HTTP pull consumers:

```ts
const messages = await env.jobs.pull({ batchSize: 10, visibilityTimeoutMs: 30_000 })
for (const m of messages) await handle(m.body)
await env.jobs.ack({ acks: messages.map((m) => m.leaseId) })   // or retries: [{ leaseId, delaySeconds }]
```

```go
messages, err := jobs.Pull(ctx, &opngw.PullOptions{BatchSize: 10})
acked, retried, err := jobs.Ack(ctx, []string{messages[0].LeaseID}, nil)
```

A pulled message that is not acknowledged within its visibility timeout (default 30 seconds) is
delivered again; the queue's retries and dead-letter queue apply as for pushed batches.

## Limits

| | |
| --- | --- |
| Message | 128 KiB |
| `sendBatch` | 100 messages, 256 KiB together |
| Delay | up to 12 hours |
| Retention | 60 seconds to 14 days, default 4 days |
| Batch to a consumer | `batch_size` messages and at most 640 KiB of bodies |
| Consumer call | 15 minutes |
| Queues of an environment | 1 GiB together (`507 full`) |

## See queues and their deliveries

Below `/api/v1/tenants/{tenant}/applications/{id}/environments/{environment}` (reading needs
`config:read`, sending, purging and redriving `config:deploy`, audited):

- `GET …/queues`: per queue the consumer, `ready`, `delayed`, `in_flight`, `total`, `bytes`, the
  oldest message, dead-lettered messages and failed deliveries among the recorded ones.
  `GET …/queues/{name}`: the same for one queue.
- `GET …/queues/{name}/deliveries?limit=&cursor=`: the batches, newest first (messages,
  acknowledged, retried, dead-lettered, status, duration, error); the 100 newest per queue are
  kept.
- `GET …/queues/{name}/messages?limit=&cursor=`: messages in order, without delivering them.
- `POST …/queues/{name}/messages` with `{"body", "content_type", "delay_seconds"}`: send one.
- `POST …/queues/{name}/purge`: delete every message of the queue.
- `POST …/queues/{name}/redrive` with `{"ids": […]}` or `{}`: move messages from the dead-letter
  queue of `{name}`'s consumer back to `{name}`, visible at once with their attempts reset.
  Without `ids` every message moves; that is refused (`409 shared_dead_letter`) when several
  queues share the dead-letter queue, since a message does not remember where it came from.
  Messages keep their id and send time, so the queue's retention counts from the first send.

Lists answer a page at a time: `limit` is 1–100 (default 50), and `cursor` from the answer
fetches the next page until it is `null`.

## Bindings RPC

What the SDKs send to `http://opngw-bindings` (bindings RPC v1, see [Bindings](bindings.md)):

- `POST /v1/queue/{name}/messages` with `{"messages": [{"body", "content_type",
  "delay_seconds"}]}` → `{"ids": […]}`.
- `POST /v1/queue/{name}/pull` with `{"batch_size", "visibility_timeout_ms"}` → `{"messages":
  [{"id", "lease_id", "timestamp", "attempts", "content_type", "body"}]}`.
- `POST /v1/queue/{name}/ack` with `{"acks": [lease_id], "retries": [{"lease_id",
  "delay_seconds"}]}` → `{"acked", "retried"}`.

## Local development

`{ kind: "queue", memory: true }` keeps messages in memory for `send` and `pull` (TypeScript);
nothing pushes to a consumer locally, so call your handler from a test with a batch built by
`messageBatch({ queue: "jobs", messages: [...] })`.
