---
title: How opngw works
description: The parts of opngw you work with, how a request reaches your application, and how your application reaches its data.
updated: 2026-12-04
audience: [developers, administrators]
tags: [architecture, gateway, request, bindings, managed]
---

opngw separates the **control plane**, where you configure and deploy, from the **data plane**,
the gateways that carry your traffic and the runners that run your applications. On the managed
service at opngw.com, opngw runs all of it for you: you work in the console at
`https://app.opngw.com`, with the `opngw` command line tool or through the management API, and
push images to `registry.opngw.com`.

> [!NOTE]
> **Self-hosting:** an installation on your own servers has the same parts plus the nodes you run
> yourself. See [Architecture of an installation](../self-hosting/architecture.md).

## Overview

```mermaid title="The managed service" alt="You work in the console at app.opngw.com, with the opngw CLI or by pushing to GitHub; all of it reaches the opngw control plane. The control plane sends signed configuration snapshots to the gateways and deployments to the runners. Your users and API clients reach the gateways over HTTPS, and the gateways forward their requests to your components on the runners. Runners pull your images from registry.opngw.com, and your components reach their buckets and databases through bindings."
flowchart TB
  you([You: console, CLI, git push]) -->|HTTPS| cp[opngw control plane]
  users([Your users and API clients]) -->|HTTPS| gw[Gateways<br/>TLS, protection, sign-in, routing]
  cp -.->|signed snapshots| gw
  cp -.->|deployments| run[Runners<br/>your components]
  gw -->|mTLS, identity header| run
  you -->|docker push| reg[(registry.opngw.com)]
  run -->|pull by digest| reg
  run -->|bindings| data[(Buckets and databases)]
```

- Every change you make becomes an immutable, signed **snapshot** that the gateways apply within
  seconds. Gateways keep serving the last valid snapshot even if the control plane is unreachable.
- A route without an explicit access rule is unreachable (**default-deny**). Internal traffic is
  encrypted with mutual TLS.
- Your applications never see the caller's credential: the gateway checks it and forwards a signed
  [identity header](../developers/identity-header.md) instead.

## Request pipeline

The gateway runs cheap checks first and expensive ones last:

```text
TLS termination → connection and size limits → IP rules / geo → bot detection
  → rate limit (per IP) → routing (host + prefix) → version resolution
  → authentication (unless public) → rate limit and quota (per key or user)
  → WAF, request validation, spam → sign identity header
  → load balancing (round robin, health) → target (mTLS) ⇢ traffic and audit log
```

```mermaid title="Request flow" alt="A client sends an HTTPS request to the gateway. The gateway runs its checks, routes by host and prefix, authenticates unless the route is public, applies quota and the WAF, then forwards the request over mTLS with a signed identity header to the component on a runner. The component calls a binding such as http://files; the bindings proxy connects to the gateway's bindings listener with the environment's certificate, and the gateway passes the bytes through to the storage or database node."
sequenceDiagram
  participant Client
  participant GW as Gateway
  participant App as Component
  participant BP as Bindings proxy
  participant Data as Storage or database node
  Client->>GW: HTTPS request
  Note over GW: limits, IP rules, bot detection, rate limit
  Note over GW: route by host and prefix, resolve the version
  Note over GW: authenticate unless public, quota, WAF
  GW->>App: mTLS, signed X-Opngw-Identity header
  App->>BP: binding call, e.g. http://files/report.pdf
  BP->>GW: mTLS to :7443 with the environment certificate
  GW->>Data: bytes passed through unchanged
  Data-->>App: object or query result
  App-->>GW: response
  GW-->>Client: response
```

## Hosted applications

Applications deployed on opngw run on runner nodes: images pinned by digest, unprivileged
containers, one private network per application environment, and a host firewall that keeps
environments away from each other, from the host and from private address ranges. Data services
are reached through **bindings** that exist only inside the environment's network. See
[Bindings](../developers/bindings.md).

```mermaid title="Bindings of an environment" alt="A component in the environment network calls bindings by name, for example http://files or db:5432. The bindings proxy, opngw-bindings, connects over mTLS to the gateway's bindings listener on port 7443 and names the binding by SNI. The gateway passes buckets to the storage node, SQLite databases to the database node and standalone PostgreSQL databases to their instance. A PostgreSQL instance of the environment itself is reached directly inside the environment network."
flowchart TB
  subgraph env[Environment network]
    comp[Component]
    proxy[Bindings proxy<br/>opngw-bindings]
    pg[(PostgreSQL instance<br/>of the environment)]
  end
  comp -->|http://files<br/>db:5432| proxy
  comp -->|direct| pg
  proxy -->|mTLS, SNI<br/>name.binding.opngw| gw[Gateway<br/>bindings listener :7443]
  gw -->|bucket| storage[(Storage node)]
  gw -->|sqlite| database[(Database node)]
  gw -->|standalone database| spg[(PostgreSQL<br/>instance)]
```
