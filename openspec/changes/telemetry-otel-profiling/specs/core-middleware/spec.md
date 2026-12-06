# Delta for core-middleware

## ADDED Requirements

### Requirement: Compile-time TelemetryObserver seam with zero unobserved overhead
`@nextrush/core` SHALL accept an optional `TelemetryObserver` via `createApp({ telemetry })`, `setTelemetryObserver()`, or `app.use(tel.middleware())` (throwing `TELEMETRY_ALREADY_SEALED` if attached after `app.ready()`), branching once at pipeline compile time so unobserved pipelines execute zero telemetry wrapper code and observed pipelines finalize sync, async, `fetch.onError` rejections, non-`Error` throws, and `ctx.signal` aborts through a single `finalizeOnce()` guard.

#### Scenario: Unobserved vs observed pipeline compilation
- **GIVEN** an application compiled without a `TelemetryObserver`
- **WHEN** a request is dispatched
- **THEN** no telemetry wrapper closure SHALL execute on the request path, whereas an observed application SHALL record middleware stages (using `MIDDLEWARE_NAME_KEY`), handler settlement, and `fetch.onError` rejections

### Requirement: Class runtime compile-before-ready rebinding and stage waterfall
`@nextrush/class` SHALL record controller compile descriptors before `app.ready()` so attaching a `TelemetryObserver` after `registerControllers()` but before `app.ready()` automatically recompiles class routes with all 11 canonical stages (`middlewares -> guards -> validators -> interceptors.before -> handler -> interceptors.after -> settle -> filters -> onRequestEnd`) and `@Span` / `@Metric` decorators.

#### Scenario: Telemetry attached after registerControllers() and before ready()
- **GIVEN** a class-based app where `registerControllers()` runs before `app.use(tel.middleware())` and before `app.ready()`
- **WHEN** `app.ready()` completes and a controller route executes
- **THEN** the controller route SHALL emit stage spans matching the 11-stage waterfall and `@Span`/`@Metric` annotations

### Requirement: Streaming TTFT exclusion of heartbeats and abort-safe finalization
`@nextrush/stream` SHALL guard telemetry hooks behind `streamObs !== undefined`, exclude `SSEWriter.comment()` heartbeats from TTFT (`onStreamFirstToken`), track `_telemetryFirstTokenSent` independently of `_onFirstWrite`, pass `writeBatch` logical item counts, compute UTF-8 byte lengths when observed, and keep the root span and `inFlight` counter open until `_finishStream()` or `onCancel()` (with eager `_attachBaseListener()` for silent idle disconnects).

#### Scenario: Aborted SSE stream after heartbeat comments
- **GIVEN** an observed SSE stream that sends 2 comment heartbeats before the client aborts without receiving a data event
- **WHEN** the client disconnects
- **THEN** TTFT SHALL NOT have been recorded, `inFlight` SHALL decrement to `0`, and the root stream span SHALL finalize cleanly without listener leaks
