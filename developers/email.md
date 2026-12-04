---
title: Send email
description: Verify a sending domain, create a sending key and send DKIM-signed transactional mail through the send API.
updated: 2026-12-04
audience: developers
tags: [email, dkim, spf, dmarc, smtp, api]
---

opngw sends transactional mail for your applications, like Cloudflare Email Sending
([ADR-0108](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0108-email-sending.md)):
you verify a domain once, your application sends through an HTTPS API with a sending key, and
opngw signs every message with the domain's DKIM key, queues it, retries temporary failures and
reports its status. Your domain's existing mail setup (Microsoft 365, Google Workspace or any
other provider) keeps working unchanged: opngw adds records under new names only.

## Add a sending domain

Add the domain you send from. It can be your main domain or a subdomain such as
`mail.example.com`:

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"domain": "example.com"}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/domains"
```

opngw creates a DKIM key for the domain (the private key stays in opngw's vault) and answers with
the domain's DNS plan, the records to create at your DNS provider:

```json
{
  "domain": "example.com",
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
  ]
}
```

Copy the records exactly as listed; the SPF value names the servers that deliver your mail.

| Record | Why |
| --- | --- |
| **DKIM** | Receivers check the signature of every message against this key. The selector is new, so it never touches a DKIM key of your mail provider. |
| **Return-path SPF** | Bounces go to `opngw-bounce.<domain>`, and SPF is checked for that name. Your domain's own SPF record stays as it is. |
| **Return-path MX** | Optional; where bounces are delivered. |
| **DMARC** | Only if your domain has no DMARC record yet. If it has one, keep it: opngw's DKIM signature aligns with it. |

> [!IMPORTANT]
> opngw never asks you to change records at your domain's apex: no new SPF record, no MX change.
> If the return-path name already holds a different SPF record, verification reports a
> `conflict`; opngw does not add a second SPF record, because two SPF records at one name break
> SPF.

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
> automatic DNS through your DNS provider, a suppression list for bounces and complaints, delivery
> events with webhooks, and email in the console.

## Self-hosted installations

> [!NOTE]
> **Self-hosting:** email sending needs an upstream SMTP relay in `control.toml`; without it the
> email endpoints answer `503`. See [Configuration](../self-hosting/configuration.md#email-sending).
