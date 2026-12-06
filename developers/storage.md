---
title: Object storage
description: S3-compatible buckets and access keys for your applications and tools.
updated: 2026-12-06
audience: developers
tags: [storage, s3, buckets, access-keys, public-buckets, custom-domains, signed-urls, cors]
---

opngw stores files in buckets that any S3 client can use
([ADR-0060](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0060-object-storage-engine.md),
[ADR-0061](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0061-storage-nodes-buckets-and-access-keys.md)).
A storage node keeps the data; the control plane owns buckets and access keys and hands them to
the node.

Hosted applications declare buckets in `opngw.yaml` and receive bucket, endpoint and key; see
[Bindings](bindings.md#buckets). This page covers buckets and keys created by hand and using them
from S3 clients. Running storage nodes is described in [Data nodes](../self-hosting/data-nodes.md).

> [!NOTE]
> Not yet available: virtual-hosted addressing (`<bucket>.s3.<domain>`).

## Where the S3 API is reachable

- **Inside an application environment** through the binding: `http://<resource>` (for example
  `http://files`).
- **From outside** only where the S3 API is published for tools outside opngw.

> [!NOTE]
> **Self-hosting:** the single-host installation publishes the S3 API on `https://s3.<domain>`
> with `install.sh --public-storage`; see [Data nodes](../self-hosting/data-nodes.md).

## Buckets and access keys

Create them in the tenant console under **Hosting → Storage** or through the API (paths below
`/api/v1`, `config:write` for changes):

```sh
curl -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/storage/buckets" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "media"}'

curl -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/storage/keys" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "uploads", "write": true, "buckets": ["media"]}'
```

- Bucket names are unique in the installation: 3–63 lowercase letters, digits and single
  hyphens, beginning and ending with a letter or digit.
- The key response contains `id` and `secret`; the secret is not shown again.
- Without `buckets` the key reaches every bucket of the tenant, including later ones. Without
  `write` it can only read and list.
- `DELETE …/storage/buckets/{name}` removes a bucket **with all its objects**;
  `DELETE …/storage/keys/{id}` revokes a key. Changes reach the storage nodes within seconds.

## Use it

Any S3 client with path-style addressing and any region (`auto` is fine):

```sh tab="AWS CLI"
export AWS_ACCESS_KEY_ID=OGW… AWS_SECRET_ACCESS_KEY=… AWS_REGION=auto
aws --endpoint-url https://s3.example.com s3 cp photo.jpg s3://media/photos/photo.jpg
aws --endpoint-url https://s3.example.com s3 ls s3://media/photos/
```

```python tab="Python (boto3)"
import boto3, botocore

s3 = boto3.client("s3", endpoint_url="https://s3.example.com", region_name="auto",
                  config=botocore.config.Config(s3={"addressing_style": "path"}))
```

```ts tab="@opngw/sdk"
import { env } from "@opngw/sdk"

await env.files.put(`receipts/${id}.pdf`, body)   // inside an application environment
```

```cs tab="Opngw.Sdk (C#)"
await env.Bucket("files").PutAsync($"receipts/{id}.pdf", body);   // inside an application environment
```

```java tab="com.opngw:sdk (Java)"
env.bucket("files").put("receipts/" + id + ".pdf", body);   // inside an application environment
```

Supported: objects (single and multipart uploads up to 5 GiB per part, ranges, conditional
requests, copies), listings, batch deletes and presigned URLs. The platform route allows bodies up
to 5.5 GiB and five minutes to the response; SDKs switch to multipart uploads for large files on
their own. Details and limits are in ADR-0060.

Through a binding (every [SDK](sdk.md)), reads and uploads take the same conditions as R2's
`onlyIf`: entity tags (`etagMatches`, `etagDoesNotMatch`) and upload dates (`uploadedBefore`,
`uploadedAfter`). A conditional upload stores nothing when its condition doesn't hold, also when
the object changes while it runs ([ADR-0083](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0083-bindings-and-internal-data-services.md)).

## Buckets in previews

A [pull request preview](previews.md#buckets) gets its own bucket and key per `kind: bucket`
resource: empty by default, or with `branch: copy` a server-side copy of the base's objects (up to
1 GiB and 10,000 objects). Both go with the preview.

## Browse a bucket

The console shows a bucket's objects by folder (**Storage → bucket**): upload files (larger than
8 MB in parts), download them, look at an object's metadata, delete it, and see how many objects
and bytes the bucket holds. The control plane does the S3 calls with a key of the tenant that is
never shown
([ADR-0105](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0105-bucket-browser.md));
it needs `[hosting] backup_endpoint`, which `install.sh` sets.

<!-- TODO(screenshot): storage-buckets, the bucket browser. Pending a storage and databases block on ui.opngw.com; then capture it with `pnpm screenshots storage-buckets` in opngw-developers. -->

The same through the API (paths below `/api/v1/tenants/$TENANT/storage/buckets/media`):

```sh
curl "$OPNGW/api/v1/tenants/$TENANT/storage/buckets/media/objects?prefix=photos/" \
  -H "authorization: Bearer $TOKEN"
curl -X PUT "$OPNGW/api/v1/tenants/$TENANT/storage/buckets/media/object?key=notes.txt" \
  -H "authorization: Bearer $TOKEN" --data-binary @notes.txt
curl "$OPNGW/api/v1/tenants/$TENANT/storage/buckets/media/object/content?key=notes.txt" \
  -H "authorization: Bearer $TOKEN" -o notes.txt
```

- `objects` lists one folder (`next_token` → `token` for the next page), `usage` counts objects
  and bytes, `GET object?key=` returns the metadata, `DELETE object?key=` removes it.
- `PUT object` takes up to 32 MiB; larger files use `POST uploads`, `PUT uploads/{id}/parts/{n}`
  and `POST uploads/{id}/complete`.
- `opngw storage ls|cp|rm` does the same from the command line ([CLI](cli.md)).
- `POST object/link` with `{"key": …, "expires_seconds": 300}` returns a presigned link (at most
  one hour) when the installation has a public S3 endpoint (`[hosting] storage_endpoint`).

## Versioning and lifecycle rules

A bucket can keep every version of its objects and remove old ones by rules
([ADR-0107](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0107-bucket-versioning-and-lifecycle.md)).
Set both in the console (**Storage → bucket → Settings**), through the API, or with any S3 client
(`PutBucketVersioning`, `PutBucketLifecycleConfiguration`):

```sh
curl -X PUT "$OPNGW/api/v1/tenants/$TENANT/storage/buckets/media/versioning" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"status": "Enabled"}'
curl -X PUT "$OPNGW/api/v1/tenants/$TENANT/storage/buckets/media/lifecycle" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"rules": [{"prefix": "tmp/", "expiration_days": 7, "noncurrent_days": 30}]}'
aws --endpoint-url https://s3.example.com s3api list-object-versions --bucket media
```

- With versioning, overwriting or deleting keeps the previous version; `versionId` reads or
  removes a specific one. Versioning can be suspended, not switched off again.
- A rule applies to keys with its prefix: `expiration_days` deletes objects (behind a delete
  marker with versioning), `noncurrent_days` removes old versions, `abort_upload_days` aborts
  unfinished multipart uploads. Storage nodes apply the rules once an hour.
- Every version counts toward the quota.
- From code, the SDKs read, list and remove versions through the bucket binding
  ([SDK](sdk.md#object-versions)).
- Needs storage nodes with opngw-storage 0.1.1 or later; older nodes answer `422`.

## Public buckets and custom domains

Like Cloudflare R2, a bucket can be read by anyone without credentials through the gateways
([ADR-0127](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0127-public-buckets-and-custom-domains.md)):
a **managed URL** for development and small sites, and **custom domains** for production. Both
serve only `GET` and `HEAD` of objects: `/` (the listing) answers `404`, other methods `405`, the
query string is ignored (no `?list-type`, `?versions`, `?uploads`), and the S3 API itself stays
SigV4-only. A bucket without either is private. `Range`, `If-None-Match` and the other conditional
headers work as on S3, and objects keep their `Content-Type`, `Cache-Control` and `ETag`.

### Managed URL

Off by default. Turn it on and the bucket is served at `https://<bucket id>.<domain>`, rate limited
per client address (1200 requests per minute unless the installation says otherwise) and never
cached:

```sh
curl -X PUT "$OPNGW/api/v1/tenants/$TENANT/storage/buckets/media/domains/managed" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"enabled": true}'
# {"bucket_id": "…", "enabled": true, "domain": "0192….pub.example.com",
#  "url": "https://0192….pub.example.com"}
curl https://0192….pub.example.com/images/logo.png
```

`503` means the installation offers no managed URLs (see below).

### Custom domains

Serve a bucket on a host you control, for example `assets.example.com`:

```sh
curl -X POST "$OPNGW/api/v1/tenants/$TENANT/storage/buckets/media/domains/custom" \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"domain": "assets.example.com", "min_tls": "1.2",
       "cache": {"enabled": true, "default_ttl_seconds": 3600, "max_ttl_seconds": 86400}}'
```

1. **Prove the host.** A host under a domain your organization verified (**Organization →
   Domains**) is active at once. Otherwise the answer has `status: "pending"` and a
   `verification` record: create the TXT record `_opngw-verification.assets.example.com` with
   the given `opngw-verification=…` value, then call
   `POST …/domains/custom/assets.example.com/verify`.
2. **Point the host at the installation** (a `CNAME` to the console's host or `A`/`AAAA` records
   of the gateways). The gateways obtain its certificate once the domain is active.
3. `PUT …/domains/custom/{domain}` changes `enabled`, `min_tls` and `cache`;
   `DELETE …/domains/custom/{domain}` removes it.

- `min_tls`: `1.2` (default) or `1.3`; clients that do not offer TLS 1.3 get
  `403 tls_version_too_low` with `1.3`.
- `cache`: objects up to 10 MiB are cached at the gateways and edges; an object's own
  `Cache-Control` is honored up to `max_ttl_seconds`, without it `default_ttl_seconds` applies.
- At most 50 domains per bucket; a host serves one bucket. Wildcards, hosts under the managed
  domain and [reserved domains](../administrators/reserved-domains.md) are refused. A host that
  another route already serves (an application, your own routes) keeps that route.

> [!NOTE]
> **Self-hosting:** custom domains need `[hosting.public_buckets]` in `control.toml`, managed URLs
> also its `domain` and a wildcard DNS record; see
> [Configuration](../self-hosting/configuration.md#hosted-applications).

## Bucket policies and signed URLs

Each bucket has a policy
([ADR-0127 addendum](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0127-public-buckets-and-custom-domains.md#addendum-bucket-policies-and-signed-urls-2026-12-06)):
which keys its public hosts serve, which signed URLs opngw issues, and a CORS rule for browsers.
A bucket that never had one behaves as `{}`: public hosts serve every key, signed URLs for every
method up to 7 days, no CORS.

In the console, open the bucket's **Policy** tab (**Storage → bucket → Policy**): public prefixes
and signed-URL prefixes one per line, the signed-URL methods and longest lifetime, and the CORS
rule (no allowed origins: no CORS).

```sh
opngw storage policy media                     # show it
opngw storage policy media --set policy.json   # replace it (- reads standard input)
```

```json
{
  "public_prefixes": ["assets/"],
  "signed_urls": { "methods": ["GET", "PUT"], "prefixes": ["uploads/"],
                   "max_expires_seconds": 3600 },
  "cors": { "allowed_origins": ["https://app.example.com"],
            "allowed_methods": ["GET", "PUT"], "allowed_headers": ["content-type"],
            "expose_headers": ["etag"], "max_age_seconds": 3600 }
}
```

- `public_prefixes`: the managed URL and custom domains serve only keys under these prefixes;
  every other key answers `404`, as if it did not exist. Empty: every key.
- `signed_urls`: `enabled` (default `true`), `methods` out of `GET`, `HEAD`, `PUT`, `DELETE`,
  key `prefixes` (empty: every key) and `max_expires_seconds` (1 to 604800, the default).
  `enabled: false` also stops every URL issued before.
- `cors`: one rule as in R2. On the public hosts only `GET` and `HEAD` apply; on the S3 endpoint
  the whole rule applies to the bucket, so a page can upload to a signed URL. Credentials are
  never allowed.

The API is `GET`/`PUT …/storage/buckets/{name}/policy`.

### Signed URLs

A signed URL is a presigned S3 request at the installation's S3 endpoint: whoever holds it may
send that one method to that one object until it expires, without credentials.

In the console, the bucket's **Policy** tab issues one under **Signed URL** (method, object key and
a lifetime up to the policy's longest) and shows it once with a copy button; **Revoke all signed
URLs** replaces the signing key after a confirmation, so every URL issued before stops working.

```sh
opngw storage sign s3://media/reports/2026.pdf --expires 600       # a download link
opngw storage sign s3://media/uploads/avatar.png -X PUT --expires 300
curl -X PUT --upload-file avatar.png "$URL"                        # no credentials
```

The API is `POST …/storage/buckets/{name}/signed-urls` with `{"method", "key",
"expires_seconds"}`; it answers `201 {"url", "method", "key", "expires_at"}`, `403 policy` when the
bucket's policy refuses it, and `409 no_public_endpoint` when the installation has no public S3
endpoint. Reading URLs need read access to the project, `PUT` and `DELETE` need write access. Every
signed URL is in the audit log (method, key, lifetime), the URL itself is not kept.

To **revoke** every URL of a bucket at once, replace its signing key:

```sh
opngw storage revoke-signed media      # POST …/storage/buckets/{name}/signed-urls/revoke
```

Single URLs cannot be revoked (as on S3); keep their lifetime short. For per-user paths, let
your application check its own session and ask for a URL under the user's prefix (for example
`users/<id>/`), or sign it with the bucket binding's access key and any S3 SDK, as with R2.

## Quotas

An operator can limit what each tenant keeps in its buckets (objects and the parts of unfinished
multipart uploads together). A write that would pass the limit is refused with
`403 QuotaExceeded`; replacing an object counts only the difference, and deleting objects makes
room again. Multipart uploads that nobody completes are removed after a week.

## Durability and consistency

Where the installation runs several storage nodes, each bucket is kept on several of them (three by
default) in your tenant's region. A write is acknowledged once a majority of these replicas has it,
so losing one node loses no acknowledged write. After a successful write, every read of the bucket
sees it (or something newer), like on S3 and R2: reading an object you just wrote returns it, and
listings include it.

If a node fails, writes and listings of the buckets it led pause until another replica takes over
(about half a minute); single-object reads keep working. A write that fails with
`503 ServiceUnavailable` may still take effect later; retry it, as S3 SDKs do on their own. An
unfinished multipart upload can be lost in such a takeover (`NoSuchUpload`); start it again.

### Replication of a bucket

The bucket's **Replication** tab (**Storage → bucket → Replication**) shows where the bucket is
kept, also available as `GET /api/v1/tenants/{tenant}/storage/buckets/{name}/replication`:

- **Status:** `replicated` (as many replicas as the replication factor asks for, all holding the
  data and in sync), `degraded` (the bucket is served, but it has fewer replicas, or one is still
  copying or behind; repair catches up on its own), `unavailable` (the primary does not serve right
  now; another replica takes over after the failover delay) or `unplaced`.
- **Unplaced** means that no storage node with replication runs yet: a single node serves the
  bucket without copies. The bucket gets its replicas once replicating storage nodes join.
- **Replication factor:** how many replicas the installation asks for (three by default).
- **Epoch:** a counter that increases whenever the bucket's primary changes.
- **Replicas**, the primary first: the storage node, its role (primary or follower), whether it
  holds the data (**Ready**) or is a replacement still copying it (**Filling**), whether it is in
  sync, and when it last reported.

A bucket the API answers `404` for shows "This bucket is not replicated."
