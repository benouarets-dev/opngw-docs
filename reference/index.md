---
title: Reference
description: Exact fields, commands, endpoints, error codes and limits of opngw.
updated: 2026-12-04
audience: [developers, administrators, operators]
tags: [reference, overview]
---

The reference lists what opngw accepts and answers, without explanations. The guides in the other
areas explain how to use it.

| Page | Contents |
| --- | --- |
| [Manifest schema](manifest.md) | Every field of the application manifest `opngw.yaml` |
| [Tenant configuration](tenant-configuration.md) | Every field of the tenant configuration for `opngw config apply` |
| [CLI commands](cli.md) | Every command and option of `opngw`, generated from `opngw --help` |
| [Management API](api/index.md) | Authentication, scopes and every endpoint, generated from the OpenAPI document |
| [Error codes](errors.md) | Answers of the gateway, the management API and the bindings endpoint |
| [Limits](limits.md) | Size, count and time limits |

Architecture decisions behind the behavior described here are recorded as
[ADRs](https://github.com/benouarets-dev/opngw/tree/main/docs/adr) in the main repository.
