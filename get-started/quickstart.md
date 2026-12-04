---
title: Quick start
description: Install the opngw CLI, sign in, link a directory to an application and deploy it.
updated: 2026-12-04
audience: developers
tags: [quickstart, cli, deploy]
---

This quick start takes an application from your machine to a live, protected address. You need
an account on opngw.com (the console is `https://app.opngw.com`) and a directory with an
`opngw.yaml`; [The application manifest](../developers/applications/manifest.md) explains how to
write one.

## 1. Install the CLI

```sh
curl -fsSL https://opngw.com/cli/install | sh
```

The script works on macOS and Linux and checks the SHA-256 of the download. It installs `opngw`
to `/usr/local/bin` when that is writable, else to `~/.local/bin`, and `opngw login` signs in to
the managed console without further options. Other ways to install (Windows, Cargo, release archives)
are on the [CLI page](../developers/cli.md#install).

> [!NOTE]
> **Self-hosting:** every installation serves the script at `/cli/install` of its own console, with
> that console filled in: `curl -fsSL https://<your-console>/cli/install | sh`. See
> [Installation](../self-hosting/installation.md#the-command-line-tool).

## 2. Sign in

```sh
opngw login
```

The command prints a code and opens the console's `/device` page in your browser. Check that the
code matches, approve, and the command finishes on its own. You never type a password or token
into the terminal.

```sh
opngw whoami                         # who you are, which organization and tenant
opngw switch --tenant acme/staging   # pick another tenant
```

## 3. Link your directory

Inside the directory that holds `opngw.yaml`:

```sh
opngw link
```

`link` binds the directory to the application named in `./opngw.yaml`. If the tenant has no
application of that name yet, it offers to create one from the file. The link is stored in
`.opngw/project.json`, which is added to `.gitignore`.

A minimal manifest for a containerized API looks like this:

```yaml title="opngw.yaml"
version: 1
name: hello
components:
  api:
    kind: api
    build:
      context: .
      dockerfile: Dockerfile
    port: 8080
    health: { path: /healthz }
    routes:
      - host: hello.example.com
        access: { public: true }
```

## 4. Provide secrets

If the manifest declares secrets or settings that opngw cannot generate, set them once per
environment. Values are read from standard input or a hidden prompt, never from an argument:

```sh
opngw env ls
printf %s "$SMTP_PASSWORD" | opngw env add smtp-password -e production
```

## 5. Deploy

```sh
opngw deploy --prod --wait
```

`deploy` stores a changed `opngw.yaml` first, starts the deployment and, with `--wait`, follows
it until it is live and prints its public addresses. It exits with status 1 if the deployment
fails. Then watch the output of your containers:

```sh
opngw logs --follow --since 1h
```

> [!TIP]
> Connect the GitHub repository in the console (**Hosting → GitHub**) to deploy on every push
> instead of from your machine. See [GitHub](../developers/github.md).

## Next steps

- Protect the route with an API key or a user directory instead of `public: true`:
  [Publish an API](../developers/apis/publish.md).
- Verify the signed identity header in your application: [Identity header](../developers/identity-header.md).
- Add a database or a bucket: [Bindings](../developers/bindings.md).
- See every binding in one application, with the code behind each: the [opngw tour](../demo/index.md).
