# nextrush

## 4.4.0

### Minor Changes

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add first-class support for the HTTP `QUERY` method (RFC 10008): a safe, idempotent, cacheable request that carries its query in the body.
  
  ```ts
  import { createApp, acceptQuery } from 'nextrush';
  
  const app = createApp();
  
  app.query('/search', acceptQuery(['application/json']), (ctx) => ctx.json({ filter: ctx.body }));
  ```
  
  - `@nextrush/types`: `'QUERY'` joins `HttpMethod`, `CommonHttpMethod`, and `HTTP_METHODS`; `Router.query()` and `RouteMetadata.acceptQuery` are new.
  - `@nextrush/router`: `router.query()`, `acceptQuery()` (`415` plus `Accept-Query` on a mismatched `Content-Type`), `Accept-Query` on `OPTIONS` and `405`, `QUERY` in `router.all()` and `307`/`308` redirects. Parametric `QUERY` routes dispatch through the DOD table. `HEAD` is never auto-registered for `QUERY`.
  - `@nextrush/core`: `app.query()`.
  - `@nextrush/class` and `nextrush/class`: `@HttpQuery()` and `@AcceptQuery()`. `@Query()` stays the URL query-string parameter decorator.
  - `@nextrush/cors`: `QUERY` is in the default `methods`, so browser preflights succeed.
  - `@nextrush/csrf`: `QUERY` is in the default `ignoredMethods` (safe method). Pass `ignoredMethods` to enforce tokens on `QUERY`.
  - `@nextrush/openapi`: documents containing a `QUERY` route are emitted as OpenAPI `3.2.0`; other documents stay `3.1.0`. The new `openapiVersion` option throws when `'3.1.0'` is forced on a router with `QUERY` routes.
  - `@nextrush/adapter-serverless`: `QUERY` takes the uppercase fast path in the API Gateway v1 and v2 mappers.
  
  Behavior change to review: `cors()` now answers preflights for `QUERY` by default, and `csrf()` no longer requires a token on `QUERY`.

- [#83](https://github.com/0xTanzim/nextRush/pull/83) [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.

### Patch Changes

- Updated dependencies [[`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860), [`806a84b`](https://github.com/0xTanzim/nextRush/commit/806a84bac486ee8e81a2427b2a23b6e16a6c9860)]:
  - @nextrush/core@4.4.0
  - @nextrush/router@4.4.0
  - @nextrush/types@4.4.0
  - @nextrush/adapter-node@4.4.0
  - @nextrush/errors@4.4.0

## 4.3.0

### Minor Changes

- [`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Add first-class support for the HTTP `QUERY` method (RFC 10008): a safe, idempotent, cacheable request that carries its query in the body.
  
  ```ts
  import { createApp, acceptQuery } from 'nextrush';
  
  const app = createApp();
  
  app.query('/search', acceptQuery(['application/json']), (ctx) => ctx.json({ filter: ctx.body }));
  ```
  
  - `@nextrush/types`: `'QUERY'` joins `HttpMethod`, `CommonHttpMethod`, and `HTTP_METHODS`; `Router.query()` and `RouteMetadata.acceptQuery` are new.
  - `@nextrush/router`: `router.query()`, `acceptQuery()` (`415` plus `Accept-Query` on a mismatched `Content-Type`), `Accept-Query` on `OPTIONS` and `405`, `QUERY` in `router.all()` and `307`/`308` redirects. Parametric `QUERY` routes dispatch through the DOD table. `HEAD` is never auto-registered for `QUERY`.
  - `@nextrush/core`: `app.query()`.
  - `@nextrush/class` and `nextrush/class`: `@HttpQuery()` and `@AcceptQuery()`. `@Query()` stays the URL query-string parameter decorator.
  - `@nextrush/cors`: `QUERY` is in the default `methods`, so browser preflights succeed.
  - `@nextrush/csrf`: `QUERY` is in the default `ignoredMethods` (safe method). Pass `ignoredMethods` to enforce tokens on `QUERY`.
  - `@nextrush/openapi`: documents containing a `QUERY` route are emitted as OpenAPI `3.2.0`; other documents stay `3.1.0`. The new `openapiVersion` option throws when `'3.1.0'` is forced on a router with `QUERY` routes.
  - `@nextrush/adapter-serverless`: `QUERY` takes the uppercase fast path in the API Gateway v1 and v2 mappers.
  
  Behavior change to review: `cors()` now answers preflights for `QUERY` by default, and `csrf()` no longer requires a token on `QUERY`.

- Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:
  
  - **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
  - **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
  - **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
  - **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
  - **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.

### Patch Changes

- Updated dependencies [`faaf886`, [`912323b`](https://github.com/0xTanzim/nextRush/commit/912323b8a706889dbf06b6f2e2b2562fbdfacbcc), `b155646`]:
  - @nextrush/core@4.3.0
  - @nextrush/router@4.3.0
  - @nextrush/types@4.3.0
  - @nextrush/adapter-node@4.3.0
  - @nextrush/errors@4.3.0

## 4.2.0

### Minor Changes

- [#78](https://github.com/0xTanzim/nextRush/pull/78) [`d3cfdbf`](https://github.com/0xTanzim/nextRush/commit/d3cfdbf33375362e143d588e02d2c58cd673d9a1) Thanks [@0xTanzim](https://github.com/0xTanzim)! - `handle()` now returns a callable handler set, so a route module can assign each method directly
  instead of destructuring one call. Repeated calls with the same app source and equivalent options
  share one initialized engine.

  ```ts
  // app/api/[[...route]]/route.ts
  export const { GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS } = handle(app); // unchanged

  // or, one export per method — still one engine
  export const GET = handle(app);
  export const POST = handle(app);
  ```

  - `handle()` returns `NextRouteHandlerSet` — a function that also carries `GET`…`OPTIONS` as
    properties. All seven names are the same dispatcher reference.
  - Handler sets are cached per app source in a `WeakMap`, matched on `timeout` value and `onError`
    identity. A different timeout or error handler gets its own set and engine.
  - The cache is weakly keyed, so a discarded app (including a route-module reload under HMR) does
    not leak its engine.
  - A failed boot still retries on the next request; the failure is not cached permanently.
  - Destructuring is unchanged and remains the recommended single-call form.

  `NextRouteHandlerSet` is also re-exported from `nextrush/nextjs`.

- [#80](https://github.com/0xTanzim/nextRush/pull/80) [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140) Thanks [@0xTanzim](https://github.com/0xTanzim)! - feat(core,runtime,router): add universal fetch (`app.fetch`) and multi-prefix mounting ([#74](https://github.com/0xTanzim/nextrush/issues/74), [#77](https://github.com/0xTanzim/nextrush/issues/77))

  - **Universal Fetch (`app.fetch`)**: Instance-bound Web standards request handler on `Application` enabling direct zero-boilerplate export (`export default app;` / `export default { fetch: app.fetch }`) across Bun, Cloudflare Workers, Vercel Edge, Deno, and Web standard fetch unit tests without manual adapter imports.
  - **Multi-Runtime Signature Normalization**: `UniversalWebContext` transparently normalizes 5 runtime signatures (1-arg `fetch(req)`, Cloudflare Workers `(req, env, ctx)` with `ctx.env` and `ctx.waitUntil`, Vercel Edge `(req, ctx)` with `ctx.waitUntil`, Bun `(req, server)` with `server.requestIP`, and Deno `(req, info)` with `info.remoteAddr`).
  - **Zero Overhead on Traditional Servers**: Lazily initialized fetch runner ensures Node.js `listen(app, port)` servers incur zero allocations, zero CPU overhead, and zero timer scheduling.
  - **Multi-Prefix Router Mounting**: `app.route(prefixes, router)` and `router.mount(prefixes, subRouter)` accept arrays of path prefixes (e.g. `['/api', '/v1']`), normalizing slashes and deduplicating prefixes automatically.

### Patch Changes

- Updated dependencies [[`914f2de`](https://github.com/0xTanzim/nextRush/commit/914f2de19ffbb4ff1790f5be86eadcc771bb7611), [`bd568d8`](https://github.com/0xTanzim/nextRush/commit/bd568d8926ea4ead65c4bce32016f691dec91140), [`4bb3dbf`](https://github.com/0xTanzim/nextRush/commit/4bb3dbf195cdc67833c598e3db1e70efa02bc93e), [`73fd473`](https://github.com/0xTanzim/nextRush/commit/73fd4736234780455adf95e69cc981d52b84422b)]:
  - @nextrush/types@4.2.0
  - @nextrush/adapter-node@4.2.0
  - @nextrush/core@4.2.0
  - @nextrush/router@4.2.0
  - @nextrush/errors@4.2.0

## 4.1.0

### Minor Changes

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - A JSON response's `Content-Type` is now `application/json`, with no `charset` parameter.

  **What changes.** Every framework-generated JSON response — a handler's `ctx.json()`, an object
  passed to `ctx.send()`, and the framework's own `404`/`500`/`504` envelope — carries
  `content-type: application/json` on every adapter. It previously carried
  `application/json; charset=utf-8`.

  ```ts
  // Before
  expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
  // After
  expect(res.headers.get('content-type')).toBe('application/json');
  ```

  **Why.** RFC 8259 §8.1 registers `application/json` with no parameters — JSON is UTF-8 by
  definition, so a `charset` parameter is one the specification does not define. Hono 4.13.0 and
  Express 5.2.1 already send the bare value; only Fastify sends the parameterised form. The earlier
  conformance rule that pinned the parameterised value existed to stop adapters drifting apart — Edge
  and Bun's server-level error path emitted a bare `application/json` while the shared helper emitted
  the parameterised form. Every adapter now goes through the one shared helper that emits the bare
  value, so the uniformity is preserved and the drift is gone.

  **Migration.** Applications that only _parse_ the media type are unaffected: JSON parsing keys off
  the `application/json` type, and the `charset` parameter was never required for it. Only an
  exact-string comparison needs updating. The value is now identical on every adapter, so one
  assertion update covers all of them.

  **What does not change.** The status, the body bytes, `Content-Length`, the header set, the
  multi-value `Set-Cookie` behaviour, `text/plain` and `text/html`, and every other response
  behaviour. Request parsing, routing, middleware ordering, `ctx.next()`, body limits, raw-body bytes,
  UTF-8 correctness, caching, streaming, and error status mapping are all untouched.

  **Why this is a minor release.** No exported API, status, body, or request behavior changes, and
  JSON parsing keys off the media type rather than the exact header string. The one observable
  difference is the `Content-Type` value: an application that compares it to the old parameterised
  string exactly must update that assertion as shown above. The maintainer classified that
  wire-visible difference as a minor change for this release line; it is documented here rather
  than left implicit.

  **Performance.** The change removes a per-request `Headers` allocation from every Web response,
  and the bare media type lets Deno's `Response` constructor take its static fast path — together
  **−16.6 % server CPU per request on Deno GET** and −8.1 % on Deno POST, measured against the
  previous release, with no regression on Bun or Node.

  **The request deadline no longer costs a timer per request.** A request that waits on I/O — a body
  read, a database call — is still pending when the timeout window opens, so the framework armed a
  `setTimeout` for it and cleared it when the request settled. That pair costs 2.15 µs on Deno
  against 0.16 µs on Bun, and it measured **8.28 µs of server CPU per request on Deno POST (+29.8 %)**.
  The deadline is now served by one shared timer per runner: the deadline value, the `504`, the
  `ctx.signal` cancellation, and the late-rejection guard are unchanged, and the measured effect is
  **−13.8 % on Deno POST and −10.4 % on Bun POST**, with no change on the GET fast path.

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`81211bc`](https://github.com/0xTanzim/nextRush/commit/81211bc61e68fe437cbcd57e313c4e22a0f9d780) Thanks [@0xTanzim](https://github.com/0xTanzim)! - **The framework's default text media type is now written `text/plain;charset=UTF-8`** — no space
  after the separator, upper-case charset value — instead of `text/plain; charset=utf-8`.

  **What changes.** Exactly one header value, on the responses the framework types for you: `ctx.send()`
  with a string or primitive, and the `text/plain` body `ctx.redirect()` sends by default. It is the
  same value on every adapter, including Node's native response path, so cross-adapter output stays
  byte-identical to itself.

  **Why.** Deno's `Response` constructor has a static fast path for a small set of exact literals.
  `text/plain;charset=UTF-8` is one of them; the conventional `text/plain; charset=utf-8` spelling is
  not, and pays for header-list validation plus a native re-map on every response. Priced in isolation
  on Deno 2.9.7, constructing the response costs **612 ns with the old spelling and 197 ns with this
  one**. `application/json` is corrected in the pending JSON media-type changeset for the same reason;
  `text/plain` was the remaining common media type outside the fast path.

  **Migration.** Applications that _parse_ the media type are unaffected. RFC 9110 §5.6.1 makes the
  whitespace around `;` insignificant, and the charset value was already case-insensitive, so this is
  the same media type — not a new one. Only an **exact-string** comparison needs updating:

  ```diff
  - expect(res.headers.get('content-type')).toBe('text/plain; charset=utf-8');
  + expect(res.headers.get('content-type')).toBe('text/plain;charset=UTF-8');
  ```

  One assertion update covers every adapter, because they all emit the same value.

  **What does not change.** The status, the body bytes, `Content-Length`, the header set and ordering,
  multi-value `Set-Cookie`, `application/json`, `text/html`, the redirect status and `Location`, and
  `ctx.stream()`/SSE/NDJSON defaults (the stream package sets its own media types and is untouched).
  Request parsing, routing, middleware ordering, `ctx.next()`, body limits, raw-body bytes, UTF-8
  handling, response commitment, caching, streaming, timeouts, and error mapping are all untouched.
  `text/html` keeps the conventional spelling deliberately: it has no fast path to enter (measured 622
  vs 602 ns on Deno — noise), so changing it would be wire churn with nothing behind it.

  **Why the bump is minor, not major.** Semantically the two spellings are the same media type, so no
  client that parses `Content-Type` can observe a difference. The bump signals a wire-visible byte
  change in case a consumer asserts the exact string — the same class of change as the pending
  `application/json` one, which is also classified as a minor: it removes a parameter, but no client
  that parses the media type can observe that, and only an exact-string assertion needs updating.

  **Measured.** Deno text workload, paired A/B on server CPU per request: median **−2.3 %** over 7
  pairs (mean −4.3 %, 5/7 pairs faster), consistent with the −415 ns at the `Response` boundary.
  Bun neutral (median +0.1 %, 2/4) and Node neutral (+0.8 %, 1/2) — neither has a matching fast path,
  and neither is expected to move. Full numbers, harness, and the rejected alternatives are in
  `report/performance/campaign-scoreboard.md` §9.

### Patch Changes

- [#63](https://github.com/0xTanzim/nextRush/pull/63) [`b882dc8`](https://github.com/0xTanzim/nextRush/commit/b882dc8677b60c1b0f5f5cf62bdf099cabcd3153) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Widen the optional peer ranges to match the rest of the workspace: `@nextrush/router` now accepts
  `@nextrush/core` at `^` rather than an exact version, and `nextrush` accepts
  `@nextrush/adapter-nextjs`, `@nextrush/class`, and `@nextrush/di` the same way. The published
  ranges now admit compatible minors instead of pinning the version they were developed against, so
  a dependency's minor release no longer forces a major release of the dependent package. No runtime
  behavior changes.
- Updated dependencies [[`23e927a`](https://github.com/0xTanzim/nextRush/commit/23e927ae3d41b655da6e6862272356df7a2d481f), [`57d4713`](https://github.com/0xTanzim/nextRush/commit/57d4713e607d071112db9250c9e6e7984214fc15), [`9e6de5f`](https://github.com/0xTanzim/nextRush/commit/9e6de5f81b93401198138d11f6c2eaf5948502ad), [`6004c48`](https://github.com/0xTanzim/nextRush/commit/6004c482727f50cd760d4ab55d3c6b7f033e018b), [`fbb8b93`](https://github.com/0xTanzim/nextRush/commit/fbb8b93fed819bea9ae6bcb3907b54f7b84fa8ee), [`2d0f0c1`](https://github.com/0xTanzim/nextRush/commit/2d0f0c185165d50960e2c66b4a9c714d1463381b), [`4bdf830`](https://github.com/0xTanzim/nextRush/commit/4bdf8303cbeed3bf4351d035935c44d5110f8738), [`b882dc8`](https://github.com/0xTanzim/nextRush/commit/b882dc8677b60c1b0f5f5cf62bdf099cabcd3153), [`ca01a63`](https://github.com/0xTanzim/nextRush/commit/ca01a63205e3bfec5fe4b85f5daad57383d1be8e), [`d170a14`](https://github.com/0xTanzim/nextRush/commit/d170a14551f0259eed0f0ce9eb450432657daaf9), [`a701579`](https://github.com/0xTanzim/nextRush/commit/a701579e7ac52bfeab8a5d8c539e07b40661e885), [`81211bc`](https://github.com/0xTanzim/nextRush/commit/81211bc61e68fe437cbcd57e313c4e22a0f9d780)]:
  - @nextrush/core@4.1.0
  - @nextrush/adapter-node@4.1.0
  - @nextrush/router@4.1.0
  - @nextrush/types@4.1.0
  - @nextrush/errors@4.1.0

## 4.0.2

### Patch Changes

- [`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Prepare the NextRush v4 ecosystem patch release with updates across core, routing, adapters, middleware, utilities, OpenAPI, testing, development tooling, and the create-nextrush scaffolder.

- Updated dependencies [[`826bd5e`](https://github.com/0xTanzim/nextRush/commit/826bd5e1b23a2f469d09c98e335c9e6dffc0a5f8), [`b2a5e2c`](https://github.com/0xTanzim/nextRush/commit/b2a5e2c6d399f4ed6453df412652a8abf8ea55fd)]:
  - @nextrush/adapter-nextjs@1.0.1
  - @nextrush/adapter-node@4.0.2
  - @nextrush/errors@4.0.2
  - @nextrush/router@4.0.2
  - @nextrush/class@1.0.2
  - @nextrush/types@4.0.2
  - @nextrush/core@4.0.2
  - @nextrush/di@4.0.2

## 4.0.1

### Patch Changes

- [#45](https://github.com/0xTanzim/nextRush/pull/45) [`6e9e28b`](https://github.com/0xTanzim/nextRush/commit/6e9e28b8a2d5e4a97e6b79f866a937d7c12d6508) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix the `nextrush` launcher exiting 0 before the delegated `@nextrush/dev` CLI has
  finished its async work (issue [#40](https://github.com/0xTanzim/nextrush/issues/40)). The launcher now awaits the delegated `cli()`
  promise and only then applies its own exit handling, so `nextrush dev`/`nextrush
build` no longer get killed by a fire-and-forget `process.exit(0)` mid-flight; a
  rejected `cli()` is also surfaced as an error exit instead of a silent 0.
- Updated dependencies []:
  - @nextrush/types@4.0.1
  - @nextrush/errors@4.0.1
  - @nextrush/core@4.0.1
  - @nextrush/router@4.0.1
  - @nextrush/di@4.0.1
  - @nextrush/adapter-node@4.0.1
  - @nextrush/class@1.0.1

## 4.0.0

### Patch Changes

- [`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Consolidated patch release across all NextRush public packages.

- Updated dependencies [[`d4cb1f7`](https://github.com/0xTanzim/nextRush/commit/d4cb1f7982a3ff6f2f8ec8b0bc4000e109a49fd9)]:
  - @nextrush/adapter-nextjs@1.0.0
  - @nextrush/adapter-node@4.0.0
  - @nextrush/class@1.0.0
  - @nextrush/core@4.0.0
  - @nextrush/di@4.0.0
  - @nextrush/errors@4.0.0
  - @nextrush/router@4.0.0
  - @nextrush/types@4.0.0

## 4.0.0-beta.2

### Patch Changes

- Consolidated patch release across all NextRush public packages.

- Updated dependencies []:
  - @nextrush/adapter-nextjs@1.0.0-beta.1
  - @nextrush/adapter-node@4.0.0-beta.2
  - @nextrush/class@1.0.0-beta.2
  - @nextrush/core@4.0.0-beta.2
  - @nextrush/di@4.0.0-beta.2
  - @nextrush/errors@4.0.0-beta.2
  - @nextrush/router@4.0.0-beta.2
  - @nextrush/types@4.0.0-beta.2

## 4.0.0-beta.1

### Patch Changes

- Updated dependencies [[`207dbca`](https://github.com/0xTanzim/nextRush/commit/207dbca2ee20a0ce7a00fe6ee14615bbb56562a2)]:
  - @nextrush/types@4.0.0-beta.1
  - @nextrush/adapter-node@4.0.0-beta.1
  - @nextrush/class@1.0.0-beta.1
  - @nextrush/core@4.0.0-beta.1
  - @nextrush/di@4.0.0-beta.1
  - @nextrush/errors@4.0.0-beta.1
  - @nextrush/router@4.0.0-beta.1

## 4.0.0-beta.0

### Major Changes

- 4231f6e: **BREAKING**: `nextrush`'s functional install no longer carries the class/DI stack, and
  `@nextrush/class`'s `RouteMetadata` type is renamed to `ControllerRouteMetadata`.

  **`nextrush`** (meta package): `@nextrush/class`, `@nextrush/di`, and `reflect-metadata` moved
  from `dependencies` to **optional `peerDependencies`**. A functional-only `pnpm add nextrush`
  no longer resolves the class runtime, the DI container, `tsyringe`, or `reflect-metadata` —
  closing the gap between the framework's "install only what you need" promise and what it
  actually shipped (see `report/framework/framework-composition-review.md`, F-01).

  **Migration:** if your project uses `nextrush/class` (decorators, DI, controllers), add the
  peer explicitly:

  ```bash
  pnpm add @nextrush/class reflect-metadata
  ```

  If you never install it, importing `nextrush/class` now fails with an actionable message
  naming the exact install command rather than an opaque module-resolution error. Projects
  scaffolded by `create-nextrush`'s **class-based** or **full** templates already add
  `@nextrush/class` for you — no action needed there.

  **`@nextrush/class`**: the decorator-storage interface `RouteMetadata` is renamed to
  `ControllerRouteMetadata`, reserving the name `RouteMetadata` for the single, unrelated,
  renderer-facing contract in `@nextrush/types` (re-exported via `nextrush`'s `.` entry). The two
  types had collided under one name with structurally incompatible shapes (F-02).

  **Migration:**

  ```ts
  // Before
  import type { RouteMetadata } from 'nextrush/class';

  // After
  import type { ControllerRouteMetadata } from 'nextrush/class';
  ```

  A `@deprecated` `RouteMetadata` alias for `ControllerRouteMetadata` ships in `nextrush/class`
  for this release only — it will be removed in the next major.

  **`create-nextrush`** (minor): the class-based and full templates now add `@nextrush/class`
  explicitly to the generated `package.json` (previously relied on it being a free transitive
  dependency of `nextrush`, which is no longer true after the change above).

  See `docs/guides/migration-framework-composition.md` for the full before/after guide and
  `docs/RFC/framework-composition/020-framework-composition-integrity.md` for the rationale.

- 793d596: **BREAKING**: Removed a batch of dead backward-compatibility aliases across several packages.
  Each had been superseded for at least one release and carried zero remaining internal use.

  **Adapters (`@nextrush/adapter-bun`, `-deno`, `-node`)**: removed the deprecated
  `ServeOptions.hostname` / `ServerInstance.hostname` fields. Use `host` instead — it was already
  the canonical field; `hostname` was accepted only as a fallback.

  **Adapters (`@nextrush/adapter-bun`, `-deno`, `-edge`)**: removed the `{Bun,Deno,Edge}BodySource`
  type/value aliases and their `create{Bun,Deno,Edge}BodySource` factory functions. Use
  `WebBodySource` / `createWebBodySource` from `@nextrush/runtime` — the aliases were pure
  re-exports pointing at the same implementation.

  **`@nextrush/core`**: removed the `createHttpError` alias. Use `createError` (same function,
  different name) from `@nextrush/core`, `@nextrush/errors`, or `nextrush`.

  **`@nextrush/errors`**: removed `ErrorContext` (use `Context` from `@nextrush/types`),
  `ErrorMiddleware` (use `Middleware` from `@nextrush/types`), and `catchAsync()` (it was a no-op
  wrapper — `return handler` — remove the call, your handler already works without it; async
  errors propagate to `errorHandler()` on their own).

  **`@nextrush/body-parser`**: removed the Node-stream fallback path — `BodyParserContext.raw`,
  the `RequestStream` interface, and the `BodyParserMiddleware` type alias (use `Middleware` from
  `@nextrush/types`). Body parsing now requires `ctx.bodySource`, which every current adapter
  (Node, Bun, Deno, Edge) already provides — this only affects a custom/third-party adapter that
  never implemented `bodySource`.

  **`@nextrush/helmet`**: removed `frameguard()`, the `frameguard` option on `helmet()`, and the
  `XFrameOptionsValue` type. `X-Frame-Options` is superseded by the Content-Security-Policy
  `frame-ancestors` directive, which every modern browser honors. Replace
  `helmet({ frameguard: 'DENY' })` with
  `helmet({ contentSecurityPolicy: { directives: { 'frame-ancestors': ["'none'"] } } })` (or
  `["'self'"]` for the `SAMEORIGIN` equivalent).

  **`@nextrush/cors`**: removed the `CorsMiddleware` type alias (confirmed zero real usage anywhere
  in this repo). Use `Middleware` from `@nextrush/types`.

  **`nextrush`** (meta package): re-exported `catchAsync` — bumped as a consequence of the
  `@nextrush/errors` removal above. `@nextrush/class` bumped patch since it re-exports
  `@nextrush/di` symbols that are unaffected, included only because its own test suite exercises
  `@nextrush/core`'s error re-exports.

  No migration tooling is provided for this batch — every replacement is a one-line rename or
  import-path swap (`frameguard` is the one exception, needing a CSP directive instead of a
  function call; see the table in
  [the upgrade guide](https://github.com/0xTanzim/nextRush/blob/2a488ee7/apps/website/content/docs/migrate/upgrade-guide.mdx)
  for the full old → new mapping).

- 7a05218: **BREAKING**: Removed `@nextrush/controllers` and `@nextrush/decorators`.

  Both packages were pure compatibility shims — every export was a straight re-export from
  `@nextrush/class` (six DI symbols in `@nextrush/controllers` re-exported from `@nextrush/di`
  instead, with an identical end result). Neither package contained any logic of its own. A
  repo-wide sweep found zero internal consumers, and the migration tooling this removal depends on
  already existed and was already tested from the earlier class-consolidation effort.

  **Migration:**

  ```bash
  nextrush codemod consolidate-imports "src/**/*.ts"
  ```

  This automated codemod rewrites imports from either removed package into a single merged
  `nextrush/class` import, preserving `import type` and aliases, and is idempotent. Or migrate
  manually:

  ```diff
  - import { Controller, Get, UseGuard } from '@nextrush/decorators';
  - import { registerControllers } from '@nextrush/controllers';
  + import { Controller, Get, UseGuard, registerControllers } from 'nextrush/class';
  ```

  Every symbol either package re-exported remains available at its current location in
  `nextrush/class` (or `@nextrush/di` directly) — only the two old import paths are gone. See
  [Deprecations](https://github.com/0xTanzim/nextRush/blob/2a488ee7/apps/website/content/docs/migrate/deprecations.mdx)
  for the complete symbol-by-symbol map.

  `nextrush` (the meta package) had `@nextrush/controllers` and `@nextrush/decorators` listed as
  direct dependencies with no code actually importing from either — both were removed from its
  `package.json`. `@nextrush/class`'s own version bumps because it is now the sole owner of the
  decorator/controller surface these two packages used to share responsibility for documenting and
  distributing, with no functional change to `@nextrush/class` itself.

### Patch Changes

- 1b9cf72: Ratified and documented NextRush's module-format policy: **ESM-only, permanently.**

  No `@nextrush/*` package's `exports` map will ever declare a `require` condition — this was
  already the de facto state, and is now a stated, non-negotiable architectural decision, not a
  default. Dual-publish (ESM + CommonJS) was formally evaluated and explicitly rejected (dual-
  package hazard risk on the `@nextrush/di` `reflect-metadata`/`tsyringe` path; the Node ≥22
  engine floor already covers the strongest historical case for dual-publishing via native
  `require(esm)`; the doubled, permanent build/test/publish cost across ~35 packages).

  No packaging change — this documents and enforces the existing state. CommonJS consumers use
  dynamic `import()`, or native `require(esm)` on Node ≥22.12 for synchronous import graphs.

  A new `pnpm validate:esm-only` check, wired into `pnpm verify`, fails CI if any package ever
  gains a `require` condition or drops `"type": "module"`.

- Updated dependencies [4ad3066]
- Updated dependencies [4231f6e]
- Updated dependencies [2820a4c]
- Updated dependencies [eee4462]
- Updated dependencies [793d596]
- Updated dependencies [7a05218]
- Updated dependencies [838367f]
- Updated dependencies [70197bb]
  - @nextrush/adapter-node@4.0.0-beta.0
  - @nextrush/class@4.0.0-beta.0
  - @nextrush/types@4.0.0-beta.0
  - @nextrush/core@4.0.0-beta.0
  - @nextrush/errors@4.0.0-beta.0
  - @nextrush/router@4.0.0-beta.0
  - @nextrush/di@4.0.0-beta.0

## 3.1.0

### Major Changes

- d7eb075: Extension Model — replace the plugin system with Composition-First (RFC-NEXTRUSH-PLUGIN-SYSTEM).

  **Breaking changes**
  - **Removed the plugin system.** `Plugin`, `PluginWithHooks`, `PluginMeta`, `PluginFactory`, `ApplicationLike`, `app.plugin()`, `app.pluginAsync()`, `app.getPlugin()`, `app.hasPlugin()`, and the deprecated `app.onError()` setter are gone.
  - **New `Extension` contract** (`@nextrush/types`): `{ name, needs?, setup(ctx), destroy? }`, registered via `app.extend()` and booted at `app.ready()` (a deferred boot barrier that adapters call automatically before serving — eliminating the un-awaited-async-plugin race). Extensions decorate the app via the extension-only `ctx.decorate()`; `app.hasDecorator()` is the public read side. Error handling: use `app.setErrorHandler()`.
  - **App-owned router.** `Application` accepts `{ router }`; `app.get/post/put/patch/delete/head/all` delegate to it and it mounts last at `ready()`. `nextrush`'s `createApp()` injects a default router (batteries-included); `@nextrush/core`'s `createApp()` is bring-your-own-router. (No `app.options()` verb — it collides with the config property; use `app.all()`/CORS for OPTIONS.)
  - **Per-app DI container.** The container contract moved to `@nextrush/types` (`Container`); `@nextrush/di` re-exports it (the previous `ContainerInterface` alias has been removed — use `Container` directly). Each app owns its container (`app.container`, `createApp({ container })`), exposed to extensions via `ExtensionContext.container`.
  - **Package reclassification:** `@nextrush/events` → an Extension (`events()`); `@nextrush/openapi` → middleware (`app.use(openapi({ router }))`); `@nextrush/template` → middleware only (`templatePlugin()` removed); `@nextrush/controllers` → `registerControllers(app, options)` registrar (`ControllersPlugin`/`controllersPlugin` removed, `ControllersPluginOptions` → `ControllersOptions`). Adapter `serve()`/`listen()` are now async on Bun and Deno.

  See `docs/guides/migration-extension-model.md` for a full before/after guide.

### Minor Changes

- 32a0db6: Add the Route Metadata System — the framework-level foundation that lets any tool (OpenAPI, and later SDK/Postman/RPC generators) read a route's request/response shapes and documentation without duplication.
  - **`@nextrush/types`**: new `RouteDefinition` / `RouteMetadata` contracts and the `ROUTE_METADATA` contribution symbol. `StandardSchemaV1` moved here (from `@nextrush/validation`) as a shared contract.
  - **`@nextrush/router`**: new `endpoint()` metadata marker and `getRoutes(): readonly RouteDefinition[]` introspection. The router collects each route's metadata at registration by partitioning entries (functions run; pure markers contribute only) and merging contributions. Metadata lives in a side registry — the request hot path (`match()`, `HandlerEntry`, trie nodes) is byte-identical, and an interleaved A/B benchmark confirmed dispatch throughput is unchanged.
  - **`@nextrush/validation`**: `validate()` now contributes its request schemas via the protocol (non-enumerable internal marker — public API unchanged), so validated routes are documented for free.
  - **`@nextrush/controllers`**: class-based routes now contribute decorator documentation (`@Controller({ tags })`, `@Get/@Post({ description, deprecated })`) into their `RouteDefinition` via the same protocol, so controller routes appear fully documented in the spec alongside functional routes.
  - **`nextrush`**: re-exports `endpoint()` (and the `RouteDefinition` / `RouteMetadata` types) so it sits next to `createRouter` — `import { endpoint } from 'nextrush'`.

  Additive and backward-compatible: existing route registration and dispatch are unaffected.

### Patch Changes

- Updated dependencies [d7eb075]
- Updated dependencies [0e2b399]
- Updated dependencies [32a0db6]
  - @nextrush/types@3.1.0
  - @nextrush/core@3.1.0
  - @nextrush/adapter-node@3.1.0
  - @nextrush/di@3.1.0
  - @nextrush/controllers@3.1.0
  - @nextrush/errors@3.1.0
  - @nextrush/router@3.1.0
  - @nextrush/decorators@3.1.0

## 3.0.7

### Patch Changes

- [#26](https://github.com/0xTanzim/nextRush/pull/26) [`c9723dd`](https://github.com/0xTanzim/nextRush/commit/c9723ddb29e4bf834625f294eadb0c9e1c28432e) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Simplify template code and auto-install dev package

- Updated dependencies [[`c9723dd`](https://github.com/0xTanzim/nextRush/commit/c9723ddb29e4bf834625f294eadb0c9e1c28432e)]:
  - @nextrush/core@3.0.7
  - @nextrush/adapter-node@3.0.7
  - @nextrush/controllers@3.0.7
  - @nextrush/router@3.0.7
  - @nextrush/types@3.0.7
  - @nextrush/errors@3.0.7
  - @nextrush/di@3.0.7
  - @nextrush/decorators@3.0.7

## 3.0.6

### Patch Changes

- [#23](https://github.com/0xTanzim/nextRush/pull/23) [`9f1d44e`](https://github.com/0xTanzim/nextRush/commit/9f1d44ebc7807955a5d218c2b52a228911a06236) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Fix CLI install reliability:
  - Ensure the `nextrush` meta-package never declares a `bin` entry (prevents pnpm bin-link conflicts).
  - Ensure `@nextrush/dev` always builds before publish so `nextrush`/`nextrush-dev` binaries work.
  - Add a repo-wide bin validator to catch missing `bin` targets during verification.
  - Scaffold projects with `nextrush dev` / `nextrush build` scripts (no `npx`).
  - Include `@nextrush/dev` in scaffolded dev dependencies so fresh installs expose the local CLI.

- Updated dependencies []:
  - @nextrush/types@3.0.6
  - @nextrush/errors@3.0.6
  - @nextrush/core@3.0.6
  - @nextrush/router@3.0.6
  - @nextrush/di@3.0.6
  - @nextrush/decorators@3.0.6
  - @nextrush/controllers@3.0.6
  - @nextrush/adapter-node@3.0.6

## 3.0.5

### Patch Changes

- [#21](https://github.com/0xTanzim/nextRush/pull/21) [`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies [[`1f97078`](https://github.com/0xTanzim/nextRush/commit/1f970782653a9454e3a67e7ac004cb40dd791ae5)]:
  - @nextrush/adapter-node@3.0.5
  - @nextrush/controllers@3.0.5
  - @nextrush/decorators@3.0.5
  - @nextrush/dev@3.0.5
  - @nextrush/di@3.0.5
  - @nextrush/errors@3.0.5
  - @nextrush/router@3.0.5
  - @nextrush/types@3.0.5
  - @nextrush/core@3.0.5

## 3.0.4

### Patch Changes

- Stable **3.0.4**: **`@nextrush/di`** clears resolution tracking on **`container.reset()`** and runs Vitest test files sequentially (`fileParallelism: false`) so the global singleton container is not stressed by parallel test files—fixes flaky / hung circular-dependency tests in CI and locally. Unified semver and docs/wiki surfaces updated to **3.0.4**.

- Updated dependencies []:
  - @nextrush/adapter-node@3.0.4
  - @nextrush/controllers@3.0.4
  - @nextrush/decorators@3.0.4
  - @nextrush/dev@3.0.4
  - @nextrush/di@3.0.4
  - @nextrush/errors@3.0.4
  - @nextrush/router@3.0.4
  - @nextrush/types@3.0.4
  - @nextrush/core@3.0.4

## 3.0.3

### Patch Changes

- Patch **3.0.3**: **`nextrush`** ships the **`nextrush`** CLI via **`@nextrush/dev`**; **`@nextrush/dev`** skips false-positive decorator `tsconfig` warnings on functional scaffolds; **`create-nextrush`** / docs / plugin metadata aligned to **3.0.3**.

- Updated dependencies []:
  - @nextrush/adapter-node@3.0.3
  - @nextrush/controllers@3.0.3
  - @nextrush/decorators@3.0.3
  - @nextrush/dev@3.0.3
  - @nextrush/di@3.0.3
  - @nextrush/errors@3.0.3
  - @nextrush/router@3.0.3
  - @nextrush/types@3.0.3
  - @nextrush/core@3.0.3

## 3.0.1

### Patch Changes

- [#15](https://github.com/0xTanzim/nextRush/pull/15) [`6c37c2f`](https://github.com/0xTanzim/nextRush/commit/6c37c2f1a60c24eda5fba50c7543627104fb776c) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Sync package metadata and documentation URLs, and ensure package-level homepage/readme publishing metadata is consistent across released packages.

- Updated dependencies []:
  - @nextrush/types@3.0.1
  - @nextrush/errors@3.0.1
  - @nextrush/core@3.0.1
  - @nextrush/router@3.0.1
  - @nextrush/di@3.0.1
  - @nextrush/decorators@3.0.1
  - @nextrush/controllers@3.0.1
  - @nextrush/adapter-node@3.0.1
