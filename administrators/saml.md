---
title: Console single sign-on with SAML 2.0
description: Connect a SAML 2.0 identity provider such as Entra ID, AD FS, Okta or Keycloak to the tenant or platform console.
updated: 2026-12-04
audience: administrators
tags: [saml, sso, identity-provider, console]
---

Members of a tenant can sign in to the console through your SAML 2.0 identity provider. Set it up
for a tenant under **Access → Identity → Single sign-on**, or for the platform in the platform
console under **Administrators**. Background:
[ADR-0047](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0047-saml.md).

How binding, verified domains and group mappings work is described in
[Members and roles](members-and-roles.md#single-sign-on-for-members).

## Set up

1. Choose **SAML 2.0**. Register opngw at the identity provider with the entity ID and the
   assertion consumer service URL shown, or with the downloaded metadata.
2. Configure the identity provider:

   | Setting | Value |
   | --- | --- |
   | Signature | Response or assertion (or both), RSA-SHA256 or better |
   | Encryption of assertions | off |
   | `NameID` | persistent ID or e-mail address, not transient |
   | Attributes | e-mail address, display name, groups |

3. Paste the identity provider's metadata, enter the names of the attributes and save.
4. Bind the members (**Enforce**), or let people of a verified domain in just-in-time
   (**Settings → Domains**).
5. Map groups to roles if you want.

Attribute names are compared exactly. Typical ones:

| Provider | E-mail | Groups |
| --- | --- | --- |
| Entra ID | `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress` | `http://schemas.microsoft.com/ws/2008/06/identity/claims/groups` (object IDs) |
| AD FS | as configured in the claim rules | as configured |
| Okta, Keycloak | as configured in the attribute statements or mappers | as configured |

Sign-in starts at opngw. A tile in the identity provider's portal should link to the console's
sign-in page.

## Rotate the signing certificate

Paste the new metadata, or add the new certificate next to the old one, before the identity
provider switches to it.

## When a sign-in fails

The browser shows a general message; the control plane's log names the reason
(`SSO sign-in rejected`). Ask your operator for the log line.

| Reason | What to do |
| --- | --- |
| does not match a configured certificate | Paste current metadata. |
| uses an algorithm that is not accepted | Switch to SHA-256 and exclusive canonicalization. |
| encrypted assertions are not supported | Turn encryption off. |
| meant for another service | Check the entity ID (audience) at the identity provider. |
| not confirmed for this request, address and time | Check the assertion consumer service URL and the clocks (NTP). |
| does not name the e-mail address | Check the e-mail attribute, or the address of the account. |

## Related pages

- [Provisioning with SCIM 2.0](scim.md)
- [Members and roles](members-and-roles.md)
