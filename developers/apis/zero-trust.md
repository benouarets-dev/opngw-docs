---
title: Zero Trust routes
description: Put internal pages behind the sign-in of a user directory with a zero_trust access rule - the sign-in flow, sessions and when they end, policies, the identity header and what the application still has to check.
updated: 2026-12-04
audience: developers
tags: [zero-trust, access, routes, sign-in, user-directories, identity, iap]
---

A **Zero Trust route** puts pages of an application behind the sign-in of a
[user directory](../../administrators/user-directories.md): admin pages, an agents' inbox, an
internal tool. The gateway signs people in, keeps a session for them and checks a policy on every
request; only then does it forward the request, with the person in the signed
[identity header](../identity-header.md). The application needs no sign-in of its own. The design
is in
[ADR-0112](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0112-zero-trust-routes.md).

Use it for people who work with a browser. Services and scripts call APIs with an
[API key or a token](publish.md#access-rules).

## The access rule

```yaml title="opngw.yaml"
routes:
  - host: shop.example.com
    access: { public: true }
  - host: shop.example.com
    prefix: /admin
    access: { zero_trust: { directory: staff } }
```

The longest matching prefix wins, so `/admin` needs a person of the directory `staff` while the
rest of the host stays public. To protect everything but a few paths, turn it around: `/` is the
Zero Trust route and the public paths get their own routes.

| Field | Description |
| --- | --- |
| `directory` | Required. The tenant's user directory by name (or id). |
| `groups` | The person must be in at least one of these groups |
| `roles` | The person must have at least one of these roles |
| `emails` | Allowed e-mail addresses (case-insensitive) |
| `email_domains` | Allowed e-mail domains, without `@` |
| `allowed_cidrs` | Allowed source networks, for example `["203.0.113.0/24"]` |
| `require_mfa` | `true`: only sessions signed in with a second factor |
| `session_ttl_seconds` | Lifetime of the gateway session, 300–86400, default 3600 |
| `login_url` | Optional own sign-in page for browsers without a session: an `https` URL or a path (see [Own sign-in page](#own-sign-in-page)); default: the directory's sign-in |

- Each list takes at most 100 entries. Empty lists do not restrict anything.
- `emails` and `email_domains` together: either one admits.
- With `zero_trust`, the gateway accepts only a session or a token of that directory on the route.
  `api_key` and `oauth` entries next to it are not used; give API callers their own route. An
  `mtls` entry next to it is required in addition (a client certificate and the session).
- In a hosted application, a route whose directory the tenant does not have stays offline until
  the directory exists (see [Components](../applications/components.md#routes)). Requests to its
  path then match the next shorter route, if there is one. The application must not rely on the
  route alone (see [What the application checks](#what-the-application-checks)).

## Sign-in and the session

A browser navigation (`GET` or `HEAD` that accepts `text/html`) without a session is sent to the
directory's sign-in. Every other request without a session gets `401 unauthorized`.

1. The gateway answers `302` to the directory's authorization endpoint with an OpenID Connect
   authorization request (`response_type=code`, the directory's Zero Trust client, PKCE with
   `S256`, `state`, `nonce`, `scope=openid email profile groups`). It keeps `state`, `nonce`, the
   PKCE verifier and the requested path in the short-lived cookie `opngw_zt_flow` (signed by the
   gateway, `HttpOnly`, `Secure`, `SameSite=Lax`, sent only to the callback, 10 minutes).
2. The person signs in at the directory as anywhere else: passkey, password, federation or the
   organization's SSO. A person who is already signed in there comes back at once.
3. The directory returns the browser to `https://<host>/.well-known/opngw/zt/callback` with a
   code. The gateway checks `state` against the flow cookie, exchanges the code with the PKCE
   verifier, verifies the ID token (signature, issuer, audience, expiry, `nonce`), checks the
   policy, sets the session cookie and returns the browser to the requested path (`303`).

Every user directory has a **Zero Trust client** ("Zero Trust access") for this. opngw creates it
on the first sign-in; it has no secret and may send codes only to the callback of hosts that have
a Zero Trust route on this directory. It shows up among the directory's applications and cannot
be changed. Routes without a `host` have no callback and get `401` instead of a redirect.

Failed sign-ins answer `403` with the reason: `sign_in_expired` (no or an old flow cookie: start
again from the page), `state_mismatch` (another sign-in in the same browser started later),
`issuer_mismatch`, `nonce_mismatch` or `sign_in_failed`. A failed code exchange is a `502`.

The session is the cookie `opngw_zt` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`): a token
signed by the gateway for this host and this directory, valid on every gateway of the
installation for `session_ttl_seconds`.

API clients that hold an access token of the directory can send it as `Authorization: Bearer` on a
request to the route; the gateway accepts it and sets the session cookie on the response.

`GET /.well-known/opngw/zt/logout?to=/` removes the cookie and redirects to `to`. Signing out at
the directory as well is the directory's own sign-out.

### When a session ends

A session ends when it expires, at logout, and when the directory ends the person's sessions:

- the person is disabled or deleted (in the console, through the management API, or by the person
  deleting their account),
- an administrator signs the person out everywhere,
- the person resets their password or passkey with a mailed link,
- the organization's identity provider deactivates or deletes the person through SCIM.

The gateways learn this with the next configuration version, usually within a second; a gateway
that cannot reach the control plane keeps sessions until they expire, at most
`session_ttl_seconds`. The next request without a valid session starts a new sign-in, which the
directory refuses for disabled and deleted people.

The session keeps the person's subject, e-mail address, groups, roles and whether a second factor
was used, as they were at sign-in. Other changes in the directory (new or removed groups and roles)
count from the next sign-in. Shorten `session_ttl_seconds` where that matters.

### Own sign-in page

With `login_url`, browsers without a session go to that page instead, with the requested path as
`redirect_uri` (a path, not an OAuth parameter). The page signs the person in itself and hands a
token of the directory to the gateway: `POST /.well-known/opngw/zt/session` on the same host, with
the token as `Authorization: Bearer` or the form field `token`. With a form field `to` (a path)
the answer is a `303` redirect there, otherwise
`{"authenticated": true, "sub": "…", "expires_at": …}`.

## The policy

On every request the gateway checks the session against the rule, in this order; the first
failure is a `403` with the reason:

| Check | Reason |
| --- | --- |
| Source address in `allowed_cidrs` | `cidr_denied` |
| Second factor (`amr` with `mfa`, `otp`, `totp`, `hwk`, `webauthn` or `fido`) | `mfa_required` |
| E-mail address in `emails` or its domain in `email_domains` | `email_denied` |
| One of the `groups` | `group_denied` |
| One of the `roles` | `role_denied` |

The rule is checked on every request, so a stricter rule applies to existing sessions at once.

To use groups, create them in the directory (see
[User directories](../../administrators/user-directories.md#groups)); the Zero Trust client asks
for them. An own sign-in page has to obtain a token with the `groups` scope itself.

## What the application receives

The gateway removes the `Authorization` header and its own `opngw_` cookies and adds the signed
[identity header](../identity-header.md) `X-Opngw-Identity`:

| Claim | On a Zero Trust route |
| --- | --- |
| `auth_method` | `zero_trust` |
| `sub` | The person's subject in the directory |
| `issuer` | The directory's issuer; `sub` is unique per issuer |
| `scopes` | The person's groups |
| `permissions` | The person's roles (left out if there are none) |
| `tenant`, `aud`, `iat`, `exp`, `jti`, `request_id` | As on every route |

The header carries no e-mail address or name. An application that shows people by name keeps the
names itself, keyed by `sub`, or reads them through the management API of the directory (see
[Sign people in](../sign-in.md#manage-people-from-the-application)).

## What the application checks

The route is the first lock, not the only one. Verify the identity header on every request to a
protected path and answer `401` without a valid one (see [Checks](../identity-header.md#checks)):

- the signature against the gateways' key set (`/.well-known/opngw/jwks.json` on any host of the
  application), issuer `opngw`, audience `${OPNGW_IDENTITY_AUDIENCE}` and expiry;
- `auth_method == "zero_trust"`: a valid header from an API-key route of the same component is a
  caller, but not a person of the directory (`403`);
- the groups in `scopes`, where the application distinguishes more than the route does.

This matters wherever a request can reach the application without passing the Zero Trust route:
a route that is still offline, a public route on the same component, or frameworks that accept a
request on any path. Next.js, for example, runs any Server Action posted to any page, so each
protected action has to check the header itself.

The [demos](../../demos/index.md) do this in TypeScript: the shop's admin page, the help desk's
agents and the document library (see [Shop: Staff sign-in](../../demos/shop.md#staff-sign-in)).

## WebSockets

A Zero Trust route with `websocket: true` protects WebSocket upgrades the same way: the browser
sends the session cookie with the upgrade, and the target gets the identity header on it. A
browser's WebSocket is not a navigation, so without a session it gets `401`, not a redirect; open
the socket from a page behind the same route. The
[help desk](../../demos/tickets.md#agents-sign-in) keeps its agents' live channels on such a
route and verifies the header in the isolate before the Durable Object accepts the socket.
