# observability Specification

## Purpose

Defines NextRush's three-tier, multi-runtime observability contract spanning `@nextrush/telemetry` (Tier 1 always-on low-cardinality metrics, W3C trace propagation, PII redaction, `/_nextrush/metrics` & `/_nextrush/traces/stream` feeds, adaptive worker transport, and absorbed `responseTime()`/`serverTiming()` helpers), `@nextrush/otel` (hybrid JSON/Protobuf OTLP/HTTP export, `@opentelemetry/api` bridge, and Deno `OTEL_DENO=true` interop), and `@nextrush/profiler` (capability-negotiated CPU/heap profiling and `@nextrush/health` leak-slope watchdog).

## ADDED Requirements

### Requirement: Portable L1 telemetry core runs without runtime-specific imports
The base entrypoint `@nextrush/telemetry` SHALL import zero `node:*`, `Bun`, `Deno`, or `process` globals and MUST execute on Node.js, Bun, Deno, Cloudflare Workers (`workerd` without `nodejs_compat`), Vercel/Netlify Edge, and Serverless runtimes.

#### Scenario: Running @nextrush/telemetry in a bare Web isolate
- **GIVEN** a Cloudflare Workers (`workerd`) isolate without `nodejs_compat`
- **WHEN** `@nextrush/telemetry` is imported and configured with `createTelemetry()`
- **THEN** Tier 1 metrics, W3C `traceparent` parsing/injection, PII redaction, and `responseTime()`/`serverTiming()` SHALL execute without missing-module or global errors

### Requirement: Bounded low-cardinality metrics and optional HDR histograms
Tier 1 metrics SHALL record dense route histograms using router-supplied `routePattern` (never raw `ctx.path`), enforce a default `maxSeries` cap of `1000`, route excess custom series into an explicit overflow bucket, increment `nextrush_telemetry_cardinality_overflow_total`, emit a non-production `TELEMETRY_CARDINALITY_SUSPECT_KEY` warning for high-cardinality label keys, and support an optional service-global HDR histogram (`9.5 KiB` at `sig_digits: 2`, `68.0 KiB` at `sig_digits: 3`).

#### Scenario: Flood of unmatched 404 URLs and dynamic custom labels
- **GIVEN** a telemetry instance with default `maxSeries: 1000`
- **WHEN** 100,000 random 404 paths arrive and custom metrics receive 1,500 distinct `tenantId` values
- **THEN** all 404 requests SHALL aggregate into the single `UNMATCHED` route slot and custom series above `1000` SHALL redirect into the overflow bucket while incrementing `nextrush_telemetry_cardinality_overflow_total`

### Requirement: Production head sampling with error-storm token bucket
In production (`NODE_ENV === 'production'`), head sampling SHALL default to `ratio: 0.01` (`1.0` in development) with `alwaysSampleErrors: true` bounded by an `errorSampleCapPerSec: 100` token bucket (`nextrush_telemetry_error_storm_throttled_total`), `slowRequestThresholdMs: 500`, and `alwaysSampleTiers`.

#### Scenario: Sustained 5xx error storm exceeds 100 errors per second
- **GIVEN** a production telemetry instance with `errorSampleCapPerSec: 100`
- **WHEN** 5,000 requests per second fail with HTTP `500`
- **THEN** Tier 1 error counters SHALL still record 100% of failures while Tier 2 error trace sampling SHALL cap at 100 sampled error traces per second and increment `nextrush_telemetry_error_storm_throttled_total`

### Requirement: Adaptive multi-worker transport and dual-budget bounded queues
`transport.mode: 'auto'` SHALL deterministically resolve `'inline'`, `'worker'` (`1:1`), or `'shared-worker-pool'` (`N:1` fan-in over disjoint power-of-2 `SharedArrayBuffer` SPSC rings) from `RuntimeCapabilities`, sink presence, `cgroup v2` quotas (`>= 512 MiB` and `>= 2 vCPU`), and `multiProcessReusePort`, using non-atomic single-writer `Uint32Array` writes on the HTTP thread and enforcing dual queue bounds (`maxQueueSize: 2048`, `maxQueueBytes: 4 MiB`) with drop-on-full accounting.

#### Scenario: Export queue reaches byte or item limit during collector stall
- **GIVEN** an unreachable OTLP collector and a bounded export queue (`maxQueueSize: 2048`, `maxQueueBytes: 4 MiB`)
- **WHEN** sampled spans exceed either the item count or byte budget
- **THEN** new spans SHALL be dropped immediately without blocking the HTTP event loop and `droppedSpansTotal` / `droppedBytesTotal` SHALL increment accurately

### Requirement: Hybrid extensible OTLP wire-codec pipeline and Deno interop
`@nextrush/otel` SHALL decouple `SpanBatchIR`/`MetricBatchIR` from `TelemetryWireCodec`, `TelemetryCompressor`, and `TelemetryExporterTransport`, shipping zero-dependency `otlpJsonCodec` and `otlpProtobufCodec`, defaulting `protocol: 'auto'` to `'http/protobuf'` in production (with one-time sticky `415` downgrade to `'http/json'`) and `'http/json'` in development, and defaulting `OTEL_DENO=true` to `'enrich'` mode.

#### Scenario: Collector returns HTTP 415 for application/x-protobuf
- **GIVEN** `@nextrush/otel` running with `protocol: 'auto'` in production
- **WHEN** the OTLP/HTTP collector responds with `415 Unsupported Media Type`
- **THEN** the exporter SHALL perform a one-time sticky downgrade to `otlpJsonCodec`, increment `nextrush_telemetry_codec_fallback_total`, and retry the batch as `application/json`

#### Scenario: Deno runtime with OTEL_DENO=true
- **GIVEN** a NextRush application running on Deno 2 with `OTEL_DENO=true`
- **WHEN** `@nextrush/otel` handles a request with default `denoNativeInterop: 'enrich'`
- **THEN** `@nextrush/otel` SHALL attach `http.route` and stage attributes onto Deno's active ambient span rather than emitting a duplicate root HTTP server span

### Requirement: Capability-negotiated profiler and health check contract
`@nextrush/profiler` SHALL select its runtime driver strictly via `RuntimeCapabilities` flags, return structured `EPHEMERAL_EDGE_ISOLATE` responses on unsupported edge isolates, expose `healthCheck(): (signal?: AbortSignal) => boolean` compatible with `@nextrush/health`, and enforce `responseTime()` and `serverTiming()` parity in `@nextrush/telemetry`.

#### Scenario: Profiler queried on Cloudflare Workers or health check triggered
- **GIVEN** an edge isolate without `v8Profiler` or `jscProfiler` capabilities
- **WHEN** `createProfiler().captureCpuProfile()` is called
- **THEN** it SHALL resolve to `{ supported: false, reason: 'EPHEMERAL_EDGE_ISOLATE' }` without throwing, and on Node/Bun `profiler.healthCheck()` SHALL return a boolean `CheckFn` for `@nextrush/health`

### Requirement: Outbound trace propagation and log correlation
`@nextrush/telemetry` SHALL provide `injectTraceHeaders(headers, ctx?)`, `createTracedFetch(baseFetch?)`, and `getLogCorrelation(ctx)` returning `{ trace_id, span_id, trace_flags }` without monkey-patching global `fetch`.

#### Scenario: Outbound service call propagates W3C traceparent
- **GIVEN** an active request trace context on `ctx`
- **WHEN** the handler calls `tel.createTracedFetch()(url)`
- **THEN** a `CLIENT` child span SHALL be recorded and the outbound request SHALL include the matching W3C `traceparent` header
