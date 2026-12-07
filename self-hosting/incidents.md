---
title: Incidents
description: What happens when gateways or the control plane fail, and how to respond to compromised credentials, nodes or accounts.
updated: 2026-12-04
audience: operators
tags: [incidents, failover, recovery, security, availability]
---

opngw is built so that the data plane keeps working when parts fail. This page describes what to
expect and what to do.

## Gateway failure

- `opngw-edge`, or an external load balancer that polls `/readyz`, removes a failed gateway after
  failed health checks and sends traffic to the remaining healthy gateways of the region.
- If every gateway of a region fails, traffic fails over to healthy gateways in another region.
  Tenants pinned to a data region get `503` instead, so that no data leaves their region
  ([ADR-0042](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0042-data-regions.md)).

## Control plane outage

Gateways and edges are statically stable:

- They keep serving traffic indefinitely from their last verified signed snapshot in memory, and
  load the persisted snapshot from `state_dir` after a restart.
- Runners keep running their last verified assignment.
- Configuration changes, ACME renewals, new node joins and sign-ins to user directories pause until
  `opngw-control` returns. Traffic records and security events wait in bounded memory buffers and
  are sent after the reconnect.

Restore the control plane from a backup if its host is lost (see
[Backups](backups.md#restore-onto-a-replacement-host)).

## Locked out of sign-in approval

Accounts with a connected opngw app approve every console sign-in in it
([Mobile app](../administrators/mobile-app.md#approve-sign-ins-in-the-app)). When the phone is lost,
try these in order:

1. **Recovery code.** On the sign-in page choose **Use a recovery code**. It skips the approval
   (audited `mfa.bypass`); then remove the lost phone under **Settings → Sign-in & security →
   Mobile apps** and connect a new one.
2. **Another platform administrator** opens **Privacy** in the platform console, looks up the
   person by e-mail address and removes the lost phone (audited `app.device.remove`).
   Administrators cannot remove their own devices there.
3. **Host access, sole administrator, no recovery codes.** On the control plane's host:

   ```sh
   docker compose exec control opngw-control mfa reset admin@example.com
   ```

   It ends every app session, pairing and waiting sign-in of the account and prints only the
   account id and how many app sessions ended (audited `mfa.reset`, by the host). Sign in with
   your passkey; if the account must approve sign-ins, the console then shows the QR code to
   connect a new phone.

**Admins without any phone yet.** Platform admins and organization owners and admins must connect
an app before they can use the console. To let them in without one (labs, a migration), lift the
requirement and keep it across updates:

```sh
./install.sh --update --mfa-required-for-admins false
```

This writes `[mfa] required_for_admins = false` into `control.toml` and keeps it in `.env`; a value
edited by hand in `control.toml` is kept by `--update` as well. Accounts that already connected an
app still approve their sign-ins; use the steps above for them. Switch it back on with
`--mfa-required-for-admins true`.

## Compromised credential or node

| What | Do |
| --- | --- |
| API key | Revoke it at once in the console under **Access → API keys**; this takes effect without a deployment. Optionally erase its recorded traffic and usage (see [Audit log and data retention](../administrators/audit-and-retention.md#callers-of-your-apis)). |
| Management token (`opngw_pat_…`) | Revoke it under **Settings → Security**. |
| Gateway or edge node | Delete the node in the platform console under **Nodes** and revoke its certificate. Republishing drops it from the cluster membership list, so edges stop forwarding to it and other nodes reject it. |
| Administrator account | End all sessions under **Settings → Sessions** (or as platform administrator), and deactivate the account in the identity provider or through SCIM. |

For error codes that gateways return to clients, see [Errors](../reference/errors.md).
