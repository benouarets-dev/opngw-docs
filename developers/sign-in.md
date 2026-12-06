---
title: Sign people in
description: Sign people into your application with a user directory of opngw over OpenID Connect, and accept their tokens on routes.
updated: 2026-12-05
audience: developers
tags: [sign-in, oidc, oauth, user-directories, pkce]
---

opngw can sign people in for your application: a **user directory** runs hosted, branded sign-in
pages on a domain of the tenant (for example `https://id.example.com`), with passkeys, passwords,
an authenticator app, recovery codes, organizations and roles. Your application uses it like any
OpenID Connect provider. Setting up directories is described in
[User directories](../administrators/user-directories.md).

> [!TIP]
> In a hosted application, a `kind: oidc` resource creates the directory and the web client for
> you and hands the application issuer, client id and secret; see
> [Bindings](bindings.md#sign-in-through-a-user-directory).

## Sign people in

Starters for Next.js and Go are in
[`opngw-auth/assets` of opngw-skills](https://github.com/benouarets-dev/opngw-skills/tree/main/opngw-auth/assets)
(MIT). They keep the tokens in an encrypted cookie, renew them, call an API behind the gateway as
the person, and sign out at the directory too. Register `<APP_ORIGIN>/auth/callback` as redirect
URI and `<APP_ORIGIN>/` as address after signing out.

Any OpenID Connect library works; everything comes from
`https://id.example.com/.well-known/openid-configuration`:

- Authorization code flow with **PKCE (S256)**, required for every application, also with a
  client secret. Redirect URIs are compared exactly.
- Scopes: `openid`, `profile`, `email`, `offline_access` (refresh token) and the API scopes
  registered for the application.
- The access token is for your APIs behind opngw; send it as `Authorization: Bearer`. It is valid
  for 10 minutes.
- Refresh tokens rotate: store the new one before using it. Applications with a secret may use
  the previous one for 30 more seconds (parallel requests).
- Keep tokens on the server in an encrypted, `HttpOnly` session cookie; do not hand them to
  browser code.
- Identify people by `iss` and `sub`, never by e-mail address.
- `prompt=login` and `max_age` ask for a new sign-in, for example before something sensitive;
  check `auth_time`.
- Services use an application of the kind `service` with `client_credentials`.

```mermaid title="Sign-in for your application" alt="The application redirects the person to the hosted sign-in pages of the user directory, for example id.example.com, with an authorization code request and PKCE. After sign-in, the directory redirects back with a code, and the application exchanges it for tokens. The application then calls an API behind the gateway with the access token as a Bearer token; the gateway validates it and forwards the request with the signed identity header."
sequenceDiagram
  participant Browser
  participant App as Your application
  participant Dir as User directory id.example.com
  participant GW as Gateway
  participant API as Your API
  Browser->>App: open the application
  App-->>Browser: redirect, authorization code with PKCE
  Browser->>Dir: sign in with a passkey or password
  Dir-->>Browser: redirect with the code
  Browser->>App: /auth/callback
  App->>Dir: exchange the code for tokens
  Dir-->>App: ID, access and refresh token
  App->>GW: API call, Authorization Bearer
  Note over GW: validate the token, scopes, permissions
  GW->>API: request with X-Opngw-Identity
```

Account creation by mail resumes the original authorization request if the person opens the link
in the same browser within the request lifetime (30 minutes). Otherwise they finish creating the
account and arrive at the registered application home or the directory's account page. To resume
an application invitation after that, start a fresh authorization request and ask the person to
reopen the invitation.

## Sign-in in previews

A [pull request preview](previews.md#sign-in) of an application with a sign-in resource gets its
own empty user directory, `<directory>-<app>-pr-<n>` on `pr-<n>-<app>-` plus the base directory's
host, with a client for the preview's hosts. People of the base directory never sign in to
unreviewed code unless the manifest says `branch: shared` (an own client in the base directory).
The directory or client goes with the preview.

## Organizations (B2B)

Customers that are organizations are built in: do not build teams, invitations or roles yourself.
Define roles with permissions in the console or [in the manifest](#roles-groups-and-profile-fields-in-the-manifest),
create the organization and invite its first
member; members invite each other on the account page. With **Organizations** switched on for the
application (in a hosted application: `organizations: optional` or `required` on its
[`kind: oidc` resource](bindings.md#sign-in-through-a-user-directory)), tokens carry `org_id`,
`roles` and `permissions`. `organization=<id>` in the
authorization request asks for one organization; without it people choose.

## Roles, groups and profile fields in the manifest

A hosted application can define the roles, groups and custom profile fields it needs on its
`kind: oidc` resource; every deployment applies them to the bound directory:

```yaml
resources:
  auth:
    kind: oidc
    directory: Customers
    organizations: required
    roles:
      - name: owner                     # as in tokens: a-z, 0-9, - and _
        description: Runs the company
        permissions: [projects:write, billing:manage, members:invite]
        manage_members: true            # may invite and remove members (organization roles)
      - { name: viewer, permissions: [projects:read] }
      - { name: support, kind: directory } # given everywhere by administrators
    groups: [staff, beta-testers]
    attributes:
      - { key: phone, label: Phone }    # kind: text (default), integer or boolean
      - { key: seats, label: Seats, kind: integer }
```

`kind` of a role is `organization` (given to members of an organization) unless it says
`directory`. The limits are those of the console: 100 roles, 100 groups, 32 profile fields.

- What is missing is created and marked as **managed by** the application and resource; the
  console shows it, and changing or deleting it there (or through the API) answers
  `409 managed_by_manifest`. Change the manifest instead.
- A managed entry that differs from the manifest is updated; one the manifest no longer lists is
  deleted, unless people still have it: then it stays and the deployment warns (`in_use`) until
  you take it away from them and deploy again. A role's or field's type changes only while
  nobody has it.
- An entry someone made in the console is taken over when it is identical; otherwise it is left
  alone and the deployment warns (`differs`). An entry another application's manifest defines is
  left alone too (`managed_elsewhere`), so applications sharing a directory do not fight.
- The warnings are the deployment's (`code: directory_schema`, with `entries` such as
  `role:admin`); `opngw deploy` and the console show them.
- Every change is audited under the application. A preview with `branch: shared` leaves the base
  directory's schema alone; one with its own directory gets the schema.

The application's own [management token](#manage-people-from-the-application) then only gives
these roles, groups and values to people.

## Accept the tokens on a route

In a route's access, name the directory and the scopes to require:

```yaml
access:
  oauth: { directory: customers, scopes: ["orders:read"] }
```

Routes can also require permissions and an organization:

```yaml
access:
  oauth: { directory: customers, permissions: ["invoices:read"], organization: true }
```

The application behind it gets the [identity header](identity-header.md) with `sub`, `issuer`,
`organization` and `permissions`. It must still check that the data belongs to `organization`.

| Answer | Meaning |
| --- | --- |
| `401 unauthorized` | No credential |
| `401` with `error="invalid_token"` | Unknown, expired or revoked token, or wrong issuer or audience |
| `403 insufficient_scope` | Valid, but a scope is missing |
| `403 insufficient_permission` | The person lacks a permission (counts from the next token) |
| `403 organization_required` | The token is for no organization |

## Manage people from the application

Declare a `kind: management_access` resource and opngw gives the application its own token for
the management API, limited to the user directory of one sign-in resource:

```yaml
resources:
  auth: { kind: oidc, directory: Customers }
  mgmt: { kind: management_access, scopes: [people:read, people:manage], directory: auth }
components:
  worker:
    env:
      OPNGW_URL: "${mgmt-url}"            # the management API's origin; paths start with /api/v1
      OPNGW_TENANT_ID: "${mgmt-tenant-id}"
      OPNGW_REALM_ID: "${auth-directory-id}"
    secrets:
      OPNGW_TOKEN: mgmt-token             # opngw_mgmt_…
```

The first deployment that asks for these scopes waits for a person: `opngw deploy` prints a link
and a code (the deploy answers `422 approval_required`), and someone of the tenant who holds the
scopes allows it in the console (**/grants?code=…**) or with `opngw grants approve <code>`. The
deployment then starts by itself. Asking for the same or fewer scopes later needs no approval;
more scopes or another directory ask again. Previews reuse their base environment's approval
with their own directory.

The token belongs to the application's environment, not to a person: it keeps working when the
approver leaves. opngw rotates it every 90 days at a deployment, or on request
(`opngw grants rotate <id>`, which redeploys the environment; the previous token works for ten
more minutes), and revokes it when the resource, the environment or the application goes, or
with `opngw grants revoke <id>`. It reaches only `users` (with their attribute values),
`invitations`, `organizations` (with `members`), `groups` and `roles` under
`/api/v1/tenants/{tenant}/realms/{realm}` of its directory, plus `GET …/attributes` to list the
directory's profile fields (defining one stays with a person), never tokens, grants or
configuration; every change it makes is audited under the
application (`application.management_access.use`).

Outside an application (scripts, local development) a personal management token (console →
**Settings → API tokens**) with `people:read` or `people:manage` calls the same paths. Keep
tokens on the server, never in browser code.

## What people can do themselves

`https://id.example.com/account`: name, address, passkeys, password, authenticator app, recovery
codes, sessions, download of everything stored, deletion of the account. People regain access by
mail (**Forgot password or lost passkey?**); an administrator can create the same link, or remove a
lost second factor. Changing how one signs in needs a sign-in within the last 15 minutes.
