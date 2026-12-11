# observability Specification

## Purpose

Defines NextRush's three-tier, multi-runtime observability contract spanning `@nextrush/telemetry` (Tier 1 always-on low-cardinality metrics, W3C trace propagation, PII redaction, `/_nextrush/metrics` & `/_nextrush/traces/stream` feeds, adaptive worker transport, and absorbed `responseTime()`/`serverTiming()` helpers), `@nextrush/otel` (hybrid JSON/Protobuf OTLP/HTTP export, `@opentelemetry/api` bridge, and Deno `OTEL_DENO=true` interop), and `@nextrush/profiler` (capability-negotiated CPU/heap profiling and `@nextrush/health` leak-slope watchdog).

## Requirements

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
`transport.mode: 'auto'` SHALL deterministically resolve `'inline'`, `'worker'` (`1:1`), or `'shared-worker-pool'` (`N:1` fan-in over disjoint power-of-2 `SharedArrayBuffer` SPSC rings) from `RuntimeCapabilities`, sink presence, `cgroup v2` quotas (`>= 512 MiB` and `>= 2 vCPU`), and `multiProcessReusePort`, using non-atomic single-writer `Uint32Array` writes on the HTTP thread and enforcing dual queue bounds (`maxQueueSize: 2048`, `maxQueueBytes: 4 MiB`) with drop-on-full accounting. Saturation of an individual SPSC ring MUST drop the new item immediately, MUST increment the corresponding item/byte drop counters exactly once, and MUST NOT block the request hot path.

#### Scenario: Export queue reaches byte or item limit during collector stall
- **GIVEN** an unreachable OTLP collector and a bounded export queue (`maxQueueSize: 2048`, `maxQueueBytes: 4 MiB`)
- **WHEN** sampled spans exceed either the item count or byte budget
- **THEN** new spans SHALL be dropped immediately without blocking the HTTP event loop and `droppedSpansTotal` / `droppedBytesTotal` SHALL increment accurately

#### Scenario: Individual SPSC ring saturates under burst load
- **GIVEN** a shared-worker-pool transport whose ring for one worker is full
- **WHEN** a burst of sampled spans arrives on the HTTP thread
- **THEN** the overflow item SHALL be dropped without waiting, the ring's drop counter SHALL increment once, and the request path SHALL remain synchronous and unblocked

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

### Requirement: Hostile W3C propagation input is rejected or bounded
`@nextrush/telemetry` SHALL parse inbound `traceparent`, `tracestate`, and `baggage` under strict length and character bounds, reject all-zero or malformed identifiers and unsupported versions, and return a fresh local trace context rather than throwing or propagating attacker-controlled state.

#### Scenario: Malformed and hostile traceparent variants
- **WHEN** `traceparent` carries an unsupported version such as `ff`, an all-zero trace-id or parent-id, a wrong field count, or illegal characters
- **THEN** parsing SHALL yield no remote parent and SHALL generate a fresh local trace context without throwing

#### Scenario: Oversized tracestate or baggage
- **WHEN** `tracestate` or `baggage` exceeds the configured byte/entry bound or contains control characters
- **THEN** the package SHALL reject or truncate it to the bound, SHALL NOT perform unbounded work proportional to the header length, and SHALL continue the request without error

#### Scenario: Prototype-key baggage entries
- **WHEN** baggage contains keys such as `__proto__`, `constructor`, or `prototype`
- **THEN** those entries SHALL NOT be copied onto any prototype-bearing object and SHALL NOT pollute `Object.prototype`

### Requirement: Sink shutdown is bounded and isolated
Telemetry shutdown SHALL isolate every registered sink: a sink that throws synchronously or hangs past the shutdown timeout MUST NOT prevent other sinks from flushing, and the shutdown call MUST settle within the configured bound while reporting the failure.

#### Scenario: One sink hangs and another throws during shutdown
- **GIVEN** three sinks where one throws synchronously, one never resolves, and one completes normally
- **WHEN** `shutdown({ timeoutMs })` runs
- **THEN** the healthy sink SHALL complete, the hanging sink SHALL be abandoned at the timeout, the synchronous failure SHALL be reported, and the call SHALL settle within the bound

#### Scenario: Repeated shutdown is idempotent
- **WHEN** shutdown is invoked more than once
- **THEN** each sink SHALL be finalized at most once and later calls SHALL resolve without re-flushing

### Requirement: OTLP export retries are bounded and non-finite values are safe
`@nextrush/otel` SHALL bound retries for transient collector failures, honor `Retry-After` within the configured maximum, account for partial-batch rejection, and serialize non-finite numeric values without producing invalid OTLP payloads or unhandled rejections.

#### Scenario: Collector returns 429 or 503 repeatedly
- **WHEN** the collector responds `429` or `503` with or without `Retry-After`
- **THEN** the exporter SHALL retry within its bounded backoff, SHALL NOT create unbounded retry storms, and SHALL drop the batch after the bound without an unhandled rejection

#### Scenario: Non-finite metric and histogram values
- **WHEN** attributes or histogram/counter values contain `NaN`, `Infinity`, or `-Infinity`
- **THEN** encoding SHALL produce a valid OTLP payload under the documented coercion rules and SHALL NOT emit invalid JSON or Protobuf

#### Scenario: Partial-success collector response
- **WHEN** the collector accepts the batch but reports rejected spans, logs, or data points
- **THEN** the accepted items SHALL be counted as exported, the rejected items SHALL be counted separately, and the configured export-error callback SHALL observe the partial failure

### Requirement: Profiler capture is single-flight and degrades without throwing
`@nextrush/profiler` SHALL allow at most one active capture per profiler instance, reject or coalesce overlapping `start()`/`stop()` and duplicate capture triggers deterministically, and return a structured unsupported result — never throw — when the runtime cannot provide profiling.

#### Scenario: Overlapping capture requests
- **GIVEN** an in-flight CPU capture
- **WHEN** a second capture is requested concurrently
- **THEN** the second request SHALL be rejected or coalesced deterministically, the first session SHALL remain connected exactly once, and no double-connect or disconnect race SHALL occur

#### Scenario: Stop without a successful start
- **GIVEN** a profiler whose driver failed to initialize
- **WHEN** `stop()`, `shutdown()`, or a repeated capture runs
- **THEN** it SHALL resolve without throwing and SHALL release any partial session state

#### Scenario: Unsupported runtime capability
- **WHEN** the negotiated runtime profile cannot provide CPU or heap profiling
- **THEN** capture SHALL resolve to the documented unsupported result with a reason code and SHALL NOT throw on the request path

### Requirement: Structured request logging preserves redaction under hostile payloads
`@nextrush/logger` SHALL redact sensitive values through nested objects and arrays regardless of header casing, and SHALL serialize hostile log payloads — circular graphs, `BigInt`, `Symbol` keys, `__proto__`, throwing `toJSON()` and throwing getters — without throwing or leaking the sensitive value.

#### Scenario: Nested, array, and mixed-case secrets
- **GIVEN** a log payload with `Authorization`, `Cookie`, and `Set-Cookie` values in mixed case, nested objects, and array elements
- **WHEN** the record is written
- **THEN** every sensitive value SHALL be replaced by the redaction marker and the original secret SHALL NOT appear in the output

#### Scenario: Hostile payload graph
- **GIVEN** a payload containing a circular reference, a `BigInt`, a `Symbol` key, a `__proto__` key, or an object whose `toJSON`/getter throws
- **WHEN** the record is written
- **THEN** logging SHALL NOT throw, SHALL NOT pollute `Object.prototype`, and SHALL emit a bounded, parseable record

#### Scenario: Child logger binding isolation under concurrency
- **GIVEN** fifty concurrent requests each binding different correlation fields
- **WHEN** their log records are written
- **THEN** each record SHALL carry only its own binding values, with zero cross-request bleed

### Requirement: Production AI SRE remediation metadata and replayability levels in agent-report.v2
Auth-gated `GET /_nextrush/agent-report` (`schema: 'nextrush.agent-report.v2'`) SHALL enrich each `AgentReportErrorGroup` with deterministic `fingerprint`, `code`, `fix`, `docs`, `retryable`, and a redacted `reproStub` carrying an explicit `replayability: 'metadata-only' | 'fixture-backed' | 'environment-reproduced'` classification, while keeping sensitive headers, cookies, queries, and bodies redacted.

#### Scenario: Authorized SRE agent retrieves actionable error group with honest replayability level
- **GIVEN** an application with `observe()` endpoints authorized and a route throwing a branded error under traffic
- **WHEN** an authorized operator queries `GET /_nextrush/agent-report`
- **THEN** the matching `errors[]` entry SHALL include `fingerprint`, `code`, `fix`, `retryable`, and a secret-free `reproStub` explicitly marked `replayability: 'metadata-only'`
