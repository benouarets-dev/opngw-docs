---
title: Members and roles
description: Organization and tenant roles, invitations, verified domains and how administrators sign in to the console.
updated: 2026-12-04
audience: administrators
tags: [members, roles, permissions, invitations, passkeys, sso]
---

Console access is granted per organization and per tenant. A person has at most one role in an
organization and at most one role in each tenant; the roles are fixed bundles of permissions.

<!-- TODO(screenshot): settings-members, the members list under Settings. Pending a settings and members block on ui.opngw.com; then capture it with `pnpm screenshots settings-members` in opngw-developers. -->

## Organization roles

| Role | What it allows |
| --- | --- |
| `owner` | Everything in the organization, including other owners. |
| `admin` | Manages tenants and members. Acts as tenant admin on every tenant. |
| `compliance` | Reads configuration and audit logs of all tenants. Changes nothing. |
| `member` | Sees the organization. Access to tenants comes from tenant memberships. |

Only owners (and platform administrators) can make someone an owner or change an owner's role.
The only owner of an organization cannot delete their account; hand over ownership first.

## Tenant roles

| Role | Read configuration | Change configuration | Deploy and roll back | Members, people of user directories | Audit log |
| --- | --- | --- | --- | --- | --- |
| `admin` | yes | yes | yes | yes | yes |
| `editor` | yes | yes | no | no | no |
| `operator` | yes | no | yes | no | no |
| `viewer` | yes | no | no | no | no |
| `auditor` | no | no | no | no | yes |

The roles are not a ladder: an operator deploys but cannot edit, an auditor reads only the audit
log. Tenant admins cannot change or remove their own tenant role, so they cannot lock themselves
out; ask another admin.

Management tokens carry scopes with the same meaning (`config:read`, `config:write`,
`config:deploy`, `audit:read`, `people:read`, `people:manage`, `registry:pull`, `registry:push`).
A token never reaches beyond the rights of the person who created it. See
[CLI](../developers/cli.md) for creating and using tokens.

## Invite members

Organization owners and admins invite people into the organization, optionally straight into a
tenant with a tenant role. Tenant admins can invite people into their own tenant; those people
join the organization as `member`.

1. Open the members page of the organization or tenant and choose **Invite**.
2. Enter the e-mail address and the roles.
3. Copy the invitation link. It is shown once and is valid for seven days.

The invited person opens the link, signs in (or creates an account with a passkey) and accepts.
Pending invitations are listed on the members page. Through the API:
`POST /api/v1/organizations/{org}/invitations` with `email`, `org_role` and optionally
`tenant_id` and `tenant_role`.

## How administrators sign in

Every console account signs in with one of:

- a **passkey** (WebAuthn with user verification), which counts as phishing-resistant
  multi-factor authentication;
- the organization's or tenant's **single sign-on** identity provider, over OpenID Connect or
  [SAML 2.0](saml.md).

Store the recovery codes you get with your first passkey in a password manager. Console sessions
last 12 hours and end after 60 minutes without activity; with **Stay signed in** they last up to
30 days with a 7-day idle timeout. Operators can change these values (see
[Configuration](../self-hosting/configuration.md)).

```mermaid title="Console sign-in with a passkey" alt="The browser asks the console to sign in. The console server asks opngw-control to start a WebAuthn ceremony and passes the challenge to the browser, where the person unlocks their passkey. The signed answer goes back through the console to opngw-control, which checks it and issues a session; the console relays the session cookie to the browser."
sequenceDiagram
  participant Person
  participant Browser
  participant Console as Tenant console
  participant Control as opngw-control
  Browser->>Console: sign in
  Console->>Control: start a WebAuthn ceremony
  Control-->>Browser: challenge, through the console
  Browser->>Person: unlock the passkey
  Person-->>Browser: fingerprint, face or PIN
  Browser->>Console: signed answer
  Console->>Control: finish the ceremony
  Control-->>Console: session
  Console-->>Browser: session cookie
```

**Settings → Sessions** lists your active sessions, including sign-ins of the
[mobile app](mobile-app.md), and ends them.

## Single sign-on for members

A tenant can connect one identity provider for console sign-in (**Access → Identity → Single sign-on**);
the platform console has its own. Background:
[ADR-0016](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0016-console-sso.md).

- **Binding.** An account is bound to at most one identity provider. Bound accounts are sent to
  their provider after entering their e-mail address; their passkeys and recovery codes are
  refused. **Enforce** binds all current members; enforcing it for new members binds every member
  who joins later as well.
- **Account matching.** The first single sign-on links the provider's subject to the account,
  and only if the token names the account's e-mail address. Later sign-ins must come from the
  same subject. Use single-tenant issuers (for example in Entra ID).
- **Platform fallback.** Platform administrators bound to the platform identity provider can still
  use a passkey as break-glass access.

```mermaid title="Console single sign-on" alt="A member enters their e-mail address in the console. A bound account is sent to the organization's or tenant's identity provider over OpenID Connect or SAML 2.0. After the person signs in there, opngw-control checks the answer, links or matches the provider's subject to the account and issues a console session."
sequenceDiagram
  participant Browser
  participant Console as Tenant console
  participant Control as opngw-control
  participant IdP as Identity provider
  Browser->>Console: e-mail address
  Console->>Control: which provider is the account bound to?
  Control-->>Browser: redirect to the provider, OIDC or SAML
  Browser->>IdP: sign in
  IdP-->>Control: ID token or SAML assertion
  Note over Control: check the subject and e-mail address
  Control-->>Browser: console session
```

### Verified domains and just-in-time members

Organization owners and admins add e-mail domains under **Settings → Domains** (at most 20). Adding
a domain shows a TXT record `_opngw-verification.<domain>`; create it and choose **Verify**. A
verified domain belongs to exactly one organization.

A verified domain can name a **home tenant** (which needs an identity provider) and a role. An
unknown address of the domain is then sent to that tenant's identity provider, and on the first
successful sign-in opngw creates the account, the organization membership (`member`) and the
tenant membership with the configured role. The identity provider must confirm the exact address
in the `email` claim. Background:
[ADR-0043](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0043-verified-domains.md).

### Roles from groups

A tenant's identity provider can map groups to tenant roles (at most 100 mappings, in order):

- The first matching group wins; group names are compared exactly.
- At every single sign-on the tenant role follows the groups. A member in no mapped group loses
  the membership and the sign-in is refused.
- If the token says nothing about groups (for example when Entra ID leaves the claim out above its
  limit), the sign-in is refused and the membership stays unchanged.
- Organization owners and admins always sign in, regardless of the mapping.
- An empty mapping means roles are managed by hand.

Mappings only grant roles in the tenant of the identity provider, never organization roles.
Background: [ADR-0045](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0045-group-roles.md).

To create and deactivate members automatically, add [SCIM provisioning](scim.md).

## Related pages

- [Organizations and tenants](tenants-and-organizations.md)
- [Console single sign-on with SAML 2.0](saml.md)
- [Provisioning with SCIM 2.0](scim.md)
