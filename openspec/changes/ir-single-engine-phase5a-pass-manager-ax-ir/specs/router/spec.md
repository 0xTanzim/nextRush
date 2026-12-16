# Router Specification Delta

## ADDED Requirements

### Requirement: `Router.compileRoutes()` is the sole route-introspection truth with full metadata and zero parallel ledgers

`Router.compileRoutes(): readonly CompiledRouteIR[]` SHALL be the single authoritative route-introspection surface across the framework, populating `origin`, `groupPrefix`, `isAnyMethod`, and `metadata` directly from router registrations (representing `router.all()` cleanly across all 8 `HTTP_METHODS` with `isAnyMethod: true`), and MUST eliminate parallel `RouteDefinition`, `routeDefinitions`, `registrations`, `ax-ledger.ts`, and `Router.getRoutes()` storage.

#### Scenario: `compileRoutes()` carries `origin`, `groupPrefix`, `isAnyMethod`, and `metadata` faithfully across routes, groups, mounts, and `all()`
- **GIVEN** a router configured with `captureOrigins: true` registering `GET /users/:id<int>` with `endpoint()` metadata, a grouped route `router.group('/v1', g => g.post('/orders', h))`, a mounted child router at `/admin`, and `router.all('/any', anyHandler)`
- **WHEN** `router.compileRoutes()` and `inspectRouter(router)` execute
- **THEN** every returned `CompiledRouteIR` exposes its exact `metadata`, `origin`, `groupPrefix` (`'/v1'` for grouped routes), and `mountPrefix` (`'/admin'` for mounted routes); `router.all('/any', anyHandler)` emits compiled entries across all 8 `HTTP_METHODS` marked with `isAnyMethod: true`; `inspectRouter`/`doctorRouter` project mount, group, and single-entry any-method diagnostics accurately without parallel `routeDefinitions` or `ax-ledger.ts`; and `router.getRoutes` does not exist

#### Scenario: Mutating the array returned by `compileRoutes()` cannot corrupt internal router state
- **GIVEN** a router with registered routes where a caller obtains `const routes = router.compileRoutes()` and attempts to mutate it via type-cast `(routes as unknown[]).push(...)` or `.length = 0`
- **WHEN** subsequent requests dispatch and `router.compileRoutes()` is called again
- **THEN** internal router state and subsequent `compileRoutes()` output remain completely unaffected
