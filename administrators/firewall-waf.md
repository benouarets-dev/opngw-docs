---
title: Firewall and WAF
description: Protect APIs with managed WAF rules, custom firewall rules and lists, rate limits, quotas, bot and spam protection, and OpenAPI request validation.
updated: 2026-12-04
audience: administrators
tags: [firewall, waf, rate-limits, quotas, bots, spam, security]
---

Every gateway checks requests before they reach your application. You configure the protection per
tenant in the console under **Security → Firewall**, or declaratively in a tenant configuration file (see
[Declarative configuration](../developers/declarative-configuration.md)). Firewall rules, lists
and the managed WAF go live as soon as you save them; there are no drafts for them.

Introduce everything that can block in two steps: first **observe** (`log`, `monitor`), read the
security events, then **enforce**.

## Order of the checks

A request passes these steps in order:

1. Rate limits per client address and per route.
2. Firewall rules.
3. Managed WAF on path, query, cookies and headers.
4. Authentication.
5. Firewall rules that read `auth.*`.
6. Rate limits and quotas per credential.
7. Request validation and the managed WAF on the body.
8. The target.

## Baseline for a new API

```yaml title="opngw-config.yaml"
format: 1
pools:
  - { name: app, targets: ["10.0.0.5:8080"], health_check: { path: /healthz } }
apis:
  - { name: App }
routes:
  - api: App
    prefix: /api
    pool: app
    access: { api_key: { scopes: ["items:read"] } }
    rate_limits:
      - { key: ip, requests: 300, window_seconds: 60 }
      - { key: credential, requests: 100, window_seconds: 60 }
      - { key: route, requests: 500, window_seconds: 1 }
    quotas: [{ key: credential, requests: 100000, period: month }]
    max_body_bytes: 1048576
    timeout_ms: 10000
waf:
  mode: monitor
```

After a few days without false positives, set `mode: block`.

## Managed WAF

The managed WAF inspects requests for these categories:

| Category | Finds |
| --- | --- |
| `sqli` | SQL injection |
| `xss` | cross-site scripting |
| `cmdi` | command injection |
| `lfi` | path traversal and local file inclusion |
| `ssrf` | server-side request forgery |
| `protocol` | protocol violations |

The modes are `off`, `monitor` and `block`. Start in `monitor`, add exceptions where needed, then
switch to `block`.

For a false positive, add the narrowest exception instead of disabling a category. An exception
names the rule and can be limited to a path prefix and a location:

```yaml title="opngw-config.yaml"
format: 1
waf:
  mode: block
  exceptions:
    - { rule: xss.tag, path_prefix: /api/articles, location: "body:html" }
```

The security event names the `rule` and the `location` (`path`, `arg:name`, `cookie:name`,
`header:name`, `body:name`, `headers`).

## Rate limits and quotas

- `key: ip` and `key: route` count before authentication, which protects against guessing and
  overload. `key: credential` counts after it, per API key or OAuth client.
- Rate limits use a sliding window. A route has at most 5 rate limits; `window_seconds` goes up to
  one day. Limits are counted per gateway and synchronized within a region.
- Quotas count per UTC day or month across all gateways. They are a soft limit: a few seconds of
  traffic can exceed them.
- Above a limit, clients get `429` with `{"error":"rate_limited"}`, `Retry-After`, `RateLimit` and
  `RateLimit-Policy`. Clients should wait `Retry-After` seconds and retry with jitter.

## Custom rules and lists

Custom rules are typed expressions with an action. Named lists hold addresses, networks or values
that rules refer to with `$name`.

```yaml title="opngw-config.yaml"
format: 1
lists:
  - { name: office, items: ["203.0.113.0/24", "2001:db8::/32"] }
rules:
  - description: admin from the office only
    expression: http.path starts_with "/api/admin" and not ip.src in $office
    action: { type: block }
  - description: writing needs a service key
    expression: http.method in {"POST", "PUT", "PATCH", "DELETE"} and auth.method != "api_key"
    action: { type: block }
  - description: watch automated clients in the shop
    expression: http.path starts_with "/shop" and bot.score < 30
    action: { type: log }
  - description: sign-in attempts per user
    expression: http.path == "/login" and http.method == "POST"
    action: { type: rate_limit, requests: 10, window_seconds: 300, keys: [ip.src, 'http.arg["user"]'] }
```

Rules run in order. A `rules` section in a tenant configuration file replaces all rules of the tenant.

| Action | Effect |
| --- | --- |
| `block` | Answers with `status` (default `403`) without forwarding. |
| `log` | Records a security event and continues. |
| `skip` | Ends all further rules **and the managed WAF** for the request. |
| `challenge` | Browsers solve a proof of work once (clearance cookie for 30 minutes); other clients get `403` `challenge_required`. |
| `set_header` | Adds a header (`name`, `value`) to the request sent to the target. |
| `rate_limit` | Counts matching requests per key (`keys`, default `ip.src`) in a sliding window; above the limit `429`. |

> [!WARNING]
> Use `skip` only with conditions a client cannot forge, such as `ip.src`, `bot.verified` or
> `auth.*`, never headers. Do not build allow rules on headers a client can set.

A rule that reads `auth.*` runs after authentication. `challenge` is meant for pages people open in
a browser.

### Expression language

Expressions are checked when you save a rule, never at runtime; errors name their position. Missing
values are the empty string or `0`.

| Kind | Operators |
| --- | --- |
| Logic | `and`, `or`, `not`, parentheses |
| Compare | `==` `!=` `<` `<=` `>` `>=` |
| Text | `contains`, `starts_with`, `ends_with`, `matches` (regular expression, linear time) |
| Membership | `in {"a", "b"}`, `in $list`; addresses accept networks: `ip.src in {"10.0.0.0/8"}` |
| Functions | `lower()`, `len()`, `url_decode()` |

Text goes in double quotes with `\"` and `\\` as escapes. Text comparison is case-sensitive; use
`lower()` or `matches "(?i)…"`.

| Field | Type | Value |
| --- | --- | --- |
| `ip.src` | ip | Client address |
| `ip.country` | text | ISO 3166-1 alpha-2 country code, upper case (needs GeoIP) |
| `ip.asn`, `ip.as_org` | int, text | Network of the client (needs GeoIP) |
| `bot.score` | int | 1 (automated) to 99 (person) |
| `bot.verified`, `bot.name` | bool, text | Confirmed search engine crawler |
| `tls.ja4` | text | TLS client fingerprint |
| `http.method`, `http.host` | text | |
| `http.path` | text | Path without the version segment |
| `api.version` | text | Version of the route (`2`), however it was selected; empty if unversioned |
| `http.query`, `http.uri` | text | Raw query; path with query |
| `http.user_agent` | text | |
| `http.content_length` | int | |
| `http.header["name"]` | text | Request header |
| `http.cookie["name"]` | text | Cookie |
| `http.arg["name"]` | text | Query parameter |
| `auth.method` | text | `api_key`, `oauth` or empty |
| `auth.subject`, `auth.client_id`, `auth.key_id` | text | After authentication |

The GeoIP fields need GeoIP databases on the gateways, which your operator configures.

Limits: 4 KiB of source, 256 nodes, nesting depth 32 and 16 regular expressions per rule; 200 rules
and 50 lists per tenant.

### Pitfalls

- `http.path` and `http.uri` are the path the route sees: with the route prefix, without the
  segment that selects an API version. One rule covers `/shop/admin`, `/v2/shop/admin` and
  `Api-Version: 2`. The same holds for `path_prefix` of WAF exceptions. Use `api.version` to tell
  versions apart (see [API versions](../developers/apis/versions.md)).
- `http.path` is not percent-decoded: `/shop/%61dmin` is another path for the rule, but not for most
  applications. Protect an endpoint with its own route and `access`, or by scopes in the
  application, and use path rules in addition. `url_decode(http.path)` narrows the gap.
- `http.path starts_with "/admin"` also matches `/administrator`. Write
  `http.path == "/admin" or http.path starts_with "/admin/"`.
- A missing user agent is `http.user_agent == ""`.

## Spam and bot protection

For forms open to everyone, enable spam protection inside `waf`:

```yaml title="opngw-config.yaml"
format: 1
waf:
  mode: monitor
  spam: { enabled: true, honeypots: [website], duplicates: 3, bursts: 20 }
```

It combines honeypot fields, burst and duplicate detection and reputation tracking. Hide the
honeypot field from people. Together with `bot.score` rules and the `challenge` action this works
without third-party CAPTCHAs.

## OpenAPI request validation

Attach an OpenAPI 3.x document to an API, and only documented paths, methods, content types and
bodies reach your application. Start with `monitor`, then switch to `block` (`400`).

```yaml title="opngw-config.yaml"
format: 1
apis:
  - name: App
    schema:
      mode: monitor
      document:
        openapi: 3.1.0
        info: { title: App, version: "1" }
        paths:
          /api/items:
            get: { responses: { "200": { description: ok } } }
```

In a repository, use `file: openapi/app.yaml` instead of `document`. Hosted applications attach
their documents in the manifest (see [Application manifest](../developers/applications/manifest.md)).

## Security events

**Security → Security events** (or `GET /api/v1/tenants/{tenant}/security-events`) lists what
rules, the WAF, spam protection and request validation found, also in `monitor` mode. Read it before
switching to `block`. Error codes such as `blocked` and `challenge_required` are listed in
[Errors](../reference/errors.md).

## Related pages

- [Declarative configuration](../developers/declarative-configuration.md)
- [Log export](log-export.md)
- [Limits](../reference/limits.md)
