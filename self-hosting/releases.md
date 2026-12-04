---
title: Releases
description: How opngw releases are published, and how to build and verify reproducible signed release artifacts.
updated: 2026-12-04
audience: operators
tags: [releases, signing, sbom, reproducible-builds, supply-chain]
---

opngw publishes prebuilt releases, and you can build and verify release artifacts yourself.
Background:
[ADR-0075](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0075-prebuilt-releases.md),
[ADR-0079](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0079-in-dashboard-updates.md).

## Published releases

Each release `v<version>` provides:

- a GitHub release of [opngw](https://github.com/benouarets-dev/opngw/releases) with
  `opngw-<version>-linux-<arch>.tar.gz` for `amd64` and `arm64` (binaries, systemd units, example
  configuration) and `SHA256SUMS-<version>`;
- multi-arch images of every component at `ghcr.io/benouarets-dev/opngw/<component>:<version>`.

A version `X.Y.Z` is a final release; its images are also tagged `latest`. A version with a
prerelease suffix, such as `X.Y.Z-beta.N`, is a beta: a GitHub prerelease whose images are also
tagged `beta`. `install.sh` installs the releases of its channel (see [Updates](updates.md)).

The `opngw` command line tool is released on its own from
[opngw-cli](https://github.com/benouarets-dev/opngw-cli).

## Build reproducible signed artifacts

`scripts/release.sh` in the repository builds deterministic tarballs, `.deb` and `.rpm` packages,
`SHA256SUMS` and a CycloneDX SBOM into `dist/`, after running all quality gates:

```sh
OPNGW_VERSION=1.0.0 COSIGN_KEY=release.key scripts/release.sh
```

Choose one signing method:

| Variable | Signs with |
| --- | --- |
| `COSIGN_KEY=<path>` | `cosign sign-blob` with a key |
| `COSIGN_KEYLESS=1` | keyless cosign (Sigstore) |
| `MINISIGN_KEY=<path>` | minisign |
| `GPG_KEY=<key-id>` | a detached ASCII-armored GPG signature |

## Verify artifacts

Verify checksums and signatures offline before you deploy:

```sh
scripts/release.sh --verify 1.0.0
```

## Related pages

- [Updates](updates.md)
- [Installation](installation.md#linux-hosts-with-systemd)
