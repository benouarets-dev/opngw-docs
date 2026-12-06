---
title: Identity header
description: Verify the signed X-Opngw-Identity header in your application on every request.
updated: 2026-12-06
audience: developers
tags: [identity, jws, jwt, security, eddsa]
---

For routes with API key or OAuth access, opngw removes the caller's credential and sends the target a
signed `X-Opngw-Identity` header instead ([ADR-0011](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0011-authentication-and-identity-header.md)). Targets should **verify it on every request** and
reject requests without a valid header – this is what makes direct calls that bypass the gateway
useless.

## Format

A compact JWS: header `{"alg":"EdDSA","typ":"opngw-identity+jwt","kid":"…"}`, claims:

| Claim | Meaning |
|---|---|
| `iss` | always `opngw` |
| `aud` | id of the target pool (shown in the console under *Targets*; the pool name in static file mode; `${OPNGW_IDENTITY_AUDIENCE}` for hosted components) |
| `sub` | `key:<id>` for API keys, the token's `sub` (or client id) for OAuth |
| `tenant` | tenant id |
| `issuer` | OAuth only: issuer of the token; `sub` is unique per issuer |
| `organization` | OAuth only: organization the token is for (`org_id`) |
| `permissions` | OAuth only: permissions of the person (list), left out if there are none |
| `auth_method` | `api_key` or `oauth` |
| `key_id` / `client_id` | API key id / OAuth client id |
| `scopes` | granted scopes (array) |
| `iat`, `exp` | issued at / expires (60 s) |
| `jti`, `request_id` | token id (replay detection) and request id (`X-Request-Id`) |

Personal data (e-mail, names) is never included.

## Keys

Every gateway publishes the public keys of **all** gateways at
`https://<gateway>/.well-known/opngw/jwks.json` (Ed25519, `kty: OKP`). Cache the set for a few minutes;
refresh once when a token has an unknown `kid`, then reject.

## Checks

1. Algorithm is `EdDSA`, the key is found by `kid` in the JWKS, the signature verifies.
2. `iss == "opngw"` and `aud ==` your pool id.
3. `exp` is in the future and `iat` not in the future (allow a few seconds of clock skew).
4. Authorize with `scopes`, `sub` and `tenant`.

## Verify it

The [SDKs](sdk.md#the-identity-header) verify it in every language (`verifyIdentity`,
`opngw.VerifyIdentity`, `opngw.verify_identity`, `opngw::identity::verify_identity`,
`Identity.VerifyAsync` in C#, `Identity.verify` in Java), with a cached key set. Otherwise use a JOSE library of your language, or the starters in
[opngw-skills](https://github.com/benouarets-dev/opngw-skills/tree/main/opngw-app/assets) (Node.js, Python and Go).

```rust tab="Rust"
let jwks: opngw_identity::jwt::JwkSet = serde_json::from_slice(&jwks_bytes)?;
let identity = opngw_identity::verify(header_value, &jwks, POOL_ID, unix_now)?;
```

```js tab="Node.js (jose)"
import { createRemoteJWKSet, jwtVerify } from "jose"

const jwks = createRemoteJWKSet(new URL("https://gateway.example.com/.well-known/opngw/jwks.json"))

export async function identity(req) {
  const { payload } = await jwtVerify(req.headers["x-opngw-identity"], jwks, {
    issuer: "opngw",
    audience: process.env.OPNGW_POOL_ID,
    algorithms: ["EdDSA"],
    typ: "opngw-identity+jwt",
    clockTolerance: 5,
  })
  return payload // { sub, tenant, auth_method, scopes, … }
}
```

```python tab="Python (PyJWT)"
import jwt

jwks = jwt.PyJWKClient("https://gateway.example.com/.well-known/opngw/jwks.json")

def identity(header: str) -> dict:
    key = jwks.get_signing_key_from_jwt(header)
    return jwt.decode(header, key.key, algorithms=["EdDSA"], issuer="opngw",
                      audience=POOL_ID, leeway=5)
```

```cs tab="C# (Opngw.Sdk)"
using var keys = new RemoteIdentityKeys("https://gateway.example.com/.well-known/opngw/jwks.json");

var identity = await Identity.VerifyAsync(request.Headers[Identity.Header],
    new VerifyIdentityOptions { Keys = keys, Audience = poolId }); // IdentityException on failure
```

```java tab="Java (com.opngw:sdk)"
IdentityKeys keys = new RemoteIdentityKeys("https://gateway.example.com/.well-known/opngw/jwks.json");

Identity identity = Identity.verify(request.getHeader(Identity.HEADER),
    VerifyIdentityOptions.of(keys, poolId)); // IdentityException on failure
```

## What else the application receives

- `X-Opngw-Identity` (not on `public` routes), `X-Request-Id`, `X-Forwarded-For`,
  `X-Forwarded-Proto: https`, `X-Forwarded-Host`.
- Client-supplied `X-Opngw-*` and forwarding headers are removed or replaced. The header with the
  caller's credential is removed on authenticated routes.
- The full path, unless the route has `strip_prefix: true` or a `rewrite`. A version segment such
  as `/v2` is always removed.

Public routes carry no identity, so the application cannot tell callers apart there. Keep them
read-only, or put a sign-in of the application itself behind them.
