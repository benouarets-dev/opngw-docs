---
title: Stream
description: Upload, transcode and play videos like Cloudflare Stream, with tus and direct creator uploads, HLS and DASH, signed URLs, webhooks and the stream and media bindings.
updated: 2026-12-05
audience: developers
tags: [stream, video, hls, dash, tus, signed-urls, webhooks, media, bindings, sdk]
---

opngw hosts videos the way Cloudflare Stream does
([ADR-0131](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0131-images-and-stream.md)):
the same REST paths, envelope and video fields, tus resumable uploads, direct creator uploads,
uploads by URL, HLS and DASH playback, signed URLs and the webhook. Code reaches the library
through the `stream` binding and transforms video with the `media` binding. Cloudflare's SDKs
and `curl` examples work after changing the base URL.

## Where it lives

- Videos are stored in your tenant's object storage, in a Stream bucket of its own
  (`opngw-stream-…`, not listed with your buckets). Originals, renditions, thumbnails, MP4
  downloads, captions and watermark images all live there.
- Transcoding runs in short-lived `opngw-transcoder` containers (ffmpeg) on the installation's
  runners. Nothing runs while no video is waiting (scale to zero).
- Playback is served on the installation's Stream host (for example `stream.example.com`)
  through the gateways, which cache segments for a year and manifests for a minute. Without a
  Stream host, playback URLs are under `https://<console>/api/v1/stream/play/`.

## The REST API

Use either base path with a management token (scopes `stream:read`, `stream:write`, or the
`config:` scopes) or a console session:

```text
https://<console>/api/v1/tenants/<tenant>/stream
https://<console>/client/v4/accounts/<tenant>/stream     # Cloudflare's path form
```

| Call | What |
| --- | --- |
| `GET /stream` | videos; `limit` (1–1000), `after`/`start`, `before`/`end`, `status`, `creator`, `search` (in `meta.name`), `asc`; `total` and `range` |
| `POST /stream` (multipart `file`) | basic upload, up to 200 MB |
| `POST /stream` with `Tus-Resumable: 1.0.0` | a tus upload: `Upload-Length` (up to 30 GB), `Upload-Metadata` (`name`, `requiresignedurls`, `allowedorigins`, `thumbnailtimestamppct`, `watermark`, `scheduleddeletion`, `maxdurationseconds`, `expiry`), `Upload-Creator`; `201` with `Location` and `stream-media-id` |
| `POST /stream/copy` | upload by URL (`input`, or the older `url`) |
| `POST /stream/direct_upload` | a one-time upload URL for a creator (`maxDurationSeconds` required; `expiry` default 30 minutes, at most 6 hours) → `{uploadURL, uid}` |
| `POST /stream/clip` | a clip of a ready video (`clippedFromVideoUID`, `startTimeSeconds`, `endTimeSeconds`) |
| `GET`, `POST`, `DELETE /stream/<uid>` | details, changes (`meta`, `creator`, `allowedOrigins`, `requireSignedURLs`, `thumbnailTimestampPct`, `scheduledDeletion`, `maxDurationSeconds`), deletion |
| `POST /stream/<uid>/token` | a signed token (see below) |
| `GET`, `POST`, `DELETE /stream/<uid>/downloads` | the MP4 download |
| `GET /stream/<uid>/captions`, `PUT`/`GET`/`DELETE …/captions/<lang>`, `GET …/<lang>/vtt` | WebVTT captions |
| `GET`, `POST`, `DELETE /stream/keys` | signing keys; `pem` and `jwk` (base64) are shown once |
| `GET`, `PUT`, `DELETE /stream/webhook` | the webhook (`notificationUrl`) and its secret |
| `GET`, `POST`, `DELETE /stream/watermarks` | watermark profiles (multipart `file` up to 2 MiB, `name`, `opacity`, `padding`, `scale`, `position`) |
| `GET /stream/storage-usage` | videos and minutes stored |

Errors come in Cloudflare's envelope with its codes where Cloudflare documents them: `10000`
(permission), `10005` (not found), `10006` (bad request), `10011` (limit), `10014` (too large).

### Uploads from browsers

Upload URLs (tus `Location` and `uploadURL`) carry a one-time secret and need no credential; they
answer browsers from any origin. A direct creator upload takes one `POST` of a multipart `file`
(200 MB at most); for bigger files create a tus upload with `?direct_user=true` and use any tus
client. tus chunks must be the same size, a multiple of 256 KiB and at least 5 MiB, except the
last.

## States and transcoding

A video goes `pendingupload` → (`downloading` for uploads by URL) → `queued` → `inprogress` →
`ready`, or `error` with Cloudflare's `errorReasonCode` (`ERR_NON_VIDEO`,
`ERR_DURATION_EXCEED_CONSTRAINT`, `ERR_FETCH_ORIGIN_ERROR`, `ERR_MALFORMED_VIDEO`,
`ERR_DURATION_TOO_SHORT`, `ERR_UNKNOWN`). The transcoder writes an H.264/AAC ladder (240p to
1080p, never above the input) as 6-second fMP4 segments that the HLS and DASH manifests share,
plus a thumbnail at `thumbnailTimestampPct`. `readyToStream` becomes true once the whole ladder is
stored.

## Playback

```text
https://stream.example.com/<uid>/manifest/video.m3u8      # HLS
https://stream.example.com/<uid>/manifest/video.mpd       # DASH
https://stream.example.com/<uid>/thumbnails/thumbnail.jpg # ?width=&height=&fit=
https://stream.example.com/<uid>/iframe                   # a minimal player (also /watch)
https://stream.example.com/<uid>/downloads/default.mp4
```

`allowedOrigins` (hosts, `*.example.com`) limits which sites may play a video (checked against
`Origin`/`Referer` for manifests and the player).

### Signed URLs

With `requireSignedURLs`, only a token works in place of the uid. Get one from
`POST /stream/<uid>/token` (signed with your tenant's managed key; `exp` at most 24 hours ahead,
default one hour; `nbf`, `downloadable`, up to five `accessRules`), or sign your own RS256 JWT
with a key from `POST /stream/keys` (`kid` in the header; claims `sub` = uid, `kid`, `exp`,
optional `nbf`, `downloadable`, `accessRules`). Rules are evaluated in order, the first match
decides: `any`, `ip.src` (addresses and CIDRs), `ip.geoip.country`.

## Webhook

`PUT /stream/webhook {"notificationUrl"}` returns a secret. When a video becomes ready or fails,
opngw posts the video to the URL with
`Webhook-Signature: time=<unix>,sig1=<hex HMAC-SHA256 of "<time>.<body>">`, like Cloudflare.
Private and local addresses are refused.

## Bindings

```yaml
resources:
  stream:
    kind: stream
    binding: STREAM
  media:
    kind: media
    binding: MEDIA
```

`env.STREAM` has Cloudflare's methods: `upload(url, params)`, `createDirectUpload(params)`,
`clip(id, {startTimeSeconds, endTimeSeconds})`, `videos.list(...)`,
`video(id).details/update/delete/generateToken`, `downloads`, `captions` and `watermarks`, with
`StreamError` and its subclasses. `env.MEDIA.input(stream).transform({width, height, fit})
.output({mode, time, duration, imageCount, format, audio})` returns video, a frame, a
spritesheet or audio (`response()`, `media()`, `contentType()`); inputs up to 100 MB, sides
10–2000 px, `MediaError` with Cloudflare's codes. Wrangler's `stream` and `media` bindings become
these resources. Every SDK language has both bindings; the dev runtimes answer
`unsupported_in_dev`.

## Differences from Cloudflare

- Captions are uploaded WebVTT; generated captions are not available.
- Watermarks are uploaded images, not URLs.
- `/cdn-cgi/media/` URL transformations are not available yet; use the `media` binding.
- Thumbnails come from the stored frame; `time=` is not applied yet.
- No live inputs, audio tracks or Stream analytics.
- `ip.geoip.country` rules match only when the client's country reaches the control plane.
