# RFC-056: Unified `observe()` DX, DI `InstanceVisitor`, Dual-Paradigm Parity & Canonical Wide Events

- **RFC:** 056
- **Status:** Approved
- **Category:** `runtime-adapters`
- **Date:** 2026-12-07
- **Amends:** [RFC-055: Multi-Runtime Telemetry, OpenTelemetry & Sampled Profiling](055-telemetry-otel-and-multi-runtime-profiling.md)

---

## 1. Summary

This RFC amends RFC-055 to close the remaining developer-experience, dual-paradigm, OpenTelemetry specification, and production-operations gaps before publication while preserving all verified RFC-055 performance and bundle budgets (`hello-nextrush-root <= 93.1 KB`, `+0.0%` root overhead, zero `node:*` imports in L1 core):

1. **Unified Progressive-Disclosure Entry (`nextrush/observe` & `observe()`):** Keeps the 3 internal packages (`@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`) behind a 1-line `observe('service-name')` entry point (`L0 -> L1 -> L2 -> L3/Pro`) that lazily loads `@nextrush/otel` only when an OTLP endpoint is configured.
2. **DI `InstanceVisitor` Seam (`@nextrush/di`):** Adds an optional compile-time `CompileOptions.instanceVisitor` (`{ match?, visit }`) covering `singleton`, `request` (all 4 route-plan modes), and `transient` scopes with `0 ns` overhead when unset/unmatched, zero `Proxy` usage (preserving ES `#privateFields` and `instanceof`), and zero global prototype mutation.
3. **Class/DI First-Class Ergonomics (`@nextrush/class`):** Defaults `traceServices` to `true` (guarded by an O(1) `activeSampledTraceCount === 0` integer check), adds `ObserveModule.forRoot()` / `forRootAsync()`, auto-registers an injectable/mockable abstract `Tracer` DI class token, fixes `@Span` (`kind`/`attributes` + `@Service`/`@Repository` support in Legacy & Stage 3), fixes `@Metric` to record real Tier 1 bounded counters/histograms on 100% of requests, adds `@NoTrace()`, and names guard/interceptor/filter spans after their real class/function names.
4. **Functional First-Class Parity (`@nextrush/router` + `nextrush/observe`):** Instruments per-route middleware and handlers when sampled (skipping `@Controller` routes tagged with `Symbol.for('nr.classObserved')`), adds `endpoint({ trace: false | string })`, sync-preserving `trace<T>`, `wrap('ns', obj)` + auto-named `wrap(fn)`, and circular-import-free ambient helpers.
5. **100% OTLP Completeness, Canonical Wide Events & Bounded Live Playback:** Fixes `createTracedFetch` `traceparent`/SemConv/redaction/status bugs and OTLP `SpanStatus` (`UNSET` vs `ERROR`), adds OTLP `SpanLink` (`field 14`), `ExportLogsServiceRequest` (`/v1/logs`), `nextrush.event.v1` canonical wide events, sampled-only N+1/self-time rollups, deterministic 52-bit `TraceId` sampling, default `ignore` routes, per-trace span/event/attribute caps, value-level secret scrubbing, `obs.configure()`, and a bounded 50-trace live playback ring (`/_nextrush/traces/stream?replay=N`, `/_nextrush/traces/:traceId`, fail-closed in production).

---

## 2. Refinements to RFC-055

| Area | RFC-055 Position | RFC-056 Amendment |
| --- | --- | --- |
| **Service-method tracing** | Rejected global AST/Proxy wrapping of arbitrary JS functions. | Still rejects global AST/Proxy wrapping. Adds selective, compile-time DI `InstanceVisitor` for `@Service()` / `@Repository()` / `@Span()` / `@Metric()` classes using cached own-method wrappers gated by `activeSampledTraceCount === 0`, bounded by `maxSpansPerTrace: 128`, opt-out via `@NoTrace()` or `traceServices: false`. |
| **`@Metric()` decorator** | Route-stage annotation. | Emits a real Tier 1 bounded counter or histogram via `TelemetryObserver.onMetricRecord` on 100% of requests (including unsampled traffic) across both `@Controller` and `@Service`/`@Repository`. |
| **Dev endpoints** | Always manual registration. | `observe()` defaults to `endpoints: 'dev'`, auto-mounting `/_nextrush/metrics` and `/_nextrush/traces/*` in non-production environments while remaining strictly fail-closed in production unless `authorize(ctx)` is provided. |
| **OTLP Signals** | Traces + Metrics. | Completes Traces (`events`, `links`, `traceState`), Metrics (`exemplars`, periodic push), and Logs (`ExportLogsServiceRequest` carrying correlated logs and `nextrush.event.v1` wide events). |

---

## 3. Contract Additions Across Workspace Packages

- **`@nextrush/types`:** `StageStartOptions`, `'class.service'` in `PipelineStage`, optional `onMetricRecord` on `TelemetryObserver`, `trace?: false | string` on `RouteMetadata` (0 runtime bytes).
- **`@nextrush/di`:** `InstanceDecoratorMeta`, `InstanceVisitor`, optional `CompileOptions.instanceVisitor`.
- **`@nextrush/core`:** Optional internal `Symbol.for('nr.telemetryMountEndpoints')` hook during telemetry attachment.
- **`@nextrush/router`:** `endpoint({ trace })` merge + sampled per-route middleware/handler stage spans in `route-id.ts` (`< 100 LOC`).
- **`@nextrush/class`:** `provider-tracing.ts`, `@NoTrace()`, upgraded `@Span()`/`@Metric()`, `ObserveModule` + `Tracer` auto-wiring in `module-bootstrap.ts`, named guard/interceptor/filter spans.
- **`@nextrush/telemetry` & `@nextrush/otel` & `nextrush`:** `observe.ts`, `nextrush/observe` optional subpath export, OTLP `SpanLink` + `/v1/logs`, wide events, and playback ring.
