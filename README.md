# opngw documentation

This repository holds the documentation of [opngw](https://github.com/benouarets-dev/opngw) as
Markdown. The site [developers.opngw.com](https://developers.opngw.com) is built from it by
[opngw-developers](https://github.com/benouarets-dev/opngw-developers); nothing here is rendered
by itself. A push to `main` runs the checks and triggers a rebuild of the site through a
`repository_dispatch` event (`docs-updated`) to opngw-developers (see
[`.github/workflows/rebuild-site.yml`](.github/workflows/rebuild-site.yml); it needs the secret
`DEVELOPERS_DISPATCH_TOKEN`, a fine-grained token with "Contents: read and write" on
`benouarets-dev/opngw-developers`).

Architecture decisions stay in the main repository as ADRs
([docs/adr](https://github.com/benouarets-dev/opngw/tree/main/docs/adr)); pages link to them and do
not copy them.

## Structure

One folder per area. Each area has a `toc.yml` that defines its sidebar; the root `toc.yml` lists
the areas in order.

| Folder | Area | Audience |
| --- | --- | --- |
| `get-started/` | What opngw is, quick start, concepts | everyone |
| `developers/` | Applications, `opngw.yaml`, data services, CLI, SDK, APIs | developers |
| `demos/` | Real applications (shop, help desk, documents, chat) with excerpts from [opngw-demo](https://github.com/benouarets-dev/opngw-demo) | developers |
| `administrators/` | Tenants, organizations, sign-in, protection, certificates, audit | administrators |
| `self-hosting/` | Running opngw on your own servers: installation, nodes, backups, updates, security | operators |
| `reference/` | Manifest schema, CLI commands, management API, error codes, limits | everyone |

A page's URL is its path without `.md`: `developers/databases.md` is served at
`/developers/databases`, and an `index.md` at its folder (`/developers`). Areas may use
subfolders (`reference/api/…`); keep file names lowercase with hyphens.

### `toc.yml`

The root `toc.yml`:

```yaml
items:
  - name: Developers               # shown on the home page and in the area switcher
    href: developers/              # the area folder; its own toc.yml defines the sidebar
    description: Build and deploy applications on opngw.
```

An area `toc.yml` lists pages (`href`, relative to the folder) and groups (`items`), nested at
most two levels deep:

```yaml
items:
  - name: Overview
    href: index.md
  - name: Applications
    items:
      - name: The application manifest
        href: applications/manifest.md
```

Every page must appear in exactly one `toc.yml`, and every `href` must exist;
`scripts/check.sh` enforces both.

### Front matter

Every page starts with YAML front matter:

```yaml
---
title: Object storage                  # page title, shown as the H1; no "# Heading" in the body
description: S3-compatible buckets…    # one sentence, used in search results and meta tags
updated: 2026-12-04                    # date of the last change in substance (YYYY-MM-DD)
audience: developers                   # developers | administrators | operators, or a list of them
tags: [storage, s3, buckets]           # lowercase keywords
---
```

The body starts with an introduction paragraph, then `##` sections. Do not repeat the title as an
`#` heading.

## Writing

- English only, American spelling, second person ("you"), present tense, active voice.
- Short sentences; one idea per paragraph. Explain why before how when it is not obvious.
- Code blocks always carry a language (`sh`, `yaml`, `toml`, `json`, `rust`, `ts`, `http`, `text`).
  A file name goes into the info string: ` ```yaml title="opngw.yaml" `.
- Code tabs: adjacent code blocks that each carry `tab="Label"` in their info string become one
  tab group, for example ` ```ts tab="Node.js" ` followed by ` ```python tab="Python" `.
- Examples in several languages: adjacent code blocks flagged `example` (` ```ts example `,
  ` ```go example `, ` ```py example `) render as language tabs labelled by their language. The
  reader's language is remembered and switches every example on the page at once, so give each
  example in every language the SDK supports.
- Package-manager commands: a block with the info string `sh npm` holding npm-style commands
  (`npm install <pkg>`, `npx <cmd>`, `npm run <script>`, `npm create <x>`) renders as
  pnpm | npm | yarn | bun tabs with the commands converted. Do not combine it with `tab=` or
  `title=`.
- Callouts use the GitHub syntax:

  ```md
  > [!NOTE]
  > Useful background.
  ```

  Types: `NOTE`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION`.
- Diagrams are Mermaid blocks, rendered to SVG when the site is built and colored by the site
  theme (light and dark). Each needs a `title` (shown as caption) and an `alt` text, one or two
  sentences that describe what the diagram shows for people who cannot see it:

  ````md
  ```mermaid title="Request flow" alt="A client sends a request to the gateway, which …"
  sequenceDiagram
    Client->>Gateway: HTTPS request
  ```
  ````

  Supported: `flowchart`/`graph`, `sequenceDiagram`, `stateDiagram`, `classDiagram`, `erDiagram`.
  Keep diagrams small (about 10 nodes, at most 900 px wide); prefer several over one large one.
  Define a node's label where it first appears.
- Images live in `assets/` and are referenced relatively with alt text and an optional caption as
  title: `![The application list](../assets/screenshots/developers/applications-light.webp "Applications of a tenant")`.
  Screenshots come in pairs, `<name>-light.webp` and `<name>-dark.webp`; reference the light one and
  the site shows the one matching the theme. They show mock data only. opngw-developers captures
  them (`pnpm screenshots`).
- Link to other pages with relative paths including `.md` (`../reference/cli.md#deploy`); the site
  rewrites them. Link to ADRs and code with absolute GitHub URLs.
- The pages describe **the managed service at opngw.com** by default: the console is
  `https://app.opngw.com`, the registry `registry.opngw.com`, the CLI installs with
  `curl -fsSL https://opngw.com/cli/install | sh` and signs in with a plain `opngw login`. Use no
  other opngw.com host names. Where a self-hosted installation behaves differently, add a short
  callout instead of mixing both, and put everything that only concerns self-hosting into
  `self-hosting/`:

  ```md
  > [!NOTE]
  > **Self-hosting:** … See [Data nodes](../self-hosting/data-nodes.md).
  ```

  Self-hosting pages write `https://<your-console>` (for example
  `opngw login --server https://<your-console>`).
- Otherwise use placeholders, never real hosts: `api.example.com`, `<your-domain>`, `203.0.113.10`
  (documentation ranges), `acme` as organization. No secrets, no real tokens, no customer names.
- UI labels in **bold**, commands, paths, keys and values in `code`.

## Checks

```sh
scripts/check.sh
```

Runs markdownlint (`.markdownlint-cli2.jsonc`), validates front matter and the `toc.yml` files,
checks that relative links resolve, that images exist (with their dark variant) and have alt text,
that every Mermaid diagram has a title and alt text, that the code excerpts of the `demos/` pages
match a checkout of [opngw-demo](https://github.com/benouarets-dev/opngw-demo) next to this one
(`OPNGW_DEMO_DIR`; skipped without one), and scans for secrets with gitleaks. Needs Node.js 20+ and
`gitleaks`.

To see the result as a site, run [opngw-developers](https://github.com/benouarets-dev/opngw-developers)
next to this checkout (`../opngw-docs`) with `pnpm dev`.

## Generated pages

Two parts of the reference are generated; edit the generators, not the pages:

```sh
OPNGW_BIN=../opngw-cli/target/release/opngw node scripts/gen-cli-reference.mjs   # reference/cli.md
OPNGW_OPENAPI=https://console.example.com/api/v1/openapi.json \
  node scripts/gen-api-reference.mjs                                              # reference/api/*.md
```

`OPNGW_OPENAPI` also takes a local file. The API generator prints the `toc.yml` entries for its
pages.

## License

The documentation is licensed under [Creative Commons Attribution 4.0 International](LICENSE)
(CC BY 4.0). Code samples in it may be used without attribution. opngw itself is AGPL-3.0-only.
