# Core Middleware Specification Delta

## ADDED Requirements

### Requirement: Ordered IR pass execution, schema versioning, and fail-closed structural verification

Application compilation SHALL stamp `irSchemaVersion: 1` on `CompiledAppIR`, execute registered compile passes in deterministic order, fail closed with `NextRushError` (`NR_IR_PASS_FAILED` or `NR_IR_INVARIANT_VIOLATION`) on any pass error or structural violation, run `verifyIR()` (`IR-INV-01`..`IR-INV-06`) in development and test modes without bundling verification code into production roots, and seal mounted routers directly from pipeline segments without parallel mount ledgers.

#### Scenario: Failing compile pass or violated IR invariant aborts boot fail-closed without serving partial routes
- **GIVEN** an application compiling in development/test mode where (a) a transform pass throws during compilation or (b) a transform pass returns an IR violating `IR-INV-01` (missing/misordered `HANDLER` stage), `IR-INV-02` (param/segment mismatch), `IR-INV-03` (caps/tier drift), `IR-INV-04` (metadata/all-method inconsistency), `IR-INV-05` (slot/syncDispatchSafe mismatch), or `IR-INV-06` (input mutation or schema mismatch)
- **WHEN** `app.ready()` or `app.compile()` executes
- **THEN** compilation fails closed with a structured `NextRushError` (`NR_IR_PASS_FAILED` or `NR_IR_INVARIANT_VIOLATION`) naming the offending pass or invariant and actionable fix guidance, and no half-compiled dispatch plan is cached or served

#### Scenario: Child routers seal cleanly at boot directly from pipeline segments without parallel mount ledgers
- **GIVEN** an application mounting both a baked child router `app.route('/api', apiRouter)` and an option-differing unbaked child router `app.route('/Strict', strictRouter)` alongside a failing-then-retrying extension
- **WHEN** `app.ready()` fails on attempt 1 (rolling back cleanly) and succeeds on attempt 2, after which caller code attempts to register a new route on `apiRouter` or `strictRouter`
- **THEN** both child routers remain mutable after the rolled-back attempt 1, both become sealed immediately after successful attempt 2 so post-boot mutation throws, and no parallel `_mwLedger` or `_mountLedger` array exists

#### Scenario: Production compilation omits `verifyIR` overhead and computes zero eager model hashes
- **GIVEN** an application compiled with `{ env: 'production' }` containing routes and middleware
- **WHEN** `app.compile()` runs and production root bundles (`edge-core-router`, `node-root`) are measured
- **THEN** `compiled.ir.irSchemaVersion === 1`, `compiled.ir` carries no eager `modelHash` property, `verifyIR` adds zero bytes to production root bundles, and compiling the same segment sequence twice yields structurally identical IR

## MODIFIED Requirements

### Requirement: Default application dispatch runs standard, telemetry, and routerless applications through the compiled dispatch plan

Default `app.callback()` and `app.compileRunnerCallback()` SHALL dispatch standard, telemetry-observed, and routerless applications through `CompiledDispatchPlan` and a single core-owned telemetry envelope, running pre-compilation passes through the deterministic pass registry before materializing executors, matchers, and diagnostics, while computing IR digests strictly on demand via `computeModelHash(ir)`.

#### Scenario: Routerless and manually mounted standalone-router applications preserve legacy dispatch parity
- **GIVEN** (a) an empty `createApp()`, (b) a middleware-only `createApp().use(mw)`, (c) `createApp().use(router.routes()).use(router.allowedMethods())` without `{ router }`, and (d) an unbooted routerless app snapshotting `app.callback()` before adding another middleware
- **WHEN** requests execute through `app.callback()` and `app.fetch`
- **THEN** every configuration matches expected `composePipeline` status codes (`200`/`404`/`405`), `Allow` headers, and snapshot-at-call-time semantics identically

#### Scenario: Full telemetry observer, bare custom observer, observer swap, and unbaked custom router all execute through the single core envelope
- **GIVEN** (a) an application with full telemetry attached, (b) an application with a bare custom `{ onRequestStart, onRequestEnd }` observer carrying no IR pass, (c) an application that attaches a full telemetry observer pre-boot and swaps it to a bare custom observer before `ready()`, and (d) an application with an option-differing unbaked mounted sub-router alongside telemetry (while non-conforming custom routers lacking `compileRoutes`/`compileMatcher` fail closed with `NR_CORE_UNCOMPILABLE_ROUTER`)
- **WHEN** requests execute across `app.fetch` and `app.callback()` on each application
- **THEN** the full telemetry application executes through compiled dispatch with route/stage/CLS spans and zero legacy telemetry compiler usage; the bare custom observer invokes `onRequestStart` and `onRequestEnd` once per request; the swapped application retains zero stale compiler state from the prior observer; and the option-differing unbaked mounted sub-router still records full request start/end telemetry without silent degradation

#### Scenario: Pre-compilation IR pass updates compiled model hash and route diagnostics accurately for opted-out routes
- **GIVEN** two otherwise identical telemetry-observed applications where one marks `GET /health` with `{ trace: false }` and the other leaves it traced, plus a route `GET /users/:id` with default tracing
- **WHEN** `app.compile()`, `inspectCompiledIR(app)`, and `computeModelHash(compiled.ir)` run on both applications
- **THEN** `computeModelHash(compiled.ir)` produces distinct digests while neither `CompiledAppIR` nor `CompiledIRDiagnostic` carries an eager `modelHash` field; `/health` clears its route telemetry capability bit and is NOT reported with `'HAS_TELEMETRY'` in `deoptReasons` while `/users/:id` retains `'HAS_TELEMETRY'`; and app-level `hasTelemetry` remains `true` on both applications
