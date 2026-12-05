---
title: Updates
description: Update an install.sh installation from the shell or the platform console, turn on automatic updates with a health gate and rollback, use a private release feed, upgrade other setups in the right order, and roll back.
updated: 2026-12-05
audience: operators
tags: [updates, upgrades, rollback, releases, channels, automatic updates, release feed]
---

Back up the control plane before every update (see [Backups](backups.md)).

## Installations made with `install.sh`

An installation made with `install.sh` updates with the same script. It fetches the release, keeps
every setting, key and certificate of the last run and the pinned PostgreSQL images (entries of
the official image move to opngw's image of the release; running instances reach it through a
[minor upgrade](../developers/databases.md#minor-upgrades-of-postgresql)), pulls the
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
| `beta` | Prereleases (`vX.Y.Z-beta.N`) as well, but no dev builds |
| `dev` | Every release, including dev builds (`vX.Y.Z-dev.N`) of a private feed, e.g. a lab |

A dev build `X.Y.Z-dev.N` ranks above the betas of `X.Y.Z` and below `X.Y.Z` itself. `--channel`
changes the channel and is kept for later runs. `--version` installs exactly one release:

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

- Updates start on their own only with [automatic updates](#automatic-updates) on. Downgrades are
  not offered.
- The API is `GET`/`POST /api/v1/platform/updates`, `PUT /api/v1/platform/updates/channel` and
  `PUT /api/v1/platform/updates/auto` on the platform API. `[updates]` in `control.toml` enables it
  (`install.sh` writes it).
- The updater leaves host-level parts alone: the `opngw-firewall` service, the AppArmor profile of
  BuildKit and a changed `opngw` network subnet. When a release changes them, its notes say so; then
  run `./install.sh --update` on the host once.
- A job interrupted by a restart of the updater is reported as failed, unless the requested version
  runs.

### Health gate and automatic rollback

Every update the updater runs, from the console or automatic, is checked and undone when it breaks
the installation:

1. Before the installer runs, the updater copies the control plane's SQLite database (an online
   backup into the updater's volume).
2. After the installer, it waits up to five minutes (`OPNGW_UPDATER_GATE_TIMEOUT` in the updater's
   environment) until all of these pass:
   - the control plane runs the new version and answers `GET /readyz`;
   - the gateway's admin endpoint answers `/readyz`;
   - through the gateway, `https://<console domain>/login` and `https://<platform domain>/login`
     answer without a server error and `https://<registry domain>/v2/` asks for a login (`401`).
3. When the installer fails or times out, or a check does not pass in time, the updater stops the
   control plane, puts the database copy back, installs the previous version again and checks it the
   same way. The job ends as **rolled back**, with the failed check; the version is marked **bad**.

The platform console lists the last 20 updates with their outcome (succeeded, failed, rolled back),
who asked for them (a person or automatic updates), the version before and the failed check. Every
outcome is also in the audit log (`platform.update.result`).

> [!NOTE]
> Data written between the copy and the rollback (a few minutes) is lost with the rollback. Without
> SQLite (or without a control container) no copy is taken and a rollback keeps the database.

### Automatic updates

With automatic updates on, the installation installs the newest release of its channel by itself:
every 15 minutes (`--auto-update-interval`, at least 30 seconds) the control plane fetches the
release list and asks the updater for the newest release that is newer than the running one and not
marked bad, like an administrator would (`requested_by` is `auto`). The health gate and rollback
above apply. A bad release is never tried again automatically; the next newer release is.

They are off by default. Turn them on when installing or updating (kept for later runs), or in the
platform console (**Updates → Automatic updates**), which overrides the installer's setting:

```sh
./install.sh --update --auto-updates on                       # final releases, every 15 minutes
./install.sh --update --channel beta --auto-updates on --auto-update-interval 3600
```

```toml
# control.toml (written by install.sh): the defaults until changed in the platform console
[updates]
dir = "/var/lib/opngw/updates"
channel = "final"
auto = true
auto_interval_secs = 900
```

## Private release feeds (without GitHub)

Updates do not need GitHub. An installation made with `--releases-api` and `--repo-url` (see
[Installations without GitHub](installation.md#installations-without-github)) finds releases in your
feed, fetches them from your Git mirror and pulls the images from your registry (`--registry`); the
console, the updater and automatic updates use the same sources.

- **Feed:** a JSON list in the format of GitHub's releases API, newest first. Per release:
  `tag_name` (`vX.Y.Z`, `vX.Y.Z-beta.N` or `vX.Y.Z-dev.N`), `name`, `body` (notes, Markdown),
  `draft`, `prerelease`, `published_at`, `html_url`. A static file served over HTTP(S) is enough.
- **Mirror:** a Git repository with the tag `v<version>` of every release in the feed.
- **Registry:** the images `<registry>/{control,gateway,edge,agent,console,platform,login,updater,workerd}:<version>`.
  For a registry with a login, sign in (`docker login`) as the user who runs `install.sh` before
  running it: the installer copies that Docker configuration to `.opngw/docker/config.json`, which
  the updater uses for the next releases (not possible with a credential helper such as
  `credsStore`).

Publish the images first, then the tag, then add the release to the feed: installations act on the
feed. For dev builds, set the version at build time with `OPNGW_BUILD_VERSION=<version>` (cargo), so
the binaries report it and the updater recognizes the running version.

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
