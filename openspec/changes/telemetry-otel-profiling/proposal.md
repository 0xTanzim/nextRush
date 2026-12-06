# Proposal: Multi-Runtime Telemetry, OpenTelemetry & Sampled Profiling

## Why

NextRush currently lacks a unified, production-grade observability stack for metrics, distributed tracing, and sampled profiling (`T025–T028` in [03-gap-checklist.md](../../../docs/audits/03-gap-checklist.md#L479-L513)). Applications today must stitch together `@nextrush/timer`, `@nextrush/logger`, `@nextrush/request-id`, and third-party OpenTelemetry SDKs, exposing multi-tenant SaaS and ERP deployments to cardinality explosion, span/listener leaks on aborted streams, `AsyncLocalStorage`/monkey-patching overhead, Functional vs. Class mode drift, exporter backpressure OOMs, untrusted `baggage` injection, PII leakage, and naive 100% profiling.

At the same time, `hello-nextrush-*` bundle budgets (`apps/benchmark/suites/dev-check/budgets.json`) have only `2.9–4.2 KB` of remaining headroom, and `packages/middleware/timer/` (`v1.0.2`, `236 LOC`) has zero internal runtime dependents while duplicating monotonic timing and header formatting.

## What Changes

- **New Standalone Packages (`OQ-01`, `OQ-03`, `OQ-05`):**
  - `@nextrush/telemetry` (`packages/telemetry`): Portable L1 Web-only core (dense `uint16` route histograms, optional HDR histogram, `maxSeries: 1000` cardinality guard, W3C `traceparent`/`tracestate` + fail-closed `baggage`, PII redactor, error-storm `100/s` token bucket, Prometheus/OpenMetrics + AX JSON `/_nextrush/metrics`, SSE `/_nextrush/traces/stream`, outbound `injectTraceHeaders`/`createTracedFetch`, `getLogCorrelation`, and absorbed `responseTime()`/`serverTiming()`), plus L2 subpaths (`./worker` for adaptive `inline` / `1:1 worker` / `N:1 shared-worker-pool` `SharedArrayBuffer` SPSC transport and Linux `cgroup v2`/PSS/USS readers, `./cls` for `@nextrush/cls`, and `./diagnostics` for `node:diagnostics_channel`).
  - `@nextrush/otel` (`packages/otel`): Optional L2 OTLP/HTTP exporter with hybrid extensible `IR -> TelemetryWireCodec -> TelemetryCompressor -> TelemetryExporterTransport` pipeline, shipping both zero-dep `otlpJsonCodec` and zero-dep `otlpProtobufCodec` (`protocol: 'auto'` defaults to `'http/protobuf'` in prod with one-time sticky `415` downgrade to `'http/json'`), optional `@opentelemetry/api` peer bridge, and Deno `OTEL_DENO=true` `'enrich'` mode.
  - `@nextrush/profiler` (`packages/profiler`): Opt-in L2/L3 capability-negotiated profiler across Node V8 (`node:inspector/promises`, `node:v8`, `node:perf_hooks`), Bun (`bun:jsc`), Deno 2, and Edge stub (`EPHEMERAL_EDGE_ISOLATE`), with heap-leak slope watchdog (`healthCheck(): CheckFn`), 3-snapshot heap diff, `.cpuprofile`/Markdown/JSON formatters, and single-flight + cooldown-guarded `POST /_nextrush/profile`.
- **Core, Router, Class, Stream & Runtime Seams (`<= 1.0 KB` combined additive impact):**
  - `@nextrush/types`: Additive `RuntimeCapabilities` booleans (`sharedArrayBuffer`, `diagnosticsChannel`, `eventLoopDelay`, `v8Profiler`, `jscProfiler`, `denoMemory`, `nativeOtelEnv`, `highResMonotonicClock`), `TelemetryObserver`, `RouteMatch.routeId`/`routePattern`, and internal symbol keys.
  - `@nextrush/router`: Extract `route-id.ts` (`<100 LOC`) for dense `uint16` `routeId` allocation (`0 = UNMATCHED`, `1 = DYNAMIC_OVERFLOW`), `autoHead` ID reuse, and sub-router `routeIdOffset` remapping.
  - `@nextrush/runtime`: Populate new `RuntimeCapabilities` flags in `detection.ts` / `profiles.ts` and add optional `onShed` callback to `LoadSheddingOptions`.
  - `@nextrush/core` & `@nextrush/class`: Optional compile-time `TelemetryObserver` seam (zero runtime wrapper when absent), `fetch.onError` rejection finalization, `app.onClose()` bounded flush, `@Span`/`@Metric` decorators, and compile-before-`ready()` controller rebinding.
  - `@nextrush/stream`: Exclude SSE heartbeats from TTFT, separate `_telemetryFirstTokenSent`, pass `writeBatch` logical item counts, compute UTF-8 bytes when observed, and hold root span/`inFlight` open until stream completion/abort.
  - **Adapters (`node`, `bun`, `deno`, `edge`, `serverless`, `conformance`):** Propagate ingress monotonic timestamp `t0`, wire `onShed` and `waitUntil()` flush, and add conformance scenarios `#54–#59`.
- **Hard Removal of `@nextrush/timer` (`OQ-04` · BREAKING):**
  - Delete `packages/middleware/timer/` (zero deprecation shims) and migrate all references to `responseTime()` / `serverTiming()` in `@nextrush/telemetry`.

## Capabilities

### New Capabilities
- `observability`: Owns the framework's 3-tier observability contract (`@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`), including bounded low-cardinality metrics (`maxSeries: 1000`), optional HDR histograms, W3C trace propagation, fail-closed `baggage`, PII redaction, `100/s` error-storm token bucket, dual item+byte export bounds, adaptive `inline`/`worker`/`shared-worker-pool` transport, hybrid JSON/Protobuf OTLP codecs, Deno `OTEL_DENO=true` interop, `/_nextrush/{metrics,traces/stream,profile}` endpoints, and `responseTime()`/`serverTiming()`. Justified as a genuinely new durable framework responsibility with no existing owner in `openspec/README.md`.

### Modified Capabilities
- `router`: Add dense `uint16` `routeId` and `routePattern` metadata on matched routes (`UNMATCHED`, `autoHead` ID reuse, sub-router `routeIdOffset` remapping) and `<100 LOC` `route-id.ts`.
- `core-middleware`: Add optional compile-time `TelemetryObserver` seam (zero overhead when absent), `fetch.onError` rejection finalization, middleware name symbol, and `@nextrush/class` compile-before-`ready()` rebind + 11-stage waterfall + `@Span`/`@Metric`.
- `runtime-capability-negotiation`: Add `RuntimeCapabilities` flags for telemetry/profiling (`sharedArrayBuffer`, `diagnosticsChannel`, `eventLoopDelay`, `v8Profiler`, `jscProfiler`, `denoMemory`, `nativeOtelEnv`, `highResMonotonicClock`), negotiated via `capabilitiesFor()` / `probeCapabilities()`.
- `graceful-shutdown`: Flush telemetry via `app.onClose()` within bounded `2–3 s` deadline (`clearTimeout` in `finally`), `.unref()`'d intervals, and clean Worker Thread termination.
- `security-boundaries`: Enforce fail-closed inbound `baggage`, default auth/cookie/query/`QUERY`-body redaction, mandatory `authorize` guard on production `/_nextrush/*` endpoints (`TELEMETRY_ENDPOINT_UNPROTECTED`), and single-flight + cooldown protection on `/_nextrush/profile`.
- `framework-composition`: Register `@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler` in canonical ESM-only shape (kept out of core root bundle) and remove `@nextrush/timer`.
- `public-surface-lock`: Lock runtime `Object.keys()` and compile-time type tuples for all 3 new packages and updated additive exports; remove `@nextrush/timer` surface lock.
- `gap-checklist-accuracy`: Update `T025–T028` statuses in `docs/audits/03-gap-checklist.md` with citable verification evidence upon completion.

## Impact

- **Governing RFC & ADR:** [RFC-055 v0.2 (Approved)](../../../docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md) · [ADR-0041 (Accepted)](../../../docs/adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md).
- **Breaking changes:** Hard removal of `packages/middleware/timer/` (`@nextrush/timer@1.0.2`); external consumers must migrate to `responseTime()` / `serverTiming()` from `@nextrush/telemetry`.
- **Non-goals:** Standalone browser dashboard UI (`OUT-01`), arbitrary inner JS function wrapping (`OUT-02`), portable hardware `RDTSC` cycle counters (`OUT-03`), automatic 3P ORM monkey-patching (`OUT-04`), and persistent local TSDB storage (`OUT-05`).
