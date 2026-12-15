## REMOVED Requirements

### Requirement: Default application dispatch cuts over to compiled dispatch while preserving routerless and telemetry bridges
**Reason**: Phase 2 replaces the temporary legacy telemetry compiler bridge with a single core-owned telemetry envelope and pre-compilation Telemetry IR pass on `CompiledDispatchPlan`, eliminating the dual-engine telemetry path.
**Migration**: Standard, routerless, telemetry-observed, bare custom observer, and unbaked custom router applications are now governed by the unified requirement `Default application dispatch runs standard, telemetry, and routerless applications through the compiled dispatch plan` below.

## ADDED Requirements

### Requirement: Default application dispatch runs standard, telemetry, and routerless applications through the compiled dispatch plan

Default `app.callback()` and `app.compileRunnerCallback()` SHALL dispatch standard and telemetry-observed applications through `CompiledDispatchPlan` and a single core-owned telemetry envelope, running pre-compilation telemetry passes before materializing executors, matchers, and model hashes, while preserving routerless, unbaked custom router, and bare custom observer parity.

#### Scenario: Routerless and manually mounted standalone-router applications preserve legacy dispatch parity
- **GIVEN** (a) an empty `createApp()`, (b) a middleware-only `createApp().use(mw)`, (c) `createApp().use(router.routes()).use(router.allowedMethods())` without `{ router }`, and (d) an unbooted routerless app snapshotting `app.callback()` before adding another middleware
- **WHEN** requests execute through `app.callback()` and `app.fetch`
- **THEN** every configuration matches legacy `composePipeline` status codes (`200`/`404`/`405`), `Allow` headers, and snapshot-at-call-time semantics identically

#### Scenario: Full telemetry observer, bare custom observer, observer swap, and unbaked custom router all execute through the single core envelope
- **GIVEN** (a) an application with full telemetry attached, (b) an application with a bare custom `{ onRequestStart, onRequestEnd }` observer carrying no IR pass, (c) an application that attaches a full telemetry observer pre-boot and swaps it to a bare custom observer before `ready()`, and (d) an application using an unbaked custom router without compiled route tables alongside telemetry
- **WHEN** requests execute across `app.fetch` and `app.callback()` on each application
- **THEN** the full telemetry application executes through compiled dispatch with route/stage/CLS spans and zero legacy telemetry compiler usage; the bare custom observer invokes `onRequestStart` and `onRequestEnd` once per request; the swapped application retains zero stale compiler state from the prior observer; and the unbaked custom router still records full request start/end telemetry without silent degradation

#### Scenario: Pre-compilation IR pass updates compiled model hash and route diagnostics accurately for opted-out routes
- **GIVEN** two otherwise identical telemetry-observed applications where one marks `GET /health` with `{ trace: false }` and the other leaves it traced, plus a route `GET /users/:id` with default tracing
- **WHEN** `app.compile()` and `inspectCompiledIR(app)` run on both applications
- **THEN** the two applications produce distinct `modelHash` digests; `/health` clears its route telemetry capability bit and is NOT reported with `'HAS_TELEMETRY'` in `deoptReasons` while `/users/:id` retains `'HAS_TELEMETRY'`; and app-level `hasTelemetry` remains `true` on both applications
