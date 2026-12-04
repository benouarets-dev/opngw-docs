---
title: Provisioning with SCIM 2.0
description: Let your identity provider create, change and deactivate console members of a tenant automatically.
updated: 2026-12-04
audience: administrators
tags: [scim, provisioning, sso, identity-provider]
---

With SCIM 2.0 the identity provider of a tenant creates, changes and deactivates console members by
itself. It complements single sign-on: single sign-on signs people in, SCIM decides who exists.
Background: [ADR-0046](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0046-scim.md).

## Prerequisites

- The control plane has a public URL that the identity provider reaches with a certificate it
  trusts, and a proxy in front of it forwards `/scim/`. Your operator sets this up.
- The tenant has an identity provider (**Access → Identity → Single sign-on**, see
  [SAML](saml.md)).
- The domain of the addresses is verified and its home is the tenant (**Settings → Domains**, see
  [Members and roles](members-and-roles.md#verified-domains-and-just-in-time-members)).
- Existing members that the identity provider should manage are bound to it (**Enforce**).

## Set up

1. In the tenant console open **Single sign-on** and choose **New SCIM token**. Copy the token
   (shown once) and the SCIM URL.
2. Enter both at the identity provider:

   | Provider | Where |
   | --- | --- |
   | Entra ID | Enterprise application → Provisioning → Automatic; Tenant URL, Secret Token |
   | Okta | Application → Provisioning → SCIM; Base URL, HTTP header authorization |
   | Others | SCIM 2.0 endpoint with bearer token |

3. Map `userName` to the e-mail address people sign in with. `displayName`, `active`, `externalId`
   and `emails` are used as well; other attributes are ignored.
4. Assign people and groups, and map the groups to roles (**Map group**). Use the group's name or
   its external ID. Without a mapping, new people get the role of the domain.

## What happens

| At the identity provider | In opngw |
| --- | --- |
| Person assigned | Account, organization member, role by group (or the domain's role) |
| Added to or removed from a group | The role changes at once |
| Person disabled or unassigned | Tenant role and sessions end; no sign-in |
| Person enabled again | Role by group (or the domain's role) again |
| Person deleted | As disabled; the account stays without access |

## Errors

| Answer | Cause |
| --- | --- |
| `401` | The token is wrong, expired or revoked, or the URL belongs to another tenant. |
| `400` "not in a verified domain" | Verify the domain and make this tenant its home. |
| `409` "not bound to this identity provider" | The person already has an account: bind it in the console. |
| `403` "at most …" | A limit is reached. |

## Rotate the token

Renew the token before it expires: create a second token, enter it at the identity provider, then
revoke the first one.
