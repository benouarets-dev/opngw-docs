---
title: Limits
description: Size, count and time limits of applications, routes, data services and the registry.
updated: 2026-12-05
audience: [developers, operators]
tags: [reference, limits, quotas]
---

These limits are built into opngw. Some can be changed by the operator; the page says so.

## Application manifest

| What | Limit |
| --- | --- |
| Manifest size | 256 KiB |
| Components per application | 32 |
| Resources per application | 16 |
| Replicas per component | 1–100 (isolates: 1) |
| Container resources without `resources` | 1 GiB memory, one CPU core |
| CPU per container | 10m–64 cores |
| Isolate memory | 128Mi–512Mi, default 128Mi; less is raised to 128Mi with the warning `isolate_memory_raised` (rejected from v0.3) |
| Release step | default 10 minutes, at most 1 hour |
| Previews with branched resources (databases, buckets, sign-in) | 10 per application |
| Database branch ready | SQLite 10 minutes, PostgreSQL 60 minutes |
| PostgreSQL `branch: copy` | base database at most 5 GiB |
| Bucket `branch: copy` in a preview | at most 1 GiB and 10,000 objects; ready within 10 minutes |
| Workflow retries | at most 10 |
| Retries of one workflow step | at most 100; at least 1 s between attempts |
| Calls of one workflow instance | at most 10,000 |
| Workflow run time | at most 24 hours |
| OpenAPI document of a component | 2 MiB |
| Generated secret length | 16–128, default 32 |
| Resource name | 32 characters |
| Scale to zero `idle` | 1 minute – 24 hours, default 15 minutes |

## Vector indexes

As Cloudflare Vectorize's ([vector search](../developers/vectorize.md)):

| What | Limit |
| --- | --- |
| Dimensions | 1–1536 (32-bit floats) |
| Vector id | 1–64 bytes |
| Namespace | 64 bytes |
| Metadata per vector | 10 KiB |
| Vectors per insert or upsert | 1000 |
| Ids per getByIds or deleteByIds | 1000 |
| `topK` | 1–100, at most 50 with values or all metadata |
| Metadata indexes per index | 10 |
| Filter | under 2048 bytes |
| Statement time in the store | 30 seconds |

## Browser Run

Per tenant, set by the installation's operators (`PUT /api/v1/tenants/{tenant}/browser/limits`);
enforced per runner ([Browser Run](../developers/browser.md)):

| What | Default | Range |
| --- | --- | --- |
| Concurrent sessions | 10 | 1–200 |
| New sessions per minute | 60 | 1–180 |
| Longest `keep_alive` | 10 minutes | 10 seconds – 20 minutes |
| Quick actions per minute | 600 | 1–1800 |
| Quick action request body | 32 MiB | |
| `actionTimeout`, `waitForTimeout`, `waitForSelector.timeout` | | up to 120 seconds |
| `gotoOptions.timeout` | 30 seconds | up to 60 seconds |
| Browser container | 1 CPU, 1 GiB memory, 2 GiB `/tmp` | |

## Images

As Cloudflare Images' ([images](../developers/images.md)):

| What | Limit |
| --- | --- |
| Input size | 100 MB (9402) |
| Input pixels | 100 megapixels (9413) |
| Output side | 12,000 pixels |
| URL options | 1,000 characters |
| Overlays per binding call | 16 |
| Transformation time | 30 seconds (9529) |
| Redirects of a source | 5 (9421) |
| Transformations queued per gateway | 64 beyond one per core (9422, `503`) |

## Stream

As Cloudflare Stream's ([Stream](../developers/stream.md)):

| What | Limit |
| --- | --- |
| Basic and direct creator upload | 200 MB |
| tus upload | 30 GB; chunks 5 MiB–200 MiB, multiples of 256 KiB but the last |
| Direct creator upload URL | 30 minutes by default, at most 6 hours |
| `maxDurationSeconds` | 1–36,000 |
| Token lifetime | at most 24 hours (default 1 hour), at most 5 access rules |
| Signing keys per tenant | 1,000 |
| Watermark image | 2 MiB |
| Media binding input | 100 MB, sides 10–2000 px, `time` up to 10 minutes, `duration` 1–60 s |
| Transcoders running at once | `[hosting.stream] concurrent_jobs` per installation (default 2) |

## Deployments

| What | Limit |
| --- | --- |
| Runners per application environment | 1 |
| Time for a new version to become ready | 15 minutes |
| Overlap of old containers after a new one is ready | 30 seconds |
| Cold start before `503` | 30 seconds |
| Container log lines per request (`opngw logs --tail`) | 1000 |

## Routes

| What | Limit |
| --- | --- |
| Route timeout | 1–300 seconds, retries included |
| Retries | 1–5, requests without a body only |
| Request body (`max_body`) | 1 KiB – 1 GiB, never above the gateway's own limit |
| Rate limits per route | 5, window at most 86 400 seconds |
| Quotas per route | 3, per day or month |
| Identity header lifetime | 60 seconds |

## Data services

| What | Limit |
| --- | --- |
| SQLite request | 30 seconds |
| SQLite response | 100 000 rows, 32 MiB |
| SQLite database size | per database (`max_bytes`); 1 GiB for databases of the manifest at the start |
| Object size per part | 5 GiB (multipart for larger objects) |
| Body through the S3 platform route | 5.5 GiB, five minutes to the response |
| Unfinished multipart uploads | removed after a week |
| Bucket names | 3–63 characters, unique in the installation |
| Storage per tenant | operator setting (`[hosting] storage_quota_bytes`); none by default |
| Pooled PostgreSQL connections | 10 per environment, binding and role on each host; clients wait up to 10 seconds |
| Backups and point-in-time restore | seven days |

## Email sending

| What | Limit |
| --- | --- |
| Message size | 25 MiB after encoding (an installation may set less) |
| Recipients per message | 50, `to`, `cc` and `bcc` together (an installation may set less) |
| Attachments per message | 32 |
| Subject | 1–998 characters |
| Custom headers | values up to 2,048 bytes, 16 KB together, at most 20 that are not `X-…` |
| Send rate | 60 messages per minute and tenant (operator setting) |
| Waiting messages | 1,000 per tenant (operator setting) |
| Idempotency keys | 1–255 characters, kept 24 hours |
| Suppressions | 100 per page by default, 1,000 at most; bulk import 1,000 items, 10 imports per minute; notes up to 1,000 characters |
| Sending domains | 100 per tenant |
| `allowed_from` of a sending key | 20 entries |
| Delivery retries | up to 5 days |
| Message log | 30 days |

## Registry and CLI

| What | Limit |
| --- | --- |
| Registry request | 10 GiB, five minutes to the response |
| Logins (CLI, docker) per person | 50; the least recently used is replaced |
| Login lifetime | 90 days after its last use |
| Registry access token | 60–3600 seconds (operator setting, default 300) |

## Identity

| What | Limit |
| --- | --- |
| Access token of a user directory | 10 minutes |
| Refresh token reuse window (applications with a secret) | 30 seconds |
| Authorization request lifetime | 30 minutes |
| Recent sign-in for changing sign-in methods | 15 minutes |
| Management token lifetime | 1–365 days |
