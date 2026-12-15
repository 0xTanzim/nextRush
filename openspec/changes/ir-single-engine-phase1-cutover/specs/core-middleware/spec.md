## MODIFIED Requirements

### Requirement: Compile-time bodyless resolution, mount-prefix restoration, and runner-owned error delegation

Compiled route slots SHALL resolve bodyless rules from the route's fixed HTTP method at compile time, restore stripped mount prefixes across sync/async return and throw exits, reset prior route-miss `404` status on a subsequent route match, convert synchronous throws to rejected promises in runner-managed mode, and share one mode-agnostic compiled cache across `app.compile()`, `app.callback()`, and `app.compileRunnerCallback()`.

#### Scenario: Mounted route throwing asynchronously still restores `ctx.path` before outer error and post-middleware run
- **GIVEN** an application with an outer observability middleware reading `ctx.path` in a `finally` block and a sub-router mounted at `/api/v1` whose route `GET /orders/:id` observes stripped `ctx.path === '/orders/99'` and then rejects asynchronously with an error
- **WHEN** a request arrives for `GET /api/v1/orders/99`
- **THEN** the handler observes `ctx.path === '/orders/99'`, the outer middleware's `finally` block observes the restored `ctx.path === '/api/v1/orders/99'`, and the error propagates cleanly to the error handler

#### Scenario: Runner-managed error mode delivers unhandled async rejections once without double error formatting
- **GIVEN** an application compiled with runner-managed error ownership enabled and a route handler that throws asynchronously after an awaited step
- **WHEN** the runner dispatches a request to that route
- **THEN** the rejection reaches the runner's error boundary directly without an intermediate error-swallowing wrapper, and the client receives exactly one formatted `500` error response

#### Scenario: Public compiled dispatch slot contract stays additive and runtime-consumable
- **GIVEN** a compiled application artifact produced by `app.compile()`
- **WHEN** a runtime adapter inspects the compiled artifact's dense slot table at boot
- **THEN** each dense route identifier (`>= 2`) maps to an executable compiled slot carrying its route metadata and execution callback, while sentinel indices `0` and `1` remain unassigned

#### Scenario: Calling `compile()`, `callback()`, and `compileRunnerCallback()` in any order never pollutes error mode or recurses
- **GIVEN** a booted application (including a subclass overriding `callback()` via `super.callback()`, and an unbaked custom-router app without a compiled matcher) with a custom `app.setErrorHandler()` returning `418`
- **WHEN** `app.compile()`, `app.callback()`, and `app.compileRunnerCallback()` are invoked in every permutation
- **THEN** zero stack recursion occurs, `app.callback()` always handles errors internally (`418`), `app.compileRunnerCallback()` and `compiled.execute` always propagate rejections to the runner, and attaching a telemetry observer prior to boot invalidates any previously cached compilation

#### Scenario: Matched compiled route resets sticky route-miss `404` status after an earlier unbaked router misses
- **GIVEN** an application with an unbaked mounted child router (different matching options or standalone `app.use(sub.routes())`) that misses and sets `ctx.status = 404` before calling `next()`, followed by a compiled route matching the same request (across static, dynamic, interleaved-guard, overflow, or direct `executeRoute` dispatch)
- **WHEN** a request misses the earlier router and matches the downstream compiled route whose handler writes `ctx.json({ ok: true })` without explicitly setting `ctx.status`
- **THEN** the compiled dispatch resets the route-miss status to `200` before invoking the handler and the client receives `200 {"ok":true}` rather than `404`

#### Scenario: Synchronous throw in runner-managed compiled dispatch converts to a rejected promise and reaches `setErrorHandler` on Web runners
- **GIVEN** an application with a custom `app.setErrorHandler()` returning `422` and a route or middleware that throws synchronously (`throw new Error('sync boom')`)
- **WHEN** a request is dispatched through `app.fetch` or `compiled.execute` / `compiled.executeRoute` / `compiled.executeFallback`
- **THEN** the synchronous throw is caught and returned as a rejected promise rather than escaping synchronously, reaching the runner's error formatting boundary so the client receives `422` instead of bypassing to a hardcoded `500`

### Requirement: Synchronous single-handler settlement with strict `next()` isolation and default-parameter arity safety

Compiled stage execution SHALL preserve Koa-style onion ordering, single-call `next()` enforcement (`Error('next() called multiple times')`), and per-request isolation across onion-wrapped pipelines of any length. Synchronous single-handler routes SHALL mark `DISPATCH_SETTLED_SYNC`, while multi-stage onion handlers MUST NOT mark `DISPATCH_SETTLED_SYNC` prematurely before async post-`next()` work finishes, and onion pipelines MUST always pass guarded `next` as arg 2.

#### Scenario: Middleware with a default `next` parameter executes downstream and unwinds in onion order across short and long pipelines
- **GIVEN** a 4-stage compiled pipeline and a 5-stage compiled pipeline, each including a middleware declared as `async (ctx, next = async () => {}) => { trace.push('before'); await next(); trace.push('after'); }`
- **WHEN** a request is dispatched through each pipeline
- **THEN** in both cases the middleware receives the real guarded downstream `next` as its second argument, the downstream handler executes, and the observed trace unwinds in strict onion order (`['before', ..., 'handler', ..., 'after']`)

#### Scenario: Stashed `next()` invoked after a delay under high concurrency never corrupts a sibling request
- **GIVEN** a compiled route with a hostile middleware that calls `await next()` and also schedules `setTimeout(() => { void next().catch(recordError); }, 5)` while 50 concurrent requests with uneven async delays (0ms to 25ms) execute against the same compiled route
- **WHEN** all 50 concurrent requests and delayed stashed callbacks run to completion
- **THEN** every stashed delayed `next()` call rejects with `Error('next() called multiple times')`, every valid concurrent request completes with its own correlation ID and exact expected response, and zero sibling requests experience duplicate handler execution or state cross-talk

#### Scenario: Single-stage synchronous route handler settles synchronously while preserving synchronous throw rejection
- **GIVEN** a compiled route with a single synchronous handler (`(ctx) => { ctx.json({ ok: true }); }`) and no middleware stages
- **WHEN** a request is dispatched to that route
- **THEN** dispatch marks synchronous settlement (`DISPATCH_SETTLED_SYNC`) and resolves immediately with the shared resolved sentinel promise, while a synchronous throw in that handler still rejects into error handling

#### Scenario: Async onion route middleware completes post-`next()` work before Web response finalization
- **GIVEN** an application with no global middleware (`syncDispatchSafe === true`) and a route guarded by an async onion middleware `async (ctx, next) => { await next(); await delay(5); ctx.set('x-after', 'done'); }` wrapping a synchronous inner handler `(ctx) => { ctx.json({ ok: true }); }`
- **WHEN** a steady-state request is dispatched via `app.fetch`
- **THEN** the inner handler does NOT mark `DISPATCH_SETTLED_SYNC` prematurely, the response waits for `delay(5)` to complete, and the client receives `200 {"ok":true}` with header `x-after: done`

## ADDED Requirements

### Requirement: Default application dispatch cuts over to compiled dispatch while preserving routerless and telemetry bridges

Default `app.callback()` and `app.compileRunnerCallback()` SHALL dispatch through `CompiledDispatchPlan` across all runtime adapters, preserving exact parity for routerless applications (`matcher === null`) and routing telemetry-observed applications (with an attached telemetry compiler) through the instrumented telemetry bridge until the Telemetry IR pass replaces it.

#### Scenario: Routerless and manually mounted standalone-router applications preserve legacy dispatch parity
- **GIVEN** (a) an empty `createApp()`, (b) a middleware-only `createApp().use(mw)`, (c) `createApp().use(router.routes()).use(router.allowedMethods())` without `{ router }`, and (d) an unbooted routerless app snapshotting `app.callback()` before adding another middleware
- **WHEN** requests execute through `app.callback()` and `app.fetch`
- **THEN** every configuration matches legacy `composePipeline` status codes (`200`/`404`/`405`), `Allow` headers, and snapshot-at-call-time semantics identically

#### Scenario: Telemetry-with-compiler stays on instrumented bridge while observer-without-compiler dispatches cleanly
- **GIVEN** an application with a full `@nextrush/telemetry` observer + compiler attached before `app.ready()`, and a second application with a custom observer carrying no telemetry compiler
- **WHEN** requests execute through both applications
- **THEN** the full telemetry application continues emitting request/route/CLS spans and 499 abort telemetry without regression, and the observer-without-compiler application dispatches routes cleanly without throwing
