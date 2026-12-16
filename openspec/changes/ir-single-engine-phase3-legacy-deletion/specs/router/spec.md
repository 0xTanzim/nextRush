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
