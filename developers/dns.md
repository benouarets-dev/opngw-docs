---
title: DNS records
description: Manage A, AAAA, CNAME, TXT, MX, SRV, CAA and NS records through your tenant's DNS provider, which names you may write, and domain verification records opngw publishes and verifies for you.
updated: 2026-12-07
audience: developers
tags: [dns, records, cloudflare, technitium, hetzner, verification, txt, mx, srv, caa, ns]
---

Once your tenant has a DNS provider that manages records – Cloudflare, a
[Technitium DNS Server](../self-hosting/providers.md#technitium-dns-server) or
[Hetzner DNS](../self-hosting/providers.md#hetzner-dns) – opngw writes the
usual record types into its zones, like Cloudflare's DNS
([ADR-0115](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0115-dns-records-of-every-type.md)).
opngw marks every record it creates (`opngw-managed:<id>` in the record's comment) and only ever
changes or deletes its own records, never one you created in the provider.

## Record types

| Type | `content` | Example |
|---|---|---|
| `A` | IPv4 address | `192.0.2.10` |
| `AAAA` | IPv6 address | `2001:db8::1` |
| `CNAME` | host | `app.example.net` |
| `TXT` | text (up to 2048 characters, no quotes) | `google-site-verification=…` |
| `MX` | `<preference> <exchange>` | `10 mail.example.com` |
| `SRV` | `<priority> <weight> <port> <target>`, name `_service._proto.<domain>` | `10 5 5060 sip.example.com` |
| `CAA` | `<flags> <tag> "<value>"`, tag `issue`, `issuewild` or `iodef` | `0 issue "letsencrypt.org"` |
| `NS` | host (delegates a subdomain; never the zone's apex) | `ns1.example.net` |

Names may carry service labels (`_dmarc.example.com`) and a leading wildcard (`*.example.com`).
opngw answers with the canonical form (lower-case hosts, no trailing dot, compressed IPv6).

`TXT`, `MX`, `SRV`, `CAA` and `NS` are record sets: your value is added next to values that are
already there. opngw refuses (`409`) a value that already exists without its marker, a record at a
name that has a CNAME (or is delegated with NS), and a second policy record of the same kind – two
`v=spf1` or two `v=DMARC1` records would break the policy. `A`, `AAAA` and `CNAME` hold one opngw
value per name and type.

Webhook providers only answer DNS-01 challenges; they cannot hold records.

## Which names you can write

The provider's token often reaches more zones than your tenant owns – one LAN DNS server for every
tenant of an installation, a Cloudflare token for a whole account – so opngw checks the name, not
the token. You can write a name when it is:

- the host of one of your routes or applications (with the hosts of the environment, e.g.
  `api.staging.example.com`), or a service label below it (`_acme-challenge.api.example.com`);
- under a **verified** domain of your tenant: a user directory domain, a bucket custom domain, an
  email domain, or a hosted DNS zone;
- under a **verified** domain of your organization (every tenant of the organization may use it);
- your own pending `_opngw-verification.<host>` record with its exact value.

…and no other tenant holds a claim on the name that is at least as specific: if your
organization verified `example.com` and another tenant routes `shop.example.com`, that name is
theirs. The name must also be in one of the provider's zones. Otherwise the API answers
`403 dns_name_not_owned` or `422 dns_zone_not_found`.

## Through the API

```sh
# What would change (no write)
curl -X POST "$CONSOLE/api/v1/tenants/$TENANT/dns-providers/$PROVIDER/records/preview" \
  -H "Authorization: Bearer $OPNGW_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"example.com","kind":"MX","content":"10 mail.example.com"}'
# → {"name":"example.com","kind":"MX","content":"10 mail.example.com","action":"create","existing_types":["A","TXT"]}

# Create
curl -X POST "$CONSOLE/api/v1/tenants/$TENANT/dns-providers/$PROVIDER/records" \
  -H "Authorization: Bearer $OPNGW_TOKEN" -H 'Content-Type: application/json' \
  -d '{"name":"_sip._tcp.example.com","kind":"SRV","content":"10 5 5060 sip.example.com"}'

# List what opngw manages, change a value, delete
curl "$CONSOLE/api/v1/tenants/$TENANT/managed-dns-records" -H "Authorization: Bearer $OPNGW_TOKEN"
curl -X PUT "$CONSOLE/api/v1/tenants/$TENANT/managed-dns-records/$ID" ... \
  -d '{"name":"_sip._tcp.example.com","kind":"SRV","content":"20 5 5060 sip.example.com"}'
curl -X DELETE "$CONSOLE/api/v1/tenants/$TENANT/managed-dns-records/$ID" -H "Authorization: Bearer $OPNGW_TOKEN"
```

`action` is `create`, `exists` (your value is there already) or `conflict`. A create is safe to
retry: opngw reserves the record before it calls the provider and finds its own record by the
marker. Each managed record has a `purpose`: `record` for records you created,
`verification:<claim>` for verification records opngw published, none for route records of
deployments. Records with a purpose are never removed by a deployment
DNS reconcile.

## Domain verification without copying records

opngw asks for a TXT record `_opngw-verification.<host>` = `opngw-verification=<token>` before it
serves a user directory's sign-in pages, a bucket's custom domain, or counts an organization
domain. When one of your tenant's DNS providers serves the zone, you do not copy it:

1. opngw creates the record through the provider when you add the domain (also when a deployment
   creates the user directory of an application) and whenever **Verify** does not find it yet.
2. Every 30 seconds for the next 24 hours opngw looks the record up in public DNS and verifies the
   domain as soon as it resolves. The audit log shows the verification with `automatic: true`.
3. **Verify** keeps working at any time. If the record was just published but does not resolve
   yet, it answers `422` with *"opngw published it through the DNS provider … and verifies the
   domain automatically once it resolves"*.

For organization domains opngw uses a provider of the domain's home tenant first, then of the
organization's other tenants. Without a provider for the zone, nothing changes: add the record
shown in the console yourself. Email domains have their own [automatic DNS](email.md).

While a user directory's domain is unverified, the application routes that sign in through it
answer `401` instead of passing requests on; the application's other routes are served.
