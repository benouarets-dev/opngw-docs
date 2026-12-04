---
title: Publish an API
description: Put an API behind the gateway with routes, access rules, API keys, token issuers, rate limits and request validation.
updated: 2026-12-04
audience: developers
tags: [apis, routes, access, api-keys, oauth, zero-trust, rate-limits]
---

An API reaches the internet only through a **route** of the gateway. A route matches a host and a
path prefix and forwards to a pool of targets; it always says who may call it.

There are two ways to publish an API:

- **As a component of a hosted application.** Describe it in `opngw.yaml` with its port, routes,
  replicas and health check, and deploy the application
  ([ADR-0082](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0082-applications-expose-services.md)).
  See [Components](../applications/components.md#routes).
- **As a service that runs elsewhere.** Describe pools, APIs and routes in a tenant configuration
  and apply it with `opngw config apply`, the management API or the
  [Terraform provider](https://github.com/benouarets-dev/terraform-provider-opngw). See
  [Declarative configuration](../declarative-configuration.md).

The console no longer edits pools, APIs and routes by hand.

## Access rules

Every route requires an explicit access rule (default-deny):

| Caller | `access` |
| --- | --- |
| Services, scripts, partners | `api_key: { scopes: ["orders:read"] }` |
| People of a user directory, or users and services of another identity provider | `oauth: { directory: customers, scopes: ["orders.read"] }` |
| Both | Both entries; either is accepted |
| People with a browser, for internal pages | `zero_trust: { directory: staff }`: the gateway signs them in and keeps a session (see [Zero Trust routes](zero-trust.md)) |
| Everyone | `public: true` |

```yaml title="opngw-config.yaml"
format: 1
pools:
  - { name: orders, targets: ["10.0.0.5:8080"], health_check: { path: /healthz } }
apis:
  - { name: Orders }
routes:
  - api: Orders
    host: api.example.com
    prefix: /orders
    pool: orders
    access:
      api_key: { scopes: ["orders:read"] }
      oauth: { directory: customers, scopes: ["orders.read"] }
  - api: Orders
    host: api.example.com
    prefix: /orders/status
    pool: orders
    access: { public: true }
    rate_limits: [{ key: ip, requests: 30, window_seconds: 60 }]
```

All listed scopes are required; `scopes: []` accepts any valid credential. Methods are not part
of a route: separate reading from writing by scope in the application, or with a firewall rule on
`http.method`.

> [!WARNING]
> Do not "fix" a `401` with `public: true`. Public routes carry no identity, so the application
> cannot tell callers apart.

## API keys

Create keys in the console (tenant → **API keys**) or with a token holding `config:write`. The key
is shown once and works at once, without a deployment:

```sh
curl -s -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/api-keys" \
  -H "Authorization: Bearer $OPNGW_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "billing service", "scopes": ["orders:read"], "expires_in_days": 90}'
```

- Clients send `X-Api-Key: opngw_live_…` or `Authorization: Bearer opngw_live_…`, never in the
  URL.
- Give each consumer its own key, so usage and revocation stay separate.
- Rotate with `POST /api/v1/tenants/{tenant}/api-keys/{id}/rotate` and `{"overlap_hours": 24}`;
  the old key works during the overlap. `DELETE /api/v1/tenants/{tenant}/api-keys/{id}` revokes
  at once.

## Tokens of another identity provider

A **token issuer** (`directory` in the API) describes an identity provider whose access tokens are
accepted:

```sh
curl -s -X POST "$OPNGW_URL/api/v1/tenants/$TENANT/directories" \
  -H "Authorization: Bearer $OPNGW_TOKEN" -H "Content-Type: application/json" \
  -d '{"name": "customers", "issuer": "https://login.example.com/",
       "jwks_uri": "https://login.example.com/.well-known/jwks.json",
       "audiences": ["api://orders"]}'
```

- `issuer` must equal the token's `iss` exactly, including a trailing slash.
- The token must be an **access token** for one of the `audiences`, not an ID token.
- Accepted algorithms: RS256, ES256, EdDSA. Scopes come from `scope` or `scp`.
- Opaque tokens: add `"introspection": {"endpoint": "…", "client_id": "…", "client_secret": "…"}`.
- A browser application obtains its token from the provider and sends it as
  `Authorization: Bearer`; the route then needs `cors` with `headers: [authorization]`.

People signing in through a user directory of opngw are described in [Sign people in](../sign-in.md).

## Traffic options

Per route you can set timeouts, retries, prefix and header rewrites, CORS preflights answered by
the gateway, and WebSocket and gRPC proxying. Health checks with hysteresis remove failing targets
and add them back; circuit breakers and slow start keep transient failures away from clients.

## Protection

- **Rate limits and quotas:** sliding-window rate limits per route or custom rule, keyed by IP or
  credential, plus daily and monthly quotas counted across all gateways.
- **OpenAPI validation:** attach an OpenAPI document to an API version (or an `api` component) to
  reject unexpected paths, methods, content types or bodies before they reach the target.
- **WAF, custom rules and bot protection** are set per tenant; see
  [Firewall and WAF](../../administrators/firewall-waf.md).

## Errors callers see

| Answer | Meaning |
| --- | --- |
| `401 unauthorized` | No credential; `WWW-Authenticate: Bearer realm="opngw"` |
| `401` with `error="invalid_token"` | Unknown, expired or revoked credential, wrong issuer or audience |
| `403 insufficient_scope` | Valid, but a scope is missing |
| `404 no_route` | No route for host and path, or not deployed |
| `429` | Rate limit or quota reached |

More in [Error codes](../../reference/errors.md).

## Next steps

- Verify the [identity header](../identity-header.md) in the application.
- Plan [API versions](versions.md) from the first release.
