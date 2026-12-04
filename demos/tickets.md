---
title: Help desk
description: Support tickets on opngw without e-mail - a form and an API, an inbox, an SLA workflow per ticket, live updates through Durable Objects, attachments in a bucket, a daily overview on cron and agents signed in through Zero Trust.
updated: 2026-12-04
audience: developers
tags: [demo, nextjs, sqlite, strata, workflows, durable-objects, websockets, service-bindings, cron, api-keys, zero-trust, identity]
---

The **help desk** is a ticket system built the way you would build one on opngw, without e-mail:
requests come in through a web form and a JSON API, agents work them in an inbox, answer or add
internal notes, assign and prioritize. Every ticket gets a durable SLA workflow that reminds and
escalates when nobody answers, every open page updates live through a Durable Object, and a cron
job writes the daily overview.

The code is in [`apps/tickets`](https://github.com/benouarets-dev/opngw-demo/tree/main/apps/tickets)
of opngw-demo (MIT). Every excerpt on this page is copied from there.

## What it does

| Page | What happens on opngw |
| --- | --- |
| `/` (request form) | A Server Action writes the ticket, puts files into the `attachments` bucket and starts the SLA workflow |
| `POST /api/tickets` | The same for integrations, behind an API-key route; the app verifies the identity header |
| `/requests/<token>` | The requester's page; the secret link is the only key (no accounts, no e-mail) |
| `/inbox` | Agents only, signed in through Zero Trust: views, priority filter, search and paging, the daily overview; live |
| `/tickets/<id>` | Agents only: conversation and internal notes, properties that save on change, the SLA steps; live |
| `/agent` | Agents only: the name requesters see; who the agent is comes from the verified identity header |

```mermaid title="Components and bindings of the help desk" alt="Requesters, integrations and agents reach the web component, a Next.js container. It stores tickets in the helpdesk SQLite database and files in the attachments bucket, starts an SLA workflow per ticket and publishes live events to the realtime isolate through a service binding. The realtime isolate hosts TicketChannel Durable Objects that push events to open pages over WebSockets. The SLA workflow writes reminders and escalations and publishes to the channels directly. A daily cron trigger on the realtime isolate writes the overview."
flowchart LR
  people[Requesters and agents] --> web[web: Next.js container]
  api[Integration with API key] --> web
  web --> db[(helpdesk: SQLite)]
  web --> files[(attachments: bucket)]
  web -->|create, sendEvent| sla[sla-workflow]
  web -->|live: service binding| rt[realtime: isolate]
  rt --> ch[TicketChannel objects]
  sla -->|reminder, escalation| db
  sla -->|publish| ch
  ch -->|WebSocket /live| people
  cron((cron 07:00 UTC)) --> rt
```

| Feature | Where in the help desk |
| --- | --- |
| Next.js preset | `web`: form, inbox, tickets, API |
| SQLite with Strata | Tickets, conversation, agents, overviews |
| Bucket | Attachments |
| KV | Rate limit of the public form |
| Workflow with events | `sla-workflow`: one instance per ticket, `waitForEvent` with timeouts |
| Durable Objects | `TicketChannel`: hibernating WebSockets per ticket and for the inbox |
| Service binding | The container publishes to the isolate |
| Cron trigger | The daily overview |
| API-key route | `POST /api/tickets` |
| Zero Trust routes | `/inbox`, `/tickets`, `/agent` for the user directory `staff` |
| Identity header | The agent's id, groups and roles, verified by the app |
| Variables | `SLA_PACE`: demo or standard targets |

The UI comes from the [@opngw/ui](https://ui.opngw.com) registry: ticket form, list, thread,
composer, properties, badges, live indicator and step timeline.

## The manifest

```yaml title="apps/tickets/opngw.yaml"
components:
  # The request form, the requester's page, the agents' inbox and tickets, and the JSON API:
  # Next.js in a container (preset nextjs). Data in SQLite through Strata, files in the bucket.
  web:
    kind: application
    preset: nextjs
    release:
      command: node scripts/release.ts # Strata migrations and the agents
    health: { path: / }
    resources: { memory: 512Mi }
    env:
      SLA_PACE: "${SLA_PACE}"
      # The agents' identity: lib/identity.ts verifies X-Opngw-Identity against the gateways' keys
      # (any host of the application serves them) for this component's audience. DEV_IDENTITY,
      # the stand-in of `pnpm dev`, is never set here and is ignored on opngw.
      IDENTITY_JWKS_URL: https://help.example.com/.well-known/opngw/jwks.json
      IDENTITY_AUDIENCE: "${OPNGW_IDENTITY_AUDIENCE}"
    routes:
      - host: help.example.com # replace with a host of yours, here and in IDENTITY_JWKS_URL
        access: { public: true }
        max_body: 52Mi # up to 5 attachments of 10 MB
        rate_limits:
          - { key: ip, requests: 120, window_seconds: 60 }
      # Integrations open tickets with an API key of the tenant; the gateway checks it.
      - host: help.example.com
        prefix: /api
        access: { api_key: {} }
        rate_limits:
          - { key: credential, requests: 60, window_seconds: 60 }
      # The agents' pages need the tenant's sign-in: people of the user directory `staff`. The
      # routes stay offline until the directory exists (see README: "Staff sign-in").
      - { host: help.example.com, prefix: /inbox, access: { zero_trust: { directory: staff } } }
      - host: help.example.com
        prefix: /tickets
        access: { zero_trust: { directory: staff } }
        max_body: 52Mi # replies with attachments
      - { host: help.example.com, prefix: /agent, access: { zero_trust: { directory: staff } } }

  # Live updates and the daily overview: a Workers-style module that exports the TicketChannel
  # Durable Object. Pages open WebSockets on /live/...; the web container publishes through the
  # `live` service binding; the cron trigger writes the overview at 07:00 UTC.
  realtime:
    kind: isolate
    build: { context: ., dockerfile: worker/Dockerfile }
    isolate:
      main: live.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    env:
      # The isolate verifies the agents' identity header too, for its own audience.
      IDENTITY_JWKS_URL: https://help.example.com/.well-known/opngw/jwks.json
      IDENTITY_AUDIENCE: "${OPNGW_IDENTITY_AUDIENCE}"
    callers: [tickets] # the web component reaches it through the service binding
    routes:
      # The agents' channels (the inbox, one per ticket) carry internal events: staff only.
      - host: help.example.com
        prefix: /live/agents
        access: { zero_trust: { directory: staff } }
        websocket: true
      # A requester's channel: /live/requests/<token>, the secret link is the key.
      - host: help.example.com
        prefix: /live/requests
        access: { public: true }
        websocket: true
    triggers:
      cron: ["0 7 * * *"]

  # One durable SLA workflow per ticket: waits for the first response, reminds at half time,
  # escalates at the target. Same image as `realtime`, its own module.
  sla-workflow:
    kind: workflow
    build: { context: ., dockerfile: worker/Dockerfile }
    isolate:
      main: workflow.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    env:
      SLA_PACE: "${SLA_PACE}"
    workflow:
      retries: 3
      timeout: 1m

environments:
  production: {}
  # One preview per pull request with a branch of the database and its own empty attachments
  # bucket.
  preview:
    pull_requests: true
    scale_to_zero: { idle: 15m }

variables:
  SLA_PACE:
    description: "demo: first-response targets of 2–15 minutes; standard: 30 minutes to 1 day"
    default: demo

resources:
  helpdesk: { kind: sqlite } # tickets, conversation, attachments' metadata, agents, overviews
  attachments: { kind: bucket } # attachment files
  cache: { kind: kv } # rate limit of the public form
  sla: { kind: workflow, workflow: sla-workflow }
  channels: { kind: durable_object, class_name: TicketChannel, component: realtime }
  live: { kind: service, application: tickets, component: realtime }
```

- **Several routes on one host.** `/` is public, `/api` needs an API key of the tenant, and
  `/inbox`, `/tickets` and `/agent` need a person of the user directory `staff`: the gateway
  checks before the container sees the request, and sends who the caller is in the identity
  header (see [Agents sign in](#agents-sign-in)).
- **Durable Objects live in isolates.** The `realtime` isolate exports the `TicketChannel` class
  (`channels` resource). The Next.js container reaches it through the `live` service binding;
  `callers: [tickets]` lets the application call it.

## Opening a ticket

The ticket, its first message and the files are written, then the ticket's SLA workflow starts
under the id `sla-<ticket>`, and open inboxes hear about it:

```ts title="apps/tickets/lib/tickets.ts"
  const [entry] = await ctx.db
    .insert(entries)
    .values({
      ticketId: ticket!.id,
      kind: "message",
      role: "requester",
      author: input.requester,
      body: input.description,
      createdAt: now,
    })
    .returning({ id: entries.id })
  await storeFiles(ctx.env.attachments, ctx.db, ticket!.id, entry!.id, uploads)
  await ctx.env.sla.create({
    id: slaInstance(ticket!.id),
    params: { ticketId: ticket!.id, priority },
  })
  await ctx.notify(INBOX, {
    type: "inbox",
    ticketId: ticket!.id,
    message: `New ticket ${ticketNumber(ticket!.id)}`,
  })
  return ticket!
```

Integrations call the API route. On opngw it sits behind `access: { api_key: {} }`:

```sh
curl -X POST https://help.example.com/api/tickets \
  -H "authorization: Bearer $OPNGW_API_KEY" -H "content-type: application/json" \
  -d '{"requester":"Mara","subject":"Checkout fails","description":"A 502 after paying","priority":"urgent"}'
```

The answer holds the ticket's number, its SLA due time and the requester's link.

## The SLA workflow

The first response arrives as an event. The workflow waits for it with a timeout: at half of the
target it adds a reminder, at the target it escalates. Waiting costs nothing; opngw calls the
instance again when the event comes or the time is up.

```ts title="apps/tickets/lib/sla-workflow.ts"
async function answered(step: WorkflowStep, name: string, timeout: number): Promise<boolean> {
  try {
    await step.waitForEvent(name, { type: "responded", timeout })
    return true
  } catch (error) {
    if (error instanceof WorkflowStepError) return false
    throw error
  }
}
```

```ts title="apps/tickets/lib/sla-workflow.ts"
  async run(event: WorkflowEvent<SlaParams>, step: WorkflowStep) {
    const { ticketId, priority } = event.payload
    const db = database(this.env)
    const notify = this.notifier()
    const total = target(priority, pace(this.env.SLA_PACE))
    const half = Math.round(total / 2)

    if (await answered(step, "first-response", half)) return { ticketId, sla: "met" }

    await step.do("remind", async () => {
      await systemEntry(db, ticketId, `First response due in ${duration(total - half)}`, "warning")
      await notify(ticketChannel(ticketId), { type: "ticket", ticketId, message: "SLA reminder" })
      await notify(INBOX, { type: "inbox", ticketId })
    })

    if (await answered(step, "first-response-late", total - half)) return { ticketId, sla: "met" }

    await step.do("escalate", async () => {
      await db.batch([
        db
          .update(tickets)
          .set({ slaState: "breached", escalated: true, priority: "urgent", updatedAt: new Date() })
          .where(eq(tickets.id, ticketId)),
        db.insert(entries).values({
          ticketId,
          kind: "event",
          role: "system",
          author: "SLA",
          body: `No first response after ${duration(total)}: escalated to Urgent`,
          tone: "danger",
        }),
      ])
      await notify(ticketChannel(ticketId), {
        type: "ticket",
        ticketId,
        message: "SLA breached: escalated",
      })
      await notify(INBOX, { type: "inbox", ticketId })
    })

    const late = await answered(step, "first-response-after-escalation", LATE_WAIT)
    return { ticketId, sla: "breached", answered: late }
  }
```

The agent's first public reply sends the event. A workflow that has ended (it gave up waiting
after the escalation) is not an error:

```ts title="apps/tickets/lib/tickets.ts"
async function firstResponse(ctx: Context, ticketId: number, by: string) {
  try {
    const instance = await ctx.env.sla.get(slaInstance(ticketId))
    await instance.sendEvent({ type: "responded", payload: { by } })
  } catch (error) {
    // The workflow has ended (escalated and gave up waiting) or never existed: nothing to tell.
    if (!(error instanceof InstanceFinishedError || error instanceof InstanceNotFoundError))
      throw error
  }
}
```

`SLA_PACE=demo`, the manifest variable's default, shrinks the targets to minutes (urgent 2, high
4, normal 8, low 15), so a reminder and an escalation happen while you watch. Set it to
`standard` per environment for 30 minutes to a day.

## Live updates with Durable Objects

One `TicketChannel` object per ticket and one for the inbox, both for agents, and one per
request for its requester. Pages connect over a WebSocket that
the object accepts with `acceptWebSocket`, so it may leave memory between events while the
sockets stay open:

```ts title="apps/tickets/worker/channel.ts"
export class TicketChannel extends DurableObject<IsolateEnv> implements Channel {
  constructor(ctx: DurableObjectState, env: IsolateEnv) {
    super(ctx, env)
  }

  override fetch(request: Request): Response {
    if (request.headers.get("upgrade") !== "websocket") {
      return new Response("expected a WebSocket upgrade", { status: 426 })
    }
    const pair = new WebSocketPair()
    // acceptWebSocket (not accept): the object may leave memory while the socket stays open.
    this.ctx.acceptWebSocket(pair[1])
    hello(pair[1], new URL(request.url).pathname)
    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  publish(event: LiveEvent): number {
    return broadcast(this.ctx.getWebSockets(), event)
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): void {
    answer(ws, message)
  }
}
```

The channels are split by who may listen. The agents' channels carry internal events (new
tickets, notes, SLA reminders) and sit on `/live/agents/...`, a Zero Trust route for `staff`. A
requester listens on `/live/requests/<token>`, a public route: the secret link is the key, and the
channel is named after a hash of it, so the object's name does not give the link away.

```ts title="apps/tickets/lib/channel-core.ts"
export async function requestChannel(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("")
  return `request-${hex.slice(0, 32)}`
}

/**
 * `/live/agents/inbox` → `inbox` and `/live/agents/tickets/12` → `ticket-12`, for agents only;
 * `/live/requests/<token>` → the requester's channel, for whoever has the link; null otherwise.
 */
export async function channelOf(pathname: string): Promise<ChannelRoute | null> {
  if (pathname === "/live/agents/inbox") return { channel: "inbox", staff: true }
  const ticket = /^\/live\/agents\/tickets\/(\d{1,12})$/.exec(pathname)
  if (ticket) return { channel: `ticket-${ticket[1]}`, staff: true }
  const request = /^\/live\/requests\/([0-9a-f]{32})$/.exec(pathname)
  if (request) return { channel: await requestChannel(request[1]!), staff: false }
  return null
}
```

The `realtime` isolate checks the identity header itself before it hands an agent's upgrade to
the object, with the same verifier as the web container and the isolate's `env` as settings. It
also accepts `POST /publish/<channel>` from the service binding (the public routes forward
`/live/...` only):

```ts title="apps/tickets/lib/live-handler.ts"
export async function handleLive(
  request: Request,
  env: Vars & { channels: LiveChannels },
): Promise<Response> {
  const url = new URL(request.url)
  const route = await channelOf(url.pathname)
  if (route && request.method === "GET") {
    if (route.staff) {
      const denied = await staffDenied(request.headers, env)
      if (denied) return denied
    }
    return env.channels.getByName(route.channel).fetch(request)
  }
  const publish = PUBLISH.exec(url.pathname)
  // The public routes forward /live/... only, so /publish is reached through the service binding;
  // its calls carry x-opngw-caller, checked as a second guard.
  if (publish && request.method === "POST" && request.headers.has("x-opngw-caller")) {
    const event = (await request.json()) as LiveEvent
    const delivered = await env.channels.getByName(publish[1]!).publish(event)
    return Response.json({ delivered })
  }
  return new Response("not found", { status: 404 })
}
```

A requester's channel hears only that the request changed: a reply from the help desk or a new
status, never notes or SLA events:

```ts title="apps/tickets/lib/tickets.ts"
  // The requester hears about messages only, never about internal notes.
  if (entry.kind === "message") {
    await ctx.notify(await requestChannel(ticket.token), {
      type: "ticket",
      message: entry.role === "agent" ? "New reply from the help desk" : undefined,
    })
  }
```

From the container, publishing is a fetch over the service binding; the SLA workflow, an isolate
itself, calls the object over JS RPC:

```ts title="apps/tickets/lib/notify.ts"
export function serviceNotifier(live: ServiceBinding): Notifier {
  return async (channel, event) => {
    const response = await live.fetch(`http://live/publish/${channel}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(event),
    })
    if (!response.ok) throw new Error(`live: ${response.status}`)
  }
}
```

```ts title="apps/tickets/lib/notify.ts"
export function channelNotifier(channels: DurableObjectNamespace<Channel>): Notifier {
  return async (channel, event) => {
    await channels.getByName(channel).publish(event)
  }
}
```

In the browser a small client component opens the socket, shows the registry's live indicator
and re-renders the page from the server on every event.

## Daily overview on cron

At 07:00 UTC the `realtime` isolate counts open tickets, yesterday's new and solved ones and the
breached SLAs, upserts the day's row and tells open inboxes:

```ts title="apps/tickets/worker/live.ts"
  async scheduled(controller: ScheduledController, env: IsolateEnv): Promise<void> {
    const overview = await buildOverview(database(env), previousDay(controller.scheduledTime))
    await channelNotifier(env.channels)(INBOX, {
      type: "overview",
      message: `Overview of ${overview.day}`,
    })
  },
```

## Agents sign in

The agents' pages and live channels are [Zero Trust routes](../developers/apis/zero-trust.md)
for the user directory `staff`. The gateway signs agents
in and forwards each request with a signed [identity header](../developers/identity-header.md),
`X-Opngw-Identity`. The help desk verifies it with the same code as the shop (see
[Staff sign-in](shop.md#staff-sign-in)): signature against the gateways' key set, issuer,
audience and expiry. Without a valid header the agents' pages answer 401, and callers who are not
staff (an API key) get 403:

```ts title="apps/tickets/proxy.ts"
export async function proxy(request: Request): Promise<Response | undefined> {
  return staffDenied(request.headers)
}

export const config = { matcher: ["/inbox/:path*", "/tickets/:path*", "/agent/:path*"] }
```

The agent is the header's `sub`, the person in the directory, with their groups and roles. The
header carries no name or e-mail address, so every agent picks the name requesters see once, at
`/agent`; the `agents` table keeps it with the `sub`. Every page and Server Action of the agents
starts here, because Next.js accepts any Server Action on any route, the public form included:

```ts title="apps/tickets/lib/agent.ts"
/** The agent; throws for callers who are not staff and sends agents without a name to /agent. */
export async function requireAgent(): Promise<Agent> {
  const agent = await withName(await requireStaff())
  if (!agent.name) redirect("/agent")
  return { ...agent, name: agent.name }
}
```

The API route for integrations checks the header too. Its identity is an API key's (`key:<id>`):

```ts title="apps/tickets/app/api/tickets/route.ts"
export async function POST(request: Request) {
  try {
    await identityOf(request.headers)
  } catch (error) {
    if (!(error instanceof IdentityError)) throw error
    return Response.json({ error: "unauthorized", reason: error.reason }, { status: 401 })
  }
```

### Create the staff directory

The three routes stay offline until the tenant has a user directory named `staff`. Until then
requests to them arrive through the public route without an identity, and the help desk answers
401.

1. In the console, open **Identity → User directories → New user directory**. Name it `staff`, give
   it a domain such as `id.example.com`, verify the DNS record and request the certificate (see
   [User directories](../administrators/user-directories.md#create-a-directory)).
2. Under **People**, choose **Invite person** for every agent, by mail or with a link. Removing a
   person there ends their access once their gateway session (one hour by default) runs out.
3. Open `/inbox` on your host. The gateway sends you to the sign-in page and back, then to
   `/agent` for your name.

To admit only part of the directory, create a [group](../administrators/user-directories.md#groups)
and name it in the routes, for example `zero_trust: { directory: staff, groups: [support] }`.
Sessions, policies and the sign-in redirect are described in
[Zero Trust routes](../developers/apis/zero-trust.md).

## Run it locally

```sh
pnpm install
pnpm dev:tickets     # http://localhost:3200, live hub on :3201
pnpm --filter @opngw-demo/tickets test
```

Local mode uses the SDK's local runtime
([`@opngw/sdk/dev`](../developers/sdk.md#local-runtime-for-development-and-tests)): SQLite in
`.dev/helpdesk.db`, the bucket and KV in memory, the SLA workflow and the overview's cron trigger
in the dev server's process on the real clock. A WebSocket server on `:3201` does what the
Durable Objects do, with the same channel code.

There is no gateway locally, so `pnpm dev` sets `DEV_IDENTITY=agent`: requests without an
identity header count as the agent `dev:agent`, and the server log says so. Pick its name at
`/agent`. The help desk ignores the variable on opngw, and the manifest never sets it. Start
`next dev` with another value to act as a second agent, or without it to see the agents' pages and
the API answer 401.

## Deploy it

1. Sign in at [app.opngw.com](https://app.opngw.com), or install the CLI and run `opngw login`.
2. Fork [opngw-demo](https://github.com/benouarets-dev/opngw-demo) and replace
   `help.example.com` in `apps/tickets/opngw.yaml` with a host of yours, in the routes and in
   `IDENTITY_JWKS_URL`.
3. Create the application: **Applications → From a connected repository**, path
   `apps/tickets`, with **Deploy on every push**. Or from a checkout:

   ```sh
   cd apps/tickets
   opngw link
   opngw deploy --prod --wait
   ```

4. Create an API key in the console to call `POST /api/tickets`, and set `SLA_PACE` per
   environment if you want real targets.
5. [Create the staff directory](#create-the-staff-directory) and invite the agents.
