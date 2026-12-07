---
title: Usage and billing
description: Show tenants what they use, sell plans with included requests and bandwidth, and collect payments through Stripe or Mollie without card data touching opngw.
updated: 2026-12-07
audience: administrators
tags: [billing, usage, plans, invoices, stripe, mollie, dunning]
---

Every installation meters what the gateways route: **requests and bytes per tenant and day**. Tenants
see their usage under **Settings → Usage & billing** in the console. If you run opngw for others, you
can switch **billing** on in the platform console: organizations get a plan, invoices follow each
month, and tenants pay on the hosted pages of **Stripe** or **Mollie**. Background:
[ADR-0110](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0110-usage-and-billing.md).

## What is metered

| Figure | Meaning |
|---|---|
| Requests | Every request a gateway routed to a tenant (also blocked or failed ones). |
| Bandwidth | Response body bytes sent to clients (bytes out). Plans bill this. |
| Data in | Request `Content-Length`s (bodies without one count 0). Shown, not billed. |

Gateways report the counters every few seconds with their usage report. Billing periods are
**calendar months in UTC**; an organization's usage is the sum over its tenants. The counters are kept
for 400 days and are not part of a [tenant export](tenant-export.md).

The API: `GET /api/tenants/{tenant}/billing?api-version=1` (current period, daily series) and
`GET /api/tenants/{tenant}/billing/usage?months=6&api-version=1` (totals per period).

## Switch billing on

Platform console → **Billing → Settings & provider**:

1. Set the **currency** (ISO 4217), the **payment term**, the **grace period** and how long an
   organization stays **read-only** before it is suspended.
2. Tick **Bill organizations**. While it is off, tenants only see their usage, no invoices are made
   and nothing is enforced. Plans and assignments can be prepared beforehand. Periods that ended
   before you switched billing on are never invoiced; the first invoice covers the month you switched
   it on.

## Plans

**Billing → Plans**. A plan has a monthly price and quotas:

| Quota | Effect |
|---|---|
| Included requests | Requests beyond it cost the price per million (rounded up per invoice). |
| Included bandwidth | GB out beyond it cost the price per GB (10^9 bytes, rounded up). |
| Routes | Creating a route beyond the limit is refused (`402 plan_limit`). |
| Nodes | Nodes running the organization's workloads; shown to the tenant, not enforced. |

Empty fields mean *nothing included* (requests, bandwidth) or *unlimited* (routes, nodes). One plan can
be the **default** for organizations without an assignment. A plan in use cannot be deleted;
**archive** it instead — organizations that have it keep it.

Assign plans under **Billing → Organizations** (row menu → *Assign plan*). The list also shows each
organization's payment state, payment method and the current period's usage.

## Payment provider

Connect **Stripe** or **Mollie** under **Billing → Settings & provider**. The key is sealed with the
vault (`[pki]` is required) and never shown again; a test key (`sk_test_…`, `test_…`) works with the
providers' sandboxes.

- **Stripe:** a secret or restricted key and the **endpoint signing secret** (`whsec_…`). Add the
  **webhook URL** shown on the page as an endpoint in the Stripe dashboard with the events
  `checkout.session.completed`, `invoice.paid` and `invoice.payment_failed`. Every webhook's
  signature is checked (and must be at most five minutes old).
- **Mollie:** an API key. Payments carry the webhook URL themselves; Mollie's payment webhooks only
  name the payment, so opngw reads it back over the API before acting. If you use Mollie's signed
  webhooks, add their secret and the signature is required too.

The webhook URL lives on the tenant console (`/api/billing/webhook/<token>`), which passes the body
unchanged to the control plane. The token in it is random; keep the URL to yourself.

**No card data touches opngw.** Tenants add or change their payment method on the provider's pages:
Stripe Checkout (setup) and the Stripe customer portal; for Mollie a small first payment (0.01) that
creates a mandate — Mollie has no customer portal, so *Manage* starts a new mandate.

## Invoices

On the first run after a month ends (the billing job runs every five minutes) each organization with
a plan gets an invoice: the plan price and a line per overage. Invoices of 0 are not made. Lines,
plan name and currency are copied in, so later plan changes do not change issued invoices. Numbers
look like `INV-202612-00001`.

opngw then hands the invoice to the provider: Stripe creates and finalizes an invoice charged to the
default payment method (its hosted invoice page is linked); Mollie charges the mandate, or without
one creates a payment link. Without a provider or customer the invoice stays open and the tenant is
asked for a payment method. Status comes back by webhook: **paid** or **payment failed**.

Under **Billing → Organizations → Invoices** you can mark an invoice **paid** (for example a bank
transfer) or **void** it.

## Dunning

The oldest unpaid invoice is overdue from its due date or its first failed payment, whichever is
earlier:

| Overdue | State | Effect |
|---|---|---|
| — | Paid up | — |
| within the grace period | Overdue | A banner in the tenant console |
| then for the read-only days | Read-only | The tenant API refuses changes (`402 billing_read_only`); paying stays possible |
| beyond | Suspended | Read-only, and the gateways stop serving the organization's tenants |

**Nothing is deleted in any state**: configuration, deployments, data and keys stay. A payment (or
marking the invoice paid) lifts the state at once and the gateways serve everything again. State
changes are in the audit log (`billing.state`). The platform console is never restricted.

Deleting an organization ends its billing: see
[Delete an organization](tenants-and-organizations.md#delete-an-organization).

## Audit

`billing.settings`, `billing.provider.set|remove`, `billing.plan.create|update|delete`,
`billing.account.plan`, `billing.customer`, `billing.checkout`, `billing.portal`,
`billing.invoice.create|paid|failed|void` and `billing.state`. Keys and webhook bodies are never
logged.
