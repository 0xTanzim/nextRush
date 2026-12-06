---
'@nextrush/types': minor
'@nextrush/router': minor
'@nextrush/runtime': minor
'@nextrush/core': minor
'@nextrush/class': minor
'@nextrush/stream': minor
'@nextrush/telemetry': minor
'@nextrush/otel': minor
'@nextrush/profiler': minor
'nextrush': minor
'@nextrush/adapter-node': patch
'@nextrush/adapter-bun': patch
'@nextrush/adapter-deno': patch
'@nextrush/adapter-edge': patch
'@nextrush/adapter-serverless': patch
---

Add NextRush's multi-runtime observability stack (RFC-055, ADR-0041) across telemetry, OpenTelemetry export, and sampled profiling, and remove the deprecated `@nextrush/timer` package:

- **New `@nextrush/telemetry`**: Pure-Web L1 core (`0` runtime deps) with dense `HistogramBank`, optional `HdrHistogram`, `CardinalityGuard` (`maxSeries: 1000`), fail-closed W3C `traceparent`/`baggage`, header/query redaction, `100/s` error-storm token bucket, Prometheus/OpenMetrics/JSON `/_nextrush/metrics`, `/_nextrush/traces/stream`, `injectTraceHeaders()`, `createTracedFetch()`, `getLogCorrelation()`, absorbed `responseTime()`/`serverTiming()` middleware, plus `./cls`, `./diagnostics`, and `./worker` (`SharedArrayBuffer` SPSC ring, `cgroup v2`/`smaps_rollup` PSS reader, `N:1` hub) subpaths.
- **New `@nextrush/otel`**: Zero-dependency hybrid OTLP/HTTP (`application/x-protobuf` & `application/json`) wire codec with sticky `415` downgrade, `gzip` compression, `OTEL_DENO=true` enrich bridge, and lazy `@opentelemetry/api` bridge.
- **New `@nextrush/profiler`**: Capability-negotiated multi-runtime CPU/heap profiler (`node-v8`, `bun-jsc`, `deno-v8`, `none` edge stub), memory leak watchdog (`healthCheck()`), 3-snapshot heap diff, and single-flight/cooldown-guarded `POST /_nextrush/profile`.
- **Core, Class, Stream & Adapters**: Compile-time `TelemetryObserver` seam in `@nextrush/core`, `@Span`/`@Metric` decorators & 11-stage instrumentation in `@nextrush/class` (re-exported from `nextrush/class`), streaming TTFT & abort `inFlight` tracking in `@nextrush/stream`, `onShed` 503 reporting in `@nextrush/adapter-node`, and `waitUntil` telemetry flush in `@nextrush/adapter-edge` / `@nextrush/adapter-serverless`.
- **Removed `@nextrush/timer`**: Hard-removed `packages/middleware/timer/`; use `responseTime()` and `serverTiming()` from `@nextrush/telemetry` instead.
