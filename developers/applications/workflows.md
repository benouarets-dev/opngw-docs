---
title: Cron and workflows
description: Cron triggers and durable workflows that run on demand, the calls opngw makes to a component, retries, sleeps and events.
updated: 2026-12-04
audience: developers
tags: [applications, workflows, cron, scale-to-zero, bindings]
---

opngw runs scheduled and long-running work without a process that waits for it, like Cron
Triggers and Workflows on Cloudflare
([ADR-0087](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0087-workflows-cron-and-service-bindings.md)):

- A **cron trigger** calls a component at its schedule. An environment that
  [scales to zero](environments.md#scale-to-zero) wakes for the call and sleeps again shortly
  after it.
- A **workflow** is a `kind: workflow` component. The control plane keeps every step's output,
  retry, sleep and event, and calls the component only while it has work. Between calls nothing
  of it runs.

> [!NOTE]
> Runners need the agent release with the `Invocations` stream. The [SDK](../sdk.md) answers
> the calls for you in TypeScript and Go; the protocol is under
> [The calls opngw makes](#the-calls-opngw-makes) for other languages.

## Cron triggers

```yaml
components:
  api:
    kind: api
    port: 8080
    triggers:
      cron: ["*/15 * * * *", "0 3 * * *"]   # five fields, UTC
```

- Up to 8 expressions per component with an HTTP port (`api`, `application`, `worker` with a
  port, `isolate`, `workflow`). Fields: minute, hour, day of month, month, day of week, with `*`,
  numbers, lists, ranges and steps; day of week 0 and 7 are Sunday; when both day fields are set,
  either matches. One minute is the finest schedule.
- Every fire runs once, even with several control planes. A fire missed while the control plane
  was down runs only if it is less than 5 minutes late.
- A failed fire is not retried; the next fire is the next attempt. A fire may take up to
  15 minutes (a workflow's own `timeout`).
- On a `kind: workflow` component a fire starts a workflow instance with the params
  `{"cron", "scheduled_time"}`. `workflow.schedules` is the old name of `triggers.cron`.

### Answering a fire

In an isolate, export `scheduled` as on Workers; nothing else is needed:

```ts title="index.ts"
export default {
  async fetch(request, env) {
    return new Response("hello")
  },
  async scheduled(controller, env, ctx) {
    await env.cache.prepare("delete from sessions where expires < ?").bind(controller.scheduledTime).run()
  },
}
```

In a container, let the SDK answer `/.opngw/v1/scheduled`: it checks the token and passes every
other request on.

```ts title="server.ts"
import { env, handleOpngw, withOpngw, opngwMiddleware, type ScheduledController } from "@opngw/sdk"

async function scheduled(controller: ScheduledController) {
  await env.cache.prepare("delete from sessions where expires < ?").bind(controller.scheduledTime).run()
}

// Bun, Deno, Hono and other fetch-style servers (null: not a call from opngw)
Bun.serve({ port: 8080, fetch: async (req) => (await handleOpngw(req, { scheduled })) ?? app.fetch(req) })
// a Workers-style module ({ fetch, scheduled }) unchanged
Bun.serve({ port: 8080, fetch: withOpngw(worker) })
// node:http and Express
app.use(opngwMiddleware({ scheduled }))
```

```go title="main.go"
http.ListenAndServe(":8080", &opngw.Invocations{
    Scheduled: func(ctx context.Context, c opngw.ScheduledController) error {
        return cleanUp(ctx, c.ScheduledTime) // c.Cron is the expression
    },
    Next: app, // every other request
})
```

The handler's error fails the fire (`500`); everything passed to `ctx.waitUntil` finishes before
the answer.

## Workflows

```yaml
components:
  checkout:
    kind: workflow
    build: { context: ., dockerfile: Dockerfile }
    port: 8080                       # or isolate: { main: index.js, compatibility_date: 2026-11-01 }
    workflow:
      api: true                      # instances may be started through the API
      retries: 3                     # default retry limit of a step (0–10)
      timeout: 10m                   # longest call
```

- A workflow has no routes and no replicas. Deployments build and start it once to prove the
  version starts; afterwards the runner runs it only while it has work, and 30 seconds longer so
  the next step finds it running.
- With `isolate:` settings the workflow runs in workerd and starts in milliseconds; a container
  workflow costs a cold start per burst of work.

### Writing a workflow

The SDK's helpers follow Cloudflare Workflows. Every call runs `run` from the start: a finished
step returns its recorded output without running again, so keep side effects and anything
non-deterministic (time, random values) inside `step.do`.

```ts title="checkout.ts"
import { NonRetryableError, WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "@opngw/sdk"

export default class Checkout extends WorkflowEntrypoint<Env, { order: number }> {
  async run(event: WorkflowEvent<{ order: number }>, step: WorkflowStep) {
    const reservation = await step.do("reserve", () => reserve(event.payload.order))
    await step.sleep("cool-off", "10 minutes")
    const approval = await step.waitForEvent<{ by: string }>("approval", {
      type: "approved",
      timeout: "1 day",
    })
    return step.do("pay", { retries: { limit: 5, delay: "30 seconds", backoff: "exponential" } }, async () => {
      if (!reservation.valid) throw new NonRetryableError("reservation expired")
      return pay(reservation, approval.payload.by)
    })
  }
}
```

- **Isolate:** a default-exported `WorkflowEntrypoint` class is all it takes (or
  `export default { fetch, workflow: workflowHandler(Checkout) }`).
- **Container:** `handleOpngw(request, { workflows: Checkout })`,
  `opngwMiddleware({ workflows: Checkout })`, or several workflows by name:
  `workflows: { checkout: Checkout, refund: Refund }`.
- A step that throws is retried by opngw; after its limit it throws `WorkflowStepError` in
  `run`, which may catch it. `NonRetryableError` skips the retries. An error out of `run` fails
  the instance. `timeout` bounds one attempt of a step.
- Step outputs, params and event payloads are JSON; a `Date` comes back as a string, also on the
  first run.
- `@opngw/sdk/testing` has `WorkflowTestEngine`, a local copy of the engine on a virtual clock:
  sleeps pass at once, `instance.sendEvent(type, payload)` delivers events.

In Go:

```go title="main.go"
checkout := opngw.WorkflowFunc(func(ctx context.Context, ev opngw.WorkflowEvent, step *opngw.Step) (any, error) {
    var params struct{ Order int `json:"order"` }
    if err := ev.Decode(&params); err != nil {
        return nil, opngw.NonRetryable(err)
    }
    r, err := opngw.Do(step, "reserve", func(ctx context.Context) (Reservation, error) {
        return reserve(ctx, params.Order)
    })
    if err != nil {
        return nil, err // a *opngw.StepError once the retries are used up
    }
    if err := step.Sleep("cool-off", 10*time.Minute); err != nil {
        return nil, err
    }
    approval, err := opngw.WaitForEvent[Approval](step, "approval", "approved", 24*time.Hour)
    if err != nil {
        return nil, err // errors.Is(err, opngw.ErrWaitTimeout) after a day
    }
    return opngw.Do(step, "pay", func(ctx context.Context) (string, error) {
        return pay(ctx, r, approval.By)
    }, opngw.WithRetries(5, 30*time.Second, opngw.BackoffExponential))
})
http.ListenAndServe(":8080", &opngw.Invocations{Workflow: checkout})
```

A Go step that waits ends its goroutine (deferred calls run); steps run in goroutines need
`defer wg.Done()`.

### Instances

Below `/api/v1/tenants/{tenant}/applications/{id}/environments/{environment}/workflows/{workflow}`:

| Endpoint | Purpose |
| --- | --- |
| `POST …/instances` | `{"id"?, "params": …}` → `201` with the instance; only with `workflow.api: true` (`409 api_disabled` otherwise); a taken `id` is `409 instance_exists` |
| `GET …/instances?status=&offset=&limit=` | Instances, newest first |
| `GET …/instances/{instance}` | One instance with its steps; `{instance}` is its UUID or its id |
| `POST …/instances/{instance}/events` | `{"type", "payload"}` → `202`; a step waiting for the type continues |
| `POST …/instances/{instance}/terminate` | Ends an instance that has not ended |
| `POST …/instances/{instance}/pause` | The engine stops calling it; a call in flight finishes first |
| `POST …/instances/{instance}/resume` | Goes on; a sleep or retry whose time has passed runs at once |
| `POST …/instances/{instance}/restart` | Runs it again from its first step with its params, also after it ended (`409 busy` while a call holds it) |
| `POST …/instances/{instance}/retry` | Runs an `errored` instance again from where it failed: finished steps stay, the steps that failed for good after the last finished one run again with fresh attempts (`409 not_errored` otherwise) |
| `GET …/instances/{instance}/history?limit=&cursor=` | What happened to it, oldest first, a page at a time |

Reading needs `config:read`, the rest `config:deploy`; starting, terminating, pausing, resuming,
restarting and retrying are audited (`application.workflow.create`, `…terminate`, `…pause`,
`…resume`, `…restart`, `…retry`). An instance has the engine's UUID (`id`) and the id it was started with (`name`; its
UUID when none was given). `status` is the engine's: `queued`, `running`, `sleeping`, `waiting`,
`retrying`, `complete`, `errored`, `terminated`; `state` is the same in Cloudflare's words, as the
bindings report it (below), and `paused_at` is set while it is paused. Finished instances are kept
for 30 days.

The history lists entries with `seq`, `at`, `type`, `step` and `detail`: `created`, every `call`
(`duration_ms`, `http_status`, `error`), every recorded `step` (`status`, `attempts`, `error`),
the state a call ended in (`sleeping`, `waiting`, `retrying` with the step, `attempts`, `limit`
and `delay_ms`, `complete`, `errored` — with `code` `retries_exhausted` or `invocation_limit` when
a limit ended it) and what was done from outside (`event`, `paused`, `resumed`, `terminated`,
`restarted`, `retried`). `limit` is
1–500 (default 100); `cursor` from the answer fetches the next page until it is `null`. The newest
2000 entries per instance are kept.

A retry does not repeat finished steps. A step that failed for good *before* a finished one stays
failed (the workflow caught it and went on); a run that ended with `fail` from the workflow runs
its replayed steps again and decides anew.

### Starting workflows from code

A `kind: workflow` resource binds a workflow of the same manifest, like a Workflows binding on
Cloudflare
([ADR-0091](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0091-durable-objects-and-workflows-from-code.md)):

```yaml
resources:
  checkout-flow: { kind: workflow, workflow: checkout }   # checkout is a kind: workflow component
```

The binding counts as the workflow's trigger (no `workflow.api` needed) and works in containers
and isolates through [`@opngw/sdk`](../sdk.md) and the Go SDK:

```ts
import { env, workflow } from "@opngw/sdk"

const flow = workflow("checkout-flow")             // isolates: env["checkout-flow"]
const instance = await flow.create({ id: `order-${order.id}`, params: { order: order.id } })
const { status, output, error } = await instance.status()
await instance.sendEvent({ type: "approved", payload: { by: "ann" } })
await (await flow.get(`order-${order.id}`)).pause() // resume(), terminate(), restart()
```

- **Ids** are 1–100 characters of `A–Z`, `a–z`, `0–9`, `_` and `-`, not starting with `-`, unique
  per workflow and environment (`InstanceExistsError` for a taken one); without one the instance
  gets a UUID. `createBatch` takes up to 100 and returns the existing instance for a taken id.
  The workflow sees the id as `event.instanceId`.
- **Statuses** are Cloudflare's: `queued`, `running` (also while a step is retried), `waiting`
  (sleeping or waiting for an event), `paused`, `waitingForPause` (paused while a call is in
  flight), `complete` (with `output`), `errored` (with `error.message`), `terminated`.
- `get(id)` of a missing instance throws `InstanceNotFoundError`; pausing or resuming an instance
  that ended throws `InstanceFinishedError`; restarting while a call holds it throws
  `InstanceBusyError`.
- The calls go through the runner's bindings proxy and the gateways to the control plane, with a
  credential of the environment that no component sees; starting instances from code is not
  audited per call.

Fires of cron triggers: `GET /api/v1/tenants/{tenant}/applications/{id}/triggers?offset=&limit=`
(the 100 newest per trigger, with status, duration, the component's HTTP status and errors). The
triggers an environment's live version has, with the next minute each fires (UTC) and its newest
fire: `GET /api/v1/tenants/{tenant}/applications/{id}/environments/{environment}/cron`.

### Retries, sleeps and events

- A step that throws is retried up to its limit (the step's own, else `workflow.retries`; never
  more than 100) after a delay (default 10 s, at least 1 s — a delay of 0 is 1 s) that grows
  `constant`, `linear` or `exponential` (default), at most 1 hour. A retry never runs at once.
  After the limit the step throws in the workflow, which may catch it.
- opngw counts the attempts, not the component: a component that answers `retry` again for a step
  whose retries are used up (instead of throwing its error) ends the instance `errored` with
  `retries_exhausted: step "<name>" …`. `POST …/instances/{instance}/retry` runs the step again
  with fresh attempts.
- An instance is called at most 10,000 times (`calls` on the instance); then it ends `errored`
  with `invocation_limit: …` — a guard against a workflow that never gets anywhere, far above what
  1024 steps need. Retry and restart start the count again. An answer `continue` that finished no
  step waits a second before the next call.
- A call that fails (timeout, no answer, a status other than 200, an answer that does not parse)
  is retried the same way; after `workflow.retries` the instance is `errored`.
- A sleep (at most 365 days) or a wait for an event (default timeout 24 hours) costs nothing: the
  component is not called until it ends. A wait that times out throws `timeout`.
- Limits: params, outputs and payloads 1 MiB each, 1024 steps per instance, step names up to 256
  characters, 8 calls per environment at once.

## The calls opngw makes

The runner sends `POST` with JSON to the component's own port (or the isolate's socket), never
through a route, with `authorization: Bearer $OPNGW_INVOCATION_TOKEN`. Compare the token in
constant time and answer `401` otherwise; requests through public routes never carry it.

**`POST /.opngw/v1/scheduled`** with `{"cron": "0 3 * * *", "scheduled_time": 1796356800000}`:
answer any 2xx when done. In an isolate this calls the module's
`scheduled(controller, env, ctx)` as on Workers.

**`POST /.opngw/v1/workflow`**: run the workflow from the start, replaying what is recorded.

```json
{"version": 1, "workflow": "checkout",
 "instance": {"id": "…", "params": {"order": 7}, "created_at": "2026-12-04T10:00:00.000Z"},
 "steps": {"reserve": {"output": {"id": 1}}, "pay": {"attempts": 1}}}
```

- A step with `output` is done: return the output without running it again.
- A step with only `attempts` failed before and runs again; one with `error` threw for the last
  time: throw it.
- Run new steps until the first one that sleeps, waits or throws, then answer `200` with the
  steps finished in this call and what comes next:

```json
{"steps": [{"name": "pay", "output": "paid"}],
 "next": {"kind": "wait", "name": "approval", "event": "approved", "timeout_ms": 86400000}}
```

| `next.kind` | Fields | Means |
| --- | --- | --- |
| `continue` | – | Call again at once |
| `sleep` | `name`, `until` (RFC 3339) | `step.sleep` / `sleepUntil` |
| `wait` | `name`, `event`, `timeout_ms` | `step.waitForEvent` |
| `retry` | `name`, `error`, `retries: {limit, delay_ms, backoff}` | The step threw |
| `complete` | `output` | The workflow returned |
| `fail` | `error` | It threw a non-retryable error |

In an isolate the call goes to the module's `workflow(body, env, ctx)` export (or the default
export class's `workflow(body)` method), which returns this answer. The SDKs answer these calls
with the same status codes as the isolate's entry module: `401 unauthorized`,
`400 bad_request`, `413 too_large`, `501 no_handler`, `500 failed`.
