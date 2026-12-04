---
title: Documents
description: A document library on opngw with PostgreSQL full-text search, versions in a bucket, a processing pipeline on a queue and a workflow in containers, retention on cron, expiring share links and the library behind Zero Trust.
updated: 2026-12-04
audience: developers
tags: [demo, nextjs, postgres, strata, bucket, kv, queues, workflows, cron, secrets, zero-trust, identity]
---

**Documents** is a document library built the way you would build one on opngw: folders,
uploads by drag and drop, every version kept in a bucket, tags and full-text search in
PostgreSQL, a processing pipeline per upload (checksum, preview, text extraction, indexing),
retention of the trash on a cron job, and share links that expire.

The code is in [`apps/documents`](https://github.com/benouarets-dev/opngw-demo/tree/main/apps/documents)
of opngw-demo (MIT). Every excerpt on this page is copied from there.

## What it does

| Page | What happens on opngw |
| --- | --- |
| `/`, `/f/<folder>` | Folders and documents from PostgreSQL; `?q=` searches names, extracted text and tags |
| Upload | Each file goes to the `files` bucket under its version's key; the version waits on the `uploads` queue |
| `/d/<id>` | The processing steps, the preview, versions, tags, share links, a new version's upload |
| **Share** | A signed link with an expiry, revoked by deleting its KV key |
| `/trash` | A cron job deletes documents for good after `RETENTION_DAYS` |
| `/s/<token>` | A share link's download: the only path without sign-in |

The library is private: everything but share links sits behind the sign-in of the user directory
`staff` (see [Staff sign-in](#staff-sign-in)).

```mermaid title="Components and bindings of the document library" alt="People reach the web component, a Next.js container that uses the library PostgreSQL database, the files bucket and the shares KV namespace, and sends each new version to the uploads queue. The pipeline container consumes the queue and starts the processing workflow, also a container, which reads the file from the bucket and writes its results to PostgreSQL. A daily cron trigger calls the pipeline for retention."
flowchart LR
  people[Staff, Zero Trust] --> web[web: Next.js container]
  guest[Share link] -->|/s/token| web
  web --> db[(library: PostgreSQL)]
  web --> files[(files: bucket)]
  web --> shares[(shares: KV)]
  web -->|send| uploads[[uploads: queue]]
  uploads -->|batches| pipeline[pipeline: worker container]
  pipeline -->|create doc-ID-vN| flow[processing-workflow: container]
  flow --> files
  flow --> db
  cron((cron 03:30 UTC)) --> pipeline
```

| Feature | Where in the library |
| --- | --- |
| PostgreSQL with Strata | Folders, documents, versions, steps, share links; GIN indexes for search |
| Release step | Migrations with the owner role |
| Bucket | Every version and the previews |
| KV with expiration | Share link ids |
| Queue with dead letters | `uploads`, `uploads-dlq` |
| Worker container | `pipeline`: queue consumer and retention cron |
| Workflow in a container | `processing-workflow`: four durable steps per version |
| Generated secret | `share-key` signs share links |
| Zero Trust route | The library for the user directory `staff`; `/s` stays public |
| Identity header | Verified on every page, download and Server Action |
| Variables | `RETENTION_DAYS` |

The UI comes from the [@opngw/ui](https://ui.opngw.com) registry: file browser, upload
dropzone, document detail, share dialog and step timeline.

## The manifest

```yaml title="apps/documents/opngw.yaml"
components:
  # Library, document pages, uploads, share links: Next.js in a container (preset nextjs). Folders,
  # metadata, tags and full-text search in PostgreSQL through Strata; every version in the bucket.
  web:
    kind: application
    preset: nextjs
    depends_on: [library]
    release:
      command: node scripts/release.ts # Strata migrations with the owner role
    health: { path: /healthz } # the only path without sign-in, besides share links
    resources: { memory: 1Gi }
    env:
      RETENTION_DAYS: "${RETENTION_DAYS}"
      # The staff's identity: lib/identity.ts verifies X-Opngw-Identity against the gateways' keys
      # (any host of the application serves them) for this component's audience. DEV_IDENTITY,
      # the stand-in of `pnpm dev`, is never set here and is ignored on opngw.
      IDENTITY_JWKS_URL: https://docs.example.com/.well-known/opngw/jwks.json
      IDENTITY_AUDIENCE: "${OPNGW_IDENTITY_AUDIENCE}"
    secrets:
      SHARE_KEY: share-key
    routes:
      # The library is private: people of the user directory `staff` only. The route stays offline
      # until the directory exists (see README: "Staff sign-in").
      - host: docs.example.com # replace with a host of yours, here and in IDENTITY_JWKS_URL
        access: { zero_trust: { directory: staff } }
        max_body: 260Mi # up to 10 files of 25 MB
        rate_limits:
          - { key: ip, requests: 300, window_seconds: 60 }
      # Share links (/s/<token>): the signed, expiring token is the key, no sign-in.
      - host: docs.example.com
        prefix: /s
        access: { public: true }
        rate_limits:
          - { key: ip, requests: 60, window_seconds: 60 }

  # Invocations only: consumes the `uploads` queue (one processing workflow per version) and
  # empties the trash once a day. A container, because PostgreSQL bindings are containers-only.
  pipeline:
    kind: worker
    build: { context: ., dockerfile: pipeline/Dockerfile }
    port: 8080
    depends_on: [library]
    resources: { memory: 512Mi }
    env:
      RETENTION_DAYS: "${RETENTION_DAYS}"
    health: { path: /healthz }
    triggers:
      cron: ["30 3 * * *"]
      queues:
        - queue: uploads
          batch_size: 5
          max_wait: 2s
          retries: 5
          retry_delay: 15s
          dead_letter: uploads-dlq

  # The processing workflow: checksum, preview, text extraction and indexing as durable steps.
  # Same image as the pipeline; the engine calls it only while an instance has work.
  processing-workflow:
    kind: workflow
    build: { context: ., dockerfile: pipeline/Dockerfile }
    port: 8080
    depends_on: [library]
    resources: { memory: 1Gi }
    workflow:
      retries: 3
      timeout: 2m

environments:
  production: {}

secrets:
  share-key:
    generate: hex
    length: 32
    description: Signs share links; generated once per environment.

variables:
  RETENTION_DAYS:
    description: Days a document stays in the trash before the cron job deletes it for good.
    default: "30"

resources:
  library: { kind: postgres, version: "18" } # folders, documents, versions, steps, share links
  files: { kind: bucket } # every version, and the previews
  shares: { kind: kv } # share tokens, expiring with their links
  uploads: { kind: queue } # versions waiting for processing
  uploads-dlq: { kind: queue }
  processing: { kind: workflow, workflow: processing-workflow }
```

- **PostgreSQL bindings are containers-only**, so the pipeline and the workflow are containers:
  one Node.js image (`pipeline/Dockerfile`) for both.
- **`depends_on: [library]`** starts the components after the database is ready.

## Search in PostgreSQL

The schema is Strata; the search indexes are a hand-written migration next to the generated one,
because Strata has no `tsvector` type. The query uses the same expressions, so the indexes apply:

```ts title="apps/documents/lib/library.ts"
export async function search(db: Database, q: string) {
  const query = sql`websearch_to_tsquery('simple', ${q})`
  const tags = q
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
  return db
    .select()
    .from(documents)
    .where(
      and(
        isNull(documents.trashedAt),
        sql`(${SEARCH_VECTOR} @@ ${query} or ${documents.tags} && ${tags}::text[])`,
      ),
    )
    .orderBy(sql`ts_rank(${SEARCH_VECTOR}, ${query}) desc`)
    .limit(50)
}
```

## Uploads and versions

Each version is its own object (`docs/<id>/v<n>/<name>`); the row and the queue message follow:

```ts title="apps/documents/lib/library.ts"
export async function uploadDocuments(
  ctx: Context,
  folderId: number | null,
  files: Upload[],
  by: string,
) {
  const ids: number[] = []
  for (const file of check(files)) {
    const type = file.type || "application/octet-stream"
    const [doc] = await ctx.db
      .insert(documents)
      .values({ folderId, name: file.name.slice(0, 200), contentType: type, size: file.size })
      .returning({ id: documents.id })
    const key = await store(ctx, doc!.id, 1, file)
    await ctx.db.insert(versions).values({
      documentId: doc!.id,
      version: 1,
      key,
      size: file.size,
      contentType: type,
      uploadedBy: by,
    })
    await ctx.env.uploads.send({ documentId: doc!.id, version: 1 })
    ids.push(doc!.id)
  }
  return ids
}
```

> [!NOTE]
> The bucket itself supports versioning ([ADR-0107](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0107-bucket-versioning-and-lifecycle.md)),
> and the SDK's binding reads it (`listVersions`, `get(key, { versionId })`). The library still
> keeps one key per version: it never writes a key twice, each version has a row with its
> uploader and processing steps anyway, and retention deletes one object per version instead of
> every version of a key.

## The processing pipeline

The `pipeline` container answers opngw's invocations through the SDK's middleware: queue
batches, cron fires and workflow calls, each checked against the invocation token.

```ts title="apps/documents/pipeline/server.ts"
const invocations = opngwMiddleware<ProcessingEnv>({
  env: workflowEnv,
  workflows: ProcessDocument,
  queue: (batch) => consumeUploads(batch as MessageBatch<UploadMessage>, bindings),
  scheduled: async () => {
    const removed = await purgeTrash(bindings, await database(bindings), retentionDays())
    console.log(
      `retention: ${removed} documents deleted after ${retentionDays()} days in the trash`,
    )
  },
})
```

The consumer starts one workflow instance per version, with the version in its id, so a second
delivery of the same message only acknowledges it:

```ts title="apps/documents/lib/processing.ts"
export async function consumeUploads(
  batch: MessageBatch<UploadMessage>,
  env: Pick<DocsEnv, "processing">,
) {
  for (const message of batch.messages) {
    try {
      await env.processing.create({ id: instanceId(message.body), params: message.body })
      message.ack()
    } catch (error) {
      if (error instanceof InstanceExistsError) message.ack()
      else message.retry({ delaySeconds: 15 })
    }
  }
}
```

Each step is retried on its own. A step that fails for good marks the document as failed and
records which step it was:

```ts title="apps/documents/lib/processing.ts"
export class ProcessDocument extends WorkflowEntrypoint<ProcessingEnv, ProcessParams> {
  async run(event: WorkflowEvent<ProcessParams>, step: WorkflowStep) {
    const p = event.payload
    const db = await this.env.db()
    const retries: WorkflowStepConfig = {
      retries: { limit: 3, delay: "5 seconds", backoff: "exponential" },
    }
    try {
      const sum = await step.do("checksum", retries, () => checksum(this.env, db, p))
      await step.do("preview", retries, () => preview(this.env, db, p))
      const words = await step.do("extract-text", retries, () => extractText(this.env, db, p))
      await step.do("index", retries, () => index(db, p))
      return { ...p, checksum: sum, words }
    } catch (error) {
      if (!(error instanceof WorkflowStepError)) throw error
      await step.do("fail", async () => {
        await db.update(documents).set({ status: "failed" }).where(eq(documents.id, p.documentId))
        await mark(db, p, error.step, "failed", error.message.slice(0, 200), error.attempts)
      })
      return { ...p, failed: error.step }
    }
  }
}
```

Images get a thumbnail with Jimp and PDFs their text with unpdf, both pure JavaScript. A picture
of a PDF's first page would need a canvas; the page shows its first lines instead.

## Share links that expire

A link carries an id, its expiry and an HMAC over both, signed with the environment's generated
`share-key` secret. The id is also a KV key that expires with the link, so revoking deletes it:

```ts title="apps/documents/lib/share.ts"
export async function createShare(
  kv: KvNamespace,
  db: Database,
  key: string,
  documentId: number,
  seconds: number,
  now = Date.now(),
): Promise<string> {
  if (!EXPIRIES.some((e) => Number(e.value) === seconds)) throw new Error("unknown expiry")
  const id = base64url(crypto.getRandomValues(new Uint8Array(12)))
  const expires = Math.floor(now / 1000) + seconds
  await kv.put(`share:${id}`, JSON.stringify({ documentId }), { expirationTtl: seconds })
  await db.insert(shares).values({ id, documentId, expiresAt: new Date(expires * 1000) })
  return signToken(key, id, expires)
}
```

```ts title="apps/documents/lib/share.ts"
export async function resolveShare(kv: KvNamespace, key: string, token: string, now = Date.now()) {
  const id = await verifyToken(key, token, now)
  if (!id) return null
  return kv.get<{ documentId: number }>(`share:${id}`, "json")
}
```

## Retention on cron

At 03:30 UTC the pipeline deletes documents that have been in the trash longer than
`RETENTION_DAYS`: every version and preview from the bucket first, then the rows.

```ts title="apps/documents/lib/library.ts"
export async function purgeTrash(
  env: Pick<DocsEnv, "files">,
  db: Database,
  days: number,
  now = Date.now(),
): Promise<number> {
  const cutoff = new Date(now - days * 86_400_000)
  const old = await db
    .select({ id: documents.id })
    .from(documents)
    .where(and(isNotNull(documents.trashedAt), lt(documents.trashedAt, cutoff)))
  for (const { id } of old) {
    let cursor: string | undefined
    do {
      const page = await env.files.list({ prefix: `docs/${id}/`, cursor, limit: 1000 })
      if (page.objects.length) await env.files.delete(page.objects.map((o) => o.key))
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)
    await db.delete(documents).where(eq(documents.id, id))
  }
  return old.length
}
```

## Staff sign-in

A document library is private data. `/` is a [Zero Trust route](../developers/apis/zero-trust.md)
for the user directory `staff`, `/s` a public route next to it (the longer prefix wins), so share
links work without sign-in and everything else needs it. The gateway signs people in and forwards
each request with the signed [identity header](../developers/identity-header.md).

The library verifies the header with the same code as the shop (see
[Shop: Staff sign-in](shop.md#staff-sign-in)): signature against the gateways' key set, issuer,
audience and expiry. `proxy.ts` answers 401 without a valid header and 403 for callers who are not
staff, on every path but share links, the health check and Next.js' static files:

```ts title="apps/documents/proxy.ts"
import { staffDenied } from "@/lib/identity"

export async function proxy(request: Request): Promise<Response | undefined> {
  return staffDenied(request.headers)
}

export const config = {
  matcher: ["/((?!s/|healthz|_next/static|_next/image|favicon\\.ico).*)"],
}
```

The health check moves to `/healthz`, the only other path without an identity. Every Server
Action checks again, because Next.js accepts any action on any route:

```ts title="apps/documents/app/actions.ts"
export async function upload(
  folderId: number | null,
  _: FormState,
  data: FormData,
): Promise<FormState> {
  await requireStaff()
```

### Create the staff directory

Until the tenant has a user directory named `staff`, the Zero Trust route stays offline: the
library reaches no route, while share links keep working.

1. In the console, open **Identity → User directories → New user directory**. Name it `staff`, give
   it a domain such as `id.example.com`, verify the DNS record and request the certificate (see
   [User directories](../administrators/user-directories.md#create-a-directory)).
2. Under **People**, choose **Invite person** for everyone who uses the library, by mail or with a
   link. Removing a person there ends their access once their gateway session (one hour by
   default) runs out.
3. Open the library on your host. The gateway sends you to the sign-in page and back.

To admit only part of the directory, create a [group](../administrators/user-directories.md#groups)
and name it in the route, for example `zero_trust: { directory: staff, groups: [records] }`.

## Run it locally

```sh
pnpm install
pnpm dev:documents   # http://localhost:3300
pnpm --filter @opngw-demo/documents test
```

Local mode uses PostgreSQL in WebAssembly (PGlite, in `.dev/library`) unless `DATABASE_URL`
points at a server. The bucket, KV and the queues are the SDK's local runtime
([`@opngw/sdk/dev`](../developers/sdk.md#local-runtime-for-development-and-tests)) in memory, which
also runs the queue consumer, the workflow and the retention cron in the dev server's process.
**Run retention now** on `/trash` runs what the cron job runs.

There is no gateway locally, so `pnpm dev` sets `DEV_IDENTITY=staff`: requests without an identity
header count as the staff member `dev:staff`, and the server log says so. The library ignores the
variable on opngw, and the manifest never sets it. Start `next dev` without it to see the library
answer 401.

## Deploy it

1. Sign in at [app.opngw.com](https://app.opngw.com), or install the CLI and run `opngw login`.
2. Fork [opngw-demo](https://github.com/benouarets-dev/opngw-demo) and replace
   `docs.example.com` in `apps/documents/opngw.yaml` with a host of yours, in the routes and in
   `IDENTITY_JWKS_URL`.
3. Create the application: **Applications → From a connected repository**, path
   `apps/documents`. Or from a checkout:

   ```sh
   cd apps/documents
   opngw link
   opngw deploy --prod --wait
   ```

4. opngw creates the PostgreSQL instance, the bucket, KV and the queues; `share-key` is
   generated, and `RETENTION_DAYS` defaults to 30.
5. [Create the staff directory](#create-the-staff-directory) and invite the people who use the
   library.
