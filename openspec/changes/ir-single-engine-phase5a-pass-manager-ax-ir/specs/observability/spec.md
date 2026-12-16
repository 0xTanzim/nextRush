# Observability Specification Delta

## ADDED Requirements

### Requirement: Single-owner `TelemetryObserver` contract and canonical `TELEMETRY_CARRIER_KEY` across all packages

`@nextrush/types` SHALL be the sole owner of `TelemetryObserver`, `PipelineStage`, `RouteTelemetryMeta`, `StageStartOptions`, and `TELEMETRY_CARRIER_KEY`. Typed optional hooks (`irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `onMetricSnapshot?`, `onProfile?`) MUST replace ad-hoc telemetry `Symbol.for` backdoors, and all telemetry, error, logger, router, and class readers MUST use `TELEMETRY_CARRIER_KEY` exclusively with zero fallback to removed legacy context keys.

#### Scenario: Full telemetry lifecycle, error trace correlation, and edge flush operate via typed observer hooks and single `TELEMETRY_CARRIER_KEY`
- **GIVEN** an application wired with `@nextrush/telemetry`, `@nextrush/errors`, `@nextrush/logger`, and an edge adapter invoking flush/shutdown hooks
- **WHEN** requests succeed, fail with a thrown error producing a `nextrush.error.v1` envelope, trigger structured logging, flush on edge response completion, and shut down via `app.close()`
- **THEN** compilation invokes `observer.irPass`, error envelopes and structured logs correlate the active `trace_id` exclusively from `TELEMETRY_CARRIER_KEY`, edge flush and `app.close()` invoke `observer.flush()` and `observer.shutdown()` directly, and zero `nr.telemetryIrPass`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, `nr.telemetry`, or `nr.telemetryContext` lookups remain

#### Scenario: Class controller routes and telemetry IR pass coordinate with zero double-wrapping and exact stage span order
- **GIVEN** an application combining `@nextrush/class` controllers (guards, validation, interceptors, DI services, exception filters) with `@nextrush/telemetry` and functional global middleware
- **WHEN** requests hit both successful and throwing class controller endpoints (including suppressed teardown errors)
- **THEN** the telemetry IR pass does not double-wrap class-observed handlers, emitted spans follow exact execution order (`adapter.ingress` -> `middleware` -> `class.guard` -> `class.validate` -> `class.interceptor.before` -> `handler` -> `class.interceptor.after` / `class.filter` -> `adapter.flush`), and suppressed errors combine through a single canonical error combiner without losing the primary fault
