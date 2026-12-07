---
title: Mobile app
description: Sign in to the opngw app for iPhone, iPad and Android, manage its sessions and choose notifications.
updated: 2026-12-07
audience: administrators
tags: [mobile, app, notifications, sessions, universal-links, mfa]
---

The opngw app for iPhone, iPad and Android shows the applications, deployments, traffic and security
events of every tenant you can open. It deploys and redeploys, and notifies you when a deployment
fails, a certificate is about to expire or the firewall reports security events. Background:
[ADR-0078](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0078-mobile-app-sign-in.md).

## Connect with a QR code

The quickest way: in the console, open **Settings → Sign-in & security → Mobile apps** and choose
**Connect the opngw app** (or **Connect Authenticator** for the separate Authenticator app). Scan the
QR code with the phone's camera or in the app. The app connects to your account without asking for
an address. A code is valid for five minutes and works once; **New code** replaces it.

After the scan the console shows a number, and the app offers three. Pick the console's number in
the app within ten minutes: only then is the phone connected. A wrong number, **Cancel** in the app
or no answer in time ends the pairing; the console then offers a new code. A phone that was scanned
but not confirmed neither receives notifications nor counts as a connected device.

The QR code holds a link `https://<console>/app/connect?code=…` (or `/authenticator/connect?code=…`).
On the phone the app opens it; a desktop browser shows a note to scan it with the phone instead. The
app reads the installation's addresses from `https://<console>/.well-known/opngw-configuration`
(console, API, registry and the push settings; nothing private):

```json
{
  "version": 1,
  "console": "https://console.example.com",
  "platform": "https://platform.example.com",
  "api": "https://console.example.com",
  "registry": "registry.example.com",
  "push": { "provider": "apns", "relay_url": null }
}
```

Every field is an `https://` URL except `registry`, which is a bare host name (optionally with a
port, as `docker login` takes it), or `null` without a public registry. Background:
[ADR-0163](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0163-operator-mfa-through-the-mobile-apps.md).

In a terminal, `opngw app connect` (or `opngw app connect --authenticator`) prints the same QR code
([command line tool](../developers/cli.md#connect-your-phone)).

Authenticator only approves your sign-ins; it cannot open applications or tenants.

## Approve sign-ins in the app

Once the opngw app (or Authenticator) is connected and allows notifications, every sign-in to the
console or the platform console with a passkey or single sign-on asks the app to approve it:

1. The browser shows a two-digit number.
2. The phone receives **Sign-in request**. The app shows the account, browser, system and address
   of the sign-in and three numbers.
3. Pick the number the browser shows and confirm with Face ID. The browser continues by itself.

A wrong number or **Deny** stops the sign-in; **This was not me** also records it in the account's
audit log (`mfa.report`). A request is valid for two minutes; the browser can then send a new one
(five per account in ten minutes at most). Platform admins and the owners and admins of an
organization must connect an app: their first sign-in without one only shows the QR code to connect
it, then sends the first request. Everyone else can opt in by connecting an app.

On iPhone a request also appears as a Live Activity on the lock screen and in the Dynamic Island,
with the console's address and the time left (never your account or the numbers). It ends by
itself once the request is approved, denied or expired. If you have several requests open, it
stays until the last one is answered.

Signing in on the phone itself? On a phone or tablet browser the approval page also offers
a button that opens the app you used last (the opngw app or Authenticator; the other one is
offered instead) and opens it by itself once per request. The app shows the same details and asks for Face ID; there is no number to pick. This
works only when the phone signs in from the same network address as the browser, otherwise the
app falls back to the number. The link is valid for two minutes and once; the audit log records
`mfa.approve` with `method` `handoff` instead of `number`.

Without your phone, sign in with a **recovery code** (sign-in page → **Use a recovery code**). It
skips the approval and is recorded in the audit log (`mfa.bypass`). Operators can lift the
requirement for admins with `[mfa] required_for_admins = false` (see
[Configuration](../self-hosting/configuration.md#sign-in-approval)). Lost the phone and have no
recovery codes? Another platform administrator removes it on the platform console's **Privacy**
page; a sole administrator's operator resets it on the host
([Locked out of sign-in approval](../self-hosting/incidents.md#locked-out-of-sign-in-approval)).

## Sign in with the console's address

1. Open the app and enter the address of your console: `app.opngw.com`, or your own console's address on a self-hosted installation.
2. The console opens in the system browser. Sign in with your passkey or single sign-on if you are
   not signed in yet.
3. Confirm **Allow the opngw app on this device to access your account**. The browser returns to
   the app, which is now signed in.

The app acts with your rights in every organization and tenant. It cannot create management tokens
or change passkeys, recovery codes or sessions; use the console for those.

## Connected devices

**Settings → Sign-in & security → Mobile apps** lists your connected phones (opngw app and
Authenticator): name, status, when it was paired and last used, and whether it receives
notifications. **Remove** disconnects one: its sign-in ends and it no longer gets notifications.
The platform console shows the same under its settings, and platform administrators can look up
the devices of any account by e-mail address on the **Privacy** page (read-only).

**Settings → Sessions** in the console also lists the app's sign-ins with their device names and
when they were last used. **Sign out** ends one; the app then asks you to sign in again. Signing out in
the app does the same. A sign-in ends by itself 90 days after its last use.

## Notifications

Turn notifications on per event in the app's **Account** tab:

| Event | When |
| --- | --- |
| Failed deployments | A deployment of an application in the tenant fails. |
| Expiring certificates | A public certificate of the tenant expires within 14 days (once a day). |
| Security events | The firewall recorded new events (a summary at most once an hour per tenant). |
| Sign-in requests | A sign-in of your account waits for approval (always on while you use app approval). |

You receive notifications for every tenant you are a member of, and for all tenants of organizations
you own or administer. The push itself only says "New activity"; the app fetches the text from your
installation, so Apple and the push relay never see application names, numbers or personal data.

If no notifications arrive, your operator may have turned them off (see
[Configuration](../self-hosting/configuration.md#mobile-app-notifications)).

## Links that open the app

Four kinds of console links can open the app instead of the website (Universal Links on iPhone and
iPad):

| Link | Opens |
| --- | --- |
| `https://<console>/device?code=…` | **Approve a device sign-in** for `opngw login` and `opngw registry login` |
| `https://<console>/grants?code=…` | **Approve management access** an application asks for |
| GitHub's return after installing the GitHub App | **GitHub**, which connects the installation |
| `https://<console>/app/connect?code=…` | **Connect** (the QR code above; `/authenticator/connect` opens Authenticator) |

This needs both sides:

1. **The console** serves `/.well-known/apple-app-site-association` when `OPNGW_APPLE_APP_IDS` is
   set: the app IDs (`<team id>.<bundle id>`, comma-separated) of the app builds that may open its
   links. Without it the links stay on the website.
2. **The app** lists the console's host in its Associated Domains. The app on `app.opngw.com` lists
   that host. On a self-hosted installation, build the app with your console's host:
   `OPNGW_ASSOCIATED_DOMAINS=console.example.com` at `npx expo prebuild` (or `eas build`).
   A console that Apple cannot reach from the internet also needs
   `OPNGW_ASSOCIATED_DOMAINS_MODE=developer`, and on the device **Settings → Developer →
   Associated Domains Development**.

Without them everything still works: the links open the console, and `opngw://settings/device`,
`opngw://settings/grants` and `opngw://settings/github` open the same screens in the app.
