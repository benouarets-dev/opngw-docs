---
title: Local development
description: Build an application behind opngw on your machine with a starter and a local gateway.
updated: 2026-12-04
audience: developers
tags: [local-development, starters, gateway, testing]
---

You can develop an application behind a real opngw gateway on your machine, without a control
plane. A gateway also runs alone from a TOML file, which is what local development uses. The
starters and the local setup live in
[opngw-skills](https://github.com/benouarets-dev/opngw-skills/tree/main/opngw-app/assets) and are
MIT-licensed, so your application keeps its own license.

## The contract of every application

1. `GET /healthz` answers `200` without authentication. The gateway's health check calls it;
   expose no data there.
2. Every other endpoint verifies `X-Opngw-Identity` and answers `401` without a valid one
   ([Identity header](identity-header.md)). Never skip the check because "only the gateway can
   reach us".
3. Permissions come from the verified `scopes`. A missing scope is `403`.
4. The application listens on a private address. The gateway is the only way in from outside.
5. Configuration comes from the environment; a missing value stops the start (fail closed).

| Variable | Meaning |
| --- | --- |
| `OPNGW_JWKS_URL` | `https://<gateway>/.well-known/opngw/jwks.json` |
| `OPNGW_POOL_ID` | Expected audience: the **pool id** with a control plane, the **pool name** with a standalone gateway |
| `OPNGW_CA_FILE` | Optional PEM file, if the gateway's certificate comes from a private CA |
| `HOST`, `PORT` | Listen address, default `127.0.0.1:8000` |

## 1. Copy a starter

All three starters implement the same endpoints and pass the same smoke test:

| Starter | Verifies with | Start |
| --- | --- | --- |
| `assets/node` | `jose` | `pnpm install && node server.mjs` |
| `assets/python` | FastAPI + `PyJWT` | `uv run server.py` |
| `assets/go` | standard library only | `go run .` |

In an existing service, add only the verifier and the `/healthz` endpoint.

## 2. Start a local gateway

Copy `assets/local/` to `opngw-local/` in your project and run:

```sh tab="Binary"
sh opngw-local/setup.sh          # certificates, API key and gateway.toml in .opngw/
opngw-gateway --config .opngw/gateway.toml --pretty
```

```sh tab="Docker"
sh opngw-local/setup.sh docker
OPNGW_UID=$(id -u) OPNGW_GID=$(id -g) docker compose -f opngw-local/compose.yaml up
```

With Docker the gateway reaches the application on the host, so start the application with
`HOST=0.0.0.0`. `.opngw/` holds secrets and is ignored by git through its own `.gitignore`.

## 3. Check the four calls

Start the application with the environment `setup.sh` prints, then:

```sh
curl --cacert .opngw/ca.pem -H "X-Api-Key: $(cat .opngw/api-key)" https://localhost:8443/api/me
```

| Call | Expected |
| --- | --- |
| Without a key, through the gateway | `401` from the gateway |
| With the key | `200` and the caller's identity |
| Directly on the application's port, without the header | `401` from the application |
| `POST /api/items` with a key without `items:write` | `403` |

All four must hold before you add features.

## Bindings locally

With the [SDK](sdk.md), the same binding names point at local resources (a SQLite file, an
in-memory bucket, a local PostgreSQL), so code runs unchanged. The SDKs' dev runtime runs all
bindings, queue consumers, workflows and cron locally, also for containers
([SDK](sdk.md#local-runtime-for-development-and-tests)). `opngw env pull` writes an
environment's variables to `.env.local`.

## Checklist before production

- [ ] The application is not reachable from outside except through the gateway.
- [ ] The four calls behave as listed, against the real gateway.
- [ ] Every route has the narrowest `access`; `public: true` only where it is meant.
- [ ] `oauth` names a user directory the tenant has; otherwise the route stays offline.
- [ ] Rate limits on every route, stricter on public ones.
- [ ] WAF in `block` mode after a period in `monitor`; an OpenAPI document for request validation.
- [ ] mTLS to the targets (`tls: true`) if the network between them is shared.
- [ ] [API versions](apis/versions.md) from the first release.
- [ ] `opngw config apply --dry-run` runs on every merge request.
- [ ] Logs use `X-Request-Id`, so gateway and application entries can be matched.
