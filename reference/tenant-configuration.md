---
title: Tenant configuration
description: Every field of the tenant configuration file for opngw config apply, format 1.
updated: 2026-12-04
audience: [developers, administrators]
tags: [reference, configuration, config-apply, routes, waf]
---

This page lists the fields of a tenant configuration file (`format: 1`) for
`opngw config apply`, described in [Declarative configuration](../developers/declarative-configuration.md).
It is not the application manifest; that one is in the [Manifest schema](manifest.md). The
fields are those of the management API (`GET /api/v1/openapi.json`).

Unknown fields are rejected. Defaults are in parentheses; **bold** fields are required.

## Top level

| Field | Meaning |
|---|---|
| **`format`** | `1` |
| `pools`, `apis`, `routes`, `rules`, `lists`, `waf` | Sections; absent = unchanged |

## Pool

| Field | Meaning |
|---|---|
| **`name`** | Unique; routes refer to it |
| **`targets`** | `host:port`, round robin; quote them in YAML |
| `health_check` | `path` (`/healthz`), `expected_status` (200), `interval_ms` (5000), `timeout_ms` (1000), `unhealthy_threshold` (3), `healthy_threshold` (2), `probation_ms` (10000) |
| `tls` | mTLS to the targets (`false`), see [Certificates](../administrators/certificates.md) |
| `circuit_breaker` | `consecutive_failures` (5), `open_ms` (30000) |
| `slow_start_ms` | Ramp for a target that returns |
| `protocol` | `http1` (default) or `http2` (gRPC) |

## API

| Field | Meaning |
|---|---|
| **`name`** | Unique; routes refer to it |
| `schema` | OpenAPI document of unversioned routes |
| `versions` | List of versions |

Version: **`name`**, **`status`** (`draft`, `beta`, `stable`, `deprecated`, `retired`; at most one
`stable`), `sunset_at` (RFC 3339), `link` (https migration guide), `schema`.

Schema: `mode` (`off`, `monitor`, `block`) and `document` (inline OpenAPI 3.x) or `file` (path next to
the configuration file).

## Route

| Field | Meaning |
|---|---|
| **`api`**, `version` | API name and version; no version = unversioned |
| `host` | Exact host or `*.example.com`; absent = any |
| **`prefix`** | Path prefix, whole segments |
| **`pool`** | Pool name |
| **`access`** | `public: true`, or `api_key: { scopes: [] }`, `oauth: { directory: name, scopes: [], permissions: [], organization: false }`, `mtls: { subjects: [] }` (consumer client certificates), and/or `zero_trust: { directory: name, emails: [], email_domains: [], groups: [], roles: [], allowed_cidrs: [], require_mfa: false, session_ttl_seconds: 28800, login_url }` (identity-aware proxy with signed `opngw_zt` cookie); all configured methods, scopes and permissions are required |
| `strip_prefix` | Remove the prefix before forwarding (`false`) |
| `rate_limits` | Up to 5: `key` (`ip`, `credential`, `route`), `requests`, `window_seconds` (≤ 86400) |
| `quotas` | Up to 3: `key`, `requests`, `period` (`day`, `month`) |
| `max_body_bytes` | 413 above it |
| `crs` | `rules` (inline SecLang or pinned upstream file), optional `upstream` (`owasp_crs_4_25_2_protocol_subset`), `mode` (`off`, `monitor`, `block`), `paranoia` (1–4), `threshold` (5) |
| `timeout_ms` | Time to the response head, all attempts (≤ 300000) |
| `retries` | `attempts` (2, 1–5), `per_try_timeout_ms`, `on` (`[502, 503, 504]`); requests without a body only |
| `rewrite` | `prefix`; `request_headers` and `response_headers`, each with `set` (map) and `remove` (list) |
| `cors` | **`origins`**, `methods`, `headers`, `expose_headers`, `credentials` (`false`), `max_age_seconds` |
| `websockets` | Forward WebSocket upgrades (`false`) |
| `waiting_room` | Peak-traffic waiting room: `enabled` (`true`), **`max_active_users`** (1–1000000), **`new_users_per_minute`** (1–100000), `session_ttl_seconds` (300, 30–3600), `title`, `message` |
| `cache` | Tenant-isolated response caching (L1 edge + L2 gateway): `enabled` (`true`), `default_ttl_seconds` (60, 1–86400), `max_ttl_seconds` (3600, ≤ 604800), `max_body_bytes` (1048576, 1024–10485760), `stale_while_error_seconds` (0, ≤ 86400), `tiered` (`true`), `vary` (up to 10 safe header names) |
| `wasm_plugins` | Up to 4 `proxy-wasm` (ABI v0.2.1) plugins: **`name`** (`a-z`, `0-9`, `-`, `_`), **`wasm_base64`** (≤ 512 KiB decoded `.wasm`), `config` (≤ 16 KiB), `fail_open` (`false`), `max_fuel` (`1000000`, 1000–10000000) |

## Rule

**`expression`**, **`action`**, `description` (identifies the rule), `enabled` (`true`).

| Action | Fields |
|---|---|
| `type: block` | `status` (403; 400–599) |
| `type: log` | Security event only |
| `type: skip` | Stop evaluating rules |
| `type: challenge` | Browsers solve a proof of work (with an accessible no-JavaScript fallback) |
| `type: set_header` | `name`, `value` (request to the target) |
| `type: rate_limit` | `requests`, `window_seconds`, `keys` (`[ip.src]`) |

The expression language is described in [Firewall and WAF](../administrators/firewall-waf.md).

## List

**`name`** (`a-z`, `0-9`, `_`; used as `$name`), **`items`** (up to 10000).

## WAF

| Field | Meaning |
|---|---|
| **`mode`** | `off`, `monitor`, `block` |
| `disabled` | Categories: `sqli`, `xss`, `cmdi`, `lfi`, `ssrf`, `protocol` |
| `exceptions` | `rule` (id or category), optional `path_prefix`, `location` |
| `spam` | `enabled`, `honeypots` (field names), `duplicates`, `bursts` |
| `response` | `mode` (`off`, `monitor`, `mask`, `block`), `disabled` (`credit_card`, `iban`, `private_key`, `credential`, `jwt`, `stack_trace`), `max_body_bytes` (default `262144`, max `1048576`), `mask` (default `[REDACTED]`) |
| `leaked_credentials` | `mode` (`off`, `monitor`, `flag`, `block`), `paths` (sign-in prefixes), `fields` (password field names; default `password`, `passwd`, `pass`, `current_password`, `new_password`) |
| `sequences` | Multi-step abuse rules: `id`, `steps` (`method`, `path_prefix`, optional `status`), `window_seconds` (1–3600), `action` (`log`, `block`, `rate_limit`) |
| `script_monitoring` | `mode` (`off`, `report_only`), `allowed_sources` (CSP script origins/hosts, e.g. `self`, `https://cdn.example.com`) |
| `ddos` | Adaptive L7 DDoS mitigation (edge + gateway): `mode` (`off`, `monitor`, `mitigate`), `sensitivity` (3, 2–20), `trigger_requests` (50, 5–100000 per 10 s), `client_burst_limit` (20, 1–10000), `action` (`challenge`, `block`) |
