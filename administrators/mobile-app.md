---
title: Mobile app
description: Sign in to the opngw app for iPhone, iPad and Android, manage its sessions and choose notifications.
updated: 2026-12-04
audience: administrators
tags: [mobile, app, notifications, sessions]
---

The opngw app for iPhone, iPad and Android shows the applications, deployments, traffic and security
events of every tenant you can open. It deploys and redeploys, and notifies you when a deployment
fails, a certificate is about to expire or the firewall reports security events. Background:
[ADR-0078](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0078-mobile-app-sign-in.md).

## Sign in

1. Open the app and enter the address of your console: `app.opngw.com`, or your own console's address on a self-hosted installation.
2. The console opens in the system browser. Sign in with your passkey or single sign-on if you are
   not signed in yet.
3. Confirm **Allow the opngw app on this device to access your account**. The browser returns to
   the app, which is now signed in.

The app acts with your rights in every organization and tenant. It cannot create management tokens,
change passkeys, recovery codes or sessions, or change a tenant's identity provider; use the console
for those.

## Signed-in devices

**Settings → Sessions** in the console lists the app's sign-ins with their device names and when
they were last used. **Sign out** ends one; the app then asks you to sign in again. Signing out in
the app does the same. A sign-in ends by itself 90 days after its last use.

## Notifications

Turn notifications on per event in the app's **Account** tab:

| Event | When |
| --- | --- |
| Failed deployments | A deployment of an application in the tenant fails. |
| Expiring certificates | A public certificate of the tenant expires within 14 days (once a day). |
| Security events | The firewall recorded new events (a summary at most once an hour per tenant). |

You receive notifications for every tenant you are a member of, and for all tenants of organizations
you own or administer. Messages contain the event and the names and IDs of the application and
environment, never logs, secrets or personal data.

If no notifications arrive, your operator may have turned them off (see
[Configuration](../self-hosting/configuration.md#mobile-app-notifications)).
