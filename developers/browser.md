---
title: Browser Run
description: Headless Chromium for your applications, compatible with Cloudflare Browser Run (Browser Rendering): Puppeteer, Playwright and quick actions through a browser binding.
updated: 2026-12-05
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
Rust (`env.browser("browser")?`: `acquire`, `websocket_url`, `content`, `pdf`, …) have the same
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

## Differences from Cloudflare

- The `json` action needs Workers AI, which opngw does not run yet: it answers 501. `crawl` is a
  REST API of Cloudflare's account and does not exist here.
- Live View, recordings, `script`, `devtools.*`, guardrails and `outboundByHost` throw
  `unsupported_in_opngw`.
- Limits hold per runner, not per installation.
- Browsers reach the internet like containers of the runner, never your environments' private
  networks.
- `opngw dev` answers browser calls with `unsupported_in_dev`; deploy an environment to use a
  browser.
