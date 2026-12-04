---
title: Secrets and settings
description: Let opngw generate secrets, compute values from them, and ask for the rest once per environment.
updated: 2026-12-04
audience: developers
tags: [applications, secrets, variables, configuration]
---

`opngw.yaml` never holds secret values. The top-level `secrets` and `variables` sections say what
opngw creates itself and what it asks for once per environment
([ADR-0055](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0055-manifest-inputs.md)).

## Declare them

```yaml title="opngw.yaml"
secrets:
  db-password: { generate: password }              # created once per environment
  session-key: { generate: hex, length: 32 }       # 32 random bytes as hex
  database-url:                                    # computed at every deployment
    value: "postgres://app:${db-password}@db:5432/app?sslmode=disable"
  smtp-password: { description: Password of the SMTP account }   # asked for
variables:
  PUBLIC_URL: { description: Public address, default: "https://app.example.com" }
  SMTP_HOST: { description: SMTP server }          # asked for (no default)
components:
  api:
    env:
      BASE_URL: "${PUBLIC_URL}/api"                # variables in values; $${ is a literal ${
    secrets:
      DATABASE_URL: database-url
      SMTP_PASSWORD: smtp-password
```

- `generate` takes `password` (letters and digits), `hex` or `base64`; `length` is 16–128
  (default 32).
- A `value` template may use declared secrets and variables.
- A secret without `generate` or `value`, a referenced secret that is not declared, and a variable
  without default and value are **asked for** before the first deployment.

## Values opngw provides

Component variables may use:

| Placeholder | Value |
| --- | --- |
| `${OPNGW_IDENTITY_AUDIENCE}` | Audience of the identity header the gateway signs for this component (its pool) |
| `${OPNGW_APPLICATION}` | Application name |
| `${OPNGW_ENVIRONMENT}` | Environment name |
| `${OPNGW_COMPONENT}` | Component name |

For example `IDENTITY_AUDIENCE: "${OPNGW_IDENTITY_AUDIENCE}"` for a service that verifies the
[identity header](../identity-header.md). Resources add their own values; see
[Bindings](../bindings.md).

## Provide what is missing

The application page in the console shows one form with everything still missing for an
environment; `GET /api/v1/tenants/{tenant}/applications/{id}/inputs?environment=production`
returns the same list. A deployment without them fails with `422 missing_inputs`.

From a linked directory ([CLI](../cli.md)):

```sh
opngw env ls -e production                                     # what is set, what is missing
printf %s "$SMTP_PASSWORD" | opngw env add smtp-password -e production
opngw env add SMTP_HOST -e production                          # hidden prompt
```

Or by application name:

```sh
printf %s "$DATABASE_URL" | opngw app secret set shop production database-url
opngw app secret set shop production tls-key --from-file key.pem
```

- Values are sealed and never shown again; listings show names and dates only.
- A changed value reaches the containers with the next deployment.
- Never pass a secret value as a command argument; it would end up in the shell history.

Variables can also be set with
`PUT /api/v1/tenants/{tenant}/applications/{id}/variables/{environment}/{name}` and
`{ "value": "…" }`, secrets with `PUT …/secrets/{environment}/{name}`. Secrets need `config:write`.

## Local development

`opngw env pull` writes the environment's variables to `.env.local` (mode 0600). Secret values
are write-only in opngw, so the file lists secrets only as comments to fill in by hand.
