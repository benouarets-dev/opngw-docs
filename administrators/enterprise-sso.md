---
title: Enterprise SSO for your applications
description: Let the business customers of your applications sign in with their own SAML or OpenID Connect identity provider, provisioned by SCIM, with verified domains and enforcement per organization.
updated: 2026-12-04
audience: administrators
tags: [user-directories, sso, saml, oidc, scim, organizations, identity-provider]
---

Your business customers are organizations in a [user directory](user-directories.md). With
enterprise SSO an organization signs its employees in to your application with its own identity
provider — Entra ID, Okta, Keycloak, AD FS or any other SAML 2.0 or OpenID Connect provider — and
can create, change and deactivate them with SCIM. Everybody else keeps passkeys and passwords.
Background:
[ADR-0109](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0109-enterprise-sso-for-applications.md).

This is different from [single sign-on for the console](saml.md): that signs in *your* team, this
signs in the people of *your applications*.

## How it works

- Each organization has **one SSO connection** (SAML 2.0 or OpenID Connect).
- The organization **verifies its e-mail domains** with a DNS record. When somebody enters an address
  of such a domain on the sign-in page, they are sent to their identity provider (home realm
  discovery). Other addresses sign in as before.
- On the first sign-in an existing account with the address is **linked**; with **just-in-time
  provisioning** a new account is created. The person becomes a member of the organization.
- **Groups → roles** and **attributes → profile fields** are mapped per connection.
- **SCIM 2.0** lets the customer's identity provider create, update and deactivate people and
  groups. Deactivation ends every session and token of the person at once.
- **Enforcement:** with *SSO only* people of the verified domains cannot use passwords, passkeys or
  other providers any more; with *fallback* (the default) they can, for when the provider is down.

## Set up a connection

In the tenant console open **Identity → User directories →** your directory **→ Organizations →**
the organization **→ Single sign-on**.

1. **Service provider settings.** The page shows what the customer's identity provider needs, before
   anything is saved:

   | Protocol | Setting | Value |
   | --- | --- | --- |
   | SAML | Entity ID (audience) | `https://<directory domain>/sso/saml/<organization id>` |
   | SAML | Assertion consumer service (POST) | `https://<directory domain>/sso/saml/acs` |
   | SAML | Metadata | downloadable XML |
   | OIDC | Redirect URI | `https://<directory domain>/sso/callback` |

2. **Connection.** Choose the protocol and paste the provider's SAML metadata, or enter the OIDC
   issuer, client ID and client secret. The provider must use HTTPS. For SAML the response or the
   assertion must be signed with SHA-256 or better, and encryption must be off.
3. **Domains.** Add the customer's e-mail domains and create the TXT record shown
   (`_opngw-verification.<domain>`), then choose **Verify**. A verified domain belongs to one
   organization of the directory.
4. **Test.** Choose **Test sign-in** and open the link. It runs the whole protocol check, creates no
   account and no session, and shows the result (subject, address, groups and attribute names, or
   the error) on the page.
5. **Switch on** the connection.

### Let the customer's IT do it

Choose **Setup link** (valid 1 hour to 7 days, default 3 days, at most 5 open) and send it to the
customer's IT. With it they can see the service provider settings, configure the connection, add
and verify domains, run the test, switch the connection on after a successful test and create SCIM
tokens. Enforcement, just-in-time provisioning and role mapping stay with you. Revoke the link when
the setup is done; everything done with it is in the audit trail.

## Accounts, roles and attributes

| Setting | Effect |
| --- | --- |
| Just-in-time provisioning | Unknown people of the verified domains get an account at their first sign-in. Off: they must exist (SCIM or invitation). |
| Default roles | Organization roles every member gets. |
| Group → roles | Roles for members of a group, as the provider sends it (name or object ID). All matching groups count. |
| Attributes | Directory profile field → provider attribute or claim, written at every sign-in. |

The address must come from a verified domain of the organization: for SAML the configured e-mail
attribute or an e-mail `NameID`, for OIDC the `email` claim (unless marked unverified).

## SCIM provisioning

1. Under **SCIM**, choose **New token**, copy the token (shown once) and the SCIM URL
   (`https://<control plane>/scim/v2/directory/<organization id>`).
2. Enter both at the identity provider (Entra ID: *Provisioning → Automatic*; Okta: *Provisioning →
   SCIM*). Map `userName` to the e-mail address.

| At the identity provider | In the directory |
| --- | --- |
| Person assigned | Account (or the existing one with that address), member with the default roles |
| Added to or removed from a group | Roles change at once through the group mapping |
| Person disabled | Account disabled, roles removed, all sessions and refresh tokens end |
| Person enabled again | Account enabled, roles again |
| Person deleted | As disabled, and no longer a member |

Addresses must be in a verified domain of the organization. Tokens last 1 to 365 days, at most 5 per
organization; a token reaches its own organization only.

## Certificates

SAML signing certificates are shown with their end of validity; the console warns 30 days ahead.
To rotate, add the new certificate (paste fresh metadata) while the old one is still valid — up to
five are accepted — and remove the old one after the provider switched.

## Audit

Everything is recorded in the organization's SSO audit trail: changes of the connection, domains,
setup links and tokens, sign-ins (`realm_sso.sign_in`, `realm_sso.jit`, `realm_sso.linked`),
refusals with their reason (`realm_sso.refused`), tests and SCIM changes (`realm_scim.*`).

## Errors on the sign-in page

| Message | Cause |
| --- | --- |
| "Single sign-on with your organization failed" | The answer was refused: wrong certificate, audience, clock skew over 60 s, unknown person without just-in-time provisioning, or the connection is off. The audit trail has the reason. |
| "Your organization requires single sign-on" | The address belongs to an organization with *SSO only*. |

On the managed service at app.opngw.com everything above is available as is. Self-hosted
installations need the sign-in pages and a public URL for SCIM; see
[Configuration](../self-hosting/configuration.md#enterprise-sso).
