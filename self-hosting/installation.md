---
title: Installation
description: Install opngw on one server with install.sh, with Docker Compose for development or a multi-region cluster, or from Linux binaries with systemd.
updated: 2026-12-05
audience: operators
tags: [installation, install-sh, docker, compose, systemd, load-balancer]
---

Pick the smallest setup that does the job:

| Goal | Setup |
| --- | --- |
| Production on one server, with hosted applications | [`install.sh`](#one-server-with-installsh) |
| Try opngw or develop on it | [Docker Compose, one host](#docker-compose-for-development) |
| High availability, several regions | [Compose cluster](#multi-region-cluster-with-docker-compose) or [Linux hosts with systemd](#linux-hosts-with-systemd) |

After the installation, complete the [first setup](security.md#first-setup) and work through the
[hardening checklist](security.md#hardening-checklist).

## One server with `install.sh`

The installer sets up a complete installation on one Ubuntu or Debian host (amd64 or arm64) with
Docker Engine and Docker Compose v2: the control plane, both consoles, the sign-in pages and a
gateway, plus everything for hosted applications.

```sh
curl -fsSL https://raw.githubusercontent.com/benouarets-dev/opngw/main/install.sh | bash -s -- \
  --domain example.com --acme-email ops@example.com
```

Without a checkout, the script fetches the latest release into `~/opngw` (`OPNGW_DIR` changes it)
and continues there; in a checkout run `./install.sh …`. It pulls the release's images from
`ghcr.io/benouarets-dev/opngw`; `--build` builds them from source instead (slower, needs several GB
of memory). Without `--non-interactive` it asks for missing values.

### What it sets up

- **The gateway owns ports 80 and 443.** It serves the tenant console on `app.<domain>` and the
  platform console on `admin.<domain>` with certificates from opngw's own ACME client (platform
  routes, [ADR-0056](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0056-platform-routes.md)).
  No other reverse proxy runs.
- **Hosting** ([ADR-0057](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0057-single-host-hosting-stack.md)):
  a [runner](runners.md) that joins by itself, an internal image registry (TLS and login, on
  `127.0.0.1:5000` and the internal network only) and rootless BuildKit (mTLS, internal network
  only). Application ports are published on the bridge address `10.233.0.1` only.
- **Data services** ([data nodes](data-nodes.md)): a storage node and a database node, reached by
  applications through bindings, and the organizations' image registry on `registry.<domain>`.
- **Host firewall:** the `opngw-firewall` systemd service keeps the networks of hosted applications
  away from other tenants, the platform's services, the host and private ranges
  ([ADR-0072](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0072-tenant-network-isolation.md)).
  It needs iptables and systemd; without them the installer warns.
- **AppArmor:** on Ubuntu 23.10 and later the installer loads the profile `opngw-buildkit` so that
  rootless BuildKit can create its user namespace.
- **Updater:** a container that lets platform administrators update from the platform console (see
  [Updates](updates.md)).

```mermaid title="Single-host installation" alt="On one host, the gateway owns ports 80 and 443 and serves the tenant console on app.domain, the platform console on admin.domain and the registry on registry.domain. The consoles and the sign-in pages call opngw-control. The runner starts application containers, builds with BuildKit and pulls from the internal registry. The bindings proxy reaches the storage and database nodes through the gateway. Nodes on other hosts reach the sync API on port 8444."
flowchart LR
  internet([Internet]) -->|80, 443| gateway
  others([Nodes on other hosts]) -->|8444 sync| control
  subgraph host[Host with Docker network opngw]
    gateway[gateway]
    consoles[console, platform,<br/>login]
    control[control]
    runner[runner and<br/>application containers]
    bindings[bindings]
    data[(storage, database)]
    build[buildkit, registry]
  end
  gateway --> consoles
  consoles --> control
  gateway --> runner
  runner --> bindings
  bindings -->|:7443| gateway
  gateway --> data
  runner --> build
```

The installer keeps generated keys and settings in `.env` (mode `0600`) and the configuration in
`.opngw/config`. Re-running it is safe: settings of the last run are the defaults of the next one.
At the end it prints the one-time setup token for the platform console; if not, read it with
`docker compose logs control | grep setup_token`. The token stays valid across restarts and
automatic updates until the first administrator exists, but the control plane logs it only once,
when it creates it (only its hash is stored). When the log is gone (a recreated container), print
a fresh one; the previous one stops working at once:

```sh
docker compose exec control opngw-control setup-token --rotate
```

`opngw-control setup-token` without `--rotate` only tells whether a token is pending.

### DNS records

Point these names at the server before you run the installer, so that certificates can be issued:

| Name | For |
| --- | --- |
| `app.<domain>` | Tenant console |
| `admin.<domain>` | Platform console |
| `registry.<domain>` | Image registry |
| `s3.<domain>`, `db.<domain>` | Only with `--public-storage` or `--public-database` |
| `*.<public bucket domain>` | Managed URLs of public buckets, only with `--public-bucket-domain` |
| `<stream host>` | Stream playback, upload URLs and the transcoders' job API, only with `--stream-host` |
| `control.<domain>` | Sync API for nodes on other hosts (`--sync-host`) |

### Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--domain <domain>` | – | Base domain; sets `app.<domain>`, `admin.<domain>` and the WebAuthn relying party ID |
| `--console-domain`, `--platform-domain` | `app.<domain>`, `admin.<domain>` | Domains of the consoles |
| `--registry-domain` | `registry.<domain>` | Image registry of the organizations |
| `--storage-domain`, `--database-domain` | `s3.<domain>`, `db.<domain>` | Public endpoints of object storage and SQLite |
| `--public-storage`, `--public-database` | off | Also publish them for tools outside the installation; give them again with `--update` to keep them. `--public-storage` also sets `[hosting] storage_endpoint`, the S3 endpoint external Iceberg clients (PyIceberg, DuckDB, Spark) get from a bucket's catalog; without it they cannot load tables |
| `--public-bucket-domain <fqdn>` | – | Managed public URLs of buckets, `https://<bucket id>.<fqdn>` ([Object storage](../developers/storage.md#public-buckets-and-custom-domains)); custom domains of buckets work without it |
| `--stream-host <fqdn>` | – | [Stream](../developers/stream.md): playback, upload URLs and the transcoders' job API on this host, transcoding with the release's `opngw-transcoder` image; writes `[hosting.stream]` and is kept for updates |
| `--apple-app-ids <list>` | – | App IDs of the opngw iOS app (`<team id>.<bundle id>`, comma separated, e.g. `4RBG3Z66U3.com.opngw.app`); the tenant console serves them as `/.well-known/apple-app-site-association`, so the app opens the console's device, grant and GitHub return links (Universal Links); kept for updates (`APPLE_APP_IDS` in `.env`) |
| `--push-provider <p>` | `relay` | Push to the mobile apps ([ADR-0163](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0163-operator-mfa-through-the-mobile-apps.md)): `relay` (through `apn.opngw.com`, for the published apps), `apns` (your own APNs key, below) or `none`; kept (`PUSH_PROVIDER`) |
| `--apns-key-file <path>` | – | The APNs `.p8` key as a path inside the control data volume, e.g. `/var/lib/opngw/apns/AuthKey.p8` (mode 600, owner 65532). The script only writes the path into `control.toml`; it never reads, copies or checks the key. Kept (`APNS_KEY_FILE`) |
| `--apns-key-id <id>` | – | The key's id (10 characters); kept (`APNS_KEY_ID`) |
| `--apns-team-id <id>` | – | The Apple team id (10 characters); kept (`APNS_TEAM_ID`) |
| `--apns-topics <list>` | `com.opngw.app,com.opngw.authenticator` | Bundle ids devices may register with, comma separated; kept (`APNS_TOPICS`) |
| `--push-relay-url <url>` | `https://apn.opngw.com` | The push relay; kept (`PUSH_RELAY_URL`) |
| `--mfa-required-for-admins <b>` | `true` | `false` lets platform admins and organization owners/admins sign in without approving in the opngw app ([Sign-in approval](configuration.md#sign-in-approval)); kept (`MFA_REQUIRED_FOR_ADMINS`, or a value edited by hand in `control.toml`), so `--update` never switches it back on |
| `--org-self-service <b>` | `false` | `true` lets signed-in people create organizations through the tenant API and with `opngw org create` ([Self-service organizations](configuration.md#self-service-organizations)); kept (`ORG_SELF_SERVICE`, or a value edited by hand in `control.toml`) |
| `--org-max-per-user <n>` | no limit | Organizations one person may own through self-service; kept (`ORG_MAX_PER_USER`) |
| `--acme-email <email>` | – | Contact for Let's Encrypt |
| `--acme-staging` | off | Use the Let's Encrypt staging directory (testing) |
| `--acme-directory <url>` | Let's Encrypt | ACME directory of another CA, such as a private one (https); no contact email needed |
| `--acme-ca-bundle <file>` | – | Root CA of that directory's TLS certificate; copied into the configuration and mounted into the control plane |
| `--internal-acme` | off | Serve the installation's own ACME directory and take the certificates from it (see below) |
| `--internal-acme-domains <list>` | `--domain` | Domains the own directory issues for, comma separated |
| `--internal-acme-resolver <ip:port>` | the container's resolver | DNS server for its HTTP-01 and DNS-01 validation |
| `--internal-acme-bind <ip:port>` | `127.0.0.1:8446` | Host address of the own directory; a LAN address lets other clients use it |
| `--technitium-urls <list>` | none | Technitium DNS Servers tenants may use as DNS provider, comma separated base URLs (`[dns.technitium] allowed_urls`, see [Configuration](configuration.md#technitium-dns-servers)) |
| `--dns-upstreams <list>` | Cloudflare | Resolvers the internal DNS forwards to, comma separated `ip` or `ip:port` (at most 4), or `system` for the host's (`[hosting.internal_dns] upstreams`, see [Configuration](configuration.md#internal-dns)); kept |
| `--no-internal-dns` | on | No internal DNS for the runner's workloads (`enabled = false`); kept until `--internal-dns` |
| `--trusted-domains <list>` | none | Domain suffixes verified without a TXT record, comma separated (lab and private installations; `[domains] trusted_suffixes`, see [Configuration](configuration.md#trusted-domains)) |
| `--database-url <url>` | SQLite | Control plane database on an external PostgreSQL 14+ (`postgres://user:password@host:5432/db`), see [Control plane database](control-plane-database.md) |
| `--postgres` | off | Control plane database on a bundled `postgres:17` service; the password is generated into `.env` (`OPNGW_POSTGRES_PASSWORD`). A single PostgreSQL instance: for high availability use `--database-url` with a replicated PostgreSQL |
| `--control-replicas <n>` | 1 | Control plane instances `control`, `control-2` … (more than one needs `--database-url` or `--postgres`); one runs the background jobs, the others take over within about 20 seconds |
| `--no-console-letsencrypt`, `--no-platform-letsencrypt` | off | Keep a console off the gateway, bound to a local address (for example behind a VPN) |
| `--console-bind`, `--platform-bind` | `127.0.0.1:3000`, `127.0.0.1:3001` | Local addresses of the consoles |
| `--sync-host <host>` | `control.<domain>` | Name or IP under which other nodes reach the sync API |
| `--sync-bind`, `--edge-listener-bind` | `0.0.0.0:8444`, `0.0.0.0:8445` | Host addresses of the sync API and the gateway's edge listener |
| `--region <name>` | `eu` | Region label of this host's gateway |
| `--mail-hostname <fqdn>` | `mail.<domain>` | Name of this host for mail (mail is always on since 0.2.1): the gateway's SMTP listener on port 25 with this name, the MX target of every routing domain (see [Mail](#mail)) |
| `--email-relay <host:port>` | direct delivery | Send application mail through this SMTP relay |
| `--email-relay-tls <mode>` | `starttls` | `starttls`, `tls` or `none` (a local test relay such as Mailpit only) |
| `--email-spf <mechanisms>` | `a:<mail hostname>` | SPF mechanisms of the sending servers in every return-path record |
| `--smtp-bind <ip:port>` | `0.0.0.0:25`, or `127.0.0.1:2525` when another program holds port 25 | Host address of the SMTP listener |
| `--allow-registries <list>` | `localhost:5000,docker.io/library` | Image repositories the runner may pull from, comma separated; add for example `ghcr.io/acme`. opngw's PostgreSQL images of the release (`<registry>/postgres`, for `kind: postgres`) are always allowed |
| `--install-docker` | off | Install Docker Engine on Ubuntu or Debian without asking |
| `--build`, `--no-build` | `--no-build` | Build the images from source, or pull the published ones |
| `--registry <prefix>`, `--tag <tag>` | the release's images | Image source; the prefix is kept for updates |
| `--releases-api <url>`, `--repo-url <url>` | GitHub | Where releases are found and fetched from (a mirror; kept for updates) |
| `--sandbox <off\|gvisor>` | `off` | `gvisor` installs the pinned gVisor release into the Docker Engine as runtime `runsc` (SHA-256 checked); components with `isolation: sandboxed` run under it ([Sandboxes](sandboxes.md)); kept |
| `--sandbox-policy <available\|required\|preferred>` | `available` | `[hosting] sandbox`: when components run under gVisor; kept |
| `--buildkit <rootless\|privileged>` | `rootless` | `privileged` only where rootless BuildKit cannot run, such as an LXC container (not for production) |
| `--configure-only` | off | Write configuration, keys and host firewall, then stop; start later with `docker compose up -d` |
| `--non-interactive` | off | Fail instead of asking for missing values |
| `--update`, `--version`, `--channel` | – | Update an installation (see [Updates](updates.md)) |
| `--auto-updates <on\|off>`, `--auto-update-interval <secs>` | `off`, `900` | Install new releases of the channel automatically, with health gate and rollback (see [Automatic updates](updates.md#automatic-updates)); kept |

The runner pins PostgreSQL 16, 17 and 18 images by digest (`[hosting] postgres_images`): opngw's
image of the release (`<registry>/postgres:<major>-<version>`, the official `postgres:<major>-alpine`
plus pgvector and PostGIS, [ADR-0126](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0126-pgvector-extensions-and-vectorize.md)),
or the official image when that cannot be pulled (then the `vector` and `postgis`
[extensions](../developers/databases.md#extensions) are refused); a version it cannot pull at all
is not offered. `install.sh` also pins the release's `workerd` image for the runner's
isolate hosts (`OPNGW_WORKERD_IMAGE` in `.env`; with `--build` it is built from the agent's
repository); without it, isolate components do not run.

### Installations without GitHub

An installation on a private network (a lab, an air-gapped site) can take its releases from sources
of its own:

```bash
OPNGW_DIR=/opt/opngw ./install.sh --non-interactive --version v0.2.0-dev.1 \
  --domain opngw.lab --console-domain app.opngw.lab --platform-domain platform.opngw.lab \
  --repo-url git://mirror.lan/opngw.git \
  --releases-api http://mirror.lan/api/releases \
  --registry registry.lan:5006/opngw
```

- `--repo-url` is the Git repository the installer clones and updates fetch from; `--releases-api`
  answers like GitHub's releases API (`tag_name`, `prerelease`, `draft`, `body`) and also lists the
  releases the platform console offers (`[updates] releases_url`). Both are kept in `.env`.
- `--registry` holds the release images (`<prefix>/control:<version>`, …, `workerd`); the host's
  Docker Engine must trust and be signed in to it. The images are named by the release installed.
- `--buildkit privileged` replaces rootless BuildKit with a privileged container
  (`deploy/compose/buildkit-privileged.yml` in `COMPOSE_FILE`). Use it only where rootless BuildKit
  cannot create its user namespace, such as an unprivileged LXC container: a compromised BuildKit is
  root on the host. A `docker-compose.override.yml` next to the compose file stays in effect.

### TLS without a public CA

An installation that Let's Encrypt cannot reach (a lab, an air-gapped site) still gets its
certificates the way production does: the control plane's ACME client orders them, the gateways
answer HTTP-01, DNS-01 goes through the tenant's DNS provider, and renewal is automatic. Only the
CA changes.

**The installation's own ACME directory** issues from the installation's root CA after real
HTTP-01 and DNS-01 validation through your DNS:

```bash
./install.sh --non-interactive --domain opngw.lab --platform-domain admin.opngw.lab \
  --sync-host control.opngw.lab \
  --internal-acme --internal-acme-domains opngw.lab,app.lab \
  --internal-acme-resolver 10.0.0.10:53 --internal-acme-bind 10.0.0.20:8446
```

- The directory is `https://control.opngw.lab:8446/acme/platform/directory` (the names `control`
  and the sync host); the control plane uses it internally as `https://control:8446/…`.
- Only names at or below `--internal-acme-domains` get certificates. Wildcards need DNS-01, that is,
  a DNS provider of the tenant for the zone.
- Devices and browsers trust one certificate: the installation's root CA (platform console →
  **PKI**, or `.opngw/config/sync-ca.pem`). See [PKI](pki.md#platform-acme-directory).
- Port 80 of the names must lead to this installation's gateway, and the resolver must answer for
  them as your clients see them.
- With `--internal-acme-bind` on a LAN address, other ACME clients on the network (Caddy, certbot,
  cert-manager) can use the directory as well.

**Another private CA** (step-ca, an enterprise CA with ACME) is used with its directory and the root
of its TLS certificate:

```bash
./install.sh --domain opngw.lab --acme-directory https://ca.lan/acme/acme/directory \
  --acme-ca-bundle /root/ca-root.pem
```

All of these settings are kept for `--update`. Nothing for TLS is downloaded from public services.

### Grow beyond one host

The installation can be extended with gateways, edges, runners and data nodes on other hosts:

1. Copy `.opngw/config/sync-ca.pem` to the new host.
2. Point the node's `[sync] endpoint` at `https://<sync host>:8444` with that CA.
3. Create a setup key in the platform console under **Nodes → Setup keys**.
4. Approve the new node in the platform console if the key requires it.

See [Nodes](nodes.md), [Runners](runners.md) and [Data nodes](data-nodes.md).

## Docker Compose for development

`deploy/compose/single` in the repository starts the control plane, a gateway and both consoles on
one host:

```sh
cd deploy/compose/single
export OPNGW_SETUP_KEY=$(openssl rand -hex 32)
docker compose up -d
docker compose logs control | grep setup_token
```

| Address | What |
| --- | --- |
| `http://localhost:3001` | Platform console: first administrator (setup token), organizations, nodes |
| `http://localhost:3000` | Tenant console |
| `https://localhost:8443` | Gateway (self-signed until a certificate is issued) |

Keep `OPNGW_SETUP_KEY`: it registers gateways. The volumes hold the PKI master key and the snapshot
signing key; back them up. For user directories without a domain and mail server, add
`compose.dev.yaml` (directory on `localhost:3002`, mails in Mailpit at `http://localhost:8025`).

### Build the images yourself

```sh
git clone https://github.com/benouarets-dev/opngw && cd opngw
for target in control gateway edge agent; do
  docker build -f deploy/docker/Dockerfile --target $target -t opngw/$target:dev .
done
for app in console platform login; do
  docker build -f deploy/docker/console.Dockerfile --build-arg APP=$app -t opngw/$app:dev .
done
```

On builders with little memory add
`--build-arg CARGO_PROFILE_RELEASE_LTO=off --build-arg CARGO_BUILD_JOBS=2`.

## Multi-region cluster with Docker Compose

`deploy/compose/cluster` starts a control plane, gateways in the regions `eu` and `us`, and edges:

```sh
export OPNGW_SETUP_KEY_EU=$(openssl rand -hex 32)
export OPNGW_SETUP_KEY_US=$(openssl rand -hex 32)
export OPNGW_SETUP_KEY_EDGE=$(openssl rand -hex 32)
docker compose -f deploy/compose/cluster/compose.yaml up -d \
  --scale gateway-eu=2 --scale gateway-us=2 --scale edge=3
```

`deploy/compose/cluster/smoke.sh` starts the cluster, scales it and checks that every edge forwards.

## Linux hosts with systemd

The GitHub release of each version contains `opngw-<version>-linux-<arch>.tar.gz` with the binaries,
systemd units and example configuration. `scripts/release.sh` in the repository also builds `.deb`
and `.rpm` packages (see [Releases](releases.md)).

1. Install the package, or unpack the tarball into `/usr/bin` and `/usr/lib/systemd/system`.
2. Copy the example configuration from `/usr/share/doc/opngw/examples/` into `/etc/opngw/` (mode
   `0640`, group `opngw`) and adapt it (see [Configuration](configuration.md)).
3. Check the files before starting:

   ```sh
   opngw-control --check --config /etc/opngw/control.toml
   opngw-gateway --check --config /etc/opngw/gateway.toml
   ```

4. Enable and start the hardened systemd units:

   ```sh
   systemctl enable --now opngw-control
   systemctl enable --now opngw-gateway
   ```

## Behind an external load balancer

`opngw-edge` is optional. When an external load balancer sits in front of the gateways, tell the
gateways which networks it sends from in `gateway.toml`:

```toml title="gateway.toml"
[listener]
# HTTP-mode load balancer: take the client address from X-Forwarded-For, only on connections
# from these networks.
trusted_proxies = ["10.0.0.0/16"]
# TCP-mode load balancer: connections from these networks must start with a PROXY protocol v2
# header carrying the client address.
proxy_protocol = ["10.0.0.0/16"]
```

Restrict both lists to the load balancer's source networks. Let the load balancer poll `/readyz` on
the gateways' admin address (see [Monitoring](monitoring.md)).

## Verify

```sh
curl -sf http://127.0.0.1:9090/readyz
curl -s --cacert ca.pem https://localhost:8443/.well-known/opngw/jwks.json
```

The JWKS lists one key per gateway. An unknown path answers `404` with `no_route`.

## The command line tool

Every installation serves an install script for the `opngw` command line tool at `/cli/install` of
its tenant console:

```sh
curl -fsSL https://<your-console>/cli/install | sh
opngw login                                   # the console the script stored
opngw login --server https://<your-console>   # if another console is stored already
```

See [CLI](../developers/cli.md).

## Mail

Since 0.2.1 every installation has email for applications
([sending](configuration.md#email-sending) and [routing](configuration.md#email-routing)), new
ones and updated ones: `install.sh` writes `[email]` (and `[email.routing]`) into `control.toml`
and `[smtp]` into `gateway.toml` on every run. The mail host name is `mail.<domain>` unless
`--mail-hostname` names another; it is kept for later updates. The SMTP listener takes port 25;
when another program of the host already holds port 25, it listens on `127.0.0.1:2525` and the
installer warns, so an update never fails on the port. For example, receiving at
`mx1.example.com` and sending through a relay:

```bash
./install.sh --domain example.com --mail-hostname mx1.example.com \
  --email-relay smtp.relay.example:587 --email-spf "include:spf.relay.example"
```

Relay credentials go into `control.toml` afterwards (`[email.relay] username` and
`password_file`), never on the command line. What opngw cannot provide itself:

- **Receiving from the internet:** a static public IP address with **port 25 open inbound** (many
  residential and cloud providers block it), an A (and AAAA, if any) record for the mail host
  name, and each routing domain's MX record pointing at it (applied through a DNS provider or
  entered from the domain's DNS plan).
- **Sending without a relay** (direct delivery): dedicated egress addresses whose reverse DNS
  (PTR) equals the `EHLO` name and resolves back, **outbound port 25** open, and a gradual
  warm-up of the new addresses. Until then, use `--email-relay`.
