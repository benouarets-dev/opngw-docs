---
title: Configuration
description: The essential settings of control.toml, including the platform API, sessions, ACME, user directories, mail, email sending and routing, hosting and mobile app notifications.
updated: 2026-12-08
audience: operators
tags: [configuration, control-toml, gateway-toml, settings]
---

The control plane reads `control.toml`, each gateway `gateway.toml`. `install.sh` writes both; for
other setups start from the examples in the repository,
[`deploy/config/control.example.toml`](https://github.com/benouarets-dev/opngw/blob/main/deploy/config/control.example.toml)
and
[`deploy/config/gateway.example.toml`](https://github.com/benouarets-dev/opngw/blob/main/deploy/config/gateway.example.toml),
which list every option with its default.

Check a file before you start a service:

```sh
opngw-control --check --config /etc/opngw/control.toml
opngw-gateway --check --config /etc/opngw/gateway.toml
```

## Control plane basics

```toml title="control.toml"
public_origin = "https://console.example.com"
signing_key = "/var/lib/opngw/sync-signing.pk8"

[listener]
address = "127.0.0.1:8080"

[database]
url = "sqlite:///var/lib/opngw/control.db"

[pki]
master_key = "/var/lib/opngw/pki-master.key"
public_url = "https://control.example.com"
auto_setup = true

[sync]
address = "0.0.0.0:8444"
names = ["control.example.com"]
ca_out = "/shared/sync-ca.pem"
```

- `public_origin` must be the address people type: passkeys and the CSRF check depend on it. `http`
  is allowed for `localhost` only.
- `signing_key` signs configuration snapshots and audit checkpoints. Nodes pin its public key. It is
  created with mode `0600` on the first start.
- The management API (`[listener]`) is served in plain HTTP on loopback only; any other address needs
  `tls = { cert = "…", key = "…" }`.
- `[pki] master_key` seals CA keys and other secrets; `public_url` is the base of CRL, OCSP and ACME
  server URLs; `auto_setup` creates the CAs on the first start. See [PKI](pki.md).
- `[sync]` serves the sync API for nodes. Without `tls` it gets a certificate from the
  infrastructure CA for `names` and renews it by itself; `ca_out` writes the root certificate to a
  file for the nodes. Without `[sync]`, deployments are stored but not distributed.

Keep the signing key, the master key and the database in your [backups](backups.md).

## Platform API and console

The platform API serves the platform console
([ADR-0017](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0017-separate-platform-console.md)).
Bind it to a private address; TLS is required unless the address is loopback.

```toml title="control.toml"
[platform]
address = "10.0.0.10:8081"
tls = { cert = "certs/platform.pem", key = "certs/platform-key.pem" }
public_origin = "https://platform.example.com"

# WebAuthn relying party ID: the common parent domain if the consoles use different subdomains.
rp_id = "example.com"
```

`rp_id` is a top-level key; put it above the first section in the file.

## Console sessions

```toml title="control.toml"
[sessions]
lifetime_minutes = 720           # without "stay signed in"
idle_minutes = 60
persistent_lifetime_days = 30    # "stay signed in"
persistent_idle_days = 7
```

## ACME client

Public certificates for tenants and for the consoles come from an ACME CA
([ADR-0013](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0013-acme-client.md)). It
needs `[pki]`, and gateways with `listener.http_address` on port 80 for HTTP-01.

```toml title="control.toml"
[acme]
directory = "https://acme-v02.api.letsencrypt.org/directory"
contact = ["mailto:ops@example.com"]
accept_terms = true
# URL prefixes that tenants' webhook DNS providers (DNS-01) may call; empty disables webhooks.
dns_webhooks = ["https://dns-hook.example.com/acme/"]
```

> [!WARNING]
> Tenants choose the webhook URL of their DNS provider. List only services that are meant for
> tenants in `dns_webhooks`.

### Technitium DNS servers

Tenants can use a [Technitium DNS Server](providers.md#technitium-dns-server) as DNS provider
(DNS-01, route records, automatic email DNS). Such a server usually sits in your LAN, so the
control plane only calls the servers you list; without the section Technitium providers are
refused. The list is checked again on every use: removing a prefix stops existing providers.

```toml title="control.toml"
[dns.technitium]
# Prefixes of the web service's base URL; compared with a trailing "/".
allowed_urls = ["http://10.0.0.10:5380/"]
```

`install.sh --technitium-urls http://10.0.0.10:5380/` writes this section and keeps it for later
runs and updates (`./install.sh --configure-only --technitium-urls …` on an existing installation,
then `docker compose restart control console login platform`: the consoles and the sign-in
pages share the network of `control` and lose it when only `control` restarts).

> [!WARNING]
> Tenants choose the URL of their provider. List only DNS servers that are meant for tenants –
> never an address you would not let a tenant reach.

For a private CA, set its directory and the root of its TLS certificate:

```toml title="control.toml"
[acme]
directory = "https://control:8446/acme/platform/directory"
contact = []
accept_terms = true
ca_bundle = "/shared/sync-ca.pem"   # PEM: the only root trusted for the directory
```

## Own ACME directory

The control plane can be the ACME CA itself, for installations without a public CA
([ADR-0114](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0114-platform-acme-directory.md)).
It issues from the installation's PKI after HTTP-01 and DNS-01 validation, on its own TLS listener.
It needs `[pki]`.

```toml title="control.toml"
[acme_directory]
address = "0.0.0.0:8446"
names = ["control", "control.opngw.lab"]   # TLS certificate and URLs of the directory
domains = ["opngw.lab", "app.lab"]         # names at or below these can be ordered
resolver = "10.0.0.10:53"                  # validation DNS; default: the system resolver
# validity_days = 30                       # 1 to 90
# orders_per_hour = 300                    # per account
# accounts_per_hour = 50                   # all clients together
```

The directory is `https://<name>:8446/acme/platform/directory`. Accounts need no external account
binding: the challenges prove control of the names. Keep the listener on the private network.

## Platform routes

The gateways serve the consoles and other platform hosts themselves, with certificates from the ACME
client; no other reverse proxy is needed
([ADR-0056](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0056-platform-routes.md)).

```toml title="control.toml"
[[platform_route]]
host = "app.example.com"
upstream = ["control:3000"]

[[platform_route]]
host = "admin.example.com"
upstream = ["control:3001"]
```

A platform route may set `max_body_bytes` and `timeout_ms` above the gateways' defaults, for example
for object storage or the image registry (see [Data nodes](data-nodes.md)).

## User directories

User directories ([ADR-0048](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0048-user-directories.md))
need `[pki]`, the sign-in API and the sign-in pages:

```toml title="control.toml"
[login]
address = "127.0.0.1:8082"          # sign-in API, for the sign-in pages only
upstream = ["127.0.0.1:3002"]       # sign-in pages, as gateways reach them
# upstream_tls = false              # mTLS with certificates of the own CA towards the pages
# allow_localhost = false           # development: directories on localhost without proof and TLS
# Trusted HTTPS hosts of external OpenID Connect providers (discovery, authorization, token, keys).
oidc_upstream_hosts = ["accounts.google.com", "oauth2.googleapis.com", "www.googleapis.com"]
```

Start the sign-in pages ([opngw-login](https://github.com/benouarets-dev/opngw-login), image `opngw/login`) with `OPNGW_LOGIN_API_URL` pointing at the
sign-in API. Neither is public: people reach the pages through the gateways. Run the pages on the
same host as the gateways or on a private network, or use `upstream_tls`. The sign-in API needs TLS
unless it is on a loopback address.

`oidc_upstream_hosts` lists the exact host names that directories may use for
[external OpenID Connect sign-in](../administrators/user-directories.md#sign-in-with-an-external-openid-connect-provider).
Host names match exactly.

### Trusted domains

Lab and private installations whose zones only the operator controls can skip the TXT record of
domain verification ([ADR-0115 §5](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0115-dns-records-of-every-type.md)):

```toml title="control.toml"
[domains]
trusted_suffixes = ["lab.example.com", "internal.example.com"]
```

User directory, organization and bucket custom domains equal to or below a listed suffix count as
verified when they are created and on every **Verify**; domains that were pending before are
verified within a minute of the restart. The audit log records *verified by installation trust
(suffix …)*. `install.sh --trusted-domains lab.example.com,internal.example.com` writes the section and keeps it in
`.env` (`TRUSTED_DOMAINS`) for later runs and updates.

> [!WARNING]
> Leave the list empty on public installations (the default). Never list a suffix under which
> tenants can register names themselves: every tenant could then claim every name below it.

### Enterprise SSO

[Enterprise SSO](../administrators/enterprise-sso.md) for organizations of user directories
([ADR-0109](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0109-enterprise-sso-for-applications.md))
needs nothing beyond `[login]` and `[pki]`:

- The sign-in pages must forward `/sso/callback`, `/sso/saml/acs`, `/sso/continue` and `/sso/test`
  (opngw-login does this); identity providers post SAML responses to `/sso/saml/acs` on the
  directory's domain.
- Identity provider URLs must use HTTPS. They are not limited by `oidc_upstream_hosts`, because
  customers bring their own providers; with `allow_localhost` plain HTTP to loopback is accepted
  for development.
- SCIM runs on the public API at `[pki] public_url` under `/scim/v2/directory/<organization>`;
  forward `/scim/` there, as for the console's SCIM.
- Client secrets are sealed with the PKI master key.

### Mail

Invitations, sign-up, regaining access and notices need a mail server
([ADR-0049](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0049-mail-and-second-factor.md)).
Without `[mail]` no mails are sent.

```toml title="control.toml"
[mail]
host = "smtp.example.com"
port = 587
security = "starttls"            # "tls" (usually 465), "starttls" (587), "none" for local development only
from = "no-reply@example.com"
username = "opngw"
password_file = "/run/secrets/smtp-password"
# ca = "certs/mail-ca.pem"       # additional certificate authority
```

For development, use [Mailpit](https://mailpit.axllent.org), which shows mails instead of delivering
them:

```toml title="control.toml"
[mail]
host = "127.0.0.1"
port = 1025
security = "none"
from = "no-reply@opngw.local"
```

## Usage and billing

[Usage and billing](../administrators/usage-and-billing.md)
([ADR-0110](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0110-usage-and-billing.md))
has no `control.toml` section: the switch, the plans and the payment provider live in the database
and are set in the platform console.

- Metering needs nothing: gateways report requests and bytes per tenant and day with their usage
  report (older gateways report none, older control planes ignore them).
- Provider credentials are sealed with the PKI master key, so connecting Stripe or Mollie needs
  `[pki]`.
- Webhooks arrive at `/api/billing/webhook/<token>` on the tenant console (`public_origin`), which
  passes them to the control plane like GitHub's; the console must be reachable from the provider.
  Mollie refuses webhook URLs on `localhost`, so development installations do not get Mollie
  webhooks.
- The control plane calls `https://api.stripe.com` or `https://api.mollie.com`; allow outbound HTTPS
  there.

## Email sending

[Email sending](../developers/email.md) for applications
([ADR-0108](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0108-email-sending.md))
needs `[pki]` (DKIM keys are sealed with its vault). The control plane delivers the messages
itself through its own MTA (direct delivery,
[ADR-0123](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0123-direct-email-delivery.md)),
like Cloudflare's Email Service: developers only add a sending domain, nobody configures SMTP.
Where outbound port 25 is blocked, an upstream SMTP relay delivers instead. Without `[email]` the
email endpoints answer `503`.

### Direct delivery (default)

```toml title="control.toml"
[email]
helo = "mta.example.com"            # EHLO name: the PTR name of every source address
# spf = "ip4:198.51.100.7"          # default: ip4:/ip6: of source_addresses
# return_path = "opngw-bounce"      # label of each domain's envelope-sender subdomain
# rate_per_minute = 60              # messages per tenant and minute
# queue_limit = 1000                # messages per tenant waiting
# max_message_bytes = 26214400      # 25 MiB, the default and the most (at least 1 KiB)
# max_recipients = 50               # to, cc and bcc together; the default and the most
# bounce_notices = true             # mail the sender when recipients hard-bounce

[email.delivery]
mode = "direct"
source_addresses = ["198.51.100.7", "2001:db8::7"]   # egress IPs; a tenant keeps one per family
# tls = "opportunistic"             # or "required"; MTA-STS "enforce" policies always apply
# mta_sts = true                    # RFC 8461 policies, cached per domain
# nameservers = ["10.0.0.53"]       # instead of the system's resolver (ip or ip:port)
# connections_per_domain = 4        # per recipient domain at once
# messages_per_minute_per_domain = 120
# messages_per_connection = 100     # idle connections are reused for 30 s
# tenant_parallel = 4               # messages of one tenant delivered at once
# max_age_hours = 120               # retried (1, 2, 4 … min, at most every 4 h), then bounced
```

What the MTA does:

- **Routing:** the recipient domain's MX records by preference; a domain without MX records is
  its own MX (A/AAAA); a null MX (`MX 0 .`, RFC 7505) and a domain that does not exist bounce at
  once.
- **TLS:** STARTTLS whenever the server offers it (TLS 1.2 or newer, any certificate; a failed
  handshake is retried once in plain text). A domain with an MTA-STS policy in `enforce` mode
  gets mail only on the MX hosts its policy lists, over TLS with a certificate valid for the host
  name; otherwise the message waits. DANE is not used yet: it needs a DNSSEC-validating resolver
  on the same host. TLS reports (TLS-RPT) are not sent.
- **Answers per recipient:** `4xx` is temporary (the recipient is tried again), `5xx` permanent:
  a `bounced` event and, depending on the status, a suppression (see
  [Suppression list](../developers/email.md#suppression-list)). Accepted recipients get a
  `delivered` event with the server's reply.
- **Limits:** connections and messages per recipient domain, messages per connection, parallel
  deliveries per tenant, on top of each tenant's send rate and queue limit.
- **Monitoring:** `GET /api/v1/platform/email/delivery` (platform admins) shows the mode, the
  counters since the start (delivered, deferred, bounced, TLS and plain-text sessions, MTA-STS)
  and per recipient domain the open connections and the last error.

**Before you deliver to the Internet:**

- Outbound port 25 must be open (many hosting providers and ISPs block it; ask them, or use a
  relay).
- Each source address needs a **reverse DNS (PTR) record whose name is `helo`, and that name must
  resolve back to the address** (forward-confirmed reverse DNS). Large mailbox providers reject
  or junk mail otherwise. opngw cannot check PTR records of addresses behind NAT; set them at
  your hosting provider.
- `spf` (by default the source addresses) ends up in every sending domain's return-path record
  as `v=spf1 <spf> -all`. When the public address differs from the source address (NAT), set
  `spf = "ip4:<public address>"`.
- New addresses have no reputation yet: start with low volumes.

### Relay

```toml title="control.toml"
[email]
spf = "include:spf.relay.example"   # the relay's SPF mechanisms, without v=spf1 and all
# bounce_mx = "bounce.relay.example"  # optional MX for the return paths
# helo = "control.example.com"      # EHLO name; default: the host of public_origin

[email.delivery]
mode = "relay"

[email.relay]
host = "smtp.relay.example"
port = 587
security = "starttls"               # "tls" (usually 465), "starttls" (587), "none" for local development only
username = "opngw"
password_file = "/run/secrets/relay-password"
# ca = "certs/relay-ca.pem"         # additional certificate authority
```

An `[email]` section with `[email.relay]` and without `[email.delivery]` keeps using the relay
(installations from before direct delivery do not change on update).

- **`spf`** ends up in every sending domain's return-path record as `v=spf1 <spf> -all`. Use
  what your relay documents (`include:…`, or `ip4:`/`ip6:` ranges). Changing relays later means
  every tenant updates that one record and verifies again.
- **The relay** must accept mail for any sender domain from the control plane (an authenticated
  account at a transactional mail provider, or your own MTA). opngw signs every message with the
  domain's DKIM key before it hands it over; the relay must not rewrite headers or the body.
  With a relay, `sent` means the relay took the message; `delivered` needs a delivery report.

Both modes share:

- **The queue** is in the control plane's database: waiting messages survive a restart. Their
  content is sealed and deleted once sent or failed; the delivery log keeps metadata for 30 days.
- **Rate limits** are counted per control plane; with several control planes each allows
  `rate_per_minute`.

For development, point the relay at [Mailpit](https://mailpit.axllent.org) and see every signed
message at `http://127.0.0.1:8025`:

```toml title="control.toml"
[email]
spf = "ip4:127.0.0.1"

[email.relay]
host = "127.0.0.1"
port = 1025
security = "none"
```

### SMTP submission

Applications that only speak SMTP submit mail to the control plane
([ADR-0108 §10](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0108-email-sending.md)):

```toml title="control.toml"
[email.submission]
hostname = "smtp.opngw"             # greeting and certificate name
starttls_listen = "0.0.0.0:587"     # STARTTLS required before AUTH
tls_listen = "0.0.0.0:465"          # implicit TLS
cert = "/etc/opngw/smtp.crt"        # PEM chain for hostname
key = "/etc/opngw/smtp.key"
# max_connections = 100
```

`AUTH` is offered only over TLS and takes sending keys created for SMTP. `smtp.opngw` is a private
name that the runners' [internal DNS](#internal-dns) answers with
`[hosting.internal_dns] service_addresses`; set them to the address under which application
containers reach the control plane (the host firewall drops private destinations by default), or
set `hostname` to a private name of yours. Never publish it as an MX.

### Bounces, complaints and unsubscribe links

Delivery reports come back to each message's return path, `bounce-<id>@opngw-bounce.<domain>`.
With [email routing](#email-routing) and no `bounce_mx`, every sending domain's DNS plan gets an
MX at its return path pointing at the edges, and the control plane turns the reports into events
and suppressions. Without routing the status of a message stays `sent`. One-click unsubscribe
links point at the control plane's `public_origin` (`/api/v1/email/unsubscribe`), which must be
reachable from the internet.

A hard bounce also mails a notice to the sender address, as Cloudflare's Email Service does
([ADR-0117 §8](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0117-email-sending-cloudflare-parity.md)):
from `mailer-daemon@<sending domain>`, naming the bounced recipients, never the content.
`bounce_notices = false` turns these notices off.

`max_message_bytes` and `max_recipients` may only lower Cloudflare's limits (25 MiB, 50
recipients); larger values are refused at start. The suppression list moved to per-domain scopes
with opngw ADR-0117: on the first start after the update, existing entries move over by
themselves (bounces and complaints to the sending domain of their message, manual entries and
unsubscribes to the whole tenant).

## Email routing

[Receiving mail](../developers/email.md#receive-email) for tenants' domains
([ADR-0111](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0111-email-routing.md))
needs email sending (above) and nodes that listen on port 25: edges, or the gateway of a single
host ([ADR-0157](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0157-inbound-mail-on-gateways-and-the-mail-lab.md);
`install.sh --mail-hostname`, see [Installation](installation.md#mail)). The control plane names
their mail hosts; every routing domain's MX records point at them:

```toml title="control.toml"
[email.routing]
mx = ["mx1.example.com", "mx2.example.com"]   # the edges' [smtp] hostname, in order of preference
```

```toml title="edge.toml"
[smtp]
address = "[::]:25"                 # a high port such as 2525 in development
hostname = "mx1.example.com"        # banner, EHLO and Received; an A/AAAA record to this edge
# max_message_bytes = 26214400      # 25 MiB, the most
# max_recipients = 50               # per message, at most 100
# messages_per_minute_per_ip = 30
# max_connections = 512
# max_connections_per_ip = 8
# require_tls = false               # refuse MAIL FROM before STARTTLS
# dnsbl = ["zen.dnsbl.example"]     # DNS blocklists, at most 8 (see below)
```

A gateway takes the same `[smtp]` section in `gateway.toml` (it needs `[sync]`); in the Docker
installation it listens on `0.0.0.0:2525` and Docker publishes the host's port 25 there
(`SMTP_BIND` in `.env`).

**DNS blocklists.** `dnsbl` names DNSBL zones. Every session from a public client address
(not loopback, private, link-local, CGNAT or documentation ranges) is looked up in all zones at
once (2 s each); a listed client (an answer in `127.0.0.2`–`127.0.0.254`) gets
`554 5.7.1 Client host [<ip>] blocked using <zone>` instead of the greeting. Answers in
`127.255.255.0/24` (the lists' "query refused" codes), timeouts and errors count as not listed.
There is no default: most large lists need a registration and refuse queries through public
resolvers, so use your own resolver or the list's data query service.

- **Port 25** must be reachable from the internet. Many cloud providers block it by default
  (inbound or outbound); open it or ask for it to be opened.
- **STARTTLS** uses the edge's listener certificates (the same as HTTPS, chosen by SNI); give the
  edge a certificate for its mail host name.
- **SPF, DKIM and DMARC** are checked on the edge with the system resolver; a message that fails
  DMARC under `p=reject` is rejected.
- **The control plane** decides about every recipient and message over the node channel (the
  `opngw.mail.v1.Mail` service next to `Sync`); while it cannot be reached, senders get `451` and
  retry. Nothing is stored on the edge or the control plane except the activity log (30 days,
  without contents).
- **Forwarded mail** goes out like sent mail (the own MTA or `[email.relay]`) with an SRS envelope sender on each domain's
  return-path subdomain, whose SPF record already authorizes the relay. The relay must accept
  messages it did not sign and must not rewrite them. The SRS key is created on first use and
  sealed in the database; every control plane uses the same one.

For development, run an edge with `address = "127.0.0.1:2525"` and send to it with any SMTP
client, for example `swaks --server 127.0.0.1:2525 --to info@example.com`.

## Hosted applications

`install.sh` writes `[hosting]`; see [Runners](runners.md) and [Data nodes](data-nodes.md) for what
the keys mean.

```toml title="control.toml"
[hosting]
build_registry = "registry:5000"           # BuildKit pushes here
pull_registry = "localhost:5000"           # runners pull from here
backup_endpoint = "http://storage:9000"    # database backups; none without it
storage_quota_bytes = 107374182400         # per tenant in buckets; no limit without it
sandbox = "available"                      # gVisor policy: available, required, preferred (ADR-0169)
memory_reserve_bytes = 1073741824         # kept free on each runner; default max(512 MiB, a tenth)
dns_target = "gateways.example.com"        # DNS bindings publish hosts as CNAME to this name
# dns_addresses = ["203.0.113.10", "2001:db8::10"]   # or A/AAAA, at most one per family
# allow_private_repositories = true        # Git hosts outside GitHub on private addresses (own GitLab, Gitea, labs)
# repository_ca_file = "/etc/opngw/repository-ca.pem"  # extra CAs for those hosts only, besides the web PKI

[hosting.bindings]                         # data services only inside the installation (ADR-0083)
address = "gateway:7443"                   # the gateways' bindings listener
storage = "storage:9000"                   # S3 API of the storage node, as the gateways reach it
database = "database:9100"                 # SQLite query API of the database node

[hosting.public_buckets]                   # public buckets (ADR-0127)
upstream = ["storage:9000"]                # storage nodes as the gateways reach them; default: bindings.storage
domain = "pub.example.com"                 # managed URLs https://<bucket id>.pub.example.com; none without it
rate_limit_per_minute = 1200               # per client address on managed URLs
```

### Your own Git server

The control plane resolves the branch of a repository outside GitHub itself, once per deployment
(see [Deployments](../developers/applications/deployments.md)). Because the URL comes from a
tenant, it reaches only public addresses, checked at every redirect, and trusts only the public
web PKI. For a GitLab or Gitea inside your network, set `allow_private_repositories = true`, and
for a certificate from your own CA put that CA's certificate (PEM, several allowed) in the file
`repository_ca_file` names. Only repository access trusts it; the file is read at every
resolution, so a renewed CA needs no restart. Builds get the CA with their job: the runner fetches
the deployment's commit itself, trusting the CA for that fetch only, and hands BuildKit the files
without `.git`, so neither BuildKit nor the hosts need to trust it. Runners must reach the server
(fetches are limited to 2 GiB and 10 minutes).

`dns_target` and `dns_addresses` say where the gateways are for applications that publish their
hosts through a DNS binding (ADR-0168 §3, `environments.<env>.dns` in `opngw.yaml`). With
`dns_target`, hosts become `CNAME` records to it; with `dns_addresses` (no loopback, multicast or
unspecified address), `A`/`AAAA` records, which the zone apex needs; with both, the apex takes the addresses and every
other host the `CNAME`. Without either, setting a
binding is refused with `dns_target_missing`.

Public buckets serve objects through the gateways, which sign each `GET`/`HEAD` with the bucket's
read-only key; `install.sh` writes `[hosting.public_buckets]` with `upstream`, and `domain` with
`--public-bucket-domain <fqdn>`. Managed URLs need a wildcard DNS record `*.<domain>` pointing at
the gateways. Each host gets its own HTTP-01 certificate unless one covers it already: with many
public buckets, issue a wildcard certificate for `*.<domain>` (DNS-01) to stay below Let's
Encrypt's limit of 50 new certificates per registered domain and week.

### Stream

```toml title="control.toml"
[hosting.stream]                           # Stream (ADR-0131); optional, these are examples
host = "stream.example.com"                # playback, upload URLs and the transcoders' job API
listen = "0.0.0.0:8448"                    # the Stream host for the gateways (plain HTTP, inside)
upstream = ["control:8448"]                # that listener as the gateways reach it
transcoder_image = "ghcr.io/benouarets-dev/opngw/opngw-transcoder:<version>"
concurrent_jobs = 2                        # transcoder containers at once in the installation
# job_url = "https://stream.example.com"   # where containers reach the job API (default: host)
# job_ca = "/shared/sync-ca.pem"           # private CA of the job API's certificate (own ACME)
# allow_private_addresses = false          # uploads by URL and webhooks to private addresses (labs)
```

`install.sh --stream-host <fqdn>` writes this section (kept across updates): the listener, the
release's transcoder image and, with a private ACME directory, `job_ca`. The management API
listens on loopback only, so the gateways reach the Stream host on `listen` (it serves the Stream
host's paths and nothing else). Transcoders reach the job API through the gateways over HTTPS; with
certificates from a private CA (the installation's own ACME directory), `job_ca` names its root,
which the control plane passes to each transcoder.

Stream needs `[hosting] backup_endpoint` (the object storage as the control plane reaches it).
With `host`, the control plane adds a platform route with caching for it (point its DNS record
at the gateways; certificates come with `[acme]`). Without `host`, playback is under
`/api/v1/stream/play/` of the console origin. Without `transcoder_image`, uploaded videos wait in
`queued`. Runners run the transcoder with Docker on the default bridge network, so they must
reach `host` (or `job_url`).

The tenant console embeds the player and posts browser uploads to `host`. Give its container the
same host as `OPNGW_STREAM_HOST` (with the Docker Compose setup: `STREAM_HOST` in `.env`). Only the
Stream pages' Content Security Policy then allows `https://<host>`; every other page keeps the
strict policy, and moving between the Stream pages and the rest of the console loads a new page.
Without the variable, the Stream pages only reach the console origin.

## Turnstile challenges

```toml title="control.toml"
[hosting.challenges]                       # Turnstile-like widgets (ADR-0160); optional
host = "challenges.example.com"            # the widget script, its iframe and siteverify
listen = "0.0.0.0:8449"                    # this host for the gateways (plain HTTP, inside)
upstream = ["control:8449"]                # that listener as the gateways reach it
```

With `host`, the gateways serve `https://<host>/turnstile/v0/api.js` and
`https://<host>/turnstile/v0/siteverify` as a platform route (point its DNS record at the
gateways; certificates come with `[acme]`), so Turnstile code only swaps
`challenges.cloudflare.com` for it. `listen` serves this host's paths and nothing else, for
gateways in another container; `upstream` names that listener, or without `listen` the management
API. Without the section, the same paths answer under `/api/v1/turnstile/v0/` of the console
origin.

## Internal DNS

```toml title="control.toml"
[hosting.internal_dns]                     # ADR-0118; on by default
upstreams = ["10.0.0.10"]                  # ip or ip:port, at most 4; default: Cloudflare; ["system"]: the host's
service_addresses = ["10.0.0.2"]           # smtp.opngw; none without it
ttl_seconds = 60                           # services and node names (components: 5 s)
# enabled = false                          # no internal DNS
```

Each runner host runs a resolver container, `opngw-dns` (`opngw-agent dns`, service `dns` in
`docker-compose.yml`), and it is the DNS server of **every workload the runner creates**. It
answers from the zone in the runner's signed assignment, so it keeps answering while the control
plane is away:

| Workload | Reaches the resolver at | View |
| --- | --- | --- |
| application, database and storage containers, class and object hosts, container instances | the application network's `.254` | the tenant's |
| isolate hosts, container jobs (such as the Stream transcoder) | the bridge address (`OPNGW_BRIDGE_ADDRESS`), port 53 | shared |
| build steps (BuildKit) | the build network's `.254` (`[dns]` in `buildkitd.toml`) | shared |
| browser sessions | through the egress proxy, which resolves with the shared view | shared |

The shared view answers `smtp.opngw` and forwards public names; `.internal` and node names do not
exist there. Workloads created before the resolver serves, or before an update, keep Docker's
resolver until they are recreated. BuildKit reads its configuration only when it starts: after
install.sh or an update changed it, BuildKit is restarted as soon as no build is running.

| Name | Answer | Who |
| --- | --- | --- |
| `<component>.<environment>.<application>.internal` | the component's containers, or the bindings proxy for a binding name | the owning tenant |
| `<component>.<application>.internal` | the same in the caller's environment | the owning tenant |
| `smtp.opngw` | `service_addresses` while SMTP submission runs | every tenant |
| `<node>.node.opngw` | the node's address (from its runner connection) | the platform view |

Every other name is forwarded byte for byte to the upstreams, so DNSSEC records and the `AD` flag
pass through; `.internal`, `.opngw` and single-label names never leave the host. Without
`upstreams` they are Cloudflare's resolvers (`1.1.1.1`, `1.0.0.1`, `2606:4700:4700::1111`,
`2606:4700:4700::1001`; the IPv6 ones only where the host has an IPv6 route); `["system"]` uses
the host's resolvers instead. A query goes over UDP to each upstream in turn and, when none
answered, over TCP. If your private names live in a LAN resolver, make it the upstream:
`./install.sh --configure-only --dns-upstreams 10.0.0.10` writes it and keeps it in `.env`
(`DNS_UPSTREAMS`) for later runs and updates; `--no-internal-dns` writes `enabled = false`
(`INTERNAL_DNS=false`), the only way to turn it off.

The resolver answers on its address in each network only to that network's subnet. Its shared
listener is published on the bridge address only (UDP and TCP 53) and answers only the runner's
shared networks (`opngw`, `opngw-isolates`, Docker's `bridge`, `opngw-build`); a host service
bound to port 53 on all addresses conflicts with it. For the platform view (node names), start it with
`--platform-listen <its opngw address>:53`. Runners need agent 0.1.6 or later (`OPNGW_DNS_CONTAINER`,
`OPNGW_DNS_DIR`).

## Analytics Engine

Every tenant's [Analytics Engine](../developers/analytics-engine.md) datasets live in one SQLite
database on the database nodes (hidden from the database list). The control plane deletes data
points older than `retention_days` every hour, in steps of 50,000 rows.

```toml title="control.toml"
[analytics_engine]
retention_days = 92          # 1–3650; Cloudflare keeps three months
max_bytes = 10737418240      # size limit of each tenant's analytics database (at least 16 MiB)
```

## Staged rollouts

```toml title="control.toml"
[rollout]
canary_regions = ["eu"]
bake_seconds = 60
```

See [Nodes](nodes.md#staged-rollouts).

## Mobile app notifications

Notifications of the [mobile apps](../administrators/mobile-app.md) wake the phone with a
content-free alert ("New activity"); the app then fetches the text from the control plane
([ADR-0163](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0163-operator-mfa-through-the-mobile-apps.md)).
Apple, the relay and Expo never see names, numbers or addresses.

```toml title="control.toml"
[push]
provider = "relay"                  # relay (default) | apns | none; "expo" is deprecated

[push.relay]                        # the published apps from the App Store
url = "https://apn.opngw.com"       # default
# installation_key_file = "/var/lib/opngw/push-relay.key"   # default: next to signing_key

# [push.apns]                       # provider = "apns": your own build of the apps
# key_file = "/var/lib/opngw/apns/AuthKey.p8"   # .p8 from the Apple developer account
# key_id = "ABC123DEFG"
# team_id = "TEAM123456"
# topics = ["com.opngw.app", "com.opngw.authenticator"]
```

- **relay**: the control plane registers once at the relay with an Ed25519 key it creates
  (`installation_key_file`, mode 600) and signs every push. The relay learns no address, name or
  content; the app hands the server an opaque relay token. Each push carries a fresh
  `X-Opngw-Nonce` inside the signature, and the relay rejects replays (±60 s for `Date`, a nonce
  only once within 120 s). The apps read the installation id from `GET /api/v1/app/push/config`
  (`installation`) so the relay binds their relay tokens to this installation.
- **apns**: the control plane talks to APNs over HTTP/2 with your token key, choosing
  `api.sandbox.push.apple.com` or `api.push.apple.com` per device (development builds register as
  `sandbox`). Keep the key in the control data volume, readable only by the control plane
  (uid 65532); `install.sh --push-provider apns --apns-key-file …` writes this section.
- **none** sends nothing; the apps still show their notifications when opened.
- Devices registered with the Expo push service before keep working; `enabled = false` is the old
  spelling of `provider = "none"`.

`/.well-known/opngw-configuration` on the console tells the apps which provider to use. The apps
reach the management API through the console's address, so the console must forward `/api/v1/*`
to the control plane (it does by default).

### Sign-in approval

```toml title="control.toml"
[mfa]
required_for_admins = true   # default
```

Accounts with a connected app approve every console sign-in in the app (number matching,
[Mobile app](../administrators/mobile-app.md#approve-sign-ins-in-the-app)). Platform admins and
organization owners and admins must connect one; `required_for_admins = false` makes it optional
for them too (labs, development). Recovery codes always skip the approval and are audited. `install.sh` writes this section from
`--mfa-required-for-admins true|false` and keeps the value on `--update`.

## Self-service organizations

```toml title="control.toml"
[organizations]
self_service = false   # default
max_per_user = 3       # optional; none: no limit
```

With `self_service = true`, signed-in people create organizations through the tenant API and with
`opngw org create`, and own them; `max_per_user` caps how many they may own when creating one.
Platform administrators always create organizations in the platform console, whatever this says.
`install.sh` writes this section from `--org-self-service true|false` and `--org-max-per-user <n>`
and keeps both on `--update` (also when edited by hand in `control.toml`). Background:
[ADR-0165](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0165-self-service-organizations.md).

## In-dashboard updates

```toml title="control.toml"
[updates]
dir = "/var/lib/opngw/updates"   # volume shared with the updater container
# releases_url = "https://api.github.com/repos/benouarets-dev/opngw/releases"
```

Without `[updates]`, updates are reported as not available in the platform console. See
[Updates](updates.md).

## Gateway essentials

```toml title="gateway.toml"
[listener]
address = "0.0.0.0:8443"
http_address = "0.0.0.0:80"      # ACME HTTP-01 and redirect to HTTPS

[admin]
address = "127.0.0.1:9090"       # /healthz, /readyz, /metrics; keep it internal

[sync]
endpoint = "https://control.example.com:8444"
ca = "/etc/opngw/sync-ca.pem"
setup_key_file = "/run/secrets/opngw-setup-key"
node_name = "gw-eu-1"
state_dir = "/var/lib/opngw"

# GeoIP databases (MaxMind DB format) for the rule fields ip.country, ip.asn and ip.as_org.
[geoip]
databases = ["/var/lib/opngw/geoip/country.mmdb", "/var/lib/opngw/geoip/asn.mmdb"]
```

Without `listener.tls` files, a gateway uses a self-signed default certificate; certificates from
the control plane are selected by SNI. `idp_ca` adds CA certificates for identity providers with a
private CA. Load balancer settings are described in
[Installation](installation.md#behind-an-external-load-balancer).
