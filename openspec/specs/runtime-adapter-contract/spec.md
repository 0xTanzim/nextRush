# runtime-adapter-contract

## Purpose

The typed, enforced `ServerAdapter`/`FetchAdapter` two-tier contract, the shared `Context` factory
shape, the compile-time conformance guard, and the observable-parity requirements every NextRush
adapter must satisfy.

## Requirements

### Requirement: Typed two-tier adapter contracts
The framework SHALL export two adapter contract types from `@nextrush/types`: `ServerAdapter` (long-lived listener) and `FetchAdapter` (per-invocation `(Request) => Response`). Every shipped adapter MUST conform to exactly one of these contracts. Adapters MUST NOT widen the shared `Context` contract.

#### Scenario: Server adapters declare the ServerAdapter contract
- **WHEN** the `node`, `bun`, and `deno` adapter modules are type-checked
- **THEN** each satisfies `ServerAdapter` (exposing `serve(app, opts)` and `createHandler(app)`) and compilation succeeds

#### Scenario: Fetch adapters declare the FetchAdapter contract
- **WHEN** the `edge` and `serverless` adapter modules are type-checked
- **THEN** each satisfies `FetchAdapter` (exposing `createFetchHandler(app, opts)`) and compilation succeeds

#### Scenario: A divergent adapter fails compilation
- **WHEN** an adapter module omits a required contract method or widens `Context`
- **THEN** `tsc` reports a type error and the build fails

### Requirement: Compile-time conformance guard
Each adapter package SHALL include a compile-time conformance guard (a typed `satisfies` assertion) proving the module implements its declared contract, so contract violations are caught at authoring time rather than at boot or runtime.

#### Scenario: Guard catches a signature drift before runtime
- **WHEN** an adapter's `createFetchHandler` return type stops resolving to `Promise<Response>`
- **THEN** the conformance guard produces a type error at build time, before any test executes

### Requirement: Shared context factory shape
All adapters SHALL build the request `Context` through an `AdapterContextFactory` shape that takes the platform request plus a combined `AbortSignal` and a `BodySource`, and returns the shared `Context`. Adapters MUST NOT re-implement middleware composition or routing; they MUST run `app.callback()`.

#### Scenario: Adapter delegates the pipeline to the core
- **WHEN** any adapter handles a request
- **THEN** it builds `Context` via the factory and invokes `app.callback()` rather than composing middleware or resolving routes itself

### Requirement: Header writes are validated against the full HTTP field grammar

The shared response-header write path SHALL validate that a field name is a valid RFC 9110 token and
that a field value contains no control characters and no leading or trailing whitespace — not only
carriage return and line feed. A rejection SHALL throw a typed framework error, not a bare `Error`,
and SHALL be identical on every adapter rather than relying on the underlying platform's own
validation as the only line of defense.

#### Scenario: A non-token field name is rejected

- **WHEN** `ctx.set('X Foo', 'bar')` or `ctx.set('X:Foo', 'bar')` is called
- **THEN** a typed header-validation error is thrown before the platform is touched

#### Scenario: A control character in a value is rejected

- **WHEN** a header value containing a NUL, `\x1F`, or `\x7F` byte is set
- **THEN** a typed header-validation error is thrown

#### Scenario: Obs-fold and surrounding whitespace are rejected

- **WHEN** a header value with a leading space, a trailing space, or an embedded `\r\n\t` sequence is
  set
- **THEN** a typed header-validation error is thrown

#### Scenario: CR and LF remain rejected in both name and value

- **WHEN** either the field name or the field value contains `\r` or `\n`
- **THEN** a typed header-validation error is thrown

#### Scenario: Array values are validated element-wise

- **WHEN** a header is set with an array value where one element is invalid
- **THEN** the write is rejected and no element is applied

#### Scenario: Numeric values are accepted

- **WHEN** a header is set with a numeric value such as a content length
- **THEN** the write succeeds

#### Scenario: Validation is identical across adapters

- **WHEN** the conformance suite performs each rejected write above on every adapter
- **THEN** every adapter throws the same typed error for the same input

### Requirement: The client-IP trust policy is a conformance-pinned parity requirement

The proxy trust specification and its chain-walk semantics SHALL be defined once in the shared runtime
and consumed unchanged by every adapter. The conformance suite SHALL assert that no adapter can be
made to return a client-authored forwarded entry, and that an adapter which cannot supply a direct
peer address refuses a trusted-peer-list configuration at boot.

#### Scenario: One policy implementation serves every adapter

- **WHEN** the adapters' client-IP resolution is inspected
- **THEN** each delegates to the shared policy with no adapter-local precedence or validation logic

#### Scenario: No adapter returns an untrusted forwarded entry

- **WHEN** the conformance suite sends a forged leftmost forwarded entry with each supported trust
  specification to every adapter
- **THEN** no adapter returns the forged value

#### Scenario: An adapter without a peer address refuses a peer list

- **WHEN** an adapter that cannot supply a direct peer address is configured with a trusted-peer CIDR
  list
- **THEN** boot throws with an error directing the developer to a hop count

### Requirement: Observable parity across adapters
For the shared `Context` contract, all adapters SHALL be observationally identical. The cross-adapter conformance suite MUST pass for every shipped adapter. Where an adapter reports the `http2` capability, observable parity MUST additionally hold across HTTP/1.1, HTTPS/1.1, and negotiated HTTP/2 for that adapter — routing, middleware execution, streaming, request-body handling, and error handling MUST produce byte-identical responses regardless of which transport a given request negotiated.

Parity MUST additionally hold for the security-relevant contract surface: client-IP resolution under
every supported proxy trust specification, header-write validation outcomes, the canonical `ctx.path`
and `ctx.originalPath` values, and dot-segment rejection. A security behavior that holds on one
adapter and not another MUST be treated as a conformance failure, not an adapter-specific detail.

#### Scenario: Retrofit preserves behavior
- **WHEN** an existing adapter is retrofitted to the typed contract
- **THEN** the conformance suite produces byte-identical responses (status, headers, body) before and after the retrofit

#### Scenario: HTTP/2 parity holds where the capability is reported
- **WHEN** an adapter reports `RuntimeCapabilities.http2: true` and the conformance suite runs the same request over HTTP/1.1 and negotiated HTTP/2
- **THEN** status, headers, and body are byte-identical between the two transports

#### Scenario: An adapter without http2 is not required to prove HTTP/2 parity
- **WHEN** an adapter reports `RuntimeCapabilities.http2: false`
- **THEN** the conformance suite does not require HTTP/2 scenarios for that adapter, consistent with `runtime-capability-negotiation`'s graceful-degradation requirement

#### Scenario: Security parity is asserted, not assumed

- **WHEN** the conformance suite runs its security-parity scenarios (client IP under each trust form,
  rejected header writes, canonical path, dot-segment rejection) against every shipped adapter
- **THEN** all adapters produce identical outcomes, and a divergence fails the suite

#### Scenario: A new adapter cannot ship without the security-parity scenarios

- **WHEN** a new adapter is added to the conformance driver
- **THEN** the security-parity scenarios run against it and must pass before it is considered shipped

### Requirement: Every public per-request entry point boots the application before it dispatches

Every adapter entry point that hands the application a request — `serve()`, `createHandler()` and
`createFetchHandler()` — SHALL boot the application before the first dispatch, so an application that
declares routes is fully mounted without a manual `ready()`. Boot SHALL run at most once per
application and SHALL be shared by concurrent first requests.

#### Scenario: A handler that never awaited ready() routes correctly

- **WHEN** an application declares routes and an adapter handler is invoked without `await app.ready()`
- **THEN** the route matches and responds, and an unknown path responds 404 rather than an empty 200

#### Scenario: Concurrent first requests share one boot

- **WHEN** several requests arrive before boot completes
- **THEN** boot runs once and every request is dispatched against the fully mounted stack

#### Scenario: Extension setup runs exactly once

- **WHEN** an application with a registered extension is served through a handler created before boot
- **THEN** the extension's setup runs once across the whole application lifetime

#### Scenario: serve() still surfaces boot failures eagerly

- **WHEN** `serve()` is used and boot fails
- **THEN** the failure surfaces at startup rather than on the first request

### Requirement: A pre-boot application entry fails loudly instead of dispatching an incomplete stack

An application entry invoked before boot, while the application owns a router that boot would mount,
SHALL fail with an actionable error naming the cause and the fix, rather than returning a handler whose
middleware stack is missing the router.

#### Scenario: Calling callback() before ready() with an owned router is diagnosed

- **WHEN** application `callback()` is invoked before `ready()` while the application owns a router
  that boot would mount
- **THEN** it throws an error naming the cause and the fix, instead of silently returning a handler
  with an empty stack

#### Scenario: An explicitly mounted router is unaffected

- **WHEN** the application mounts its router explicitly and `callback()` is invoked without `ready()`
- **THEN** dispatch works as before, because no boot-time mount is being skipped

### Requirement: A request is never left unanswered

When the error path itself fails to produce a response, the framework SHALL supply a minimal `500` response rather than leaving a hanging socket or empty body, serialize hostile error payloads safely, restore stripped mount prefixes on `ctx.path` before `app.setErrorHandler` runs, and keep handler deadlines armed during async error handling across timeout-capable adapters.

#### Scenario: An error handler that forgets to respond still answers the client

- **WHEN** a custom error handler completes without writing a response
- **THEN** the client receives a 500 with a JSON body

#### Scenario: A failing error handler still answers the client

- **WHEN** the error handler itself throws while writing its response
- **THEN** the framework supplies the minimal 500 body and the client is answered

#### Scenario: No path produces an empty 200

- **WHEN** any of the failure paths above is exercised on any adapter
- **THEN** the status is not 200, the body is not empty, and the response arrives promptly rather
  than after a socket timeout

#### Scenario: Structured error detail is hostile but serializable
- **GIVEN** a thrown error whose exposed detail object contains a `BigInt`, a circular reference, or a throwing getter
- **WHEN** the default error responder serializes it
- **THEN** it SHALL NOT throw, the client SHALL receive the original error status and a JSON body, and the response SHALL NOT degrade to a bodyless response or a generic 500

#### Scenario: Mounted route async throw restores `ctx.path` before `app.setErrorHandler` observes it across all adapters
- **GIVEN** an application mounting a sub-router at `/api/v1` with an async route `GET /orders/:id` that rejects after an awaited tick, and an `app.setErrorHandler()` returning `{ observedPath: ctx.path }` with status `500`
- **WHEN** `GET /api/v1/orders/99` executes across Node, Bun (native & fallback), Deno, and Edge conformance drivers
- **THEN** every adapter restores `ctx.path` before invoking `app.setErrorHandler()` and responds with `{ observedPath: '/api/v1/orders/99' }`

#### Scenario: Hung async `app.setErrorHandler` respects the handler timeout across timeout-capable adapters
- **GIVEN** an application configured with a short handler timeout (`handlerTimeout504`) and an async `app.setErrorHandler()` that stalls beyond the timeout before attempting to write a response
- **WHEN** a failing route executes on any timeout-capable conformance driver (Node, Bun, Deno, Edge)
- **THEN** the deadline fires with `504` before the stalled error handler completes, and the late error-handler completion triggers zero duplicate writes or unhandled rejections

### Requirement: The outgoing response has a defined view for middleware that runs after the handler

Every adapter SHALL expose one recorded outgoing response that middleware running after the handler
can inspect and rewrite: status, headers, and the serialized body. `ctx.body` SHALL continue to mean
the parsed request body and MUST NOT be read as the outgoing response body. Response-aware middleware
SHALL read the record and SHALL NOT need an adapter-specific branch, and MUST NOT compress, hash or
transform the request body as a substitute for the response.

#### Scenario: ctx.body is never the outgoing response

- **WHEN** a middleware that runs after the handler inspects `ctx.body` on a GET request
- **THEN** it observes no outgoing response body there, and the recorded outgoing response is the
  only supported way to reach it

#### Scenario: Response middleware does not work on the request body

- **WHEN** a compressing middleware processes a request that carries a body
- **THEN** the request body is never compressed, transformed or replaced

#### Scenario: Absent outgoing body is reported once, and documented

- **WHEN** response-aware middleware finds no outgoing body it can act on, because the response is a
  started stream or a bodyless status
- **THEN** it emits one warning per process and its README states the limitation, rather than returning
  silently

#### Scenario: A response-aware middleware rewrites the record on every adapter

- **WHEN** a middleware runs after the handler, reads the recorded outgoing response, replaces its
  body or sets a header, on Node, Bun, Deno, Edge or serverless
- **THEN** the client observes the rewritten body or header on every adapter with no per-adapter
  branch in the middleware

#### Scenario: A documented example has the documented effect

- **WHEN** a response-aware middleware ships a documented example in its JSDoc or README
- **THEN** the example's observable effect occurs on every adapter, or the example is corrected to
  match the actual behaviour

#### Scenario: Post-handler header writes are pinned by conformance

- **WHEN** the conformance suite runs a middleware that sets a response header after `await next()`
- **THEN** the header is asserted present on every adapter, with no capability flag permitting a
  divergence

#### Scenario: A streamed response is not rewritable

- **WHEN** a handler has started a streamed response and a post-handler middleware attempts to
  rewrite the record
- **THEN** the write is refused and reported, because a started stream is committed and is never
  buffered

### Requirement: Post-handler writes and timeout completion are parity-pinned across adapters

Observable parity across adapters SHALL extend to the middleware surface that runs after the
handler: a post-handler response-header or body write MUST produce the same observable outcome on
every adapter, and a handler that commits a response and then outlives the configured timeout MUST
deliver that committed response on every adapter. A divergence in either MUST fail the cross-adapter
conformance suite rather than being treated as an adapter-specific detail.

#### Scenario: A post-handler header write behaves identically everywhere

- **WHEN** the conformance suite runs a middleware that writes a response header after `await next()`
  against every shipped adapter
- **THEN** every adapter completes the full middleware chain and reports the same header outcome

#### Scenario: A post-handler body rewrite behaves identically everywhere

- **WHEN** the conformance suite runs a middleware that replaces the outgoing body after
  `await next()` against every shipped adapter
- **THEN** every adapter delivers the rewritten body, and none declares a `Content-Length` that
  disagrees with it

#### Scenario: A committed response outlives the timeout on every adapter

- **WHEN** a handler commits a response and then continues working past the configured timeout on
  every shipped adapter
- **THEN** every adapter delivers the committed response and none substitutes a `504`

#### Scenario: A divergence fails the suite

- **WHEN** any adapter's post-handler write outcome or timeout-completion outcome differs from the
  others
- **THEN** the cross-adapter conformance suite fails and the adapter is not considered shipped

#### Scenario: No adapter declares a post-handler capability difference

- **WHEN** the conformance driver contract is inspected
- **THEN** it carries no flag describing whether a post-handler header write lands, because every
  adapter does

### Requirement: The flush happens once, after the middleware chain unwinds

An adapter SHALL flush the recorded outgoing response exactly once, after the composed middleware
chain settles, and SHALL NOT write headers or a body from inside a response method. A streamed
response is the sole exception and commits at the point the stream is wired.

#### Scenario: A response method writes no bytes

- **WHEN** a handler calls `ctx.json()`, `ctx.send()`, `ctx.html()` or `ctx.redirect()`
- **THEN** no header or body byte reaches the transport until the middleware chain has settled

#### Scenario: Post-handler middleware still influences the response

- **WHEN** a middleware writes a header or replaces the body after `await next()`
- **THEN** the flushed response carries that write, on every adapter

#### Scenario: The flush is not repeated

- **WHEN** the chain settles and the adapter flushes
- **THEN** exactly one flush occurs for the request, and a second flush attempt is a no-op

#### Scenario: A started stream commits immediately

- **WHEN** a handler wires a stream through `sendStream`, SSE or NDJSON
- **THEN** the response commits at that point and is never buffered or re-flushed

### Requirement: Response helpers accept a status code or a response-options object

`ctx.json`, `ctx.html` and `ctx.send` SHALL accept an optional second argument that is either a
numeric status or a `ResponseOptions` object carrying optional `status` and `headers`. Omitting the
argument SHALL keep the carried `ctx.status` (default 200). A numeric argument SHALL behave exactly
as `{ status }`. Every existing single-argument call SHALL remain valid and byte-identical.

#### Scenario: Numeric status shorthand

- **WHEN** a handler calls `ctx.json({ id: 'u_123' }, 201)`
- **THEN** the client receives status `201` and the JSON body, on every adapter

#### Scenario: Options object sets the status

- **WHEN** a handler calls `ctx.json({ id: 'u_123' }, { status: 201 })`
- **THEN** the client receives status `201`, identical to the numeric form

#### Scenario: Omitting the argument keeps the carried status

- **WHEN** a handler sets `ctx.status = 201` and calls `ctx.json({ id: 'u_123' })`
- **THEN** the client receives status `201`, identical to today's behavior

#### Scenario: Every helper accepts both forms

- **WHEN** `ctx.json(data, 201)`, `ctx.html(content, { status: 202 })` and
  `ctx.send('body', { status: 203 })` are each used
- **THEN** each response carries the requested status and its unchanged media type

### Requirement: An explicit status becomes the recorded outgoing status

A status supplied as a number or as `ResponseOptions.status` SHALL be reflected in `ctx.status` for
middleware that runs after the handler, so logging, metrics and response-aware middleware observe
the status that was actually sent.

#### Scenario: Post-handler middleware reads the numeric status

- **WHEN** a handler calls `ctx.json({ ok: true }, 201)` with no prior assignment, and a middleware
  reads `ctx.status` after `await next()`
- **THEN** it observes `201`

#### Scenario: Post-handler middleware reads the options status

- **WHEN** a handler calls `ctx.json({ ok: true }, { status: 202 })` and a middleware reads
  `ctx.status` after `await next()`
- **THEN** it observes `202`

#### Scenario: Headers set before the helper still survive

- **WHEN** a middleware calls `ctx.set('X-Trace', 't1')` and the handler then calls
  `ctx.json(data, { status: 201 })`
- **THEN** the response carries both `X-Trace: t1` and status `201`

### Requirement: An invalid explicit status is rejected before the response is committed

An explicit status SHALL be validated before any body is serialized or committed. Accepted values
SHALL be integers from 200 to 599 inclusive — the range every supported adapter can answer. Any
other value SHALL throw a `RangeError` naming the accepted range, leaving the response uncommitted so
the application error handler can still answer. The outcome SHALL be identical on every adapter.

#### Scenario: An out-of-range status is rejected and the error handler answers

- **WHEN** a handler calls `ctx.json(data, 99)` or `ctx.json(data, { status: 600 })`
- **THEN** a `RangeError` naming the accepted range is thrown, no byte is written, and the
  application error handler produces a completed error response

#### Scenario: A non-integer status is rejected

- **WHEN** a handler calls `ctx.send('body', 201.5)`
- **THEN** a `RangeError` is thrown and the response is not committed

#### Scenario: Every adapter rejects the same value

- **WHEN** the conformance suite sends the same invalid status through each shipped adapter
- **THEN** every adapter throws the same error type and produces the same client-visible outcome

### Requirement: Supplied response headers merge with recorded response headers

`ResponseOptions.headers` SHALL merge into the response headers rather than replace them. An ordinary
field SHALL override a previously recorded value for the same field, case-insensitively, keeping the
field's position. `Set-Cookie` SHALL accumulate so middleware cookies survive. An array value SHALL
replace the field and then contribute each element. Every field SHALL pass the existing header-safety
validation.

#### Scenario: An ordinary header overrides a recorded value

- **WHEN** a middleware sets `X-Cache: old` and the handler calls
  `ctx.json(data, { headers: { 'X-Cache': 'new' } })`
- **THEN** the client receives `X-Cache: new`

#### Scenario: Set-Cookie accumulates

- **WHEN** a middleware sets `Set-Cookie: a=1; Path=/` and the handler supplies
  `headers: { 'Set-Cookie': 'b=2; Path=/' }`
- **THEN** the response carries both cookies

#### Scenario: An array value replaces and then appends

- **WHEN** a middleware sets `Set-Cookie: a=1; Path=/` and the handler supplies
  `headers: { 'Set-Cookie': ['b=2; Path=/', 'c=3; Path=/'] }`
- **THEN** the response carries `b=2` and `c=3` and does not carry `a=1`

#### Scenario: Content-Type overrides the helper media type

- **WHEN** a handler calls `ctx.json(data, { headers: { 'Content-Type': 'application/vnd.api+json' } })`
- **THEN** the response's `Content-Type` is `application/vnd.api+json`

#### Scenario: Invalid header names are rejected before commit

- **WHEN** a handler supplies a header name containing a space or a control character
- **THEN** the framework's existing header validation throws and the response is not committed

#### Scenario: Supplied headers survive a bodyless status

- **WHEN** a handler calls `ctx.json(data, { status: 204, headers: { 'Cache-Control': 'no-store' } })`
- **THEN** the response carries status `204`, the header, and no body

### Requirement: Content-Length is never taken from the options object

A supplied `Content-Length` SHALL be rejected with a `TypeError` before the response is committed,
because the framework derives the length from the serialized body and a disagreeing value truncates
or over-reads the response. Every other header field SHALL remain unaffected by this rule.

#### Scenario: Content-Length is rejected

- **WHEN** a handler supplies `headers: { 'Content-Length': '10' }`
- **THEN** a `TypeError` explaining that the framework derives the length is thrown and the response
  is not committed

### Requirement: A helper-supplied status obeys body suppression and the commit guard

A status supplied through either form SHALL NOT change any existing response-construction rule:
HEAD, 204, 304 and 1xx responses SHALL remain bodyless, each helper's media type SHALL be unchanged,
and a helper call on an already-committed response SHALL NOT alter the response or `ctx.status`.

#### Scenario: 204 suppresses the body

- **WHEN** a handler calls `ctx.json({ hidden: true }, 204)`
- **THEN** the response carries status `204` and no body

#### Scenario: 304 suppresses the body

- **WHEN** a handler calls `ctx.json({ hidden: true }, { status: 304 })`
- **THEN** the response carries status `304` and no body

#### Scenario: HEAD stays bodyless with an explicit status

- **WHEN** a HEAD request handler calls `ctx.json({ ok: true }, 201)`
- **THEN** the response carries status `201` and no body

#### Scenario: A post-commit helper call changes nothing

- **WHEN** a handler has already sent a response and then calls `ctx.json(data, { status: 500 })`
- **THEN** the committed response and `ctx.status` are both unchanged

#### Scenario: Results are identical on every adapter

- **WHEN** the conformance suite runs the explicit-status and header scenarios on Node, Bun, Deno,
  Edge and serverless
- **THEN** status, headers and body bytes are identical across adapters

### Requirement: Response body suppression and header grammar
The response helpers SHALL suppress the body for `HEAD`, `204`, and `304`, preserve `HEAD` `Content-Length` parity with the equivalent `GET`, and reject invalid status codes and illegal header names or values before the response is committed.

#### Scenario: HEAD, 204, and 304 carry no message body
- **GIVEN** a handler that returns a body for a `HEAD`, `204`, or `304` response
- **WHEN** the response is committed on any adapter
- **THEN** the wire body SHALL be empty, the status SHALL be preserved, and `204`/`304` SHALL NOT carry a body-derived `Content-Length`

#### Scenario: HEAD advertises the GET Content-Length
- **GIVEN** an equivalent `GET` and `HEAD` route returning the same representation
- **WHEN** both are requested
- **THEN** the `HEAD` response SHALL advertise the same `Content-Length` as the `GET` while sending no body

#### Scenario: Invalid status and header input is rejected before commit
- **GIVEN** a response helper call with an out-of-range status, a CRLF-bearing header name or value, or an illegal HTTP token
- **WHEN** the helper is invoked
- **THEN** it SHALL reject or throw before any bytes are committed, and the client SHALL NOT receive a malformed or split response

### Requirement: Web runners and universal fetch finalize telemetry with exact response status and ingress timing

Web adapter runners SHALL accept a structural optional `finalizeTelemetry` hook without importing `@nextrush/core`, SHALL finalize telemetry synchronously before the `Response` resolves using the actual `Response.status` across timeouts (`504`), `options.onError` (`418`), and errors, SHALL stamp ingress time on `app.fetch`, and SHALL keep telemetry-enabled Bun apps on the compiled Web runner fallback.

#### Scenario: Web runner timeout `504` and `options.onError` custom `418` record exact `Response.status` even when `ctx.status` remains `200`
- **GIVEN** a telemetry-observed application served via `createWebRunner` / `app.fetch` with `timeout: 30` and `options.fetch.onError` returning `new Response('custom', { status: 418 })`
- **WHEN** one route hangs past `30ms` (leaving `ctx.status === 200` while `onTimeoutUnanswered` builds a `504` `Response`), a second route throws without `_errorHandler` (hitting `options.onError` returning `418`), and a third route throws synchronously before promise creation
- **THEN** telemetry invokes `onRequestEnd` exactly once per request with statuses `504`, `418`, and `418`/`500` respectively, synchronously before each returned `Response` resolves (`waitUntil`-safe on Cloudflare Workers), and late completion of the timed-out route is a clean no-op

#### Scenario: Universal `app.fetch` stamps ingress time and Bun telemetry stays on the compiled Web runner fallback
- **GIVEN** a telemetry-observed application dispatched via `app.fetch` and via `@nextrush/adapter-bun`
- **WHEN** requests execute through both entrypoints
- **THEN** `app.fetch` stamps ingress timing prior to dispatch matching Node/Bun/Deno/Edge adapters, and `@nextrush/adapter-bun` keeps native route lowering disabled (`buildBunNativeRoutes` returns `undefined`) while serving telemetry requests through `CompiledDispatchPlan` on the Web runner fallback

### Requirement: Adapters and Web runners derive synchronous dispatch eligibility from the compiled application plan

Web runners and runtime adapters SHALL determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe` computed from the compiled pipeline plan (true only when there is no telemetry, no global fallback, no pre-stages, and no unbaked mounts) rather than inspecting `Application` middleware-stack length or identity heuristics.

#### Scenario: Synchronous fast path activates only for pure compiled route dispatch and deactivates cleanly under fallback, telemetry, or unbaked mounts
- **GIVEN** four booted applications executed via `createWebRunner` across Node, Bun, Deno, and Cloudflare `workerd`: (a) a pure compiled route app (`GET /ping`), (b) an app with global middleware (`app.use(mw)`), (c) an app with an option-differing unbaked mounted sub-router, and (d) an app with an attached telemetry observer
- **WHEN** requests execute against all four applications
- **THEN** only application (a) reports `compiled.syncDispatchSafe === true` and takes the synchronous completion fast path, while (b), (c), and (d) report `compiled.syncDispatchSafe === false`, complete all async/fallback/telemetry hooks accurately, and never drop response writes or `onRequestEnd` settlement

### Requirement: `@nextrush/runtime` splits into strict `./core`, `./server`, and `./web` subpaths with zero cross-runtime leakage
`@nextrush/runtime` SHALL expose `./core` (scheduler, `settleDispatch`, `ResponseState`, `BodyTransport`, `BootGate`, `RequestTarget`, `Query`), `./server` (`LoadShedder`, `GracefulShutdown`, `ServerError`), and `./web` (`SlimWebContext`, `WebBodyTransport`, `toFetchHandler`) without a catch-all root barrel that drags `/web` into Node or `/server` into Edge.

#### Scenario: Node adapter bundle contains zero bytes of `@nextrush/runtime/web` and Edge adapter bundle contains zero bytes of `@nextrush/runtime/server`
- **GIVEN** a minimal Node server app (`@nextrush/adapter-node`) and a minimal Edge fetch app (`@nextrush/adapter-edge`)
- **WHEN** both are bundled with `esbuild --bundle --minify --tree-shaking --metafile`
- **THEN** the Node bundle imports zero modules from `@nextrush/runtime/web` and `@nextrush/stream`, and the Edge bundle imports zero modules from `@nextrush/runtime/server` and `@nextrush/stream`

### Requirement: Unified `ResponseState`, `settleDispatch`, and `BodyTransport` replace duplicated runtime engines
`@nextrush/runtime/core` SHALL provide one `ResponseState`, one `settleDispatch(ctx, dispatch, sink, hooks?)`, and one `BodyTransport` contract shared across Node, Bun, Deno, Edge, and Serverless adapters, eliminating duplicated header-record, timeout-settlement, and body-buffering implementations.

#### Scenario: Timeout, abort, double-response, and concurrent body-limit invariants behave identically across Node, Bun, and Deno via shared engines
- **GIVEN** identical routes testing `50ms` timeout (`504`), mid-flight abort, post-commit response immutability, and concurrent `Promise.all([buffer(1_048_576), buffer(1024)])`
- **WHEN** executed against real Node, Bun, and Deno servers
- **THEN** all three runtimes enforce identical status codes, error codes, single-flush guarantees, and bounded memory cleanup through the shared `settleDispatch`, `ResponseState`, and `BodyTransport` engines
