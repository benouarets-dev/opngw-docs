---
title: Shop
description: A Next.js shop on opngw with SQLite through Strata, carts in KV, images in a bucket, a checkout queue, a fulfilment workflow, a daily report on cron, previews per pull request and an admin page behind Zero Trust.
updated: 2026-12-04
audience: developers
tags: [demo, nextjs, sqlite, strata, kv, bucket, queues, workflows, cron, previews, zero-trust, identity]
---

**Northwind Goods** is a small shop built the way you would build one on opngw: a Next.js
storefront in a container, the catalogue in SQLite through [Strata](https://strata.opngw.com),
product images in a bucket, carts in KV, a checkout that puts the order on a queue, a durable
workflow that fulfils it step by step, and a cron job that writes the daily sales report. Its manifest also declares previews per
pull request, each with a branch of the database.

The code is in [`apps/shop`](https://github.com/benouarets-dev/opngw-demo/tree/main/apps/shop)
of opngw-demo (MIT). Every excerpt on this page is copied from there.

## What it does

| Page | What happens on opngw |
| --- | --- |
| `/`, `/products/<slug>` | Products from SQLite, images streamed from the `images` bucket |
| **Add to cart**, `/cart` | The cart is JSON in KV under `cart:<visitor>`, kept 30 days |
| **Place order** | A Server Action writes the order and sends `{ orderId }` to the `checkout` queue |
| `/orders/<id>` | The fulfilment workflow's steps as a live timeline: reserve, payment (retried), pack, sleep, ship, deliver |
| `/admin` | Staff only, signed in through Zero Trust: the daily reports of the cron job; new products with an image upload |

```mermaid title="Components and bindings of the shop" alt="Visitors reach the web component, a Next.js container. It reads and writes the shop SQLite database, the cache KV namespace and the images bucket, and sends placed orders to the checkout queue. The runner pushes the queue's batches to the worker isolate, which starts one fulfilment workflow per order; the workflow's steps write to SQLite. A cron trigger calls the worker once a day for the report."
flowchart LR
  visitor[Visitor] --> web[web: Next.js container]
  web --> shop[(shop: SQLite)]
  web --> cache[(cache: KV)]
  web --> images[(images: bucket)]
  web -->|send| checkout[[checkout: queue]]
  checkout -->|batches| worker[worker: isolate]
  worker -->|create order-ID| flow[fulfilment-workflow]
  flow --> shop
  cron((cron 00:05 UTC)) --> worker
  worker -->|daily report| shop
```

| Feature | Where in the shop |
| --- | --- |
| [Next.js preset](../developers/applications/components.md#presets) | `web`, built and started by opngw |
| [SQLite](../developers/bindings.md) with Strata | Catalogue, orders, events, reports |
| KV | Carts, the latest report |
| Bucket | Product images, uploaded and streamed |
| Queue with dead letters | `checkout`, `checkout-dlq` |
| Isolate | `worker`: queue consumer and cron |
| Workflow | `fulfilment-workflow`, started from code |
| Cron trigger | The daily report |
| Release step | Migrations and seed per environment |
| [Previews](../developers/previews.md) | One environment per pull request, with a database branch |

The UI comes from the [@opngw/ui](https://ui.opngw.com) registry: product grid, product detail,
cart, checkout form, product form and step timeline. The app passes data, texts and Server
Actions in as props.

## The manifest

Three components and six resources. Connect the repository with the path `apps/shop`: build
contexts are relative to that folder.

```yaml title="apps/shop/opngw.yaml"
components:
  # The storefront and the admin page: Next.js in a container (preset nextjs: install, build,
  # `npm start` on port 3000). Server Actions use SQLite (Strata), KV, the bucket and the queue.
  web:
    kind: application
    preset: nextjs
    release:
      command: node scripts/release.ts # Strata migrations and the seed catalogue
    health: { path: / }
    resources: { memory: 512Mi }
    env:
      # The staff's identity: lib/identity.ts verifies X-Opngw-Identity against the gateways' keys
      # (any host of the application serves them) for this component's audience. DEV_IDENTITY,
      # the stand-in of `pnpm dev`, is never set here and is ignored on opngw.
      IDENTITY_JWKS_URL: https://shop.example.com/.well-known/opngw/jwks.json
      IDENTITY_AUDIENCE: "${OPNGW_IDENTITY_AUDIENCE}"
    routes:
      - host: shop.example.com # replace with a host of yours, here and in IDENTITY_JWKS_URL
        access: { public: true }
        rate_limits:
          - { key: ip, requests: 300, window_seconds: 60 }
      # The admin page needs the tenant's sign-in: people of the user directory `staff`. The route
      # stays offline until the directory exists (see README: "Staff sign-in").
      - host: shop.example.com
        prefix: /admin
        access: { zero_trust: { directory: staff } }
        max_body: 6Mi # product images
        rate_limits:
          - { key: ip, requests: 300, window_seconds: 60 }

  # Invocations only, no routes: consumes the `checkout` queue (starts one fulfilment workflow per
  # order) and builds the daily report at 00:05 UTC.
  worker:
    kind: isolate
    build: { context: ., dockerfile: worker/Dockerfile }
    isolate:
      main: index.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    triggers:
      cron: ["5 0 * * *"]
      queues:
        - queue: checkout
          batch_size: 10
          max_wait: 2s
          retries: 5
          retry_delay: 10s
          dead_letter: checkout-dlq

  # The durable fulfilment workflow: reserve stock, charge (retried), pack, sleep until pickup,
  # ship, sleep in transit, deliver. Same image as the worker, its own module.
  fulfilment-workflow:
    kind: workflow
    build: { context: ., dockerfile: worker/Dockerfile }
    isolate:
      main: workflow.js
      compatibility_date: 2026-11-01
      compatibility_flags: [nodejs_compat]
    workflow:
      retries: 3
      timeout: 1m

environments:
  production: {}
  # One preview per pull request with a branch of the database (schema only, the release step
  # seeds it); it sleeps after 15 idle minutes. opngw does not create previews for applications
  # with buckets yet: until it does, pull requests deploy no preview.
  preview:
    pull_requests: true
    scale_to_zero: { idle: 15m }

resources:
  shop: { kind: sqlite, branch: schema } # products, orders, order events, daily reports
  cache: { kind: kv } # carts per visitor, the latest report
  checkout: { kind: queue } # placed orders
  checkout-dlq: { kind: queue } # orders the consumer gave up on
  images: { kind: bucket } # product images
  fulfilment: { kind: workflow, workflow: fulfilment-workflow }
```

- **Next.js runs as a container.** The `nextjs` preset builds the app on `node:22-alpine` with the
  lock file's package manager and starts `npm start` on port 3000. Durable Objects need an
  isolate, so the shop keeps its carts in KV.
- **`/admin` is a Zero Trust route.** The gateway signs people of the user directory `staff` in
  before it forwards a request there; see [Staff sign-in](#staff-sign-in). `IDENTITY_JWKS_URL`
  and `IDENTITY_AUDIENCE` tell the shop how to verify what the gateway sends.
- **The isolates share one image.** `worker/Dockerfile` bundles `worker/index.ts` and
  `worker/workflow.ts` with esbuild; `isolate.main` picks the module of each component.

## Bindings in Next.js

On opngw the runner hands the container its bindings in `OPNGW_BINDINGS`, and `env` of
`@opngw/sdk` is built from them. The shop reads them in one place, so the same pages also run
locally (see [Run it locally](#run-it-locally)):

```ts title="apps/shop/lib/platform.ts"
const onOpngw = Boolean(process.env.OPNGW_BINDINGS_URL || process.env.OPNGW_BINDINGS)

export async function shopEnv(): Promise<ShopEnv> {
  if (onOpngw) return env as unknown as ShopEnv
  const { localEnv } = await import("./local")
  return localEnv()
}
```

## Catalogue in SQLite with Strata

The schema is TypeScript. A check constraint keeps the stock from going below zero, which the
workflow relies on:

```ts title="apps/shop/lib/schema.ts"
export const products = table(
  "products",
  {
    id: integer().primaryKey().identity(),
    slug: text().notNull(),
    name: text().notNull(),
    description: text().notNull().default(""),
    priceCents: integer().notNull(),
    stock: integer().notNull().default(0),
    /** Key of the image in the `images` bucket. */
    imageKey: text(),
    createdAt: timestamp().notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("products_slug_idx").on(t.slug),
    // Reserving stock decrements in one batch; this check makes the whole batch fail instead of
    // selling what is not there.
    check("products_stock_check", sql`${t.stock} >= 0`),
    check("products_price_check", sql`${t.priceCents} >= 0`),
  ],
)
```

`pnpm db:generate` (`strata generate`) writes the next SQL migration from it. The release step
applies the migrations and seeds an empty catalogue, once per deployment and in every
environment, before new instances start:

```ts title="apps/shop/scripts/release.ts"
const bindings = env as unknown as { shop: SqliteBinding; images: BucketBinding }
const result = await migrate(driver(bindings), await readMigrations("migrations"))
console.log(`migrations: ${result.applied.length} applied, ${result.skipped.length} already there`)
const added = await seed(database(bindings), bindings.images)
console.log(added ? `seed: ${added} products added` : "seed: catalogue exists, nothing to do")
```

## Images in a bucket

The admin form sends the image as multipart form data. The Server Action streams it into the
`images` bucket with its content type and caching:

```ts title="apps/shop/app/actions.ts"
  if (file) {
    // The bucket takes the upload as a stream; the key keeps the product's slug for browsing.
    imageKey = `products/${slug}/${crypto.randomUUID()}`
    await env.images.put(imageKey, file.stream(), {
      httpMetadata: { contentType: file.type, cacheControl: "public, max-age=31536000, immutable" },
      customMetadata: { name: file.name.replace(/[^\x20-\x7e]/g, "_").slice(0, 200) },
    })
  }
```

A route handler streams it back, with the stored metadata and a `304` for a known etag:

```ts title="apps/shop/app/images/[...key]/route.ts"
export async function GET(request: Request, ctx: RouteContext<"/images/[...key]">) {
  const { key } = await ctx.params
  const env = await shopEnv()
  const object = await env.images.get(key.join("/"), {
    onlyIf: request.headers,
  })
  if (!object) return new Response("not found", { status: 404 })
  const headers = new Headers({ etag: object.httpEtag })
  object.writeHttpMetadata(headers)
  if (!("body" in object)) return new Response(null, { status: 304, headers })
  return new Response(object.body, { headers })
}
```

## Carts in KV

A visitor's cart is one KV value that expires 30 days after its last change. The cookie only
holds a random visitor id; there are no accounts.

```ts title="apps/shop/lib/cart.ts"
export async function loadCart(kv: KvNamespace, visitor: string | undefined): Promise<Cart> {
  if (!visitor) return { items: [] }
  return (await kv.get<Cart>(cartKey(visitor), "json")) ?? { items: [] }
}
```

```ts title="apps/shop/lib/cart.ts"
export async function saveCart(kv: KvNamespace, visitor: string, cart: Cart): Promise<void> {
  if (cart.items.length === 0) await kv.delete(cartKey(visitor))
  else await kv.put(cartKey(visitor), JSON.stringify(cart), { expirationTtl: TTL })
}
```

## Checkout through a queue

Placing an order writes it and its items, empties the cart and puts the order id on the
`checkout` queue. The page then redirects to the order, while fulfilment happens elsewhere:

```ts title="apps/shop/lib/orders.ts"
  const [order] = await db
    .insert(orders)
    .values({ visitorId, totalCents: priced.total, shippingCents: priced.shipping, shipTo })
    .returning({ id: orders.id })
  await db.batch([
    db.insert(orderItems).values(
      priced.lines.map((l) => ({
        orderId: order.id,
        productId: l.product.id,
        name: l.product.name,
        unitCents: l.product.priceCents,
        quantity: l.quantity,
      })),
    ),
    db.insert(orderEvents).values({ orderId: order.id, step: "placed", state: "done" }),
  ] as const)
  await saveCart(env.cache, visitorId, { items: [] })
  await env.checkout.send({ orderId: order.id })
  return order.id
```

The runner pushes the queue's batches to the `worker` isolate. Its module is Workers-style:

```ts title="apps/shop/worker/index.ts"
const worker = {
  async queue(batch: MessageBatch<CheckoutMessage>, env: ShopEnv): Promise<void> {
    await consumeCheckout(batch, env)
  },

  async scheduled(controller: ScheduledController, env: ShopEnv): Promise<void> {
    await buildDailyReport(database(env), env.cache, previousDay(controller.scheduledTime))
  },
}
```

The consumer starts one workflow instance per order. Queues deliver at least once, so the
instance id is the order's: a second delivery finds the instance and only acknowledges.

```ts title="apps/shop/lib/consumer.ts"
export async function consumeCheckout(
  batch: MessageBatch<CheckoutMessage>,
  env: Pick<ShopEnv, "fulfilment">,
): Promise<void> {
  for (const message of batch.messages) {
    try {
      await env.fulfilment.create({
        id: instanceId(message.body.orderId),
        params: { orderId: message.body.orderId },
      })
      message.ack()
    } catch (error) {
      if (error instanceof InstanceExistsError) message.ack()
      else message.retry({ delaySeconds: 10 })
    }
  }
}
```

## The fulfilment workflow

opngw records every step's output. Each call of `run` replays the finished steps and runs the
next one; a sleep costs nothing while it lasts, also across deployments.

```ts title="apps/shop/lib/fulfilment.ts"
export class Fulfilment extends WorkflowEntrypoint<FulfilmentEnv, FulfilmentParams> {
  async run(event: WorkflowEvent<FulfilmentParams>, step: WorkflowStep) {
    const { orderId } = event.payload
    const db = database(this.env)

    try {
      await step.do("reserve-stock", () => reserveStock(db, orderId))
    } catch (error) {
      if (!(error instanceof WorkflowStepError)) throw error
      await step.do("cancel", () =>
        record(
          db,
          orderId,
          "reserve",
          "failed",
          "An item sold out: the order is cancelled",
          "cancelled",
        ),
      )
      return { orderId, status: "cancelled" }
    }

    const payment = await step.do(
      "charge-payment",
      { retries: { limit: 5, delay: "3 seconds", backoff: "exponential" } },
      () => chargePayment(db, orderId),
    )

    await step.do("pack", () => record(db, orderId, "pack", "done", undefined, "packed"))
    await step.do("await-pickup", () =>
      record(db, orderId, "ship", "waiting", "Waiting for the courier"),
    )
    // The instance sleeps; opngw calls it again when the time is up, even after a deploy.
    await step.sleep("pickup", PICKUP_DELAY)

    const tracking = await step.do("ship", async () => {
      const number = `NW-${String(orderId).padStart(5, "0")}-${event.instanceId.slice(-4).toUpperCase()}`
      await db.update(orders).set({ trackingNumber: number }).where(eq(orders.id, orderId))
      await record(db, orderId, "ship", "done", `Tracking ${number}`, "shipped")
      await record(db, orderId, "deliver", "waiting", "In transit")
      return number
    })
    await step.sleep("in-transit", TRANSIT_TIME)

    await step.do("deliver", () => record(db, orderId, "deliver", "done", undefined, "delivered"))
    return { orderId, status: "delivered", payment, tracking }
  }
}
```

- **Retries.** The simulated payment provider is busy on the first attempt; the step's retry
  policy carries it through, and the order page shows the attempts.
- **Failing for good.** When an item sold out after checkout, the reservation's batch fails on
  the stock check, the step throws `NonRetryableError` and `run` cancels the order.
- **At least once.** A step can run again after a crash. The reservation only changes stock
  while the order is still `placed`:

```ts title="apps/shop/lib/fulfilment.ts"
export async function reserveStock(db: Database, orderId: number): Promise<number> {
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId))
  const placed = sql`exists (select 1 from ${orders} where ${orders.id} = ${orderId} and ${orders.status} = 'placed')`
  try {
    await db.batch([
      ...items.map((item) =>
        db
          .update(products)
          .set({ stock: sql`${products.stock} - ${item.quantity}` })
          .where(and(eq(products.id, item.productId), placed)),
```

The order page re-renders every 1.5 seconds while the workflow runs and shows its events with
the registry's step timeline.

## Daily report on cron

The worker's cron trigger (`5 0 * * *`, UTC) sums up the day before. The upsert replaces the
day's row when it runs again, and the latest report also goes to KV:

```ts title="apps/shop/lib/report.ts"
  await db
    .insert(dailyReports)
    .values(report)
    .onConflictDoUpdate({
      target: dailyReports.day,
      set: {
        orders: excluded(dailyReports.orders),
        itemsSold: excluded(dailyReports.itemsSold),
        revenueCents: excluded(dailyReports.revenueCents),
        cancelled: excluded(dailyReports.cancelled),
      },
    })
  await kv.put("report:latest", JSON.stringify(report))
```

## Previews

`environments.preview` with `pull_requests: true` asks for one environment per pull request. Its
`shop` database is a [branch](../developers/previews.md#database-branches) of production's:
`branch: schema` takes the schema, and the release step runs the pull request's migrations on it
and seeds the catalogue. It sleeps after 15 idle minutes.

> [!NOTE]
> opngw does not create previews for applications with buckets yet, and the shop has one
> (`images`). Until it does, pull requests of the shop deploy no preview; the manifest is ready
> for it.

## Staff sign-in

`/admin` is for the people who run the shop. Two layers keep it closed:

1. **The gateway signs people in.** On the [Zero Trust route](../developers/apis/zero-trust.md) for `/admin`, a browser without a
   session goes to the sign-in page of the user directory `staff`. Afterwards the gateway forwards
   every request with a signed [identity header](../developers/identity-header.md):
   `X-Opngw-Identity`, an EdDSA JWS for this component only, valid for 60 seconds.
2. **The shop verifies the header.** A header is only worth something when the application checks
   it, so a request that reaches the container another way gets nothing.

`@opngw/sdk` has no verifier yet, so the shop has its own, on WebCrypto without a dependency. It
takes the key named by `kid` from the gateways' key set (fetched again once for an unknown `kid`),
then checks the signature, issuer, audience and time:

```ts title="apps/shop/lib/identity.ts"
export async function verifyIdentity(
  token: string,
  options: { keys: KeySource; audience: string; now?: number },
): Promise<Identity> {
  const parts = token.trim().split(".")
  if (parts.length !== 3) throw new IdentityError("malformed")
  const [head, body, signature] = parts as [string, string, string]
  const header = json(head)
  if (header.alg !== "EdDSA" || header.typ !== TOKEN_TYPE || typeof header.kid !== "string") {
    throw new IdentityError("malformed")
  }
  const find = (keys: Jwk[]) =>
    keys.find((k) => k.kid === header.kid && k.kty === "OKP" && k.crv === "Ed25519")
  const jwk = find(await options.keys(false)) ?? find(await options.keys(true))
  if (!jwk) throw new IdentityError("unknown_key")
  let valid: boolean
  try {
    valid = await crypto.subtle.verify(
      { name: "Ed25519" },
      await publicKey(jwk),
      base64url(signature),
      new TextEncoder().encode(`${head}.${body}`),
    )
  } catch {
    valid = false
  }
  if (!valid) throw new IdentityError("invalid")
  const claims = json(body)
  if (claims.iss !== ISSUER || claims.aud !== options.audience) throw new IdentityError("invalid")
  const { iat, exp } = claims
  const subject = text(claims.sub)
  const authMethod = text(claims.auth_method)
  if (typeof iat !== "number" || typeof exp !== "number" || !subject || !authMethod) {
    throw new IdentityError("malformed")
  }
  const now = options.now ?? Math.floor(Date.now() / 1000)
  if (now > exp + LEEWAY || iat > now + LEEWAY) throw new IdentityError("expired")
  return {
    subject,
    authMethod,
    tenant: text(claims.tenant),
    issuer: text(claims.issuer),
    scopes: strings(claims.scopes),
    permissions: strings(claims.permissions),
    tokenId: text(claims.jti),
    requestId: text(claims.request_id),
  }
}
```

On a Zero Trust route the gateway puts the person's directory groups into `scopes` and their roles
into `permissions`. Staff are callers the gateway signed in that way; an API key or OAuth token is
a valid caller, but not staff:

```ts title="apps/shop/lib/identity.ts"
/**
 * Staff are the people the gateway signed in on this component's Zero Trust routes (the `staff`
 * directory). API keys and OAuth tokens are callers too, but not staff.
 */
export const isStaff = (identity: Identity) => identity.authMethod === "zero_trust"
```

`proxy.ts` answers before anything renders: 401 without a valid header, 403 for a caller who is
not staff.

```ts title="apps/shop/proxy.ts"
export async function proxy(request: Request): Promise<Response | undefined> {
  return staffDenied(request.headers)
}

export const config = { matcher: ["/admin/:path*"] }
```

Next.js accepts any Server Action on any route, the public storefront included, so the admin's
actions check again:

```ts title="apps/shop/app/actions.ts"
// The admin page's actions. Next.js accepts any action on any route, the storefront's included,
// so they check for staff themselves: a valid X-Opngw-Identity from the Zero Trust route.
export async function saveProduct(_: FormState, data: FormData): Promise<FormState> {
  await requireStaff()
```

`IDENTITY_JWKS_URL` is the key set on a host of the application (every gateway serves the keys of
all gateways at `/.well-known/opngw/jwks.json`), and `IDENTITY_AUDIENCE` is
`${OPNGW_IDENTITY_AUDIENCE}`, the component's pool. Without both the shop rejects every header.

### Create the staff directory

The `/admin` route stays offline until the tenant has a user directory named `staff`. Until then
requests to `/admin` arrive through the public route without an identity, and the shop answers
401.

1. In the console, open **Identity → User directories → New user directory**. Name it `staff`, give
   it a domain such as `id.example.com`, verify the DNS record and request the certificate (see
   [User directories](../administrators/user-directories.md#create-a-directory)).
2. Under **People**, choose **Invite person** for everyone who runs the shop, by mail or with a
   link. Removing a person there ends their access once their gateway session (one hour by
   default) runs out.
3. Open `/admin` on your host. The gateway sends you to the sign-in page and back.

To admit only part of the directory, create a [group](../administrators/user-directories.md#groups)
and name it in the route, for example `zero_trust: { directory: staff, groups: [shop-admins] }`.
Sessions, policies and the sign-in redirect are described in
[Zero Trust routes](../developers/apis/zero-trust.md).

## Run it locally

Needs Node.js 22.18+ and pnpm. Until `@opngw/sdk` and `@opngw/strata` are on npm, checkouts of
opngw-sdk and opngw-strata next to opngw-demo stand in for them.

```sh
pnpm install
pnpm dev:shop        # http://localhost:3100
pnpm --filter @opngw-demo/shop test
```

Without a runner, the shop builds the same bindings itself: SQLite in `.dev/shop.db`, KV, the
queue and the bucket in memory, and the queue consumer and the workflow in the dev server's
process on the real clock, so the order page shows the retry and the sleeps as they happen.
**Build today's report** on `/admin` runs what the cron job runs.

There is no gateway locally, so `pnpm dev` sets `DEV_IDENTITY=admin`: requests without an identity
header count as the staff member `dev:admin`, and the server log says so. The shop ignores the
variable on opngw, and the manifest never sets it. Start `next dev` without it to see `/admin`
answer 401.

## Deploy it

1. Sign in at [app.opngw.com](https://app.opngw.com), or install the CLI and sign in:

   ```sh
   curl -fsSL https://opngw.com/cli/install | sh
   opngw login
   ```

2. Fork [opngw-demo](https://github.com/benouarets-dev/opngw-demo) and replace
   `shop.example.com` in `apps/shop/opngw.yaml` with a host of yours, in the routes and in
   `IDENTITY_JWKS_URL`.
3. Create the application in the console: **Applications → From a connected repository**, path
   `apps/shop`, with **Deploy on every push**. Or from a checkout:

   ```sh
   cd apps/shop
   opngw link
   opngw deploy --prod --wait
   ```

4. Nothing has to be entered: the resources are created per environment and the release step
   migrates and seeds the database. Open a pull request to get a preview.
5. [Create the staff directory](#create-the-staff-directory) and invite the people who run the
   shop.
