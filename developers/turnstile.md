---
title: Turnstile
description: Protect forms like Cloudflare Turnstile with a proof of work instead of a CAPTCHA, using Cloudflare's widget script, widget API and siteverify.
updated: 2026-12-07
audience: developers
tags: [turnstile, challenges, captcha, forms, bots, siteverify, proof-of-work]
---

opngw protects forms the way Cloudflare Turnstile does
([ADR-0160](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0160-turnstile-like-challenges.md)).
It uses the same widget script, `turnstile.*` functions, widget API and `siteverify` answers.
Instead of Cloudflare's challenge, the visitor's browser solves a short proof of work. opngw sets
no cookie, takes no fingerprint and calls no third party.

Existing Turnstile code keeps working once you swap the host `challenges.cloudflare.com` for your
installation's challenges host, for example `challenges.example.com`. Without a challenges host,
the same paths are under `https://<console>/api/v1/turnstile/v0/`. The console's Turnstile page
shows both addresses.

## Create a widget

Go to **Security → Turnstile** in the console, or use Cloudflare's API with your installation as
the base URL. Reading needs `config:read` and changing needs `config:write`.

```sh
curl -X POST "https://console.example.com/client/v4/accounts/$TENANT/challenges/widgets" \
  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "Sign-up", "mode": "managed", "domains": ["example.com"]}'
```

| Field | Meaning |
|---|---|
| `name` | 1–254 characters. |
| `mode` | `managed` and `non-interactive` show a small box; `invisible` shows nothing. The proof of work is the same in every mode. |
| `domains` | Up to 10 host names. A domain includes its subdomains; an empty list allows every host. Pages on other hosts get no challenge, so a copied site key is useless elsewhere. |
| `difficulty` | An opngw addition: the leading zero bits of the proof of work, 12–22. The default is 16, which takes a browser well under a second. |
| `ephemeral_id` | Adds `metadata.ephemeral_id` to `siteverify` answers. |

The answer contains the `sitekey` and the `secret`.

To get a new secret, call `POST …/widgets/<sitekey>/rotate_secret`. The old secret keeps
verifying for two hours unless you send `{"invalidate_immediately": true}`.

## Add the widget to a page

```html
<script src="https://challenges.example.com/turnstile/v0/api.js" async defer></script>
<form action="/signup" method="post">
  <input name="email" type="email">
  <div class="cf-turnstile" data-sitekey="0x4AAAAAAA…" data-action="signup"></div>
  <button>Sign up</button>
</form>
```

The widget puts its token into the hidden field `cf-turnstile-response`.

- **Data attributes:** `data-callback`, `data-error-callback`, `data-expired-callback`,
  `data-theme`, `data-size`, `data-cdata`, `data-response-field-name`, `data-execution` and
  `data-refresh-expired` work as on Cloudflare.
- **Explicit rendering:** load `api.js?render=explicit&onload=init`, then call
  `turnstile.render(element, { sitekey, action, callback })`.
- **Other functions:** `turnstile.reset`, `remove`, `getResponse`, `isExpired`, `execute` and
  `ready`.

## Verify the token on your server

```ts
const answer = await fetch("https://challenges.example.com/turnstile/v0/siteverify", {
  method: "POST",
  body: new URLSearchParams({
    secret: env.TURNSTILE_SECRET_KEY,
    response: form.get("cf-turnstile-response"),
    remoteip: request.headers.get("x-forwarded-for") ?? "",
    idempotency_key: crypto.randomUUID(),
  }),
}).then((r) => r.json())
if (!answer.success || answer.hostname !== "example.com" || answer.action !== "signup") {
  return new Response("Verification failed", { status: 403 })
}
```

- The body can be form-encoded or JSON.
- A token is valid for 300 seconds and verifies **once**. A second check with the same
  `idempotency_key` returns the first answer; without that key it fails with
  `timeout-or-duplicate`.
- Possible errors: `missing-input-secret`, `invalid-input-secret`, `missing-input-response`,
  `invalid-input-response`, `timeout-or-duplicate`, `bad-request` and `internal-error`.

Verification is one HTTP call, so there is no binding and no SDK helper. Every language uses the
same request.

## Test keys

Cloudflare's test keys work without a widget, and they count neither as widgets nor against the
limit of 1000 widgets per tenant:

| Key | Behaviour |
|---|---|
| Site key `1x00000000000000000000AA` | Always passes. |
| Site key `2x00000000000000000000AB` | Always fails. |
| Site key `3x00000000000000000000FF` | Passes after a click. |
| Secret `1x0000000000000000000000000000000AA` | Always passes. |
| Secret `2x0000000000000000000000000000000AA` | Always fails. |
| Secret `3x0000000000000000000000000000000AA` | Answers `timeout-or-duplicate`. |

The test site keys issue the token `XXXX.DUMMY.TOKEN.XXXX`. Real secrets refuse it.

## Differences from Cloudflare

- **A cost, not bot detection.** The proof of work makes mass submissions more expensive, but a
  bot that runs JavaScript can pay it. opngw does no behavioural scoring. Combine the widget with
  rate limits on the form's route
  ([protection](https://github.com/benouarets-dev/opngw-skills/tree/main/opngw-protection)).
- `managed` mode never shows a puzzle.
- **Widget errors:**
  - `110100`: the site key is unknown;
  - `110200`: the host is not in `domains`;
  - `110420`: the action is invalid;
  - `110430`: the cData is invalid;
  - `600010`: the challenge failed.
- **Not available:** pre-clearance cookies (`clearance_level` is stored but has no effect) and
  Turnstile analytics.
