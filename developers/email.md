---
title: Send and receive email
description: Verify a domain, send DKIM-signed transactional mail with Cloudflare Email Service's API and send_email binding, and receive mail at the domain with routing rules, verified forwarding and email() handlers.
updated: 2026-12-07
audience: developers
tags: [email, dkim, spf, dmarc, smtp, api, routing, mx, srs, suppressions, cloudflare]
---

opngw sends transactional mail for your applications, like Cloudflare Email Sending
([ADR-0108](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0108-email-sending.md)):
you verify a domain once, your application sends through an HTTPS API with a sending key or
through an `email` binding, and opngw signs every message with the domain's DKIM key, queues it,
retries temporary failures and reports its status. The send API, its errors, the suppression API
and the binding are Cloudflare Email Service's
([ADR-0117](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0117-email-sending-cloudflare-parity.md)):
code written for Cloudflare's REST API or `send_email` binding runs with the base URL and the
credential changed. Your domain's existing mail setup (Microsoft 365, Google Workspace or any
other provider) keeps working unchanged: opngw adds records under new names only.

opngw also receives mail for the domain, like Cloudflare Email Routing
([ADR-0111](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0111-email-routing.md)):
see [Receive email](#receive-email) below. Both use the same domain and the same verification.

In the tenant console, everything is under **Email**: domains with their DNS records, sending
keys, routing rules, destination addresses and the activity of routed mail.

## Onboard a domain in one flow

The quickest way, like Cloudflare's `wrangler email sending enable` and its dashboard flow
([ADR-0133](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0133-email-domain-onboarding.md)):
one call adds the domain for sending, routing or both, creates its DNS records through one of
the tenant's DNS providers (or returns them for you to create), and one verification then covers
sending and routing.

```sh
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "contoso.example", "purpose": "both", "dns": "auto", "routing_subdomain": "in"}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/onboarding"
# once the records have propagated:
curl -X POST -H "authorization: Bearer $OPNGW_TOKEN" \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/onboarding/contoso.example/verify"
```

With the [CLI](cli.md):

```sh
opngw email domains enable contoso.example --purpose both --dns auto --routing-subdomain in
opngw email domains verify contoso.example
opngw email domains status contoso.example     # steps, records, what to do next
```

| Field | |
| --- | --- |
| `name` | The domain: a zone or a subdomain of one. Give `zone` as well for a subdomain (`{"name": "mail.example.com", "zone": "example.com"}`). |
| `purpose` | `sending` (default), `routing` (receive only; sending from the domain stays off) or `both`. |
| `dns` | `auto`: opngw creates the records through a DNS provider (Cloudflare, Technitium or Hetzner); `manual`: the answer's `records` are for you to create. Default `auto` with `provider_id` or when the domain already uses a provider, else `manual`. |
| `provider_id` | The DNS provider of `auto`; default the tenant's only provider that manages records (`422 dns_provider_required` names the candidates when there are several). |
| `routing_subdomain` | Receive at `<label>.<name>` instead of the domain itself: the way to receive next to Microsoft 365, Exchange or Google Workspace at the apex. |
| `takeover_apex` | Receive at a name whose MX records point at another provider. opngw still never changes those records. |
| `verify` | Verify right away. |

The answer is the domain's onboarding: `status` (`pending`, `action_required` or `active`),
`steps` (`domain`, `dns`, `verification`, `sending`, `routing`, each `done`, `pending`,
`action_required`, `failed` or `skipped`, with a `code` and a `detail`), `next` (what to do now),
`records` (every record the purpose needs, with the last check), `dns` (mode, provider, the
tenant's providers to choose from, and what this call created) and the `sending` and `routing`
views described below. `GET …/email/onboarding/{domain}` returns it at any time, also for a
domain added the other way.

Running the same request again is safe: the domain is not added twice, records opngw created are
not created again, missing ones are retried, and nothing is ever turned off. The same rules as
everywhere apply: opngw only adds records under names it owns and never edits the zone's other
mail records. When Microsoft 365 or another provider receives mail at the apex and no
`routing_subdomain` is set, the `routing` step is `action_required` with the code `foreign_mx`
and a suggested subdomain; sending works at once.

In the console, **Email → Add domain** is this flow as a wizard in four steps; each step has
its own URL (`…/email/new?domain=<domain>&step=dns|records|verify`), so a wizard left halfway
reopens where it stopped:

1. *Name and purpose*: the zone (your organization's domains as suggestions) and an optional
   subdomain; *Sending*, *Receiving* or *Sending and receiving*; for receiving, an optional
   subdomain to receive at and whether to receive where another provider's MX records are.
2. *DNS*: *Automatic via* one of the tenant's Cloudflare, Technitium or Hetzner providers, or *Manual*.
   Submitting this step adds the domain (and, with a provider, creates the records).
3. *Records and plan*: every record the purpose needs with its last check, each value with a copy
   button and *Copy all records* as zone file lines for manual DNS; with automatic DNS, what the
   provider did (create, exists, managed, update, conflict) and the records it did not take, with
   *Apply again* to retry and *Change DNS* to switch between a provider and manual.
4. *Verify*: the steps `domain`, `dns`, `verification`, `sending` and `routing` with their status
   and reason, and what to do next. *Verify* can be run as often as needed until the domain is
   *Active*.

A domain's page links to its wizard (**Onboarding**), also for domains added before the wizard.

The sections below describe the individual steps the flow combines.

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

`{"domain": "example.com"}` works as well (the domain is then its own zone). With the
[CLI](cli.md), like `wrangler email sending enable`:

```sh
opngw email sending enable mail.example.com --zone example.com   # prints the DNS records
opngw email sending dns mail.example.com                          # the records and their check
```

In the console, **Email → Add domain** asks for the same in the wizard's first step (see
[Onboard a domain in one flow](#onboard-a-domain-in-one-flow)): the zone, with your
organization's domains as suggestions, and the subdomain — leave it blank for the top level.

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
      "value": "v=spf1 <sending-servers> -all", "required": true, "status": "unchecked" },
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
| TXT | `opngw-bounce.contoso.example` | `v=spf1 <sending-servers> -all` |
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
back to `pending` and stops sending until the record is back. `opngw email sending verify
example.com` does the same, and `opngw email sending enable example.com --verify` adds and checks
in one step.

### Turn sending off and on

Each sending domain has two settings, shown in its view and changed with `PATCH`:

| Setting | |
| --- | --- |
| `enabled` | `true` by default. `false` refuses every message from the domain (`403`, code `10203`; `E_SENDER_DOMAIN_NOT_AVAILABLE` in a binding) and keeps the domain, its DKIM key and its records. |
| `drop_suppressed_recipients` | `false` by default; see [Suppression list](#suppression-list). |

```sh
curl -X PATCH -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"enabled": false}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/domains/example.com"
```

```sh
opngw email sending disable example.com            # asks first; --force does not
opngw email sending enable example.com             # on again
opngw email sending status example.com --drop-suppressed-recipients on
opngw email sending list
```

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

The key reaches only the send and message endpoints of its tenant (`…/email/sending/send`,
`…/email/sending/send_raw`, `…/email/messages`), not the suppression list. Revoke it with
`DELETE …/email/keys/{id}`.

## Send a message

The send API is Cloudflare's Email Sending API: a Cloudflare *account* is an opngw *tenant*, so
`POST /accounts/{account_id}/email/sending/send` becomes
`POST /api/v1/tenants/{tenant}/email/sending/send`
([ADR-0117](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0117-email-sending-cloudflare-parity.md)).
Code written for Cloudflare's REST API runs with the base URL and the credential changed:

```sh
curl -X POST "https://app.opngw.com/api/v1/tenants/$TENANT/email/sending/send" \
  -H "authorization: Bearer $OPNGW_MAIL_KEY" \
  -H 'content-type: application/json' \
  -H 'idempotency-key: order-1042-confirmation' \
  -d '{
    "from": {"address": "noreply@example.com", "name": "Shop"},
    "to": "mara@customer.example",
    "subject": "Your order 1042",
    "text": "Thanks for your order.",
    "html": "<p>Thanks for your order.</p>",
    "headers": { "X-Order": "1042" }
  }'
```

```ts title="send.ts"
const response = await fetch(`https://app.opngw.com/api/v1/tenants/${tenant}/email/sending/send`, {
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
const { success, result, errors } = await response.json()
// result: { message_id: "<…@example.com>", queued: [order.email], … }
```

The body is Cloudflare's `EmailBuilder`:

| Field | |
| --- | --- |
| `from` | `"noreply@example.com"`, `"Shop <noreply@example.com>"` or `{"address", "name"}`; on a verified domain and allowed for the key |
| `to`, `cc`, `bcc` | One address (string or object) or an array of them; at least one recipient in the three, at most 50 distinct addresses together. `bcc` never appears in the headers. |
| `reply_to` | Optional address, string or object |
| `subject` | 1–998 characters |
| `text`, `html` | One or both, not empty; with both, mail clients pick the best part |
| `headers` | Optional custom headers, see [Limits and errors](#limits-and-errors) |
| `attachments` | Optional, at most 32, see [Attachments and raw messages](#attachments-and-raw-messages) |
| `unsubscribe` | opngw: `true` adds a one-click unsubscribe link for a single recipient ([Suppression list](#suppression-list)) |

Address objects also take `email` instead of `address` (the shape of the Workers binding), so a
body built for either API works on both.

The answer is `200` with Cloudflare's envelope:

```json
{
  "success": true, "errors": [], "messages": [],
  "result": {
    "message_id": "<0193b2c4e5f64a7b8c9d0e1f2a3b4c5d@example.com>",
    "delivered": [],
    "queued": ["mara@customer.example"],
    "permanent_bounces": [],
    "suppressed_recipients": []
  }
}
```

`message_id` is the message's `Message-ID` header. opngw answers before delivery: it queues every
message and delivers it in the background, so the accepted recipients are in `queued`, and
`delivered` and `permanent_bounces` are always empty at send time (Cloudflare fills them only when
its own delivery finished within the request). Delivery results arrive as
[events and webhooks](#delivery-events-metrics-and-webhooks). `suppressed_recipients` lists the
recipients dropped because they are suppressed, when the domain
[drops them](#suppression-list) instead of failing.

### Idempotency

Send an `Idempotency-Key` header (1–255 characters, an opngw extension) to make retries safe:
within 24 hours, the same request with the same key answers the first result again with
`Idempotent-Replayed: true` instead of sending again. The same key with a different body is a
`409` (code `10001`).

## Delivery status

```sh
curl -H "authorization: Bearer $OPNGW_MAIL_KEY" \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/messages/$MESSAGE"
```

`$MESSAGE` is opngw's message id or the `message_id` of the send answer (the `Message-ID`,
`<…@example.com>`, URL-encoded). This call and the list below are opngw's activity log;
Cloudflare has no equivalent.

| Status | Meaning |
| --- | --- |
| `queued` | Waiting for its first attempt. |
| `deferred` | A temporary failure (`last_error`, per recipient); the next attempt is at `next_attempt_at`. opngw delivers itself and tries again after 1, 2, 4, 8 … minutes (at most every 4 hours) for up to 5 days, only for the recipients still waiting. |
| `sent` | Every recipient has an outcome and at least one recipient's mail server accepted it (`delivered` events per recipient); bounces of the others are `bounced` events. |
| `failed` | Every recipient bounced, the message was still waiting after 5 days, or its domain is no longer verified (`last_error`). |

Installations that deliver through an upstream relay instead (a self-hosting option) use `sent`
for "the relay took it" and retry after 1 and 5 minutes, then 15 minutes, 1, 3, 6 and 12 hours.

`GET …/email/messages` lists messages, newest first (`offset`, `limit`); a sending key sees only
the messages it sent. Sent and failed messages stay in the list for 30 days. The content of a
message is deleted as soon as it is sent or has failed; opngw keeps only the addresses, size and
status.

## Limits and errors

| Limit | Value |
| --- | --- |
| Message size | 25 MiB after encoding (requests may be twice that for base64 and JSON escaping) |
| Recipients | 50: `to`, `cc` and `bcc` together |
| Attachments | 32 |
| Subject | 1–998 characters |
| Rate | 60 messages per minute and tenant (short bursts up to that many) |
| Queue | 1,000 messages of the tenant waiting |

Custom `headers` follow Cloudflare's rules. Allowed are any `X-…` name (at most 100 bytes;
`X-Opngw-…` is reserved) and `In-Reply-To`, `References`, `Thread-Index`, `Thread-Topic`,
`List-Unsubscribe` (`<https://…>` and/or `<mailto:…>` only), `List-Unsubscribe-Post` (exactly
`List-Unsubscribe=One-Click`, with an HTTPS `List-Unsubscribe`), `List-Id`, `List-Archive`,
`List-Help`, `List-Owner`, `List-Post`, `List-Subscribe`, `Precedence` (`bulk`, `list`, `junk`),
`Auto-Submitted`, `Content-Language`, `Keywords`, `Comments`, `Importance` (`high`, `normal`,
`low`), `Priority` (`normal`, `non-urgent`, `urgent`), `Sensitivity` (`personal`, `private`,
`company-confidential`), `Organization`, `Require-Recipient-Valid-Since`, `Expires`, `Reply-By`,
`Archived-At` and `OTP-Token`. `From`, `To`, `Cc`, `Bcc`, `Subject` and `Reply-To` belong in the
fields of the body; headers opngw sets itself (`Date`, `Message-ID`, `Content-Type`,
`DKIM-Signature`, …) and any other name are refused. Values are UTF-8, 1–2,048 bytes, without line
breaks; all custom headers together at most 16 KB and at most 20 of them not `X-…`. One header
that breaks a rule refuses the whole message.

Errors use Cloudflare's envelope with its numeric codes; opngw adds `detail`, the reason for
people:

```json
{
  "success": false,
  "errors": [{
    "code": 10205,
    "message": "email.sending.error.email.recipient_suppressed",
    "detail": "on the suppression list: mara@customer.example"
  }],
  "messages": [], "result": null
}
```

| HTTP | Code | When |
| --- | --- | --- |
| `400` | `10001` | Malformed body, a bad address, no `text` or `html`, the subject, more than 50 recipients or 32 attachments, a header rule |
| `400` | `10200` | The message is larger than 25 MiB (or the installation's lower limit) |
| `400` | `10202` | A raw message is unreadable or has no `From` |
| `400` | `10205` | A recipient is on the [suppression list](#suppression-list) |
| `401` | `10101` | Missing, unknown or revoked key |
| `403` | `10102` | The key may not send from this address, or the member lacks the permission |
| `403` | `10203` | Sending is [turned off](#turn-sending-off-and-on) for the domain |
| `403` | `10204` | The `from` domain is not a sending domain of the tenant |
| `409` | `10206` | The domain is added, but its DNS records are not verified yet |
| `409` | `10001` | The idempotency key was used for a different body |
| `429` | `10004` | More than 60 messages per minute, or 1,000 messages waiting; wait `Retry-After` seconds |
| `500` | `10002` | Unexpected error |

Every send is in the tenant's audit log as `email.send`, with the From address, the number of
recipients and the size, never the subject or the content.

## Send from an application: the email binding

An application sends without holding a key through an `email` binding, Cloudflare's
`send_email` binding. Declare it in the manifest:

```yaml title="opngw.yaml"
resources:
  mail:
    kind: email
    allowed_sender_addresses: [noreply@example.com]   # addresses, or a domain for any address there
    allowed_destination_addresses: [ops@example.com]  # or destination_address: ops@example.com
```

| Field | |
| --- | --- |
| `allowed_sender_addresses` | The From addresses (or whole domains) the binding may use. Without it: any address on a verified sending domain of the tenant. |
| `destination_address` | One fixed recipient: every message goes to exactly this address. |
| `allowed_destination_addresses` | The only recipients messages may go to. Not together with `destination_address`. |

Without any field the binding sends to anyone, from any verified domain of the tenant. The
deployment generates the environment's email token; only the runner's bindings proxy holds it,
no component sees it. Each list holds at most 100 entries.

`send` takes Cloudflare's message builder (`from`, `to`, `cc`, `bcc`, `replyTo`, `subject`,
`text`, `html`, `headers`, `attachments`) or a raw MIME message, and answers `{ messageId }`.
Workers code that sends through a `send_email` binding runs unchanged:

```ts example
import { email, EmailSendError } from "@opngw/sdk"
import { EmailMessage } from "cloudflare:email" // in isolates (Workers projects)

const mail = email("mail") // in an isolate: env.mail

try {
  const { messageId } = await mail.send({
    from: { email: "noreply@example.com", name: "Shop" },
    to: "ops@example.com",
    subject: "Disk almost full",
    text: "Volume data is at 91 %.",
    html: "<p>Volume <b>data</b> is at 91 %.</p>",
    attachments: [
      { content: csv, filename: "usage.csv", type: "text/csv", disposition: "attachment" },
    ],
    idempotencyKey: `disk-alert-${day}`, // opngw
  })
  const { status, events } = await mail.status(messageId) // opngw: "queued", "sent", …
} catch (e) {
  if (e instanceof EmailSendError && e.code === "E_RATE_LIMIT_EXCEEDED") {
    // wait e.retryAfter seconds, then try again
  }
}

// A raw MIME message: Cloudflare's EmailMessage, sent as it is.
await env.mail.send(new EmailMessage("noreply@example.com", "ops@example.com", rawMime))
```

```go example
mail, err := env.Email("mail")
if err != nil {
    return err
}
sent, err := mail.Send(ctx, &opngw.EmailMessageBuilder{
    From:    opngw.EmailAddress{Email: "noreply@example.com", Name: "Shop"},
    To:      opngw.Addresses("ops@example.com"),
    Subject: "Disk almost full",
    Text:    "Volume data is at 91 %.",
    HTML:    "<p>Volume <b>data</b> is at 91 %.</p>",
    Attachments: []opngw.Attachment{
        {Content: csv, Filename: "usage.csv", Type: "text/csv"},
    },
    IdempotencyKey: "disk-alert-" + day, // opngw
})
var e *opngw.Error
if errors.As(err, &e) && e.Code == "E_RATE_LIMIT_EXCEEDED" {
    time.Sleep(e.RetryAfter) // then try again
} else if err != nil {
    return err
}

// A raw MIME message; From must be the address of its From header.
_, err = mail.Send(ctx, &opngw.RawEmail{From: "noreply@example.com", To: []string{"ops@example.com"}, Raw: rawMime})

status, err := mail.Status(ctx, sent.MessageID) // opngw: status.Status, status.Events
```

```py example
from opngw import Attachment, EmailAddress, EmailMessageBuilder, EmailSendError, RawEmail

mail = env.email("mail")

try:
    sent = mail.send(EmailMessageBuilder(
        from_=EmailAddress("noreply@example.com", "Shop"),
        to="ops@example.com",
        subject="Disk almost full",
        text="Volume data is at 91 %.",
        html="<p>Volume <b>data</b> is at 91 %.</p>",
        attachments=[Attachment(csv, "usage.csv", "text/csv")],
        idempotency_key=f"disk-alert-{day}",  # opngw
    ))
except EmailSendError as e:
    if e.code != "E_RATE_LIMIT_EXCEEDED":
        raise
    ...  # wait e.retry_after seconds, then try again

# A raw MIME message; send_raw(from_, to, raw) does the same.
mail.send(RawEmail(from_="noreply@example.com", to="ops@example.com", raw=raw_mime))

status = mail.status(sent.message_id)  # opngw: status.status, status.events
```

```rs example
use opngw::{Attachment, EmailAddress, EmailMessageBuilder, RawEmail};

let mail = env.email("mail")?;

let sent = match mail
    .send(
        EmailMessageBuilder::new(EmailAddress::named("noreply@example.com", "Shop"), "Disk almost full")
            .to("ops@example.com")
            .text("Volume data is at 91 %.")
            .html("<p>Volume <b>data</b> is at 91 %.</p>")
            .attachment(Attachment::new(csv, "usage.csv", "text/csv"))
            .idempotency_key(format!("disk-alert-{day}")), // opngw
    )
    .await
{
    Ok(sent) => sent, // sent.message_id: "<…@example.com>"
    Err(e) if e.code() == "E_RATE_LIMIT_EXCEEDED" => {
        // wait e.retry_after(), then try again
        return Err(e);
    }
    Err(e) => return Err(e),
};

// A raw MIME message; From must be the address of its From header.
mail.send(RawEmail::new("noreply@example.com", ["ops@example.com"], raw_mime))
    .await?;

let status = mail.status(&sent.message_id).await?; // opngw: status.status, status.events
```

```cs example
using Opngw.Sdk;

var mail = env.Email("mail");

try
{
    var sent = await mail.SendAsync(new EmailMessageBuilder
    {
        From = new EmailAddress("noreply@example.com", "Shop"),
        To = ["ops@example.com"],
        Subject = "Disk almost full",
        Text = "Volume data is at 91 %.",
        Html = "<p>Volume <b>data</b> is at 91 %.</p>",
        Attachments = [new Attachment(csv, "usage.csv", "text/csv")],
    }, idempotencyKey: $"disk-alert-{day}"); // opngw
    var status = await mail.StatusAsync(sent.MessageId); // opngw: status.Status, status.Events
}
catch (EmailSendException e) when (e.Code == "E_RATE_LIMIT_EXCEEDED")
{
    // wait e.RetryAfter, then try again
}

// A raw MIME message; From must be the address of its From header.
await mail.SendRawAsync("noreply@example.com", ["ops@example.com"], rawMime);
```

```java example
import com.opngw.sdk.*;

EmailBinding mail = env.email("mail");

try {
  EmailSendResult sent = mail.send(new EmailMessageBuilder()
      .from(new EmailAddress("noreply@example.com", "Shop"))
      .to("ops@example.com")
      .subject("Disk almost full")
      .text("Volume data is at 91 %.")
      .html("<p>Volume <b>data</b> is at 91 %.</p>")
      .attachment(Attachment.of(csv, "usage.csv", "text/csv"))
      .idempotencyKey("disk-alert-" + day)); // opngw
  EmailStatus status = mail.status(sent.messageId()); // opngw: status.status(), status.events()
} catch (EmailSendException e) {
  if (!e.code().equals("E_RATE_LIMIT_EXCEEDED")) throw e;
  // wait e.retryAfter() (an Optional<Duration>), then try again
}

// A raw MIME message; From must be the address of its From header.
mail.sendRaw("noreply@example.com", List.of("ops@example.com"), rawMime);
```

Addresses are a string or an address with `email` and `name`; `to`, `cc` and `bcc` take one
address or a list. Attachment content is bytes, or a string that is base64 already. `status`
takes the `messageId` (or opngw's id). opngw's extras are the idempotency key, `unsubscribe` and
`status`.

The binding goes through the same checks as the API: a verified From domain, the binding's
senders and destinations, the suppression list, the header rules, the size, rate and queue limits.
A refusal is an error whose code is Cloudflare's:

| Code | When |
| --- | --- |
| `E_VALIDATION_ERROR` | The message is malformed (a bad address, no `text` or `html`, the subject), or the idempotency key was used for a different message |
| `E_FIELD_MISSING` | A raw message has no `From` |
| `E_TOO_MANY_RECIPIENTS`, `E_TOO_MANY_ATTACHMENTS` | More than 50 recipients or 32 attachments |
| `E_CONTENT_TOO_LARGE` | The message is larger than 25 MiB |
| `E_HEADER_NOT_ALLOWED`, `E_HEADER_USE_API_FIELD`, `E_HEADER_VALUE_INVALID`, `E_HEADER_VALUE_TOO_LONG`, `E_HEADER_NAME_INVALID`, `E_HEADERS_TOO_LARGE`, `E_HEADERS_TOO_MANY` | A [header rule](#limits-and-errors) |
| `E_SENDER_NOT_VERIFIED` | The binding may not send from this address |
| `E_RECIPIENT_NOT_ALLOWED` | The binding may not send to a recipient |
| `E_RECIPIENT_SUPPRESSED` | A recipient is on the suppression list |
| `E_SENDER_DOMAIN_NOT_AVAILABLE` | The `from` domain is not a sending domain of the tenant, or sending is turned off for it |
| `E_EMAIL_SENDING_NOT_READY` | The domain's DNS records are not verified yet |
| `E_SENDER_DOMAIN_NOT_CONFIGURED` | Email sending is not set up on the installation |
| `E_RATE_LIMIT_EXCEEDED` | Rate or queue limit; the error carries the `Retry-After` seconds |
| `E_INTERNAL_SERVER_ERROR` | Unexpected error |

The SDKs raise them as `EmailSendError` (TypeScript and Python, `code` and
`retryAfter`/`retry_after`), an `*opngw.Error` in the category `opngw.ErrEmail` (Go, `Code`,
`RetryAfter`; `E_RATE_LIMIT_EXCEEDED` also matches `opngw.ErrRateLimited`), an `Error` of
`ErrorKind::Email` (Rust, `code()`, `retry_after()`) or an `EmailSendException` (C# `Code`,
`RetryAfter`; Java `code()`, `retryAfter()`). A message that does not match the interface (no
recipient, an attachment without `filename` or `type`) fails before any request: a `TypeError`
without a code in TypeScript and Python, `ErrInvalid` in Go, `ErrorKind::Invalid` in Rust, an
`ArgumentException` in C#, an `IllegalArgumentException` in Java. In the local dev runtime the
binding applies the same checks and codes and writes every message as an `.eml` file.

## Attachments and raw messages

`attachments` holds up to 32 entries of Cloudflare's shape: `content` (base64), `filename`,
`type` (the media type) and `disposition`, either `"attachment"` or `"inline"` with a
`content_id` for images the HTML shows as `cid:`:

```json
"attachments": [
  { "content": "iVBORw0KGgo…", "filename": "logo.png", "type": "image/png",
    "disposition": "inline", "content_id": "logo" },
  { "content": "JVBERi0xLjcK…", "filename": "invoice.pdf", "type": "application/pdf",
    "disposition": "attachment" }
]
```

A raw MIME message you built yourself goes to `send_raw`, Cloudflare's `SendRawRequest`: `from`
and `recipients` are the envelope, `mime_message` the message as text (not base64), nothing else:

```sh
curl -X POST "https://app.opngw.com/api/v1/tenants/$TENANT/email/sending/send_raw" \
  -H "authorization: Bearer $OPNGW_MAIL_KEY" -H 'content-type: application/json' \
  -d "$(jq -n --rawfile mime message.eml \
        '{from: "noreply@example.com", recipients: ["ops@example.com"], mime_message: $mime}')"
```

`from` must be the address of the message's `From` header. The answer, limits and errors are those
of `send`, except the header rules, which a raw message is not held to: opngw removes `Bcc`,
`Return-Path` and old `DKIM-Signature` fields, adds `Message-ID` and `Date` if they are missing,
and signs the rest as it is.

## SMTP submission

For software that only speaks SMTP, create a sending key with **Also for SMTP** (it belongs to an
application). It gets an SMTP username; the key is the password:

```sh
curl -X POST "https://app.opngw.com/api/v1/tenants/$TENANT/email/keys" \
  -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"name": "legacy-app", "allowed_from": ["example.com"], "smtp": true, "application_id": "'$APP'"}'
# { "smtp_username": "opngw-smtp-3f9c0a1b2d", "secret": "opngw_mail_…", … }
```

| Setting | |
| --- | --- |
| Host | `smtp.opngw` (opngw's private service name) |
| Port | `587` with STARTTLS, or `465` with TLS |
| Authentication | `PLAIN` or `LOGIN`, only after TLS |
| Username / password | `smtp_username` / the key |

The message goes through the same checks, limits and audit as the HTTPS API, and follows the
domain's setting for suppressed recipients; the SMTP answer names the refusal (`550 5.7.1` sender
not allowed, `550 5.1.1` suppressed recipient, `451 4.7.0` rate limit, `552 5.3.4` too large,
`452 4.5.3` too many recipients). `smtp.opngw` is never a public MX: it resolves only inside
opngw, through the internal DNS of your application's containers. If your installation does not
publish it there, your operator gives you the host to use instead.

## Suppression list

Bounces, complaints and one-click unsubscribes put an address on the suppression list
automatically, as Cloudflare's Email Service does, so a send to it does not hurt the domain's
reputation. Like Cloudflare, each entry has a **scope**: `{"type": "account"}` covers every
sending domain of the tenant, `{"type": "sending_domain", "value": "mail.example.com"}` only
messages from that domain (exactly that name: `example.com` does not cover `mail.example.com`).

| Cause | Reason | Scope | Expires (`expires_at`) |
| --- | --- | --- | --- |
| Mailbox or domain does not exist (`5.1.1`, `5.1.2`, `5.1.10` null MX …) | `hard_bounce` | sending domain | never |
| Recipient still unavailable after 5 days of retries | `hard_bounce` | sending domain | never |
| Another permanent failure about the address (`5.x.x`) | `hard_bounce` | sending domain | after 7 days |
| Mailbox full (`5.2.2`, `4.2.2`) | `soft_bounce` | sending domain | after 24 hours |
| Message too large (`5.3.4`), policy or content (`5.7.x`) | not suppressed: about the message | | |
| Spam complaint (feedback report) | `complaint` | sending domain | never |
| One-click unsubscribe | `manual`, note `one-click unsubscribe` | account | never |
| Added by you | `manual` | account unless you give one | as you set it |
| Added by the installation's operator | `policy` (`read_only`) | as set | as set |

A recipient is checked against the `account` entries and the entries of the message's `from`
domain, at send time and again before each delivery attempt. An expired entry no longer
suppresses; a new bounce only ever extends an entry. Send `"unsubscribe": true` with a message to
a single recipient and opngw adds a one-click unsubscribe link (RFC 8058, `List-Unsubscribe` and
`List-Unsubscribe-Post`); a click in the mail client suppresses the address.

What a suppressed recipient does to a send is a setting of each sending domain,
`drop_suppressed_recipients`:

- **Off** (the default): the send fails with `10205` (`E_RECIPIENT_SUPPRESSED`).
- **On**: suppressed recipients are removed (one `suppressed` event each) and listed in the
  answer's `suppressed_recipients`, and the rest is sent; if nobody remains, `10205`.

```sh
curl -X PATCH -H "authorization: Bearer $OPNGW_TOKEN" -H 'content-type: application/json' \
  -d '{"drop_suppressed_recipients": true}' \
  "https://app.opngw.com/api/v1/tenants/$TENANT/email/domains/example.com"
```

### Manage suppressions

The suppression API is Cloudflare's, for members (sessions and management tokens), not sending
keys, under `/api/v1/tenants/{tenant}/email/sending/suppressions`:

```sh
S="https://app.opngw.com/api/v1/tenants/$TENANT/email/sending/suppressions"
curl -H "authorization: Bearer $OPNGW_TOKEN" "$S?reason=hard_bounce&scope_type=sending_domain&scope_value=example.com"
curl -X POST "$S" -d '{"email": "someone@example.org", "note": "asked by phone"}'      # account-wide
curl -X POST "$S" -d '{"email": "someone@example.org",
                      "scope": {"type": "sending_domain", "value": "example.com"},
                      "expires_at": "2027-01-01T00:00:00Z"}'
curl -X PATCH "$S/$ID" -d '{"expires_at": null, "note": ""}'                          # permanent, no note
curl -X DELETE "$S/$ID"                                                                # send again
curl -X POST "$S/bulk" -d '{"items": [{"email": "a@example.org"}, {"email": "b@example.org"}]}'
```

| Call | |
| --- | --- |
| `GET suppressions` | Newest first, 100 per page (`per_page` up to 1,000, `cursor` from `result_info.next_cursor`); filters `email`, `reason`, `scope_type`, `scope_value` (needs `scope_type=sending_domain`) and `search` (an exact address, or `user@` for that user on every domain) |
| `GET suppressions/{id}` | One entry |
| `POST suppressions` | `{email, scope?, note?, expires_at?}` → `{id, scope}`; the scope defaults to `account`; an existing entry of the address and scope is replaced (reason `manual`) |
| `PATCH suppressions/{id}` | `{note?, expires_at?}` → the entry; `expires_at: null` makes it permanent, `note: ""` clears the note; the scope cannot change (`scope_immutable`) |
| `DELETE suppressions/{id}` | → `{id, scope}` |
| `POST suppressions/bulk` | `{items: [...]}`, at most 1,000 items and 10 imports a minute → counts (`total`, `processed`, `deduplicated`, `invalid`, `skipped`, `errors`) and one result per item (`index`, `status`, `id`, `error`) |

An entry has `id`, `email`, `reason` (`manual`, `complaint`, `hard_bounce`, `soft_bounce`,
`policy`), `scope`, `note` (up to 1,000 characters), `created_at`, `expires_at` (`null`: never)
and `read_only`; opngw adds `detail` (the delivery diagnostic) and `message_id` (the message that
caused it). Read-only `policy` entries cannot be changed or deleted (`403`). Scope values are
lowercased without a trailing dot, letters, digits, `.`, `-` and `_` (else `invalid_scope_value`).
Validation errors are `400` with code `10001` and Cloudflare's code word (`invalid_scope_value`,
`scope_value_requires_type`, `scope_immutable`) as `message`.

## Delivery events, metrics and webhooks

Every message has events: `queued`, `sent`, `deferred`, `failed`, `delivered`, `bounced`,
`complained`, `suppressed` and `unsubscribed`, with the recipient and a status detail, never
content. `delivered` means the recipient's mail server accepted the message (its reply is the
detail); `bounced` comes from a rejection during delivery or from a delivery status notification
that arrives later at the message's return path (`bounce-<id>@opngw-bounce.<domain>`), where
feedback reports (`complained`) arrive too.

```sh
curl ".../email/messages/$MESSAGE/events"
curl ".../email/events?type=bounced&domain=example.com&since=2026-12-01T00:00:00Z"
curl ".../email/metrics?days=30"   # per day and domain: sent, delivered, bounced, … and rates
```

Webhooks deliver events to your application, one event per request:

```sh
curl -X POST ".../email/webhooks" \
  -d '{"url": "https://shop.example.com/hooks/email", "events": ["bounced", "complained"]}'
# { "id": "…", "secret": "opngw_whsec_…" }   the secret is shown once
```

Each request carries `x-opngw-signature: t=<unix time>,v1=<hex>`, the HMAC-SHA-256 of
`<t>.<body>` with the secret, and `x-opngw-event-id`. Answer with a `2xx`; otherwise opngw tries
again after 1 and 5 minutes, then 30 minutes, 2, 6 and 12 hours. `POST …/webhooks/{id}/test`
sends a test event.

### Bounce notices

Like Cloudflare, a hard bounce also tells the sender: when recipients of a message bounce, opngw
mails one notice to the message's `from` address, from
`Mail Delivery System <mailer-daemon@<your-domain>>`, signed with the domain's DKIM key, with the
subject `Undelivered Mail Returned to Sender`. It names each bounced recipient with the
diagnostic and the original `Message-ID`, never the content. A notice is an ordinary queued
message with events (it does not count against the rate limit); a notice never causes another
notice, and none is sent while the sender address is suppressed for that domain.

## Automatic DNS

Instead of copying the records, let opngw create them through one of the tenant's DNS providers
(Cloudflare today). It is opt-in per domain and starts with a preview:

```sh
curl -X POST ".../email/domains/example.com/dns/preview" -d '{"provider_id": "'$PROVIDER'"}'
curl -X POST ".../email/domains/example.com/dns/apply"   -d '{"provider_id": "'$PROVIDER'"}'
curl -X POST ".../email/domains/example.com/dns/rollback"
```

| Preview action | |
| --- | --- |
| `create` | Nothing of this type at the name: opngw creates the record. |
| `exists` | The same record is already there. |
| `managed` | opngw created it and tracks its id. |
| `update` | opngw created it and the plan changed (for example the SPF mechanisms of the sending servers): updated by its id. |
| `conflict` | Another record of this type, a CNAME or NS at the name (for example a foreign SPF record): left alone; decide by hand. |

opngw never edits or deletes a record it did not create: rollback deletes only the record ids it
tracked, each after checking that it still holds what opngw wrote. A domain with tracked records
is deleted only after its rollback (`409 dns_records_tracked`). Verify the domain once the records
have propagated.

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

```cs title="Container (C#)"
app.UseOpngwInvocations(new Invocations // Opngw.Sdk.AspNetCore
{
    Email = (message, ct) =>
    {
        if (message.Auth.Dmarc == "fail") { message.SetReject("DMARC failed"); return Task.CompletedTask; }
        message.Forward("me@inbox.example", new Dictionary<string, string> { ["X-Ticket"] = "42" });
        message.Reply(new EmailReply { Subject = $"Re: {message.Subject}", Text = "Your order ships tomorrow." });
        return Task.CompletedTask;
    },
});
```

```java title="Container (Java)"
Invocations invocations = Invocations.builder()
    .email(message -> {
      if ("fail".equals(message.auth().dmarc())) { message.setReject("DMARC failed"); return; }
      message.forward("me@inbox.example", Map.of("X-Ticket", "42"));
      message.reply(EmailReply.of("Re: " + message.subject(), "Your order ships tomorrow."));
    })
    .build(); // InvocationsHttpHandler or InvocationsFilter in front of the application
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

## Deprecated endpoints

The endpoints of the first sending API keep working until opngw 0.3.0, when they are removed.
They answer with `Deprecation: true` and a `Link: <…>; rel="successor-version"` header naming the
replacement:

| Deprecated | Use instead |
| --- | --- |
| `POST /api/v1/tenants/{tenant}/email/messages` (`202` and the message, `{"error": …}` with string codes, a `raw` field) | `POST …/email/sending/send` and `…/email/sending/send_raw` |
| `GET`, `POST …/email/suppressions`, `DELETE …/email/suppressions/{address}` | `…/email/sending/suppressions` |
| The bindings API's `POST …/email/{name}/messages` | `…/email/{name}/send` and `…/email/{name}/send_raw` (the SDKs use them) |

The old send endpoint now has the new limits (25 MiB, 50 recipients, 32 attachments, the header
rules) and also takes attachments with `type` and address objects. The old suppression list shows
every entry; adding one creates a `manual` `account` entry, and deleting an address removes all of
its entries that are not read-only. The SDKs' previous message type (`OutgoingEmail`) is deprecated
the same way. `GET …/email/messages` and `…/email/messages/{id}` are not deprecated: they are
opngw's activity log.

## Self-hosted installations

> [!NOTE]
> **Self-hosting:** email sending needs `[email]` in `control.toml`; opngw delivers itself (its own
> MTA, which needs open outbound port 25 and reverse DNS for its addresses) or through an upstream
> relay; without `[email]` the email endpoints answer `503` (the send API `403`, code `10105`,
> `E_SENDER_DOMAIN_NOT_CONFIGURED` in a binding). The operator may set lower message size and
> recipient limits and turn bounce notices off. See
> [Configuration](../self-hosting/configuration.md#email-sending).
> Receiving needs `[email.routing]` and edges that listen on port 25; see
> [Configuration](../self-hosting/configuration.md#email-routing).
