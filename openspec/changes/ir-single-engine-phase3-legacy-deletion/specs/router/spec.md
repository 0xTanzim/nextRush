# Router Specification Delta

## ADDED Requirements

### Requirement: Standalone router middleware executes through unified compiled matching with live mutation invalidation

Standalone `Router.routes()` SHALL dispatch requests through the router's compiled matcher and unified stage executor, lazily caching its compiled dispatch snapshot and invalidating it whenever routes, redirects, groups, mounts, middleware, or `reset()` mutate the router before sealing. When optional dense-identifier matching is omitted, dispatch MUST fall back cleanly to `match()`.

#### Scenario: Mutations performed after calling `Router.routes()` and before `seal()` never serve a stale snapshot
- **GIVEN** a standalone `Router` with `GET /initial` registered where the caller captures `const mw = router.routes()` before further configuration
- **WHEN** the caller subsequently registers `POST /added`, `router.all('/any', handler)`, `router.redirect('/legacy', '/initial', 301)`, a grouped route `router.group('/grp', ...)`, a router-level guard via `router.use(guardMw)`, and a mounted sub-router `router.mount('/sub', child)` before invoking `mw`
- **THEN** requests sent through the previously captured `mw` match every newly registered, redirected, grouped, and mounted route, execute `guardMw` in registration order, and return the expected `200`/`301` responses rather than `404` or skipping `guardMw`

#### Scenario: `Router.reset()` drops cached dispatch state and prevents stale routes from matching
- **GIVEN** a standalone `Router` whose `router.routes()` middleware has already served `200` for `GET /old`
- **WHEN** the caller invokes `router.reset()`, registers `GET /fresh`, and sends requests for both `GET /old` and `GET /fresh` through the same `routes()` middleware
- **THEN** `GET /old` returns `404` with no stale handler invocation and `GET /fresh` returns `200` from the new handler

#### Scenario: Custom compiled matcher omitting optional dense-identifier matching falls back cleanly
- **GIVEN** a standalone dispatch configuration backed by a compiled matcher that implements `match()` and `findAllowed()` but omits optional dense-identifier lookup
- **WHEN** a request arrives for a parametric route `GET /items/:id`
- **THEN** dispatch falls back to `match()` without throwing, binds `ctx.params.id`, executes the route's middleware and handler, and returns the exact expected status and payload

### Requirement: Standalone router dispatch preserves multi-router chaining, `allowedMethods()`, sticky-`404` recovery, and mounted-prefix semantics

Standalone `Router.routes()` MUST preserve miss-chaining, sticky route-miss `404` recovery, `allowedMethods()` (`405`, `Allow`, `OPTIONS`, `Accept-Query`), dot-segment `400` rejection, encoded-slash and constrained parameters, overflow route-ID isolation, auto-`HEAD`, concurrent double-`next()` isolation, standalone telemetry route notification, and mounted-prefix vs `prefix`-option `ctx.path` semantics.

#### Scenario: Chained standalone routers with `allowedMethods()` recover sticky `404` on downstream match and emit `405`/`OPTIONS`/`Accept-Query`
- **GIVEN** an application mounting `app.use(routerA.routes()).use(routerB.routes()).use(routerA.allowedMethods())`, where `routerA` defines `GET /orders` and `QUERY /search` (`acceptQuery: ['application/json']`) and `routerB` defines `GET /health`
- **WHEN** requests arrive for `GET /health`, `POST /orders`, and `OPTIONS /search`
- **THEN** `GET /health` misses `routerA`, resets the route-miss `404` status to `200`, and returns `200` from `routerB`; `POST /orders` misses both routers and returns `405` with `Allow: GET, HEAD`; and `OPTIONS /search` returns `200` with `Allow` including `QUERY` and `Accept-Query: application/json`

#### Scenario: Mounted sub-routers strip and restore `ctx.path` across all exit paths while `prefix`-option routers do not strip
- **GIVEN** a parent router mounting `parent.mount('/api', child)` (with a nested mount `/v1` inside `child`), a separate `createRouter({ prefix: '/prefixed' })` registering `GET /items`, and an app mounting `app.use(parent.routes())`
- **WHEN** requests hit mounted routes whose handlers exit via (a) synchronous return, (b) asynchronous promise resolution, (c) synchronous throw, and (d) asynchronous rejection, plus `GET /prefixed/items`
- **THEN** every mounted child handler observes `ctx.path` stripped of its mount prefix (or `'/'` at mount root) and outer middleware always observes the original `ctx.path` restored on all four exit paths, while the `prefix`-option handler observes `/prefixed/items` unstripped

#### Scenario: Hostile paths, constrained params, overflow route IDs, auto-`HEAD`, concurrent double-`next()`, and standalone telemetry behave identically to compiled app dispatch
- **GIVEN** a standalone router with `GET /files/*`, `GET /admin/secret`, `GET /users/:id<int>`, `GET /docs/:name`, auto-`HEAD` enabled, an active telemetry carrier on the request context, and a handler that calls `next()` twice on a specific trigger path
- **WHEN** requests arrive for `/files/../admin/secret`, `/files/%2e%2e/admin/secret`, `GET /users/not-an-int`, `GET /docs/a%2Fb`, `HEAD /users/42`, two overflow routes beyond the dense route-ID ceiling, and concurrent requests where only one triggers double-`next()`
- **THEN** dot-segment requests terminate immediately with `400` without invoking `/admin/secret`; `/users/not-an-int` misses with `404`; `ctx.params.name` decodes to `'a/b'` without re-segmentation; `HEAD /users/42` dispatches via `GET`'s route; both overflow routes reach their distinct handlers without slot collision; only the double-`next()` request rejects with the multiple-`next()` error while its concurrent sibling succeeds with `200`; and matched routes emit `onRouteMatched` to the telemetry carrier without requiring `Application`

### Requirement: Route registration avoids eager executor compilation while `Router.match()` preserves lazy executor availability

Route registration SHALL NOT eagerly compile a route executor closure during route insertion, while `Router.match()` MUST continue returning a working `RouteMatch.executor` compiled lazily through the unified stage executor and invalidated whenever router middleware or `Router.reset()` mutates the router.

#### Scenario: `Router.match()` returns a lazily compiled executor matching `Router.routes()` behavior and sharing auto-`HEAD` executors
- **GIVEN** a router with `autoHead: true`, router middleware `mw`, and `GET /items` registered
- **WHEN** a consumer calls `router.match('GET', '/items')` and `router.match('HEAD', '/items')` and invokes `match.executor(ctx)`
- **THEN** both matches expose callable `executor` functions backed by the unified stage executor, `HEAD` reuses `GET`'s compiled executor identity, and invoking `executor(ctx)` runs `mw`, executes the handler, and settles returned values identically to `router.routes()`

#### Scenario: Adding router middleware or resetting after `Router.match()` invalidates any cached match executor
- **GIVEN** a router where `const before = router.match('GET', '/ping')` has already been called and executed
- **WHEN** the caller registers `router.use(authGuard)` and calls `router.match('GET', '/ping')` again, and later calls `router.reset()`
- **THEN** the post-`use()` `match.executor` executes `authGuard` before the handler (never reusing the pre-guard executor), and after `reset()` `router.match('GET', '/ping')` returns `null`

## MODIFIED Requirements

### Requirement: A single canonicalization function owns request-path normalization

`@nextrush/router` SHALL export one `canonicalizePath()` function that is the only place request-path
normalization is defined: case handling, repeated-slash collapsing, trailing-slash policy, and
dot-segment handling. Every consumer that makes a decision from a request path — route matching,
mounted-router prefix matching, `app.use(prefix, …)` matching, and security middleware path
exemptions — SHALL derive that decision from this function's output. No consumer SHALL re-implement
any part of the normalization.

Its result SHALL additionally carry a `valuePath`: the same query-stripped, slash-collapsed,
trailing-slash-stripped path with the request's original casing preserved. `path` remains the
case-folded string used for matching, and `valuePath` is the string parameter and wildcard values
are extracted from. When no case folding occurred, the two SHALL be the same string value. Route
dispatch SHALL pass both to the matcher rather than re-deriving either, and SHALL NOT fold the
extraction string.

#### Scenario: Matching and policy agree on one value

- **WHEN** a request path is normalized for route matching and the same path is tested by a
  path-prefix middleware
- **THEN** both operate on the identical canonical string, so a path that reaches a handler cannot
  bypass a guard registered for that prefix

#### Scenario: The function is deterministic and idempotent

- **WHEN** `canonicalizePath()` is applied twice to the same input
- **THEN** the second application returns its input unchanged

#### Scenario: A canonical path is produced once per request

- **WHEN** a request is dispatched
- **THEN** canonicalization runs once and its result is reused by every consumer, not recomputed per
  middleware

#### Scenario: Repeated slashes and trailing slashes normalize as before

- **WHEN** `//a//b`, `/a/b/`, or `///` is canonicalized under non-strict options
- **THEN** the result is identical to today's `collapseAndStrip` output for the same options

#### Scenario: The real dispatch path does not re-normalize an already-canonical string

- **WHEN** a request is dispatched through `createCompiledRoutesMiddleware` (the real standalone
  dispatch path, which already calls `canonicalizePath()` before matching)
- **THEN** the router's internal match step does not independently re-run its own fold/collapse
  normalization on the already-canonical path — the "produced once per request" guarantee holds
  for the actual dispatch path, not only in principle for a caller that chooses to honor it

#### Scenario: Standalone matching still normalizes its own input

- **WHEN** `Router.match(method, path)` is called directly (not through
  `createCompiledRoutesMiddleware`) with a raw, non-canonical path — as a direct API caller or a
  test would
- **THEN** the match step still normalizes the input itself, exactly as it does today, since this
  caller never ran `canonicalizePath()` first

#### Scenario: The canonical result carries a structure-identical, case-preserved value path

- **WHEN** a request path containing uppercase is canonicalized for a case-insensitive router
- **THEN** `path` is the case-folded string used for matching, `valuePath` has the identical segment
  and separator structure with the original casing preserved, and neither is recomputed during
  dispatch

#### Scenario: The public match signature is unchanged

- **WHEN** `Router.match(method, path)` is called directly with the documented two arguments
- **THEN** it behaves exactly as before; the case-preserved value path is supplied only by the
  dispatch path, and a caller that does not supply one gets today's behaviour

### Requirement: A miss returns null cleanly and preserves the 404/405 dispatch flow

On no match the match path SHALL return `null` (never a partial or throwing result), so
`createCompiledRoutesMiddleware` sets `ctx.status = 404` and calls `next()`, and `allowedMethods()`
can respond 405. A matched route's slot executor SHALL be compiled lazily through the shared stage
executor and invoked (never re-composed per request).

#### Scenario: An unmatched path yields a clean 404 flow
- **WHEN** no route matches a request
- **THEN** the match returns `null`, the router middleware sets 404 and calls `next()`, and nothing throws out of the match path

#### Scenario: A known path with an unregistered method reaches allowedMethods
- **WHEN** a path is registered for some methods and requested with a different one
- **THEN** the match returns `null` so the 404 is set and `allowedMethods()` can turn it into a 405 with an `Allow` header

#### Scenario: A matched route runs its compiled executor
- **WHEN** a route with a lazily compiled slot executor matches
- **THEN** that executor is invoked from the version-stamped snapshot (the middleware chain is not re-composed per request), identical to today

### Requirement: Route dispatch forwards route execution without adding an async frame

`createCompiledRoutesMiddleware` (the router's primary standalone dispatch middleware) SHALL forward
the route executor's promise directly rather than wrapping it in an additional `async` frame, while
preserving every observable dispatch semantic. The unified stage executor
(`@nextrush/types/executor`) SHALL return `RESOLVED_PROMISE` identity for a synchronous
single-handler route and wrap synchronous handler throws into rejected promises. All dispatch
functions SHALL remain valid `Middleware`/executor functions returning `Promise<void>`.

#### Scenario: A matched route runs the compiled executor without an extra async frame
- **WHEN** a request matches a route with a lazily compiled slot executor
- **THEN** `createCompiledRoutesMiddleware` returns the executor's promise directly (no wrapping `async` frame), the executor runs, and the response is produced identically to today

#### Scenario: A synchronous handler is settled without an extra await hop
- **WHEN** a matched no-middleware route's handler is synchronous (e.g. `ctx => ctx.json(...)` returning `undefined`)
- **THEN** the single-handler fast path returns `RESOLVED_PROMISE` identity without the async form's internal `await` microtask hop, and the response is byte-identical to today

#### Scenario: A synchronous throw from a handler becomes a rejected promise
- **WHEN** a matched route's handler throws synchronously (e.g. the `/error` route)
- **THEN** the executor returns a rejected promise (it never throws synchronously out of dispatch), the rejection propagates through `createCompiledRoutesMiddleware` and the composer, and the application error handler produces its response (e.g. 500) — identical to today

#### Scenario: An async handler rejection or returned rejected promise propagates
- **WHEN** a matched route's handler is `async` and rejects, or returns a rejected promise
- **THEN** that rejection propagates unchanged out of the executor and `createCompiledRoutesMiddleware` to the error handler

#### Scenario: A thenable handler return is adopted, not dropped
- **WHEN** a handler returns a non-`Promise` thenable
- **THEN** the executor adopts it (the returned promise settles with the thenable), matching the previous `await handler(...)` behavior — the async work is not dropped

#### Scenario: A non-Error throw is wrapped as an Error
- **WHEN** a handler throws a non-`Error` value (string, number, null, undefined, object)
- **THEN** the rejection is an `Error` whose message equals `String(thrownValue)`, matching today

#### Scenario: A miss sets 404 and forwards next() for the allowedMethods fall-through
- **WHEN** no route matches
- **THEN** `createCompiledRoutesMiddleware` sets `ctx.status = 404` and returns `next()` (or a resolved promise if there is no `next`), so `allowedMethods()`/a 404 handler still runs and can turn a known-path/unregistered-method miss into a 405

#### Scenario: The load-bearing setNext(NOOP_NEXT) still terminates the chain at the handler
- **WHEN** a route handler on a no-middleware route calls `ctx.next()`, in an app whose stack has middleware mounted AFTER the router
- **THEN** `ctx.next()` during handler execution is a safe no-op (the executor's `ctx.setNext(NOOP_NEXT)` is preserved) and does NOT advance into the app-level middleware after the router; once the handler settles the slot is sealed and a later `ctx.next()` rejects with the multiple-`next()` error — identical to today
