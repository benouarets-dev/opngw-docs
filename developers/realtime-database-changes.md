---
title: Realtime database changes
description: Push inserts, updates and deletes of SQLite and PostgreSQL tables to browsers and apps over WebSockets, checked against row-level security for every subscriber, compatible with Supabase Realtime.
updated: 2026-12-08
audience: developers
tags: [databases, sqlite, postgres, changes, realtime, websockets, rls, supabase]
---

Realtime database changes push the events of a [change stream](database-changes.md) to
browsers, mobile apps and services over a WebSocket, as Supabase Realtime's "Postgres Changes"
do ([ADR-0170](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0170-realtime-database-changes-with-rls-per-subscriber.md)).
Every event is checked for every subscriber before it is sent: on PostgreSQL by the table's
row-level security under the subscriber's claims, on SQLite by a rule in `opngw.yaml`. A row a
subscriber may not read is never sent to it.

The protocol is Supabase's, so the unchanged `@supabase/realtime-js` client works; the
[opngw SDKs](sdk.md) have their own client in every language, which also resumes after a
reconnect.

## Turn it on

Realtime builds on a change stream: add `realtime` to the resource's `changes`.

```yaml
resources:
  db:
    kind: postgres              # or kind: sqlite
    changes:
      tables: [todos, messages]
      realtime:                 # or realtime: true
        tables: [todos]         # optional; default every captured table
        deletes: { todos: keys }  # optional; keys or none per table
        anon: false             # optional; accept subscribers without a token
```

| Key | Meaning |
| --- | --- |
| `tables` | The captured tables clients may subscribe to; default every table of `changes.tables`. A subscription to any other table fails |
| `deletes` | Per table, `keys` (a `DELETE` event with the primary key in `old_record`) or `none` (no `DELETE` events). See [Deletes](#deletes) for the defaults |
| `anon` | Whether a client without a token may subscribe; its claims are `{}` (`auth.role()` is `anon`). Default `false` |
| `rules` | SQLite only, one per realtime table: who may read the rows (see [SQLite](#sqlite)) |

Realtime is opt-in per resource and environment, previews and [database branches](databases.md#manual-database-branches)
included: each gets it from the manifest it is deployed with.

### A short restart, once

Turning realtime on for a PostgreSQL resource adds a role to the instance's start script and a
second replication slot. The instance therefore restarts for a few seconds, once:

- at the environment's **next deployment**, or
- at once with **Apply** in the console, `opngw db changes realtime apply`, or
  `POST …/environments/{environment}/realtime/changes/apply` (`config:deploy`, audited).

An existing database is never restarted silently. Apply needs a live deployment that enables
`changes.realtime` (else `409 realtime_not_enabled`: deploy first); when every instance runs with
realtime already, nothing restarts.

### Runner requirement

The checks run on the environment's runner, which needs the capability `query-claims`. On an
older runner, deploying or applying a manifest with `changes.realtime` fails with
`409 runner_outdated`, naming the runner and the version it needs: update the runner or turn
`changes.realtime` off. Events are never delivered unchecked instead.

## Connect from a browser

A client connects to the realtime listener of your installation's API host with the
environment's **public key** and a token:

```text
wss://<api host>/realtime/v1/websocket?apikey=rtpk_…&vsn=2.0.0
```

The public key (`rtpk_…`) only names the application environment and grants nothing, like
Supabase's anon key: it is safe in browser code. The console shows it with the WebSocket's URL,
and `createChangesToken` returns it with every token. `vsn` `1.0.0` (JSON objects) and `2.0.0`
(JSON arrays) are spoken; binary frames are not.

### With the opngw SDK

```ts
import { RealtimeClient } from "@opngw/sdk"

const client = new RealtimeClient("wss://api.example.com/realtime/v1", publicKey, {
  // a directory access token, or a changes token from your backend
  getAccessToken: () => fetch("/realtime-token").then((r) => r.text()),
})

client
  .channel("todos", { database: "db" })   // database: only with several realtime databases
  .on("postgres_changes", { event: "*", schema: "public", table: "todos", filter: "list_id=eq.7" },
    (change) => console.log(change.type, change.record, change.old_record))
  .on("system", (notice) => {
    if (notice.code === "refetch") reload()   // the client missed events: load the data again
  })
  .subscribe((status, error) => console.log(status, error?.kind))
```

Changes arrive as the SDK's `DatabaseChange`, the type of
[change stream events](database-changes.md#events). The client sends heartbeats, asks
`getAccessToken` before every connect and 60 s before the token's `exp`, reconnects with backoff
(1, 2, 5, 10 s) and rejoins each channel after the last cursor it received, so nothing is missed
within the retention. `setAuth(token)` replaces the token, `unsubscribe()` leaves a channel,
`disconnect()` closes everything. The TypeScript client runs in browsers, React Native and
Node.js.

The other SDKs have the same client:

```go
client := opngw.NewRealtimeClient("wss://api.example.com/realtime/v1", tok.PublicKey,
    opngw.RealtimeClientOptions{AccessToken: tok.Token})
client.Channel("todos", opngw.RealtimeChannelOptions{Database: "db"}).
    OnPostgresChanges(opngw.PostgresChangesFilter{Table: "todos"}, func(c opngw.DatabaseChange) {
        log.Println(c.Type, c.Record)
    }).
    Subscribe(nil)
```

```python
client = opngw.RealtimeClient(
    "wss://api.example.com/realtime/v1", token.public_key, access_token=token.token
)
client.channel("todos", database="db").on(
    "postgres_changes", {"event": "*", "table": "todos"}, lambda c: print(c.type, c.record)
).subscribe(lambda status, error: print(status, error))
```

```rust
let client = RealtimeClient::new(
    "wss://api.example.com/realtime/v1",
    &tok.public_key,
    RealtimeClientOptions::new().access_token(&tok.token),
);
client
    .channel("todos", RealtimeChannelOptions::database("db"))
    .on_postgres_changes(PostgresChangesFilter::table("todos"), |c| println!("{:?}", c.record))
    .subscribe(|status, _| println!("{status}"));
```

```csharp
var client = new RealtimeClient("wss://api.example.com/realtime/v1", token.PublicKey,
    new RealtimeClientOptions { AccessToken = token.Token });
client.Channel("todos", new RealtimeChannelOptions { Database = "db" })
    .OnPostgresChanges(new PostgresChangesFilter { Table = "todos" }, change => Console.WriteLine(change.Type))
    .Subscribe((status, error) => Console.WriteLine(status));
```

```java
RealtimeClient client = new RealtimeClient("wss://api.example.com/realtime/v1",
    token.publicKey(), RealtimeClientOptions.defaults().withAccessToken(token.token()));
client.channel("todos", RealtimeChannelOptions.defaults().withDatabase("db"))
    .onPostgresChanges(PostgresChangesFilter.table("todos"), change -> System.out.println(change))
    .subscribe((status, error) -> System.out.println(status));
```

Python's client runs on asyncio (create and subscribe from a coroutine), Rust's on tokio. The
[development runtimes](local-development.md) have no realtime listener: connect to a deployed
environment.

### With Supabase's client

```ts
import { RealtimeClient } from "@supabase/realtime-js"

const client = new RealtimeClient("wss://api.example.com/realtime/v1", {
  params: { apikey: "rtpk_…" },
})
client.setAuth(accessToken)

client
  .channel("todos")
  .on("postgres_changes", { event: "INSERT", schema: "public", table: "todos" },
    (payload) => console.log(payload.new))
  .subscribe()
```

supabase-js v2's `supabase.channel(…)` works the same way when its realtime URL points at the
API host. What Supabase's client cannot do: name one of several realtime databases of an
environment and resume after a cursor. Both are opngw extensions in the join's
`config.opngw: { database, after }`, which the opngw SDKs send.

### Subscriptions and filters

A channel subscribes to one or more tables (`postgres_changes` bindings) with `event`
`INSERT`, `UPDATE`, `DELETE` or `*`, a `schema` (default `public`; on SQLite `public` and `main` both name the database), a `table`
and at most one `filter` in Supabase's grammar, `column=op.value` with `op` one of `eq`, `neq`,
`lt`, `lte`, `gt`, `gte` and `in` (`status=in.(open,done)`, at most 100 values). A filter
narrows what the subscriber may read; it never widens it. A `DELETE` reaches a filtered
subscription only when the filtered column is in `old_record`.

A subscription to a table that is not a realtime table, an unknown column or a bad filter fails
the whole join (`phx_reply` with `status: "error"` and a reason such as `unknown_table: …`,
`unknown_column: …` or `invalid_binding: …`). `TRUNCATE` is not delivered; Supabase's
`broadcast` and `presence` are not supported on this socket.

## Who sees what

### PostgreSQL: row-level security per subscriber

The database decides, with the same policies your application's queries use
([row-level security with the caller's identity](databases.md#row-level-security-with-the-callers-identity)):

- For every `INSERT` and `UPDATE`, opngw reads the changed row in the instance as the
  application's role, with the **subscriber's claims** set (`auth.uid()`, `auth.role()`,
  `auth.jwt()`, `auth.has_scope()` answer for that subscriber). A row the read does not return
  is not sent.
- The subscriber gets **the row as that read returned it**, not the payload from the log. A row
  that was private when it was written and became visible later is sent as it is now, never as
  it was. If a row changed again meanwhile, the subscriber gets the newer version (and the later
  event again); several changes of one row in quick succession may arrive as the last one.
- Only columns the application role may select are sent. On tables with row-level security
  enabled, `old_record` holds only the primary key.
- Policies that depend on other data (team membership) are current: every event is checked when
  it is sent. Remove someone from a team and the next event of that team's rows does not reach
  them.
- A check that fails, times out or runs out of budget means the event is **not delivered** to the
  subscribers it was for. Nothing is ever delivered unchecked.

Tables without row-level security are checked the same way: the table's grants decide, so every
subscriber sees every row. Enable row-level security on every table whose rows are private.

### SQLite

SQLite has no row-level security, so each realtime table needs a rule, evaluated by opngw on the
row as read. A SQLite resource must name its realtime tables (`realtime.tables` or
`changes.tables`); a table without a rule is a validation error.

```yaml
resources:
  db:
    kind: sqlite
    changes:
      tables: [todos, announcements, reports]
      realtime:
        rules:
          todos: { owner: user_id }       # the column's text equals the claim sub
          announcements: all              # every accepted subscriber (anon only with anon: true)
          reports: { scope: reports:read }  # the scope is in the claim scopes
```

### Deletes

A deleted row is gone, so nothing can be checked. With `deletes: keys` the `DELETE` event, with
only the primary key in `old_record`, goes to **every** subscriber of the table, as on Supabase:
interfaces need deletes to stay correct, but the key tells everyone that an id existed, which
matters when keys are e-mail addresses or guessable counters. The defaults therefore follow the
table:

| Table | Default |
| --- | --- |
| PostgreSQL with row-level security enabled | `none`: its rows are private, so are its keys |
| PostgreSQL without row-level security | `keys`: every subscriber sees its rows anyway |
| SQLite with rule `all` | `keys` |
| SQLite with rule `owner` or `scope` | `none` |

Set `deletes: { <table>: keys }` when your UI needs deletes of a private table and its keys
reveal nothing (random UUIDs), or `none` to turn them off. A UI without delete events reloads
its list on `refetch` or periodically.

## Tokens

A subscriber's claims come from its token, sent in the join (and refreshed with
`access_token`, which `setAuth` and `getAccessToken` do). Accepted are:

1. **An access token of the environment's user directory**: a `kind: oidc` resource
   ([sign in people](sign-in.md)), issued to that resource's client. Its claims are those your
   database already sees: `sub`, `role: authenticated`, `scopes`, `tenant`, `client_id`.
2. **A changes token** your backend mints with a [realtime binding](realtime-calls.md#the-realtime-binding),
   for applications with their own sign-in or API-key callers:

   ```ts
   import { identityClaims, realtime } from "@opngw/sdk"

   // in the request handler, after verifying the caller's identity
   const { token, expires_at, public_key } = await realtime("rtc").createChangesToken({
     claims: identityClaims(identity),   // or { sub: user.id, role: "authenticated" }
     ttl: 600,                           // seconds, 10–3600, default 600
   })
   ```

   Go `CreateChangesToken`, Python and Rust `create_changes_token`, C#
   `CreateChangesTokenAsync`, Java `createChangesToken`. The claims are exactly what the
   subscriber's checks run with, so build them only from a verified identity. A token is valid
   for one environment and at most one hour; let the client fetch a new one with
   `getAccessToken`.
3. **No token**, only with `anon: true`: claims `{}`, `auth.role()` is `anon`. Your policies
   decide what `anon` may read.

API keys, console sessions and the identity header are never accepted on the socket.

Token validity is checked when a client joins, when it refreshes, every minute and before every
event sent:

- At `exp` delivery stops and each channel gets `system token_expired`. Without a valid new token
  within 30 seconds the channels are closed. Events in between are not kept; the opngw client
  asks `getAccessToken` and resumes after its last cursor.
- A disabled directory user, a revoked session, or changes tokens revoked by the environment end
  delivery at the next check.
- A refreshed token with new claims (a changed role or scopes) applies to the next event,
  including events read but not yet sent. A token of another user or issuer closes every channel:
  an open socket never switches identity.

**Revoke every changes token** of an environment with **Revoke all changes tokens** in the console,
`opngw db changes realtime tokens revoke` or `POST …/realtime/changes/tokens/revoke`: tokens
issued before it stop receiving events (at the latest at the next check, within a minute). **Rotating the public key** closes every open
connection (close code `4003`); clients need the new key.

## Order, resume and notices

Events of one database arrive in cursor order; there is no order across databases. Live delivery
is at most once: a client that was disconnected resumes with the last cursor it received
(`config.opngw.after`, which the opngw client sends by itself). The server replays at most 1,000
events after the cursor, checked like live ones, then continues live.

The server tells a channel about its state with `system` messages (`code`):

| `code` | Meaning | What to do |
| --- | --- | --- |
| `subscribed` | The join succeeded | |
| `token_expired` | The token expired; delivery stopped | Send a new token within 30 s |
| `rate_limited` | Events beyond the connection's rate were dropped (`dropped` counts them) | Subscribe narrower, or reload |
| `checks_behind` | Checks fell more than 10 s behind the stream; the channel is closed | The opngw client rejoins after its cursor |
| `slow_consumer` | The client did not read fast enough; the socket is closed | Reconnect |
| `refetch` | Events cannot be replayed (`reason`: `cursor_expired`, `reset` or `truncate`) | Load the data again; delivery continues from now |

`refetch` reasons: `cursor_expired` (the cursor is older than the stream's retention), `reset`
(the stream was recreated, e.g. after a PostgreSQL slot was invalidated) and `truncate` (a
table was truncated). The opngw client forgets its cursor on every reason but `truncate`.

WebSocket close codes:

| Code | Reason | The opngw client |
| --- | --- | --- |
| `4000` | `heartbeat_timeout`: no heartbeat for 60 s | Reconnects |
| `4001` | `kicked`: an operator closed the connection | Stops (fatal) |
| `4003` | `key_rotated`: the environment's public key was rotated | Stops (fatal): connect with the new key |
| `4008` | `slow_consumer`: the outbound queue overflowed | Reconnects |
| `4009` | `join_timeout`: no join within 10 s of connecting | Reconnects |

## Limits

| Limit | Default | Beyond it |
| --- | --- | --- |
| Connections per environment / tenant | 500 / 2,000 | The upgrade is refused with `429 too_many_connections` |
| Channels per connection | 100 | Join error `too_many_channels` |
| Subscriptions (`postgres_changes`) per channel | 20 | Join error `too_many_bindings` |
| Joins per connection | 10 per second | Join error `rate_limited` |
| Events per connection | 100 per second | Dropped, one `system rate_limited` per second |
| Event size | 64 KiB | `record` is only the primary key, `old_record` null, `too_large: true` |
| Outbound queue | 256 frames or 1 MiB | `system slow_consumer`, socket closed (`4008`) |
| Heartbeat | 60 s without one | Socket closed (`4000`) |
| Check lag | 10 s behind the stream | `system checks_behind`, channel closed |
| Replay with `after` | 1,000 events | Then live delivery |
| Changes token lifetime | 10 s to 1 h, default 10 min | Refused |

The installation may set other limits, and plans may raise the connection limits:
`GET …/realtime/changes` returns the ones in force. Latency is about 0.5–1 s plus the check.
The cost grows with events × distinct identities subscribed to a table (one primary-key lookup
per batch of rows and set of claims, shared by many tabs of the same user).

## In the console

Under an application, **Database changes** shows per stream whether realtime is on, with its
live connections and subscriptions, and links to the **Realtime** page. There: the environment's
public key and WebSocket URL (with copy buttons), the token version, the limits; per stream its
status, `anon`, and its tables with their delete mode and SQLite rules; the open connections
(paged), each with **Disconnect**; **Rotate key** and **Revoke all changes tokens**, both asking
first. **Apply** restarts the instances that still run without realtime,
marked "short restart". The tables and rules are part of the manifest: change them in
`opngw.yaml` and deploy.

## CLI

Like the other commands, these work on the linked application (`--app`, `--env`):

```sh
opngw db changes realtime show                  # public key, URL, limits, tables per stream
opngw db changes realtime apply                 # short restart of instances without realtime
opngw db changes realtime key rotate            # new public key; open connections close (4003)
opngw db changes realtime tokens create --claims '{"sub":"u1"}' --ttl 600   # for debugging
opngw db changes realtime tokens revoke         # every changes token issued so far
opngw db changes realtime connections           # open connections, paged
opngw db changes realtime kick <connection>     # close one connection (4001)

# Watch a table as a subscriber would (with a directory or changes token)
opngw db changes listen db --table todos --filter 'list_id=eq.7' --access-token "$TOKEN"
opngw db changes listen db --table todos --claims '{"sub":"u1"}'   # issues a changes token for these claims
opngw db changes listen db --table todos --anon                     # as anon (needs anon: true)
opngw db changes listen db --table todos --after 0000000000000042   # resume after a cursor
```

Without `--access-token`, `--claims` or `--anon`, `listen` issues a changes token with empty
claims (ttl 600 s) through the API and renews it while it listens. The token can also come from
`OPNGW_REALTIME_TOKEN`. Events are printed to stdout as JSON lines, notices to stderr; a close
code ends the command with a non-zero exit code.

See the [CLI reference](../reference/cli.md) for every option.

## In the API

Under `/api/v1/tenants/{tenant}/applications/{id}/environments/{environment}`:

| Method | Path | |
| --- | --- | --- |
| `GET` | `…/changes` | Each stream's `realtime`: `tables`, `deletes` (defaults resolved), `anon`, `rules`, `status`, `head`, `connections`, `subscriptions` (`config:read`) |
| `GET` | `…/realtime/changes` | Public key, `token_version`, WebSocket `url`, limits (`config:read`) |
| `POST` | `…/realtime/changes/apply` | Restart instances that run without realtime (`config:deploy`, audited) |
| `POST` | `…/realtime/changes/key` | Rotate the public key (`config:deploy`, audited) |
| `POST` | `…/realtime/changes/tokens` | Issue a changes token `{claims, ttl}` (`config:deploy`, audited) |
| `POST` | `…/realtime/changes/tokens/revoke` | Revoke every changes token issued so far (`config:deploy`, audited) |
| `GET` | `…/realtime/changes/connections?limit=&cursor=` | Open connections, oldest first (`config:read`) |
| `DELETE` | `…/realtime/changes/connections/{connection}` | Close a connection (`config:deploy`, audited) |
