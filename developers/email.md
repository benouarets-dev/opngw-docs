---
title: Send and receive email
description: Verify a domain, send DKIM-signed transactional mail through the send API, and receive mail at the domain with routing rules, verified forwarding and email() handlers.
updated: 2026-12-04
audience: developers
tags: [email, dkim, spf, dmarc, smtp, api, routing, mx, srs]
---

opngw sends transactional mail for your applications, like Cloudflare Email Sending
([ADR-0108](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0108-email-sending.md)):
you verify a domain once, your application sends through an HTTPS API with a sending key, and
opngw signs every message with the domain's DKIM key, queues it, retries temporary failures and
reports its status. Your domain's existing mail setup (Microsoft 365, Google Workspace or any
other provider) keeps working unchanged: opngw adds records under new names only.

opngw also receives mail for the domain, like Cloudflare Email Routing
([ADR-0111](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0111-email-routing.md)):
see [Receive email](#receive-email) below. Both use the same domain and the same verification.

In the tenant console, everything is under **Email**: domains with their DNS records, sending
keys, routing rules, destination addresses and the activity of routed mail.

## Add a sending domain

Choose the DNS **zone** you send from and, optionally, a **subdomain** of it. Without a
subdomain opngw sends as the zone itself (`noreply@example.com`), next to your current mail
provider; with one (`mail`), From addresses and every record opngw needs live under
`mail.example.com`:

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"zone": "example.com", "subdomain": ""}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/domains"
```

`{"domain": "example.com"}` works as well (the domain is then its own zone). In the console,
**Email → Add domain** asks for the same in two steps: *Select domain* (the zone, with your
organization's domains as suggestions, and the subdomain — leave it blank for the top level),
then *Verify and activate* with the records to add.

opngw creates a DKIM key for the domain (the private key stays in opngw's vault), looks at the
mail records the zone already has, and answers with the domain's DNS plan, the records to create
at your DNS provider:

```json
{
  "domain": "example.com",
  "zone": "example.com",
  "subdomain": "",
  "status": "pending",
  "selector": "opngw3f2a9c1b",
  "return_path": "opngw-bounce.example.com",
  "dns_mode": "manual",
  "records": [
    { "purpose": "dkim", "type": "TXT", "name": "opngw3f2a9c1b._domainkey.example.com",
      "value": "v=DKIM1; k=rsa; p=MIIBIjANBgkqh…", "required": true, "status": "unchecked" },
    { "purpose": "return_path_spf", "type": "TXT", "name": "opngw-bounce.example.com",
      "value": "v=spf1 include:<relay-spf> -all", "required": true, "status": "unchecked" },
    { "purpose": "return_path_mx", "type": "MX", "name": "opngw-bounce.example.com",
      "value": "<bounce-host>", "priority": 10, "required": false, "status": "unchecked" },
    { "purpose": "dmarc", "type": "TXT", "name": "_dmarc.example.com",
      "value": "v=DMARC1; p=none", "required": false, "status": "unchecked" }
  ],
  "existing": [],
  "dmarc": null
}
```

Copy the records exactly as listed; the SPF value names the servers that deliver your mail.

| Record | Why |
| --- | --- |
| **DKIM** | Receivers check the signature of every message against this key. The selector is new, so it never touches a DKIM key of your mail provider. |
| **Return-path SPF** | Bounces go to `opngw-bounce.<domain>`, and SPF is checked for that name. Your domain's own SPF record stays as it is. |
| **Return-path MX** | Optional; where bounces are delivered. |
| **DMARC** | Only if your domain has no DMARC record yet (for a subdomain: neither its own nor the zone's). If it has one, keep it: opngw's DKIM signature aligns with it. |

> [!IMPORTANT]
> opngw never asks you to change records at your domain's apex: no new SPF record, no MX change.
> If the return-path name already holds a different SPF record, verification reports a
> `conflict`; opngw does not add a second SPF record, because two SPF records at one name break
> SPF.

## Alongside Microsoft 365 or Google Workspace

Most domains already have a mail provider, and often other services that send for them. opngw
works next to all of them, as Cloudflare Email Sending does: it adds records under names of its
own and never edits, replaces or deletes a record of your provider. The answer lists what the
zone already has under `existing`, each with its `role` and, where recognisable, its `provider`
— in the console: *Existing records, kept*.

A worked example: `contoso.example` receives and sends its mail through Microsoft 365, has a
Google site verification, and Cloudflare sends for it on its own `cf-bounce` subdomain:

| Type | Name | Value | Belongs to |
| --- | --- | --- | --- |
| MX | `contoso.example` | `0 contoso-example.mail.protection.outlook.com` | Microsoft 365 (incoming mail) |
| TXT | `contoso.example` | `v=spf1 include:spf.protection.outlook.com -all` | Microsoft 365 (SPF) |
| TXT | `contoso.example` | `MS=ms12345678` | Microsoft 365 (verification) |
| TXT | `contoso.example` | `google-site-verification=…` | Google (verification) |
| TXT | `_dmarc.contoso.example` | `v=DMARC1; p=reject;` | DMARC |
| CNAME | `autodiscover.contoso.example` | `autodiscover.outlook.com` | Microsoft 365 (Autodiscover) |
| CNAME | `enterpriseenrollment.contoso.example` | `enterpriseenrollment-s.manage.microsoft.com` | Microsoft 365 (device management) |
| CNAME | `enterpriseregistration.contoso.example` | `enterpriseregistration.windows.net` | Microsoft 365 (device management) |
| CNAME | `selector1._domainkey.contoso.example`, `selector2._domainkey…` | `selector1-contoso-example._domainkey.contoso.onmicrosoft.com`, … | Microsoft 365 (DKIM) |
| MX | `cf-bounce.contoso.example` | `route1/2/3.mx.cloudflare.net` | Cloudflare (its sending subdomain) |
| TXT | `cf-bounce.contoso.example` | `v=spf1 include:_spf.mx.cloudflare.net ~all` | Cloudflare (its sending subdomain) |
| TXT | `cf-bounce._domainkey.contoso.example` | `v=DKIM1; …` | Cloudflare (DKIM) |

Adding `{"zone": "contoso.example"}` proposes exactly two names, both opngw's own:

| Type | Name | Value |
| --- | --- | --- |
| TXT | `opngw3f2a9c1b._domainkey.contoso.example` | `v=DKIM1; k=rsa; p=…` |
| TXT | `opngw-bounce.contoso.example` | `v=spf1 include:<relay-spf> -all` |
| MX | `opngw-bounce.contoso.example` | `<bounce-host>` (optional, if your installation runs one) |

No DMARC record is proposed, because the domain has one. Everything in the first table is listed
as kept. The answer's `dmarc` says how mail from opngw meets the existing policy:

```json
"dmarc": {
  "name": "_dmarc.contoso.example", "record": "v=DMARC1; p=reject;", "policy": "reject",
  "inherited": false, "adkim": "r", "aspf": "r",
  "dkim_aligned": true, "spf_aligned": true, "passes": true,
  "detail": "_dmarc.contoso.example (reject) is kept. DKIM signs with d=contoso.example, …"
}
```

`p=reject` is no obstacle: every message is DKIM-signed with `d=contoso.example`, the From
domain, so DMARC passes through DKIM (relaxed or strict alignment). SPF passes on
`opngw-bounce.contoso.example` and aligns under relaxed SPF alignment; a policy with `aspf=s`
leaves DMARC to DKIM alone. Microsoft 365 keeps sending with its own SPF and DKIM, and
Cloudflare keeps `cf-bounce` — opngw's names never collide with theirs.

**On a subdomain instead:** `{"zone": "contoso.example", "subdomain": "mail"}` puts every opngw
record below `mail.contoso.example` (`opngw…._domainkey.mail.contoso.example`,
`opngw-bounce.mail.contoso.example`), and mail goes out from `…@mail.contoso.example`. The zone's
DMARC record applies to the subdomain (its `sp`, or `p`), so again no DMARC record is proposed.

opngw looks at the names mail providers use (it cannot list a zone): Microsoft 365, Google
Workspace (`aspmx.l.google.com`, `_spf.google.com`, `google._domainkey`), Cloudflare, Amazon SES,
SendGrid, Mailgun, Mailchimp and Zoho are recognised. A record it does not know is simply not
listed — and still never touched. When automatic DNS comes, it will change or delete only
records opngw created itself.

## Verify the domain

Once the records are published, verify:

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/domains/example.com/verify"
```

Each record comes back with a `status`: `ok`, `missing`, `mismatch` (another key at the DKIM
name), `conflict`, `exists` (your own DMARC record, kept), `skipped` (MX, not checked) or `error`
(the lookup failed), with a `detail` where it helps. When every required record is `ok`, the
domain's status becomes `verified` and it can send. DNS changes can take a while to propagate;
verify again later if a record is still `missing`.

Verification is repeated whenever you call it: if a required record disappears, the domain goes
back to `pending` and stops sending until the record is back.

## Create a sending key

A sending key lets an application send, and nothing else. Bind it to the addresses or domains it
may send from:

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "shop", "allowed_from": ["noreply@example.com"], "application_id": "<application-id>"}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/keys"
```

- `allowed_from` lists 1–20 entries: a domain (`example.com`, any address there) or a single
  address (`noreply@example.com`), each on one of your sending domains.
- `application_id` is optional and ties the key to one of your applications.
- The response holds the key, `opngw_mail_…`, **once**. Store it as a secret of your application.

The key reaches only the message endpoints of its tenant. Revoke it with
`DELETE …/email/keys/{id}`.

## Send a message

```sh
curl -X POST "https://app.opngw.com/api/v1/tenants/$TENANT/email/messages" \
  -H "authorization: Bearer $OPNGW_MAIL_KEY" \
  -H 'content-type: application/json' \
  -H 'idempotency-key: order-1042-confirmation' \
  -d '{
    "from": "Shop <noreply@example.com>",
    "to": ["mara@customer.example"],
    "subject": "Your order 1042",
    "text": "Thanks for your order.",
    "html": "<p>Thanks for your order.</p>",
    "headers": { "X-Order": "1042" }
  }'
```

```ts title="send.ts"
const response = await fetch(`https://app.opngw.com/api/v1/tenants/${tenant}/email/messages`, {
  method: "POST",
  headers: {
    authorization: `Bearer ${process.env.OPNGW_MAIL_KEY}`,
    "content-type": "application/json",
    "idempotency-key": `order-${order.id}-confirmation`,
  },
  body: JSON.stringify({
    from: "Shop <noreply@example.com>",
    to: [order.email],
    subject: `Your order ${order.id}`,
    text: `Thanks for your order.`,
  }),
})
const message = await response.json() // { id, status: "queued", … }
```

| Field | |
| --- | --- |
| `from` | `addr` or `Name <addr>`, on a verified domain and allowed for the key |
| `to`, `cc`, `bcc` | Lists of addresses; at least one `to`, 50 recipients together. `bcc` never appears in the headers. |
| `reply_to` | Optional address |
| `subject` | 1–998 characters |
| `text`, `html` | One or both; with both, mail clients pick the best part |
| `headers` | Optional: `X-…`, `List-Unsubscribe`, `List-Unsubscribe-Post`, `In-Reply-To`, `References` |

The answer is `202 Accepted` with the message's `id` and `status: "queued"`. The message itself
(at most 1 MiB, attachments are not supported yet) is signed and delivered in the background.

### Idempotency

Send an `Idempotency-Key` header (1–255 characters) to make retries safe: within 24 hours, the
same request with the same key returns the first message with `200` and
`Idempotent-Replayed: true` instead of sending again. The same key with a different request is
`409 idempotency_conflict`.

## Delivery status

```sh
curl -H "authorization: Bearer $OPNGW_MAIL_KEY" \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/messages/$MESSAGE"
```

| Status | Meaning |
| --- | --- |
| `queued` | Waiting for its first attempt. |
| `deferred` | A temporary failure (`last_error`); the next attempt is at `next_attempt_at`. Attempts follow after 1 and 5 minutes, then 15 minutes, 1, 3, 6 and 12 hours. |
| `sent` | The mail server accepted it for delivery. |
| `failed` | Rejected for good, out of attempts, or its domain is no longer verified (`last_error`). |

`GET …/email/messages` lists messages, newest first (`offset`, `limit`); a sending key sees only
the messages it sent. Sent and failed messages stay in the list for 30 days. The content of a
message is deleted as soon as it is sent or has failed; opngw keeps only the addresses, size and
status.

## Limits and errors

| Error | When |
| --- | --- |
| `401` | Missing, unknown or revoked key |
| `403 from_not_allowed` | The key may not send from this address |
| `422 domain_not_verified` | `from` is not on a verified sending domain of the tenant |
| `413 too_large` | The encoded message is larger than 1 MiB |
| `429 rate_limited` | More than 60 messages per minute for the tenant; wait `Retry-After` seconds |
| `429 queue_full` | 1000 messages of the tenant are still waiting |
| `409 idempotency_conflict` | The idempotency key was used for a different request |

Every send is in the tenant's audit log as `email.send`, with the From address, the number of
recipients and the size, never the subject or the content.

> [!NOTE]
> **Coming next:** an `email` binding with `env.mail.send()` in `@opngw/sdk`, SMTP submission,
> automatic DNS through your DNS provider, a suppression list for bounces and complaints, and
> delivery events with webhooks.

## Receive email

opngw's edges accept mail for your domain and route it by rules you set per address: forward it
to an inbox of yours, drop it, or hand it to your application's `email()` handler. Nothing of a
message is stored: opngw handles it while the sending server waits, and a temporary problem
makes that server try again later, as every mail server does.

### Turn on receiving

The domain must be a **verified sending domain** (above): its DKIM and return-path records prove
it is yours, so receiving needs no second verification.

```sh
curl -X PUT -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"enabled": true, "subaddressing": true}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/routing/domains/example.com"
```

If the domain has no MX records yet, it receives at the domain itself. The answer lists the MX
records to create, and the domain's plan under `GET …/email/domains/example.com` shows them too:

| Record | Name | Value |
| --- | --- | --- |
| `routing_mx` | `example.com` | `MX 10 <mail host of your installation>` (and further hosts with 20, 30, …) |
| `routing_bounce_mx` | `opngw-bounce.example.com` | The same hosts, so bounces of forwarded mail come back |

#### Next to an existing mail provider: a subdomain

If another provider receives the domain's mail (its MX records point at Microsoft 365, Google
Workspace or anyone else), opngw does not take the domain over. Turning receiving on without a
subdomain answers `409 foreign_mx` with the provider's hosts and a free subdomain; the routing
view shows the same as `foreign_mx` and `suggested_subdomain`. Receive at that subdomain:

```sh
curl -X PUT -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"enabled": true, "subdomain": "in"}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/routing/domains/contoso.example"
```

Rules and addresses then live at `in.contoso.example` (`orders@in.contoso.example`), the answer's
`address_domain`. The plan adds MX records at `in.contoso.example` only, plus the bounce MX on
`opngw-bounce.contoso.example`; the MX records of `contoso.example` stay Microsoft 365's. In the
console, the domain page's *Receiving* section offers the suggested subdomain.

> [!IMPORTANT]
> Taking the domain itself over is possible, but only explicitly: `{"enabled": true, "subdomain":
> "", "takeover_apex": true}` (in the console: **Take over domain**, behind a confirmation). The
> answer carries a `warning`: pointing the domain's MX records at opngw **replaces your current
> mail provider** for every address of the domain, and mail to addresses without a rule is
> rejected. opngw never changes the MX records itself.

Check the records with `POST …/email/routing/domains/example.com/verify`: the status becomes
`active` once every planned host is found and no other. Other MX hosts next to opngw's are a
`conflict`, because senders would split the mail between them. A domain receives mail for one
tenant of an installation (`409 domain_routed_elsewhere`).

### Destination addresses

Mail is forwarded only to addresses that confirmed it. Add the inbox:

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"address": "me@inbox.example"}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/routing/destinations"
```

opngw sends a verification mail from `opngw-verify@<your domain>` (through the send queue, signed
like any message). Its link opens a page with a **Confirm** button; opening the link alone
confirms nothing, so mail scanners that follow links cannot confirm for you. The link works for
24 hours; `POST …/destinations/{id}/resend` sends a new one (at most once a minute).

### Rules

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"domain": "example.com", "match": "address", "local_part": "info",
       "action": "forward", "destinations": ["me@inbox.example"]}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/routing/rules"
```

| Field | |
| --- | --- |
| `match` | `address` (one `local_part`, e.g. `info`) or `catch_all` (every address without a rule) |
| `action` | `forward` (1–5 `destinations`), `drop` (accept and discard) or `worker` (an application's `email()` handler, below) |
| `enabled` | `false` keeps the rule without using it |

A recipient finds its rule in this order: the rule for its address, with **subaddressing** the
rule for the part before `+` (`orders+42@` → `orders@`), then the catch-all. Without a rule the
sending server gets `550 No such user here`. Rules of a domain are listed with
`GET …/email/routing/rules?domain=example.com`; `PUT` and `DELETE …/rules/{id}` change and remove
one.

Forwarded mail keeps every byte of the original (its DKIM signature stays valid) and gets a new
envelope sender through **SRS** (`SRS0=…@opngw-bounce.example.com`), so SPF passes at the
destination. Bounces to that address go back to the original sender.

### Handle mail in your application

A component that declares an `email()` handler receives the mail of `worker` rules:

```yaml title="opngw.yaml"
components:
  web:
    port: 8080
    triggers:
      email: true
```

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"domain": "example.com", "match": "address", "local_part": "orders", "action": "worker",
       "worker": {"application_id": "<id>", "environment": "production", "component": "web"}}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/routing/rules"
```

opngw calls the component like a cron trigger: `POST /.opngw/v1/email` with
`authorization: Bearer $OPNGW_INVOCATION_TOKEN` (compare it in constant time), waking a sleeping
environment first. The body:

```json
{
  "version": 1,
  "id": "4F3A…",
  "from": "alice@sender.example",
  "to": "orders+42@example.com",
  "domain": "example.com",
  "received_at": "2026-12-04T10:00:00Z",
  "headers": [["From", "Alice <alice@sender.example>"], ["Subject", "Order 42"]],
  "subject": "Order 42",
  "message_id": "<m42@sender.example>",
  "text": "Please ship it.",
  "html": null,
  "attachments": [{ "filename": "order.pdf", "content_type": "application/pdf", "size": 52311 }],
  "raw": "<the whole message, base64>",
  "raw_size": 61022,
  "truncated": false,
  "auth": { "spf": "pass", "dkim": "pass", "dmarc": "pass", "dmarc_policy": "reject" }
}
```

Answer `200` with what should happen, like the calls of a Workers `email()` handler:

```json
{
  "reject": "Unknown order",
  "forward": [{ "to": "me@inbox.example", "headers": { "X-Ticket": "42" } }],
  "reply": [{ "subject": "Re: Order 42", "text": "Your order ships tomorrow." }]
}
```

- `reject` (`setReject`) answers the sender `550 5.7.1 <reason>`; nothing else happens.
- `forward` goes only to verified destinations, with SRS; extra headers only `X-…`.
- `reply` (one) goes to the envelope sender through the send queue, From the address the mail was
  sent to, with `In-Reply-To` and `References`. Bounces, automatic mail (`Auto-Submitted`) and
  mail that failed DMARC get no reply. A `raw` MIME message (base64) is accepted too, if its only
  From is that address.
- An empty answer or `{}` means handled. Any other status, a timeout (60 s) or a broken answer is
  a temporary failure: the sender delivers again, so the handler may run more than once.

Messages for applications can be at most about 768 KiB (the invocation limit is 1 MiB; between
the two, `text` and `html` are left out and `truncated` is `true`); larger ones are refused with
`552`.

#### Receive mail in an application

You rarely build that answer yourself: an isolate's `email(message, env, ctx)` export is called
as on Cloudflare Email Workers, and the [SDKs](sdk.md) do the same in containers. `message` is a
`ForwardableEmailMessage`-like object: `from` (the envelope sender, empty for a bounce), `to`
(the one recipient of this call), `headers`, `raw` (the whole message: a `ReadableStream` in
TypeScript, bytes elsewhere), `rawSize`, and opngw's parsed fields (`subject`, `messageId`,
`text`, `html`, `attachments`, `truncated`, `auth` with SPF, DKIM and DMARC). Its
`setReject(reason)`, `forward(to, headers?)` and `reply(message)` are collected and become the
answer above when the handler returns; an exception is a temporary failure.

```ts title="Isolate (TypeScript)"
import { EmailMessage, type ForwardableEmailMessage } from "@opngw/sdk"

export default {
  async email(message: ForwardableEmailMessage, env: Env) {
    if (message.parsed.auth.dmarc === "fail") return message.setReject("DMARC failed")
    await env.orders
      .prepare("insert into inbox (sender, subject) values (?, ?)")
      .bind(message.from, message.parsed.subject ?? "")
      .run()
    await message.forward("me@inbox.example", { "X-Ticket": "42" })
    await message.reply({
      subject: `Re: ${message.parsed.subject}`,
      text: "Your order ships tomorrow.",
    })
    // Or a whole MIME message, From the address the mail was sent to:
    // await message.reply(new EmailMessage(message.to, message.from, mime))
  },
}
```

In a TypeScript container, `withOpngw(worker)` serves the same module, and
`handleOpngw(req, { email })` or `opngwMiddleware({ email })` take the handler alone.

```go title="Container (Go)"
http.ListenAndServe(":8080", &opngw.Invocations{
    Email: func(ctx context.Context, m *opngw.EmailMessage) error {
        if m.Auth.DMARC == "fail" {
            m.SetReject("DMARC failed")
            return nil
        }
        if err := m.Forward("me@inbox.example", map[string]string{"X-Ticket": "42"}); err != nil {
            return err
        }
        return m.Reply(opngw.EmailReply{Subject: "Re: " + m.Subject, Text: "Your order ships tomorrow."})
    },
    Next: mux,
})
```

```python title="Container (Python)"
import opngw


def on_mail(message: opngw.EmailMessage) -> None:  # or async def
    if message.auth.dmarc == "fail":
        message.set_reject("DMARC failed")
        return
    message.forward("me@inbox.example", {"X-Ticket": "42"})
    message.reply(subject=f"Re: {message.subject}", text="Your order ships tomorrow.")


app = opngw.Invocations(email=on_mail).asgi(fastapi_app)  # or .wsgi(flask_app.wsgi_app)
```

Unlike Workers, `forward()` and `reply()` resolve once **recorded**, not on delivery: opngw
forwards and replies after the handler has returned. `forward()` refuses headers other than
`X-…` (and `X-Opngw-…`), a second `reply()` fails, and a reject drops everything else. Without an
`email` handler the call is answered `501`, which the sender sees as a temporary failure.

### Activity and metrics

`GET …/email/routing/activity` lists one entry per recipient for 30 days, newest first
(`domain`, `outcome`, `offset`, `limit`): envelope sender and recipient, the rule, the outcome
(`forwarded`, `dropped`, `rejected`, `handled`, `failed`, `bounced`), the reason, SPF, DKIM,
DMARC, TLS and the size. Subjects, headers and contents are never stored.
`GET …/email/routing/metrics?days=7` returns the totals per outcome and one row per day.

### What senders see

| Answer | When |
| --- | --- |
| `250` | Accepted (forwarded, dropped, handled) |
| `550 5.1.1` | No rule for the address |
| `550 5.7.1` | Not a receiving domain (no relaying), DMARC failure under `p=reject`, or `reject` of a handler |
| `451` | Temporary: a destination still waits for confirmation, the relay or the application failed |
| `552 5.3.4` | Larger than 25 MiB (or than the invocation limit for applications) |
| `452 4.5.3` | More than 50 recipients in one message |
| `421 4.7.0` | Too many messages (30 a minute) or connections from one address |

## Self-hosted installations

> [!NOTE]
> **Self-hosting:** email sending needs an upstream SMTP relay in `control.toml`; without it the
> email endpoints answer `503`. See [Configuration](../self-hosting/configuration.md#email-sending).
> Receiving needs `[email.routing]` and edges that listen on port 25; see
> [Configuration](../self-hosting/configuration.md#email-routing).
