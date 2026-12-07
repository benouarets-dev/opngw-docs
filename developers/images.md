---
title: Images
description: Resize, crop and convert images like Cloudflare Images, with /cdn-cgi/image/ URLs on your hosts and the images binding in code.
updated: 2026-12-07
audience: developers
tags: [images, cdn-cgi, resizing, avif, webp, bindings, sdk, cache]
---

opngw transforms images the way Cloudflare Images does
([ADR-0131](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0131-images-and-stream.md)):
by URL (`/cdn-cgi/image/<options>/<source>` on your application's hosts, cached by the
gateways) and in code (the `images` binding: `input().transform().output()` and `info()`).
Both use the same options, limits and error codes as Cloudflare, so existing URLs and Workers
code keep working.

## Turn it on

```yaml
resources:
  images:
    kind: images
    binding: IMAGES            # optional: the name in env (isolates), as for every binding
    origins:                   # optional: remote hosts URL transformations may fetch from
      - cdn.example.net
      - "*.assets.example.org"
```

One `kind: images` resource enables URL transformations on every host of the application and
gives components the binding. Without `origins`, URL transformations only read paths of the
same host.

## URL transformations

```html
<img alt="Hero" src="/cdn-cgi/image/width=640,quality=75,format=auto/uploads/hero.jpg">
<img alt="Avatar" src="/cdn-cgi/image/w=200,h=200,fit=cover,g=0.5x0.3/https://cdn.example.net/a.png">
```

- Options are comma-separated, with Cloudflare's names and aliases: `width`/`w` (or `auto`
  with the `Sec-CH-Width` hint), `height`/`h`, `dpr`, `fit` (`scale-down` default, `contain`,
  `cover`, `crop`, `aspect-crop`, `pad`, `squeeze`, `scale-up`), `gravity`/`g` (`auto`, `left`,
  `right`, `top`, `bottom`, `XxY` from 0 to 1), `quality`/`q` (1–100 or `high`,
  `medium-high`, `medium-low`, `low`), `format`/`f` (`auto`, `avif`, `webp`, `jpeg`,
  `baseline-jpeg`, `png`, `gif`, `json`), `anim`, `background`, `blur` (0–250), `sharpen`
  (0–10), `brightness`, `contrast`, `gamma`, `saturation`, `rotate` (90, 180, 270), `flip`
  (`h`, `v`, `hv`), `trim` (`top;right;bottom;left`), `border` (`(color=…,width=…)`),
  `compression=fast`, `metadata` and `onerror=redirect`.
- The source is a path of the same host (fetched through the gateway, without the visitor's
  cookies, so it must be public) or an `https://` URL of an allowed origin. `http://` sources
  fail with 9406, other hosts with 9408.
- `format=auto` serves AVIF to browsers that accept it, otherwise keeps the source's format
  (WebP for images with transparency when accepted) and answers with `Vary: Accept`.
- Answers are cached by the gateways for the source's `max-age` (one hour without
  `Cache-Control`; `private` and `no-store` sources are transformed on every request and get
  `Warning: cf-images 299 "cache-control is too restrictive"`). Purge the host or the prefix
  `/cdn-cgi/image/` to drop them.
- Errors carry Cloudflare's code in `Cf-Resized: err=<code>` and the body (`9401` options,
  `9403` loop, `9404` not found, `9406` not https, `9408` origin refused, `9412` not an image,
  `9413` over 100 megapixels, `9520` unsupported format, `9523` unreadable, `9529` timeout).
  With `onerror=redirect` the gateway redirects to the source instead.

## The binding

```ts
export default {
  async fetch(request, env) {
    const object = await env.BUCKET.get("photos/cat.jpg");
    const info = await env.IMAGES.info(object.body);           // { format, fileSize, width, height }
    const logo = (await env.BUCKET.get("logo.png")).body;
    const result = await env.IMAGES.input((await env.BUCKET.get("photos/cat.jpg")).body)
      .transform({ width: 800, fit: "cover", gravity: { x: 0.5, y: 0.3 } })
      .draw(env.IMAGES.input(logo).transform({ width: 120 }), { bottom: 16, right: 16, opacity: 0.8 })
      .output({ format: "image/avif", quality: 70 });
    return result.response({ headers: { "cache-control": "public, max-age=86400" } });
  },
};
```

The SDKs have the same calls in every language: `images(name)` in TypeScript, `env.Images(name)`
in Go and C#, `env.images(name)` in Python and Java and `Env::images(name)` in Rust (see
[SDK](sdk.md)).
Failures throw an error with Cloudflare's numeric `code` and the message
`IMAGES_TRANSFORM_ERROR <code>: …`. Binding results are not cached: set `Cache-Control` on the
response yourself, as on Cloudflare.

The transformations run on the control plane, not in your container; the binding needs the
installation's bindings API (`[hosting.bindings] control`).

## Differences from Cloudflare

- HEIC **input** is refused (9520); AVIF input and output work.
- `format=webp` is lossy below `quality=100` and lossless at 100; files can be a few percent
  larger than libwebp's at the same quality (ADR-0131).
- Animations use their first frame once anything changes; an animation without changes is
  served as it is.
- Metadata is always removed (`metadata` is accepted).
- `segment`, `zoom`, `upscale` and the URL form of `draw` need models or remote overlays opngw
  does not run; they fail with 9401 instead of being ignored. `text()` overlays fail with 9432.
- `gravity=face` and `auto` use the centre.

Limits are listed under [limits](../reference/limits.md#images).
