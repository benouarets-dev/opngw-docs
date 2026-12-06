---
title: User directories
description: Set up sign-in pages on your own domain for the people of your applications, with organizations, roles, multi-factor sign-in, groups and external OpenID Connect providers.
updated: 2026-12-04
audience: administrators
tags: [user-directories, oidc, sign-in, organizations, mfa, identity]
---

A user directory signs in the people of your applications on a domain of your own, for example
`id.example.com`. Applications get tokens through OpenID Connect, and gateways accept these tokens
without further setup. Background:
[ADR-0048](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0048-user-directories.md).

This page covers what administrators set up in the tenant console. How an application signs people
in, how routes accept the tokens and how to manage people from your backend is described in
[Sign people in](../developers/sign-in.md).

> [!NOTE]
> User directories need the sign-in pages and, for mails, a mail server. If **User directories** is
> missing or no mails arrive, ask your operator to switch them on (see
> [Configuration](../self-hosting/configuration.md#user-directories)).

## Create a directory

1. In the tenant console open **Identity → User directories** and choose **New user directory**.
   Enter a name and a domain, for example `id.example.com`. The domain is the issuer of all tokens
   and cannot be changed later.
2. Create the DNS record that is shown, then choose **Verify**. Point the domain at your gateways.
3. Under **Certificates → Public**, request a certificate for the domain (see
   [Certificates](certificates.md#public-certificates-for-your-hosts)).
4. Under **Applications**, choose **New application** and pick the kind:

   | Kind | Secret | For |
   | --- | --- | --- |
   | Web application | yes | server-side applications (Next.js, Go, …) |
   | Browser application | no | single-page applications |
   | Mobile or desktop app | no | loopback or claimed `https` redirects |
   | Service | yes | `client_credentials`, no people |

5. Under **People**, choose **Invite person**: by mail, or with a link that is shown once. Or let
   people create accounts themselves (**Settings**); they confirm their address by mail.
6. Under **Look**, set the name, colors, pictures, texts and legal links, for all applications or
   for one. Application branding overrides the directory branding. A custom application logo uses
   its own dark variant when you supply one, otherwise the same logo in both modes.

## Organizations, roles and permissions

For applications whose customers are organizations (business customers). Background:
[ADR-0050](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0050-organizations-roles.md).

1. Under **Roles**, choose **New role**: a name and permissions, for example `clerk` with
   `invoices:read`. Give at least one role **May manage the organization**.
2. Under **Organizations**, choose **New organization**, then invite its first person with that
   role. From there, members invite each other on their account page.
3. Under **Applications → Edit → Organizations**, choose **If the person belongs to one** or
   **Required**.

Access tokens then contain `org_id`, `roles` and `permissions`. People who belong to several
organizations choose one at sign-in. Membership and roles are those at the moment a token is
issued or refreshed.

## Require multi-factor sign-in

In the directory's **Settings**, enable **Require multi-factor sign-in for applications**. A passkey
with user verification, or a password followed by an authenticator app code, meets the
requirement.

- People who still use a password alone can set up a factor on their account page and sign in
  again to finish the application request.
- Recovery codes still open the account but cannot issue application tokens.
- Once a factor is enrolled, a weaker session cannot change sign-in methods or manage an
  organization.
- For a lost passkey, an administrator can issue a recovery link. A configured authenticator app
  still has to be recovered or removed by an administrator.

The policy applies to new authorization codes and to exchanges of existing codes and refresh
tokens. An access token that opngw already signed remains usable until it expires (10 minutes).
The policy does not apply to service applications that use client credentials.

## Groups

Create and delete groups under **Groups**, then choose a person's groups under **People**.

- Group names use lowercase letters, digits and hyphens.
- A directory can have up to 100 groups, and a person can belong to 25.
- Deleting a group removes all memberships in that group.

To receive the `groups` claim, add `groups` to the application's allowed scopes and request it
during authorization. The ID token, the access token and the UserInfo response then contain the
group names, as they were when the token was issued or refreshed. Account exports include the
person's groups.

## Custom profile attributes

Under **Profile attributes**, define a key and a label for each field.

- A directory can define up to 32 fields.
- Each field holds text (up to 500 characters), an integer or a Boolean.
- Edit the values for each person under **People**. Leaving a value empty removes it.
- A label can change at any time. Deleting a field removes its values from every profile in the
  directory.

Backends with the `people:read` or `people:manage` scope read and write the values through the
management API. Account exports include them; OAuth tokens and UserInfo do not.

## Entries an application's manifest defines

An application can define roles, groups and profile fields in its
[manifest](../developers/sign-in.md#roles-groups-and-profile-fields-in-the-manifest). Under
**Roles**, **Groups** and **Profile attributes** these entries carry a **Managed by** badge with
the application's name; hovering it shows the manifest resource. They have no edit or delete
action: change the manifest and deploy again. If an application takes an entry over while the page
is open, saving or deleting it says so.

What a deployment could not apply (an entry people made with other settings, one another
application defines, or one people still have) appears as a warning under the deployment's status
in the application's **Deployments** tab, listing the roles, groups and profile fields concerned.

## Sign-in with an external OpenID Connect provider

People can sign in on the directory's own pages with another OpenID Connect provider, such as
Google, Entra ID or Keycloak. They keep their subject in the directory, so applications change
nothing.

1. Your operator lists the provider's HTTPS host names in `control.toml` (see
   [Configuration](../self-hosting/configuration.md#user-directories)).
2. At the provider, register `https://id.example.com/federation/callback` as a web redirect URI.
   Enable the authorization code flow with PKCE (S256). For a confidential client the provider must
   accept the client secret in the token request body (`client_secret_post`).
3. Under **Identity providers**, enter the exact issuer, the client ID and, if any, the client
   secret. The sign-in page shows the provider's configured name.
4. Under **People**, link an existing account to the provider's confirmed subject. New accounts are
   created automatically only when sign-up is enabled on the directory and the provider, and the
   provider's ID token explicitly confirms the e-mail address.

> [!IMPORTANT]
> An existing e-mail address never links an account by itself. Link accounts under **People**.

Federated accounts keep their local subject, memberships and permissions. A configured local
authenticator app is still required at sign-in, and claims from the provider do not satisfy the
directory's multi-factor policy on their own. Single sign-on per customer organization is not
available yet.

## What people can do themselves

On `https://id.example.com/account` people manage their name, address, passkeys, password,
authenticator app, recovery codes and sessions, download everything stored about them, and delete
their account.

They regain access by mail with **Forgot password or lost passkey?**. An administrator can create
the same link, or remove a lost second factor. Changing how someone signs in needs a sign-in within
the last 15 minutes.

## Related pages

- [Sign people in](../developers/sign-in.md)
- [Identity header](../developers/identity-header.md)
- [Members and roles](members-and-roles.md) (console access, not directory people)
