---
title: Durable Objects
description: Stateful actors with their own SQLite storage, alarms, RPC and hibernating WebSockets, written in TypeScript, JavaScript, Go, Python, Rust, C# or Java and callable from every component.
updated: 2026-12-06
audience: developers
tags: [durable-objects, isolates, containers, bindings, data, sdk]
---

A Durable Object is a class whose instances each have an id, run one event at a time and keep
their own strongly consistent storage, like Cloudflare Durable Objects. Use them for chat rooms,
collaborative documents, rate limiters, counters and checkouts: state that belongs to one thing
and must never be changed by two requests at once.

Classes can be written in every language with an opngw SDK, with the same functions everywhere:
JavaScript and TypeScript in [isolate components](applications/components.md#isolates) (workerd,
so code written for Cloudflare runs unchanged), and TypeScript on Node, Go, Python, Rust, C# and
Java in container components. Every component of the environment can call every class, whatever the
language on either side.

## Concepts

- **Namespace and id.** A namespace is one class of one component (a `kind: durable_object`
  resource). Each object in it has an id of 64 hexadecimal digits. `idFromName(name)` derives the
  id from a name, the same in every language and runtime, without a network call;
  `newUniqueId()` makes a random one, and `idFromString(hex)` checks and reads one you stored.
- **One instance per id.** Wherever a call comes from, it reaches the one instance of that
  object, and the object gets **one event at a time** (a `fetch`, an RPC call, an alarm or a
  WebSocket message). There are no locks to take: an object's code never races with itself.
- **Storage.** Each object has its own SQLite database: a key-value API and SQL on the same
  file, with transactions. Storage calls do their work synchronously (in TypeScript the
  key-value calls return promises that are already settled, as in workerd; Go, Python, Rust, C#
  and Java call storage without `await`), and every write is committed before the call that made it
  returns, so an answer, a WebSocket message or an outgoing call never leaves before the writes
  before it.
- **Alarms.** An object can set one alarm; at that time it gets an `alarm()` event, also while
  the environment sleeps. A throwing `alarm()` is retried.
- **WebSockets with hibernation.** An object accepts WebSockets and is evicted from memory while
  its clients stay connected; the next message constructs it again from storage and delivers
  `webSocketMessage`.
- **RPC.** A stub calls the class's methods by name (`stub.increment(1)`) and gets the result,
  or the error the method threw with its remote name and message. `fetch(request)` sends an HTTP request to the object.
- **`blockConcurrencyWhile`.** Runs a function and delivers no other event to the object until it
  ends: in the constructor, for loading or migrating state before the first event. If the
  function fails, in any language, the object is reset and the event it ran in fails (for the
  constructor, the first event).
- **Eviction.** An instance leaves memory 10 seconds after its last event and is constructed
  again on the next one. Keep state in storage, not only in fields.

## Declare a namespace

A `kind: durable_object` resource names a class and the component that hosts it. The
component's kind decides where the objects run; callers see no difference.

A class of an **isolate** component runs in workerd. The main module exports it:

```yaml title="opngw.yaml"
resources:
  rooms:
    kind: durable_object
    class_name: ChatRoom     # exported by the component's main module
    component: chat          # kind: isolate
components:
  chat:
    kind: isolate
    build: { context: ., dockerfile: Dockerfile.worker }
    isolate: { main: index.js, compatibility_date: 2026-11-01 }
    routes:
      - { host: chat.example.com, access: public }
```

A class of an **`api`, `application` or `worker`** component runs in that component's **class
host**: one more container of its image per environment, which the SDK turns into the host of the
classes the program registers:

```yaml title="opngw.yaml"
resources:
  counters:
    kind: durable_object
    class_name: Counter      # registered by the component's SDK
    component: api           # kind: api, application or worker
components:
  api:
    kind: api
    port: 8080               # a component with classes needs a port
    build: { context: ., dockerfile: Dockerfile }
    routes:
      - { host: api.example.com, access: public }
```

- `class_name` is the class's name as the SDK registers it: letters, digits, `_` and `$`, at most
  128 characters, not starting with a digit.
- A component that hosts classes needs a `port`, also a `worker`: its class host answers on it.
  `kind: workflow` components cannot host classes (they run on demand).
- At most 16 namespaces per manifest, and one namespace per class and component.
- Every component of the environment gets the namespace as `env.<resource>` (the SDK's
  `env.counters`, `env.DurableObject("counters")`, `env.durable_object("counters")`,
  `env.durableObject("counters")`), except workflow components.
- A namespace keeps its data across deployments; its storage key is the application, the
  environment and `class_name`, so renaming the class starts an empty namespace.

## Define a class

The same `Counter` in every language: the constructor creates a table inside
`blockConcurrencyWhile`, `increment` is an RPC method that uses key-value and SQL storage and
sets an alarm, `fetch` answers HTTP requests, and `alarm` cleans up. A container program
registers its classes where it already answers opngw's calls (cron, queues, workflows, email);
an isolate exports them from its main module.

```ts example
// TypeScript on Node (a container component); in an isolate, import DurableObject
// from "@opngw/sdk/workers" (or "cloudflare:workers") and export the class instead.
import { DurableObject } from "@opngw/sdk/objects"
import { opngwMiddleware } from "@opngw/sdk"

export class Counter extends DurableObject {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.blockConcurrencyWhile(async () => {
      ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER)")
    })
  }

  async increment(by = 1): Promise<number> {
    const count = ((await this.ctx.storage.get<number>("count")) ?? 0) + by
    await this.ctx.storage.put("count", count)
    this.ctx.storage.sql.exec("INSERT INTO hits VALUES (?)", Date.now())
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000)
    }
    return count
  }

  async fetch(request: Request): Promise<Response> {
    return new Response(String((await this.ctx.storage.get<number>("count")) ?? 0))
  }

  async alarm(): Promise<void> {
    this.ctx.storage.sql.exec("DELETE FROM hits WHERE at < ?", Date.now() - 86_400_000)
  }
}

// Register the class next to the other handlers (Express, Hono, …),
// or with handleOpngw(request, { objects: { Counter } }) in a plain fetch handler.
app.use(opngwMiddleware({ objects: { Counter } }))
```

```go example
package main

import (
    "context"
    "fmt"
    "log"
    "net/http"
    "time"

    opngw "github.com/benouarets-dev/opngw-sdk"
    "github.com/benouarets-dev/opngw-sdk/objects"
)

type Counter struct {
    state *objects.State
    env   *opngw.Env
}

func NewCounter(state *objects.State, env *opngw.Env) objects.DurableObject {
    // An error here resets the object and fails the event that constructed it.
    state.BlockConcurrencyWhile(func() error {
        _, err := state.Storage.SQL.Exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER)")
        return err
    })
    return &Counter{state: state, env: env}
}

// Increment is the RPC method "increment" (exported methods, first letter lowercased).
func (c *Counter) Increment(ctx context.Context, by int) (int, error) {
    var count int
    if _, err := c.state.Storage.Get("count", &count); err != nil {
        return 0, err
    }
    count += by
    if err := c.state.Storage.Put("count", count); err != nil {
        return 0, err
    }
    if _, err := c.state.Storage.SQL.Exec("INSERT INTO hits VALUES (?)", time.Now().UnixMilli()); err != nil {
        return 0, err
    }
    alarm, err := c.state.Storage.GetAlarm()
    if err == nil && alarm == nil {
        err = c.state.Storage.SetAlarm(time.Now().Add(time.Hour))
    }
    return count, err
}

func (c *Counter) Fetch(w http.ResponseWriter, r *http.Request) {
    var count int
    if _, err := c.state.Storage.Get("count", &count); err != nil {
        http.Error(w, err.Error(), http.StatusInternalServerError)
        return
    }
    fmt.Fprint(w, count)
}

func (c *Counter) Alarm(ctx context.Context, info objects.AlarmInfo) error {
    _, err := c.state.Storage.SQL.Exec("DELETE FROM hits WHERE at < ?",
        time.Now().Add(-24*time.Hour).UnixMilli())
    return err
}

func main() {
    env, err := opngw.FromEnv()
    if err != nil {
        log.Fatal(err)
    }
    classes := objects.New(env).Register("Counter", NewCounter)
    app := http.NewServeMux()
    log.Fatal(http.ListenAndServe(":8080", &opngw.Invocations{Objects: classes, Next: app}))
}
```

```py example
from datetime import UTC, datetime, timedelta

from opngw import Invocations
from opngw.objects import DurableObject, Response


def now_ms() -> int:
    return int(datetime.now(UTC).timestamp() * 1000)


class Counter(DurableObject):
    def __init__(self, ctx, env):
        super().__init__(ctx, env)
        ctx.block_concurrency_while(
            lambda: ctx.storage.sql.exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER)")
        )

    def increment(self, by: int = 1) -> int:
        count = (self.ctx.storage.get("count") or 0) + by
        self.ctx.storage.put("count", count)
        self.ctx.storage.sql.exec("INSERT INTO hits VALUES (?)", now_ms())
        if self.ctx.storage.get_alarm() is None:
            self.ctx.storage.set_alarm(datetime.now(UTC) + timedelta(hours=1))
        return count

    def fetch(self, request):
        return Response(str(self.ctx.storage.get("count") or 0))

    def alarm(self, info):
        self.ctx.storage.sql.exec("DELETE FROM hits WHERE at < ?", now_ms() - 86_400_000)


# Registered under the class's __name__ ("Counter").
invocations = Invocations(objects=[Counter])
app = invocations.asgi(fastapi_app)  # or invocations.wsgi(...) for Flask
```

```rs example
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use opngw::objects::{self, AlarmInfo, Args, DurableObject, Request, Response, State};
use opngw::{BoxError, Env, Invocations};
use serde_json::{json, Value};

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_millis() as i64
}

struct Counter {
    ctx: State,
    env: Env,
}

impl Counter {
    // Storage calls are synchronous: no .await.
    fn increment(&mut self, by: i64) -> Result<i64, BoxError> {
        let storage = self.ctx.storage();
        let count = storage.get::<i64>("count")?.unwrap_or(0) + by;
        storage.put("count", &count)?;
        storage.sql().exec("INSERT INTO hits VALUES (?)", [now_ms()])?;
        if storage.get_alarm()?.is_none() {
            storage.set_alarm(SystemTime::now() + Duration::from_secs(3600))?;
        }
        Ok(count)
    }
}

impl DurableObject for Counter {
    fn new(ctx: State, env: Env) -> Result<Self, BoxError> {
        ctx.block_concurrency_while(|| {
            ctx.storage().sql().exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER)", ())?;
            Ok(())
        })?;
        Ok(Counter { ctx, env })
    }

    // RPC calls by method name; the arguments are the caller's, in order.
    async fn rpc(&mut self, method: &str, args: Args) -> Result<Value, BoxError> {
        match method {
            "increment" => Ok(json!(self.increment(args.get(0)?)?)),
            _ => Err(objects::no_such_method(method)),
        }
    }

    async fn fetch(&mut self, _request: Request) -> Result<Response, BoxError> {
        let count = self.ctx.storage().get::<i64>("count")?.unwrap_or(0);
        Ok(Response::text(count.to_string()))
    }

    async fn alarm(&mut self, _info: AlarmInfo) -> Result<(), BoxError> {
        self.ctx
            .storage()
            .sql()
            .exec("DELETE FROM hits WHERE at < ?", [now_ms() - 86_400_000])?;
        Ok(())
    }
}

// Needs the crate feature `objects`; registered next to the other handlers.
let invocations = Invocations::new().object::<Counter>("Counter");
let app = axum::Router::new().layer(invocations.layer());
```

```cs example
using System.Globalization;
using Opngw.Sdk;
using Opngw.Sdk.AspNetCore;
using Opngw.Sdk.Objects;

// Register the class where the invocations are answered (ASP.NET Core here).
using var env = Env.FromEnvironment();
using var objects = new ObjectHost(env).Register<Counter>();
var app = WebApplication.CreateBuilder(args).Build();
app.UseOpngwInvocations(new Invocations { Objects = objects });
app.Run();

public sealed class Counter : DurableObject
{
    public Counter(State ctx, Env env) : base(ctx, env)
    {
        // Not awaited in a constructor: it holds every other event until it ends.
        _ = ctx.BlockConcurrencyWhileAsync(() =>
        {
            ctx.Storage.Sql.Exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER)");
            return Task.CompletedTask;
        });
    }

    // The RPC method "increment" (public instance methods, first letter lowercased, an Async
    // suffix dropped).
    public long Increment(long by = 1)
    {
        var count = Ctx.Storage.Get<long>("count") + by;
        Ctx.Storage.Put("count", count);
        Ctx.Storage.Sql.Exec("INSERT INTO hits VALUES (?)", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        if (Ctx.Storage.GetAlarm() is null)
        {
            Ctx.Storage.SetAlarm(DateTimeOffset.UtcNow.AddHours(1));
        }
        return count;
    }

    public override Task<Response> FetchAsync(Request request, CancellationToken cancellationToken) =>
        Task.FromResult(Response.Text(Ctx.Storage.Get<long>("count").ToString(CultureInfo.InvariantCulture)));

    public override Task AlarmAsync(AlarmInfo info, CancellationToken cancellationToken)
    {
        Ctx.Storage.Sql.Exec("DELETE FROM hits WHERE at < ?", DateTimeOffset.UtcNow.AddDays(-1).ToUnixTimeMilliseconds());
        return Task.CompletedTask;
    }
}
```

```java example
import com.opngw.sdk.*;
import com.opngw.sdk.objects.*;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.time.Duration;
import java.time.Instant;
import java.util.concurrent.Executors;

public class Counter extends DurableObject {
  public Counter(State ctx, Env env) throws Exception {
    super(ctx, env);
    // A throw here resets the object and fails the event that constructed it.
    ctx.blockConcurrencyWhile(() -> ctx.storage().sql().exec("CREATE TABLE IF NOT EXISTS hits (at INTEGER)"));
  }

  // The RPC method "increment" (public instance methods, named as written).
  public long increment(long by) {
    Long stored = ctx.storage().get("count", Long.class);
    long count = (stored == null ? 0 : stored) + by;
    ctx.storage().put("count", count);
    ctx.storage().sql().exec("INSERT INTO hits VALUES (?)", System.currentTimeMillis());
    if (ctx.storage().getAlarm() == null) {
      ctx.storage().setAlarm(Instant.now().plus(Duration.ofHours(1)));
    }
    return count;
  }

  @Override
  public Response fetch(Request request) {
    Long count = ctx.storage().get("count", Long.class);
    return Response.text(String.valueOf(count == null ? 0 : count));
  }

  @Override
  public void alarm(AlarmInfo info) {
    ctx.storage().sql().exec("DELETE FROM hits WHERE at < ?", System.currentTimeMillis() - 86_400_000L);
  }

  public static void main(String[] args) throws Exception {
    Env env = Env.fromEnv();
    ObjectHost objects = ObjectHost.builder(env).register(Counter.class, Counter::new).build();
    Invocations invocations = Invocations.builder().objectHost(objects).build();
    HttpServer server = HttpServer.create(new InetSocketAddress(8080), 0);
    // app: the application's HttpHandler (null answers 404); servlet containers use InvocationsFilter.
    server.createContext("/", new InvocationsHttpHandler(invocations, app));
    server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());
    server.start();
  }
}
```

- **Registering.** TypeScript on Node: classes extend `DurableObject` from
  `@opngw/sdk/objects` (Node only, on `node:sqlite`; `@opngw/sdk/workers` is for isolates) and
  are registered with `opngwMiddleware({ objects: { Counter } })` or
  `handleOpngw(request, { objects: { Counter } })`. Go: `objects.New(env).Register("Counter",
  NewCounter)`, where the constructor is `func(*objects.State, *opngw.Env)
  objects.DurableObject`, handed to `opngw.Invocations{Objects: …}`; the package
  `opngw-sdk/objects` keeps the main module free of dependencies. Python: classes extend
  `opngw.objects.DurableObject` and `Invocations(objects=[…])` registers them under their
  `__name__`. Rust: a type implements `opngw::objects::DurableObject` (`fetch`,
  `rpc(method, args)`, `alarm`, `web_socket_message`, `web_socket_close`, `web_socket_error`)
  and `Invocations::new().object::<Counter>("Counter")` registers it; this needs the crate
  feature `objects` (`cargo add opngw-sdk --features objects`). C#: classes extend
  `Opngw.Sdk.Objects.DurableObject` with a public constructor `(State, Env)`;
  `new ObjectHost(env).Register<Counter>()` (or `Register("Counter", factory)`) is handed to
  `new Invocations { Objects = … }`, in front of ASP.NET Core with `app.UseOpngwInvocations`.
  Java: classes extend `com.opngw.sdk.objects.DurableObject`;
  `ObjectHost.builder(env).register(Counter.class, Counter::new).build()` is handed to
  `Invocations.builder().objectHost(…)`, served by `InvocationsHttpHandler` (the JDK's server)
  or `InvocationsFilter` (`com.opngw:sdk-servlet`). Classes in a named module open or export
  their package to `com.opngw.sdk.objects`.
- **Methods** are called by their name as written in the class's language (`increment`,
  `get_count`); Go registers its exported methods with the first letter lowercased
  (`Increment` → `increment`), so a JavaScript caller writes `stub.increment()`; C# registers its
  public instance methods the same way and drops an `Async` suffix (`IncrementAsync` →
  `increment`), Java names them as written. `fetch`, `alarm`, the constructor and the WebSocket
  handlers are not RPC methods.
- **`ctx`** (Go `state`, C# `Ctx`) has `id` (with `name` for an id made by name), `storage`,
  `blockConcurrencyWhile`, `waitUntil` and the WebSocket calls below.
- A class that is not registered fails its host with
  `class Counter is not registered (registered: …)`, as workerd fails a class the module does not
  export.

## Call an object

From any component of the environment, in any language and runtime: get a stub by name (or by
id), call its methods, or send it a request. A method that threw comes back as an error with the
remote `name` and `message`.

```ts example
const counters = env.counters // or durableObject<Counter>("counters", env) in a container

const stub = counters.getByName("visits")
try {
  const count = await stub.increment(1) // the decoded result
} catch (err) {
  // A method that threw: an Error whose name and message are the remote ones.
  if (err instanceof Error && err.name === "RangeError") console.warn(err.message)
  else throw err
}
const page = await stub.fetch("https://counter/stats?day=today")

const id = counters.idFromName("visits") // the same id as getByName("visits")
const fresh = counters.newUniqueId()
const again = counters.get(counters.idFromString(fresh.toString()))
```

```go example
counters, err := env.DurableObject("counters")
if err != nil {
    return err
}

stub := counters.GetByName("visits")
res, err := stub.Call(ctx, "increment", 1) // *opngw.RPCResult
var objErr *opngw.ObjectError
if errors.As(err, &objErr) {
    // A method that threw: objErr.Name and objErr.Message are the remote ones.
    return fmt.Errorf("increment: %s: %s", objErr.Name, objErr.Message)
} else if err != nil {
    return err // the call itself failed (*opngw.Error, e.g. opngw.ErrUnavailable)
}
var count int
if err := res.Decode(&count); err != nil { // or res.Raw() for the JSON
    return err
}
req, _ := http.NewRequestWithContext(ctx, "GET", "https://counter/stats?day=today", nil)
page, err := stub.Fetch(req)

id := counters.IDFromName("visits") // the same id as GetByName("visits")
fresh := counters.NewUniqueID()
again, err := counters.IDFromString(fresh.String())
other := counters.Get(again)
```

```py example
from opngw import ObjectError

counters = env.durable_object("counters")

stub = counters.get_by_name("visits")
try:
    count = stub.increment(1)  # or stub.call("increment", 1): the decoded result
except ObjectError as err:
    # A method that threw: err.name and err.message are the remote ones.
    print(f"increment failed: {err.name}: {err.message}")
page = stub.fetch("https://counter/stats?day=today")

id = counters.id_from_name("visits")  # the same id as get_by_name("visits")
fresh = counters.new_unique_id()
again = counters.get(counters.id_from_string(str(fresh)))
```

```rs example
use opngw::ErrorKind;

let counters = env.durable_object("counters")?;

let stub = counters.get_by_name("visits")?;
// stub.call returns a serde_json::Value; call_as decodes into your type.
match stub.call_as::<i64>("increment", (1,)).await {
    Ok(count) => println!("{count}"),
    // A method that threw: the error carries the remote name and message.
    Err(err) if matches!(err.kind(), ErrorKind::Object) => eprintln!(
        "increment failed: {} ({})",
        err.object_message().unwrap_or_default(),
        err.object_name().unwrap_or_default(),
    ),
    Err(err) => return Err(err.into()),
}
let page = stub
    .fetch(http::Request::get("https://counter/stats?day=today").body(())?)
    .await?;

let id = counters.id_from_name("visits")?; // the same id as get_by_name("visits")
let fresh = counters.new_unique_id()?;
let again = counters.get(&counters.id_from_string(&fresh.to_string())?);
```

```cs example
var counters = env.DurableObject("counters");

var stub = counters.GetByName("visits");
try
{
    var count = await stub.CallAsync<long>("increment", [1]); // the decoded result
}
catch (ObjectException err) when (err.Name == "RangeError")
{
    // A method that threw: err.Name and err.Detail are the remote ones.
    Console.Error.WriteLine(err.Detail);
}
using var page = await stub.FetchAsync("https://counter/stats?day=today"); // an HttpResponseMessage

var id = counters.IdFromName("visits"); // the same id as GetByName("visits")
var fresh = counters.NewUniqueId();
var again = counters.Get(counters.IdFromString(fresh.ToString()));
```

```java example
DurableObjectNamespace counters = env.durableObject("counters");

DurableObjectStub stub = counters.getByName("visits");
try {
  long count = stub.callAs(Long.class, "increment", 1); // or stub.call(…): the decoded result
} catch (ObjectException err) {
  // A method that threw: err.name() and err.message() are the remote ones.
  System.err.println("increment failed: " + err.name() + ": " + err.message());
}
try (ServiceResponse page = stub.fetch("https://counter/stats?day=today")) {
  String stats = page.text();
}

DurableObjectId id = counters.idFromName("visits"); // the same id as getByName("visits")
DurableObjectId fresh = counters.newUniqueId();
DurableObjectStub again = counters.get(counters.idFromString(fresh.toString()));
```

- The host and scheme of a `fetch` URL do not matter; the object gets the path and the query.
- **Results:** TypeScript and Python return the decoded value. Go's `stub.Call` returns an
  `*opngw.RPCResult` with `Decode(&v)` and `Raw()`; Rust's `stub.call` returns a
  `serde_json::Value`, `stub.call_as::<T>` your type. C#'s `CallAsync<T>` decodes into your
  type, `CallAsync` returns an `RpcResult` (`Raw`, `Value()`, `Decode<T>()`); Java's `call`
  returns the decoded value, `callAs(type, …)` your type.
- **Exceptions** in the object come back as the language's error with the remote `name` and
  `message`: TypeScript an `Error` with that `name`, Go `*opngw.ObjectError`, Python
  `opngw.ObjectError`, Rust an `opngw::Error` of kind `ErrorKind::Object` with
  `object_name()` and `object_message()` (its `Display` prints `name: message`), C#
  `ObjectException` (`Name`, `Detail`), Java `ObjectException` (`name()`, `message()`).
  Failures of the call itself (`unavailable`, `overloaded`, `timeout`, …) keep the SDK's other
  error categories.
- Location hints and jurisdictions are accepted and ignored.

### Values between languages

Between isolates of one environment, workerd's RPC passes everything structured clone can. Calls
that cross runtimes or languages carry JSON with tagged values for what JSON lacks, so every
language can read them:

- JSON's own values travel as themselves.
- Integers beyond ±(2^53 − 1) and every JavaScript `bigint`: `{"$opngw": "bigint", "v": "<decimal>"}`.
- Bytes (TypeScript `Uint8Array`/`ArrayBuffer`, Go `[]byte`, Python `bytes`, Rust `Vec<u8>`,
  C# and Java `byte[]`): `{"$opngw": "bytes", "v": "<base64>"}`.
- Dates: `{"$opngw": "date", "v": <unix ms>}`; `undefined`: `{"$opngw": "undefined"}`.
- Maps and sets: `{"$opngw": "map", "v": [[k, v], …]}`, `{"$opngw": "set", "v": […]}`; errors:
  `{"$opngw": "error", "name", "message"}`.
- An object that has a `$opngw` key itself: `{"$opngw": "object", "v": {…}}`.

Functions, stubs, `RpcTarget`s and streams cannot cross: the call fails with `unsupported_value`
before it is sent.

## WebSockets with hibernation

An object accepts a WebSocket with tags, is evicted while the client stays connected, and gets
each message, close and error as an event. `ws.serializeAttachment()` keeps a small value with
the socket (at most 2 KiB) that survives eviction.

In a class host, accepting takes the upgrade request itself and returns the socket's handle; the
`fetch` event then answers `101`, and whatever `fetch` returns afterwards is ignored.

```ts example
import { DurableObject } from "@opngw/sdk/objects" // Node; isolates: see below

export class ChatRoom extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const user = new URL(request.url).searchParams.get("user") ?? "guest"
    const ws = this.ctx.acceptWebSocket(request, ["room"])
    ws.serializeAttachment({ user })
    return new Response(null, { status: 101 }) // ignored: the event answers 101
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    const { user } = ws.deserializeAttachment()
    for (const peer of this.ctx.getWebSockets("room")) peer.send(`${user}: ${message}`)
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
    ws.close(code, "bye")
  }
}
```

```go example
type ChatRoom struct{ state *objects.State }

func (c *ChatRoom) Fetch(w http.ResponseWriter, r *http.Request) {
    user := r.URL.Query().Get("user")
    ws, err := c.state.AcceptWebSocket(w, r, "room") // writes the 101
    if err != nil {
        http.Error(w, err.Error(), http.StatusBadRequest)
        return
    }
    if err := ws.SerializeAttachment(map[string]string{"user": user}); err != nil {
        ws.Close(1011, err.Error())
    }
}

func (c *ChatRoom) WebSocketMessage(ctx context.Context, ws *objects.WebSocket, message objects.Message) error {
    var who struct{ User string }
    if err := ws.DeserializeAttachment(&who); err != nil {
        return err
    }
    peers, err := c.state.GetWebSockets("room")
    if err != nil {
        return err
    }
    for _, peer := range peers {
        if err := peer.Send(who.User + ": " + message.Text()); err != nil {
            return err
        }
    }
    return nil
}

func (c *ChatRoom) WebSocketClose(ctx context.Context, ws *objects.WebSocket, code int, reason string, wasClean bool) error {
    return ws.Close(code, "bye")
}
```

```py example
class ChatRoom(DurableObject):
    def fetch(self, request):
        user = request.query.get("user", "guest")
        ws = self.ctx.accept_web_socket(request, tags=["room"])
        ws.serialize_attachment({"user": user})
        # Nothing to return: the event answers 101.

    def web_socket_message(self, ws, message):
        user = ws.deserialize_attachment()["user"]
        for peer in self.ctx.get_web_sockets("room"):
            peer.send(f"{user}: {message}")

    def web_socket_close(self, ws, code, reason, was_clean):
        ws.close(code, "bye")
```

```rs example
impl DurableObject for ChatRoom {
    // new and rpc as for Counter

    async fn fetch(&mut self, request: Request) -> Result<Response, BoxError> {
        let user = request.query("user").unwrap_or("guest").to_owned();
        let ws = self.ctx.accept_web_socket(&request, &["room"])?;
        ws.serialize_attachment(&json!({ "user": user }))?;
        Ok(Response::empty()) // ignored: the event answers 101
    }

    async fn web_socket_message(&mut self, ws: WebSocket, message: Message) -> Result<(), BoxError> {
        let user: Value = ws.deserialize_attachment()?;
        for peer in self.ctx.get_web_sockets(Some("room")).await? {
            peer.send(format!("{}: {}", user["user"].as_str().unwrap_or("?"), message.text()?)).await?;
        }
        Ok(())
    }

    async fn web_socket_close(&mut self, ws: WebSocket, code: u16, _reason: String, _clean: bool) -> Result<(), BoxError> {
        ws.close(code, "bye").await?;
        Ok(())
    }
}
```

```cs example
using System.Web;
using Opngw.Sdk;
using Opngw.Sdk.Objects;

public sealed class ChatRoom(State ctx, Env env) : DurableObject(ctx, env)
{
    public override async Task<Response> FetchAsync(Request request, CancellationToken ct)
    {
        var user = HttpUtility.ParseQueryString(new Uri(request.Url).Query)["user"] ?? "guest";
        var ws = Ctx.AcceptWebSocket(request, "room");
        await ws.SerializeAttachmentAsync(new Dictionary<string, string> { ["user"] = user }, ct);
        return Response.Empty(101); // ignored: the event answers 101
    }

    public override async Task WebSocketMessageAsync(ObjectWebSocket ws, object message, CancellationToken ct)
    {
        var user = ws.DeserializeAttachment<Dictionary<string, string>>()?["user"];
        foreach (var peer in await Ctx.GetWebSocketsAsync("room", ct))
        {
            await peer.SendAsync($"{user}: {message}", ct);
        }
    }

    public override Task WebSocketCloseAsync(ObjectWebSocket ws, int code, string reason, bool wasClean, CancellationToken ct) =>
        ws.CloseAsync(code, "bye", ct);
}
```

```java example
public class ChatRoom extends DurableObject {
  record Who(String user) {}

  public ChatRoom(State ctx, Env env) {
    super(ctx, env);
  }

  @Override
  public Response fetch(Request request) {
    String query = URI.create(request.url()).getQuery(); // user=ada
    String user = query != null && query.startsWith("user=") ? query.substring(5) : "guest";
    WebSocket ws = ctx.acceptWebSocket(request, "room");
    ws.serializeAttachment(new Who(user));
    return Response.empty(); // ignored: the event answers 101
  }

  @Override
  public void webSocketMessage(WebSocket ws, String message) {
    Who who = ws.deserializeAttachment(Who.class);
    for (WebSocket peer : ctx.getWebSockets("room")) {
      peer.send(who.user() + ": " + message);
    }
  }

  @Override
  public void webSocketClose(WebSocket ws, int code, String reason, boolean wasClean) {
    ws.close(code, "bye");
  }
}
```

- **In an isolate** workerd's way stays: create a `new WebSocketPair()`, accept its server end
  with `this.ctx.acceptWebSocket(server, ["room"])` and return
  `new Response(null, { status: 101, webSocket: client })`, with `DurableObject` from
  `@opngw/sdk/workers` (or `cloudflare:workers`).
- A caller passes the client's WebSocket on with `stub.fetch(request)`; each SDK has the helper
  for its server stack (Node's `upgrade` event, Go's `http.Handler`, Python ASGI, Rust's hyper
  upgrade, C#'s `stub.ForwardWebSocketAsync` for an ASP.NET Core socket, Java's
  `stub.forwardWebSocket` with the socket of any server stack as a `WebSocketPeer`).
- `setWebSocketAutoResponse(request, response)` answers a fixed message (a ping) without waking
  the object; `getWebSocketAutoResponseTimestamp(ws)` says when it last did.
- Open WebSockets count as activity: an environment with connected clients does not
  [sleep](applications/environments.md#scale-to-zero).

## The storage API

The same functions in every language, each in its own spelling (TypeScript's names below; Go
`Get`, `Put`, `SQL.Exec`, …; Python and Rust `get`, `put`, `sql.exec`, `delete_all`,
`set_alarm`, …; C# `Get<T>`, `Put`, `Sql.Exec`, `DeleteAll`, `SetAlarm`, …; Java `get`, `put`,
`sql().exec`, `deleteAll`, `setAlarm`, …):

| Area | Functions |
|---|---|
| Key-value | `get(key)`, `get(keys)` (a map of the keys found), `put(key, value)`, `put(entries)`, `delete(key)` (whether it existed), `delete(keys)` (how many), `deleteAll()`, `list({ start, startAfter, end, prefix, reverse, limit })` in key order |
| SQL | `sql.exec(query, ...bindings)` → a cursor with `toArray()`, `one()`, `raw()`, `columnNames`, `rowsRead`, `rowsWritten`, iteration; `sql.databaseSize`. One statement per call |
| Transactions | `transactionSync(fn)` (Go `Transaction(func) error`, Python `with storage.transaction():`, Rust `transaction(\|tx\| …)`, C# `Transaction(fn)` and `TransactionAsync(fn)`, Java `transaction(fn)`), TypeScript's `transaction(async fn)`; rolled back when the function throws |
| Alarms | `getAlarm()`, `setAlarm(time)`, `deleteAlarm()` |
| Durability | `sync()` returns at once: writes are committed when they return |

- **Synchronous everywhere.** TypeScript keeps workerd's shape, in isolates and on Node: `get`,
  `put`, `delete`, `deleteAll`, `list`, `getAlarm`, `setAlarm` and `deleteAlarm` return promises
  that are already settled when they return (the work is done synchronously), `sql.exec` and
  `transactionSync` are synchronous, and `transaction(async fn)` is async. Go, Python, Rust, C#
  and Java call storage synchronously (Rust's `ctx.storage()` methods are not `async`, C#'s
  storage calls return no `Task`).
- Keys are at most 2 KiB, values at most 2 MiB. Key-value values in class hosts are stored as the
  JSON of [Values between languages](#values-between-languages).
- Tables starting with `_cf_` belong to the runtime; SQL on them is refused.

## Isolates and class hosts

Both runtimes keep one instance per id, the same storage layout, alarms, backups and limits.
What differs:

- **Interleaving.** workerd delivers another event to an object while it awaits something other
  than storage; a class host delivers one event at a time. Code that is correct in workerd is
  correct in a class host, but an object that waits long for outgoing calls serves fewer
  requests at once there. A Go or Rust class is never entered by two threads at once.
- **Calls back into the caller** (A → B → A) are delivered at once in both runtimes, so they do
  not deadlock. A chain that passes through a JavaScript class in an isolate and comes back to the
  first container class (container → isolate → container) waits until the call times out.
- **Key-value data stays in its runtime.** Moving a class between an isolate and a container
  component keeps its SQL tables; key-value values written by the other runtime read as
  `unsupported_value`.
- **WebSockets** in a class host use the hibernation API (`acceptWebSocket`) only; the standard
  `ws.accept()` is workerd's.
- **Cost.** A class host is one more container of its component per environment, with the
  component's `resources` as the budget of all its live objects; every event takes one hop more
  than in workerd. Storage calls are local SQLite calls (microseconds) in both.
- **The class host** runs the component's image, command, variables and secrets with
  `OPNGW_OBJECT_HOST=1` set (skip work there that only serving replicas need), as user 65534 with
  a read-only root file system, never scaled, never reached by a route.
- **While the environment sleeps** (`scale_to_zero`), its replicas stop and the class host keeps
  running for the runner's class host idle time (`OPNGW_CLASS_HOST_IDLE`, default 30 minutes)
  after the last event of its objects, then stops too. It starts again 15 s before an alarm is
  due (the alarm fires while the environment sleeps) and for an event from a component that does
  not sleep (the event waits for the cold start of your runtime, at most 30 s); a request through
  the gateway wakes the whole environment. Storage stays on disk throughout. The hosts endpoint
  reports such a host `asleep`.

## How it runs

- **One runner per environment.** All objects of an environment live on the runner that holds
  its storage, and the environment stays there: a later deployment goes to that runner and is
  refused with `409 object_storage_unavailable` if it was removed (see
  [Backups and restore](#backups-and-restore)).
- **Storage** is one SQLite file per object on the runner's disk (the `objects` volume).
- **Deployments restart the objects.** A new version of the hosting component stops the old host
  before the new one starts, never two at once; requests in that moment fail and WebSockets
  close, so clients reconnect (as after a deployment on Cloudflare). Deployments of other
  applications do not touch them.
- **Alarms** fire at their time, also while the environment
  [sleeps](applications/environments.md#scale-to-zero): the runner keeps a host up, or starts it
  5 seconds early, for an alarm due soon. A throwing `alarm()` is retried after 2, 4, 8, …
  seconds, at most 6 times (`retryCount`, `isRetry`); an alarm due while no host ran fires when
  one comes up.
- **Object hosts in the console.** The application's Durable Objects page shows each namespace
  with its class, component, runtime and language, and the environment's object hosts with their
  state (`starting`, `running`, `asleep`, `stopped`, `failed` with the reason), runner, classes
  and SDK version; the API has them at
  `GET /api/v1/tenants/{tenant}/applications/{id}/environments/{environment}/objects/hosts`.
  workerd's host has the language `javascript` and no component or SDK version; a class host
  has its language and SDK version once its SDK answered; `message` is set only for a failed
  host, and the runner's `name` is `null` once the runner was removed.
- **Reach.** A namespace is reachable by every component of its environment except workflow
  components: the application view shows `reach: "environment"` with those components in
  `reachable_by`.

## Limits

| Limit | Value |
|---|---|
| Namespaces per manifest | 16 |
| Objects per namespace | no limit |
| Key size / value size | 2 KiB / 2 MiB |
| Events waiting per object | 1,000; more are refused with `503 overloaded` |
| `blockConcurrencyWhile` | 30 s, then the object is reset and the error thrown to the caller |
| Eviction | 10 s after the last event |
| WebSockets per object | 32,768; messages up to 1 MiB; 10 tags of up to 256 characters per socket; attachments up to 2 KiB |
| Alarm retries | 6, after 2, 4, 8, … seconds |
| Memory and CPU | the hosting component's `resources`, shared by all its live objects; no limit per object |

Calls fail with `400 invalid` (an id that is not 64 hexadecimal digits or fails its check), `404 binding_not_found`,
`409 wrong_kind`, `502 unavailable` (the host is not running), `503 overloaded`, `504 timeout` or
`400 unsupported_value`. A namespace hosted by a container component needs runners with agent
0.1.6 or later; deploying it to an older one is refused with `422`, naming the version.

## Backups and restore

- **Every 15 minutes** (the installation's `[hosting] objects_backup_minutes`) the runner backs up
  the objects that changed since the last backup into the installation's backup bucket on its
  storage nodes, for every namespace of the environment, isolate and container classes alike. It
  copies them while they run, one consistent state per object, without stopping the environment;
  nothing is written when nothing changed. Backups are kept seven days, the two newest always.
- **On demand:** `POST /api/v1/tenants/{tenant}/applications/{id}/environments/{environment}/objects/backups`
  (the runner takes it within 15 s and always writes a backup), for example before a risky
  deployment.
- **See them:** `GET …/environments/{environment}/objects` (the runner that holds the objects,
  whether it is available, the last backup's time and error) and `GET …/objects/backups`
  (`id`, `taken_at`, `files`, `bytes`, `uploaded_bytes`; objects unchanged since an earlier
  backup are not uploaded again).
- **Restore:** `POST …/environments/{environment}/objects/restore` with
  `{"backup": "<id>"}` (or `"latest"`, the default) rolls the environment out again; the runner
  stops every object host of the environment, puts the backup in place and starts them. Every
  change after the backup is lost, and an alarm that fired after the backup can fire again.
- **Did it work?** `GET …/environments/{environment}/objects` shows the last restore with its
  `state`: `pending` until the runner reports it, `applied` (with `finished_at`) once the backup is
  in place, or `failed` with the runner's `error` (for example when the backup bucket cannot be
  reached). A failed restore fails its deployment at once and the environment goes back to the
  version that ran before, with the data it had; nothing was replaced, so request the restore
  again once the cause is gone. Only a pending restore is carried by later deployments. Runners
  with an agent before 0.1.6 report nothing, so their restores stay `pending`.
- **When the runner is gone:** deployments fail with `409 object_storage_unavailable` once its
  node was removed (or its approval revoked). The same call then moves the environment to
  another runner (`"runner": "<node id>"`, or the one with the fewest workloads) and restores the
  backup there; `"backup": "none"` starts the objects empty instead. Nothing moves by itself: a
  runner that is only unreachable may come back with newer data, so an operator decides. While
  the runner is still approved, a move is refused with `409 object_storage_available`.

> [!NOTE]
> A runner lost between two backups loses the changes since the last one: at most the backup
> interval (15 minutes by default). Back up on demand before work you might want to undo.

## Details

- [ADR-0121](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0121-durable-objects-in-every-language.md):
  classes in every language, class hosts, routing and the single-instance guarantee, the object
  protocol and its values, the storage format.
- [ADR-0091](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0091-durable-objects-and-workflows-from-code.md):
  Durable Objects in workerd, placement on one runner, eviction and alarms.
- [ADR-0092](https://github.com/benouarets-dev/opngw/blob/main/docs/adr/0092-durable-object-backups-and-restore.md):
  backups and restore.
- [Bindings](bindings.md#durable-objects) and the [SDK](sdk.md).
