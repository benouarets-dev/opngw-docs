---
title: Updates
description: Update an install.sh installation from the shell or the platform console, upgrade other setups in the right order, and roll back.
updated: 2026-12-04
audience: operators
tags: [updates, upgrades, rollback, releases, channels]
---

Back up the control plane before every update (see [Backups](backups.md)).

## Installations made with `install.sh`

An installation made with `install.sh` updates with the same script. It fetches the release, keeps
every setting, key and certificate of the last run and the pinned PostgreSQL images, pulls the
release's images (or builds them, if the installation was made with `--build`) and restarts the
changed containers. Background:
[ADR-0075](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0075-prebuilt-releases.md).

```sh
curl -fsSL https://raw.githubusercontent.com/benouarets-dev/opngw/main/install.sh | bash -s -- --update
# or, in the checkout:
./install.sh --update
```

Flags given together with `--update` (for example a new `--acme-email`) replace the stored setting.
`--public-storage` and `--public-database` must be given again to stay.

### Channels and versions

`--update` installs the newest release of the installation's **channel**:

| Channel | Offers |
| --- | --- |
| `final` (default) | Final releases (`vX.Y.Z`) only |
| `beta` | Prereleases (`vX.Y.Z-beta.N`) as well |

`--channel beta` or `--channel final` changes the channel and is kept for later runs. `--version`
installs exactly one release:

```sh
./install.sh --update --channel beta          # newest release including betas
./install.sh --update --version v0.1.11       # exactly this release
```

### From the platform console

The installation also runs an **updater** container
([ADR-0079](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0079-in-dashboard-updates.md)).
Platform administrators see the running version, the channel and the channel's releases with their
notes in the platform console. They change the channel and start an update to a newer release; the
updater runs `install.sh --update --version …` through the host's Docker Engine and reports progress
and the installer's log.

- Updates never start on their own, and downgrades are not offered.
- The API is `GET`/`POST /api/v1/platform/updates` and `PUT /api/v1/platform/updates/channel` on the
  platform API. `[updates]` in `control.toml` enables it (`install.sh` writes it).
- The updater leaves host-level parts alone: the `opngw-firewall` service, the AppArmor profile of
  BuildKit and a changed `opngw` network subnet. When a release changes them, its notes say so; then
  run `./install.sh --update` on the host once.
- A job interrupted by a restart of the updater is reported as failed, unless the requested version
  runs.

## Other installations

Upgrade in this order:

1. **Verify the release artifacts** (SHA-256 sums, signature and SBOM) before deploying them (see
   [Releases](releases.md)).
2. **Back up the control plane** (see [Backups](backups.md)).
3. **Upgrade `opngw-control` and the web apps** (tenant console, platform console, sign-in pages):
   - Stop `opngw-control`, replace the binary or image, and start it.
   - Database migrations run automatically, inside transactions, on start.
   - Check that the log shows `opngw-control started`, and check `/api/v1/audit/verify`.
4. **Upgrade gateways and edges one at a time** (or one region at a time):
   - A graceful shutdown (`SIGTERM`) drains in-flight requests for up to 30 seconds.
   - Wait until `/readyz` answers `200 OK` on the upgraded node before you move to the next.

## Roll back

| Problem | Roll back |
| --- | --- |
| Configuration mistake of a tenant | Roll back to a previous revision in the console (**Deployments → Rollback**), or apply the previous Git commit with `opngw config apply --deploy`. |
| Regression in a gateway or edge release | Roll back the image tag or package version. Gateways restore their persisted signed snapshot from `state_dir`. |
| Control plane regression after a schema migration | Stop `opngw-control`, restore the previous binary or image **and** the backup taken before the upgrade, then start it. |

> [!WARNING]
> Never run an older `opngw-control` against a newer database schema. Restore the matching backup
> together with the older version.
