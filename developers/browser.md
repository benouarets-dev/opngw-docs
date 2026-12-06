---
title: Browser Run
description: "Headless Chromium for your applications, compatible with Cloudflare Browser Run (Browser Rendering): Puppeteer, Playwright and quick actions through a browser binding."
updated: 2026-12-06
audience: developers
tags: [browser, puppeteer, playwright, pdf, screenshot, bindings, sdk]
---

A `browser` binding gives your application headless Chromium without a browser of its own: render
pages, take screenshots, print PDFs, turn pages into Markdown or automate a site with Puppeteer or
Playwright. It follows Cloudflare Browser Run (formerly Browser Rendering), so
`launch(env.BROWSER)` from `@cloudflare/puppeteer` and `@cloudflare/playwright` works unchanged
([ADR-0130](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0130-browser-run.md)).

Every session is a container of its own on the runner of your environment, removed when the
session ends. Nothing runs while no session is open.

## Declare a browser

```yaml
resources:
  browser:
    kind: browser
    binding: BROWSER          # optional: the name in env (isolates), as for every binding
```

A Workers project's `browser = { binding = "BROWSER" }` becomes such a resource (see
[Wrangler configuration](../reference/wrangler.md)).

## Puppeteer and Playwright in an isolate

```ts
import puppeteer from "@cloudflare/puppeteer"

export default {
  async fetch(request, env) {
    const browser = await puppeteer.launch(env.BROWSER, { keep_alive: 120000 })
    const page = await browser.newPage()
    await page.goto("https://example.com")
    const pdf = await page.pdf({ format: "A4" })
    await browser.close()
    return new Response(pdf, { headers: { "content-type": "application/pdf" } })
  },
}
```

`@cloudflare/playwright` works the same way (`launch(env.BROWSER)`). `acquire`, `connect`,
`sessions`, `history` and `limits` of both libraries work too, as do the binding's own methods
(`env.BROWSER.acquire()`, `connectSession`, `listSessions`, `getSession`, `closeSession`,
`history`, `limits`).

## From a container

The SDK names a session's DevTools WebSocket, which plain Puppeteer, Playwright, chromedp or
pyppeteer connect to:

```ts
import { browser } from "@opngw/sdk"
import puppeteer from "puppeteer-core"

const chrome = browser("browser")
const sessionId = await chrome.acquire(60000)            // keep_alive in ms
const instance = await puppeteer.connect({ browserWSEndpoint: chrome.webSocketUrl(sessionId) })
```

Go (`env.Browser("browser")`: `Acquire`, `WebSocketURL`, `Content`, `PDF`, …), Python
(`env.browser("browser")`: `acquire`, `websocket_url`, `content`, `pdf`, …; `opngw.aio` too) and
Rust (`env.browser("browser")?`: `acquire`, `websocket_url`, `content`, `pdf`, …), C#
(`env.Browser("browser")`: `AcquireAsync`, `WebSocketUrl`, `ContentAsync`, `PdfAsync`, …) and
Java (`env.browser("browser")`: `acquire`, `webSocketUrl`, `content`, `pdf`, …) have the same
calls.

## Quick actions

One call renders a URL or HTML and answers, with Cloudflare's request bodies and answers:

| Action | Answer |
| --- | --- |
| `content` | The page's HTML |
| `screenshot` | PNG, JPEG or WebP bytes (`screenshotOptions`, `selector`, `scrollPage`) |
| `pdf` | PDF bytes (`pdfOptions`: `format`, `landscape`, `printBackground`, `margin`, header and footer templates, …) |
| `markdown` | The page as Markdown |
| `links` | The page's links (`visibleLinksOnly`, `excludeExternalLinks`) |
| `scrape` | Text, HTML, attributes and box of the `elements` |
| `snapshot` | Several of these at once (`formats`; screenshots and PDFs in base64) |
| `accessibilityTree` | The accessibility tree |

```ts
// In an isolate, as on Cloudflare:
const response = await env.BROWSER.quickAction("pdf", { url: "https://example.com" })

// From a container with the SDK:
const markdown = await browser("browser").markdown({ url: "https://example.com" })
```

Every action takes `url` or `html`, `gotoOptions` (`waitUntil`, `timeout`), `waitForSelector`,
`waitForTimeout`, `actionTimeout`, `viewport`, `userAgent`, `setExtraHTTPHeaders`,
`setJavaScriptEnabled`, `emulateMediaType`, `cookies`, `authenticate`, `rejectResourceTypes`,
`allowResourceTypes`, `rejectRequestPattern`, `allowRequestPattern`, `addScriptTag`,
`addStyleTag` and `bestAttempt`. JSON answers come in Cloudflare's envelope
`{"success", "result", "meta", "errors"}`; every answer carries `X-Browser-Ms-Used`.

## Sessions and limits

- `keep_alive` (milliseconds) ends a session that has no connection for that long: 60 seconds by
  default, from 10 seconds up to your tenant's maximum (10 minutes by default, at most 20).
- A session reconnects any number of times while it lives; `browser.close()` ends it.
- `history` keeps the last 100 closed sessions with Cloudflare's close reasons (1
  `NormalClosure`, 2 `BrowserIdle`, 3 `BrowserCrashed`, 4 `SessionEvicted`).
- Your tenant's limits (concurrent sessions, new sessions per minute, longest keep-alive, quick
  actions per minute) are shown in the console under **Settings → Browser Run**; see
  [Limits](../reference/limits.md#browser-run). Over a limit, acquiring answers 429 `Rate limit
  exceeded`, as on Cloudflare.

## Live View

Watch a session while it runs, and take control of it when you need to click or type.

- **In the console:** open the application, then the environment's **Browser sessions**. The
  page lists the open sessions with their pages, the history and your limits. **Watch** shows the
  page live; **Take control** forwards your mouse, touch and keyboard to it (needs the deploy
  permission and is recorded in the audit log). **Close** ends a session.
- **From code:** `getLiveView(sessionId, { targetId, mode })` on the binding in an isolate, or the
  SDKs' `liveViewUrl` (Go `LiveViewURL`, Python and Rust `live_view_url`, C#
  `LiveViewUrlAsync`), answers `{ liveViewUrl, devtoolsFrontendUrl, expiresAt }`. The URL opens the console's Live View page
  without a sign-in, so treat it like a password: it may be used to connect for 5 minutes by
  default (`liveViewUrlExpiresInMs`, at most an hour); a viewer connected by then stays until the
  session ends. `mode: "interactive"` lets its holder drive the page.

```ts
const { liveViewUrl } = await env.BROWSER.getLiveView(sessionId, { mode: "view" })
```

At most four people watch a session at once. Watching does not keep a session alive; an
interactive viewer counts as a connection for `keep_alive`.

## Network access

A browser reaches public internet addresses only. Requests to private networks (10.0.0.0/8,
172.16.0.0/12, 192.168.0.0/16, 100.64.0.0/10, fc00::/7), loopback, link-local addresses including
the cloud metadata service at 169.254.169.254, and the addresses of the runner and the control
plane are refused: the page shows a refusal, a TLS connection fails with
`net::ERR_TUNNEL_CONNECTION_FAILED`, and a quick action answers 422 with code 2002.
Names are resolved by the runner's host, after which only public addresses are connected to. A
name the runner's resolver does not know, or a host that does not answer, fails the same way for
TLS; a plain HTTP page then says which of the two happened (status 502) instead of the refusal
(status 403).

If an environment's browser must reach a private service (an intranet page to render, say), the
installation's operators can open specific networks for it:

```text
PUT /api/v1/tenants/{tenant}/applications/{app}/environments/{env}/browser/egress
{"allow_networks": ["10.0.5.0/24"]}
```

Loopback, the runner's own addresses and the control plane stay refused.

## Differences from Cloudflare

- The `json` action needs Workers AI, which opngw does not run yet: it answers 501. `crawl` is a
  REST API of Cloudflare's account and does not exist here.
- Recordings, `script`, `devtools.*`, guardrails and `outboundByHost` throw
  `unsupported_in_opngw`.
- Limits hold per runner, not per installation.
- Browsers reach public addresses only (see [Network access](#network-access)).
- `opngw dev` answers browser calls with `unsupported_in_dev`; deploy an environment to use a
  browser.
