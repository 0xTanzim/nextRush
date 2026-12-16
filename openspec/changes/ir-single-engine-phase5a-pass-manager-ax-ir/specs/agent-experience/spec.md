# Agent Experience Specification Delta

## ADDED Requirements

### Requirement: Typed `AppIntrospection` view and on-demand `computeModelHash(ir)` eliminate internal casts and eager boot hashing

`@nextrush/core/ax` SHALL inspect application pipelines through a typed, read-only `AppIntrospection` snapshot derived from pipeline segments and `CompiledAppIR` (with zero double-casts into private application fields), and SHALL expose a pure on-demand `computeModelHash(ir)` function for deterministic IR digest calculation without storing eager hashes on `CompiledAppIR` or `CompiledIRDiagnostic`.

#### Scenario: `buildApplicationModel` and `computeModelHash` produce deterministic digests from typed introspection without internal casts
- **GIVEN** an application with global middleware, `MIDDLEWARE_META`-tagged security middleware, an untagged opaque middleware, a baked mount, an option-differing unbaked mount, and an error handler registered after routes
- **WHEN** `buildApplicationModel(app)` and `computeModelHash(app.compile().ir)` run repeatedly
- **THEN** `buildApplicationModel(app)` reports `NR_AX_OPAQUE_MIDDLEWARE` and `ERROR_HANDLER_AFTER_ROUTES` identically from typed `AppIntrospection`, `computeModelHash(ir)` returns identical deterministic digests on repeated runs and changes whenever route methods, patterns, or caps change, and zero private double-casts remain in `@nextrush/core/ax`

## MODIFIED Requirements

### Requirement: Single-engine execution trace with 4xx attribution, bug detection, and stream bounds

`trace()` SHALL execute via a dev-only Trace IR Pass over `CompiledAppIR` matching production `CompiledDispatchPlan` without mutating production cache, while redacting sensitive headers by default, bounding streaming and body payloads, attributing `4xx` failures, and flagging unawaited `next()`, double responses, and hanging middleware.

#### Scenario: Valid tail-call passthrough middleware is not flagged as unawaited next()
- **GIVEN** a synchronous passthrough middleware `(ctx, next) => next()` alongside an buggy `async (ctx, next) => { next(); }` middleware
- **WHEN** `trace()` executes a request through both middlewares
- **THEN** the tail-call passthrough SHALL pass cleanly while the unawaited async middleware SHALL be flagged with `unawaitedNext: true` and behavioural output SHALL match `app.request()`

#### Scenario: SSE streaming endpoint terminates cleanly under trace bounds
- **GIVEN** an infinite `ctx.sse()` endpoint emitting periodic events
- **WHEN** `trace()` runs with `maxEvents: 3` and `timeoutMs: 2000`
- **THEN** it SHALL capture 3 events and `ttfbMs`, abort the stream cleanly without hanging, and report `streaming: true`

#### Scenario: Traced hop sequence matches production compiled dispatch across mounts, telemetry, 4xx, and errors without mutating production cache
- **GIVEN** seeded random applications combining global middleware, baked and option-differing unbaked mounted sub-routers, optional telemetry, `401`/`404`/`405` outcomes, and thrown errors
- **WHEN** requests execute through both `trace(app, req)` and production `app.fetch(req)`
- **THEN** the traced hop sequence matches the exact ordered stages executed by production `CompiledDispatchPlan`, mounted prefix labels match actual matched mounts, HTTP status and body match production identically, and tracing never mutates the cached production `CompiledApp`
