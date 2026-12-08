---
title: Error codes
description: Error answers of the gateway, the management API and the bindings endpoint, with what to check.
updated: 2026-12-08
audience: [developers, operators]
tags: [reference, errors, troubleshooting]
---

Every answer of the gateway carries `X-Request-Id`. Log the same id in your application, so
gateway and application entries can be matched, and look a request up in the traffic log with
`GET /api/v1/tenants/{tenant}/traffic?request_id=<id>`.

## Gateway

A gateway answer is JSON:

```json
{ "error": "no_route", "request_id": "0f8c2b6e…" }
```

| Status | Code | Meaning | Check |
| --- | --- | --- | --- |
| 400 | `bad_request` | Malformed request, or rejected by the OpenAPI document | Security events |
| 401 | `unauthorized` | Missing or invalid credential | The route's `access`; [Publish an API](../developers/apis/publish.md) |
| 403 | `insufficient_scope` | A scope is missing | Scopes of the key or token |
| 403 | `insufficient_permission` | The person lacks a permission (roles of the user directory) | Roles; counts from the next token |
| 403 | `organization_required` | The token is for no organization | Organizations of the application |
| 403 | `blocked` | Firewall rule or WAF (the status can differ per rule) | Security events |
| 403 | `challenge_required` | A `challenge` rule, client without clearance | Rules |
| 403 | `tls_version_too_low` | Public bucket domain with `min_tls: 1.3`, client without TLS 1.3 | [Public buckets](../developers/storage.md#public-buckets-and-custom-domains) |
| 404 | `no_route` | Host and path match no deployed route | Deployment, host, prefix |
| 404 | `not_found` | `/` of a public bucket: listings are never public | [Public buckets](../developers/storage.md#public-buckets-and-custom-domains) |
| 405 | `method_not_allowed` | Public buckets serve only `GET` and `HEAD` (see `Allow`) | [Public buckets](../developers/storage.md#public-buckets-and-custom-domains) |
| 410 | `version_retired` | API version retired or past its sunset | [API versions](../developers/apis/versions.md) |
| 413 | `payload_too_large` | Above the route's body limit | Route `max_body` |
| 421 | `wrong_region` | Tenant pinned to another data region | DNS, edges |
| 429 | `rate_limited` | Rate limit or quota reached | `Retry-After` |
| 502 | `bad_gateway` | Target closed or sent an invalid answer | Application log |
| 503 | `no_healthy_target` | All targets unhealthy or their circuit is open, or an isolate host is starting again (`Retry-After: 2`, at most 60 s) | Health check; retry after the header |
| 503 | `isolate_host_busy` | The isolate host of the route's isolate already has 256 requests in flight (over all isolates it runs; `Retry-After: 1`) | Retry after the header; spread slow requests |
| 503 | – | A sleeping environment did not start within 30 s; `Retry-After: 5` | [Scale to zero](../developers/applications/environments.md#scale-to-zero) |
| 504 | `gateway_timeout` | No response head within the route's timeout | Application, route `timeout` |

Other codes come from your application. gRPC callers get the matching `grpc-status`. A `401` for
an invalid token carries `WWW-Authenticate: Bearer realm="opngw", error="invalid_token"`; the
reason is not revealed to the client.

### No route or no healthy target

1. **Deployed?** A tenant draft alone is not live: `opngw config apply --dry-run` shows
   differences, the console shows the rollout per node. For applications, check the deployment.
2. **Host:** a route with `host` does not answer on an IP address or another name.
3. **Prefix:** whole path segments, without the version segment (`/v2`).
4. **Target:** reachable from the gateway (inside containers not `127.0.0.1`), the health check
   path answers `200` and is not protected by the application's own authentication.
5. A target returns after enough successful health checks and its probation time.

## Management API

Errors of the management API are JSON with a stable code and a human-readable message:

```json
{ "error": "missing_inputs", "message": "secret smtp-password is missing in production" }
```

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `bad_request` | The request is malformed; the message names the field |
| 401 | `unauthorized` | Sign-in or a management token is required |
| 403 | `forbidden` | Your role or the token's scopes do not allow this |
| 403 | `token_scope` | The management token lacks a scope |
| 403 | `mfa_required`, `sign_in_again` | The action needs a recent or stronger sign-in |
| 403 | `read_only` | A database editor query writes without `"write": true` |
| 404 | `not_found` | The object does not exist or you may not see it |
| 409 | `conflict` | An object with that name already exists |
| 409 | `in_use` | The object is still used (a bound database, an API version with routes) |
| 409 | `busy` | Another operation on the object is running |
| 409 | `no_runner` | No approved runner can take the application environment |
| 409 | `no_isolate_runner` | The environment has isolates, but no runner supports them |
| 409 | `installation_in_use` | A GitHub connection is still used by applications (`?force=true`) |
| 409 | `installation_unavailable` | The GitHub connection of the application cannot be used in this tenant |
| 409 | `not_running` | The PostgreSQL instance is not running |
| 413 | `too_large` | Upload or archive above the limit |
| 422 | `invalid` | The object fails validation; the message names the problem |
| 422 | `invalid_manifest` | `opngw.yaml` has problems, one per line in the message |
| 422 | `invalid_deployment` | Unpinned or missing images, unknown environment, workflows |
| 422 | `missing_inputs` | Secrets or variables the manifest asks for are not set |
| 422 | `approval_required` | A `kind: management_access` resource waits for a person's approval; `diagnostics.approvals` lists `grant`, `code`, `url`; the deployment starts once approved |
| 403 | `management_access_scope` | An application's management token was used outside the people endpoints and the profile field list of its user directory |
| 403 | `person_required` | Management access is approved by a person, not with a token |
| 422 | `no_manifest` | The repository has no `opngw.yaml` at the given path |
| 422 | `reference_not_found` | The connected branch of an application's repository does not exist, or the token cannot see the repository |
| 422 | `rule_conflict` | A firewall rule conflicts with another |
| 429 | `too_many` | Too many attempts; try again later |
| 500 | `internal` | Unexpected error; the control plane log has details |
| 502 | `repository_unreachable`, `github_unreachable`, `runner_unavailable` | An upstream service did not answer |
| 503 | `busy` | The control plane's database stayed locked or contended past its wait (SQLite busy, PostgreSQL serialization failure or lock timeout, no free connection); `Retry-After: 2`, safe to retry. `opngw deploy --wait` retries it by itself |
| 503 | `unavailable` | A service the request needs is not available |

## Email sending

The send and suppression calls under `/api/v1/tenants/{tenant}/email/sending/…` answer in
Cloudflare's envelope with its numeric codes; opngw adds `detail`, the reason for people
([Send email](../developers/email.md#limits-and-errors)):

```json
{ "success": false, "errors": [{ "code": 10205, "message": "email.sending.error.email.recipient_suppressed", "detail": "on the suppression list: a@example.org" }], "messages": [], "result": null }
```

| Status | Code | Message | Meaning |
| --- | --- | --- | --- |
| 400 | `10001` | `email.sending.error.invalid_request_schema` | Malformed body, address, subject or headers; more than 50 recipients or 32 attachments |
| 400 | `10001` | `invalid_scope_value`, `scope_value_requires_type`, `scope_immutable` | A suppression's scope is wrong |
| 400 | `10200` | `email.sending.error.email.too_big` | The message is larger than 25 MiB |
| 400 | `10202` | `email.sending.error.email.invalid` | A raw message is unreadable or has no `From` |
| 400 | `10205` | `email.sending.error.email.recipient_suppressed` | A recipient is suppressed |
| 401 | `10101` | `email.sending.error.authentication.unauthorized` | No credential, or an unknown key |
| 403 | `10102` | `email.sending.error.authentication.forbidden` | The key may not use the sender, or the member lacks the permission |
| 403 | `10102` | `read_only` | A read-only (`policy`) suppression |
| 403 | `10105` | `email.sending.error.authentication.not_entitled` | Email sending is not set up on the installation |
| 403 | `10203` | `email.sending.error.email.sending_disabled` | Sending is turned off for the domain |
| 403 | `10204` | `email.sending.error.email.sender_not_configured` | The domain is not a sending domain of the tenant |
| 404 | `10000` | `email.sending.error.not_found` | Unknown message or suppression |
| 409 | `10001` | `email.sending.error.invalid_request_schema` | The `Idempotency-Key` was used for another body |
| 409 | `10206` | `email.sending.error.email.sending_not_ready` | The domain's DNS records are not verified yet |
| 429 | `10004` | `email.sending.error.throttled` | Rate or queue limit; `Retry-After` |
| 500 | `10002` | `email.sending.error.internal_server` | Unexpected error |

The deprecated `POST …/email/messages` and `…/email/suppressions` (removed in 0.3.0) keep the
management API's error shape above.

## Bindings endpoint

The SDK endpoint `http://opngw-bindings` answers `{"error": {"code", "message"}}`; the code is
also in the header `x-opngw-error`.

| Status | Code | Meaning |
| --- | --- | --- |
| 400 | `invalid` | Malformed call |
| 400 | `sql` | SQL error of a SQLite query |
| 404 | `binding_not_found` | No binding of that name in the environment |
| 404 | `object_not_found` | No such object in the bucket |
| 409 | `wrong_kind` | The binding has another kind |
| 412 | `precondition_failed` | `if-match` / `if-none-match` failed |
| 413 | `too_large` | Object or result too large |
| 416 | `range_not_satisfiable` | Range outside the object |
| 502 | `unavailable` | The data service is not reachable or refused the environment's credential; redeploy the environment to renew it |
| 504 | `timeout` | The data service did not answer in time |

An email binding's `send` and `send_raw` answer the email service's refusals with Cloudflare's
`send_email` codes (`E_VALIDATION_ERROR`, `E_TOO_MANY_RECIPIENTS`, `E_SENDER_NOT_VERIFIED`,
`E_RECIPIENT_SUPPRESSED`, `E_RATE_LIMIT_EXCEEDED` with `Retry-After`, …) as `code` and in
`x-opngw-error`, with the HTTP status of [Email sending](#email-sending); see [the email binding](../developers/email.md#send-from-an-application-the-email-binding).

## Data services

| Answer | Meaning |
| --- | --- |
| `403 QuotaExceeded` | A bucket write would pass the tenant's storage quota |
| `507 full` | A SQLite database reached its size limit |
