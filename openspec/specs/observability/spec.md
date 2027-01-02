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

### Requirement: L1 telemetry operates strictly inline without no-op transport options
`@nextrush/telemetry` SHALL execute all configured `TelemetrySink` instances inline without exposing `TransportOptions`, `TelemetryOptions.transport`, `SelfTelemetrySnapshot.workerStats`, a `nextrush_worker_ring_dropped_bytes_total` Prometheus metric branch, or a `./worker` subpath export.

#### Scenario: Telemetry core initializes and exports Prometheus metrics without worker fields
- **GIVEN** a caller creates a telemetry instance with `createTelemetry({ serviceName: 'api' })` and formats a snapshot via `formatPrometheusText()`
- **WHEN** `formatPrometheusText()` renders `selfTelemetry`
- **THEN** the snapshot schema contains no `workerStats` field and the rendered Prometheus output never emits `nextrush_worker_ring_dropped_bytes_total`

#### Scenario: `@nextrush/otel` HTTP transport and `@nextrush/profiler` remain unaffected
- **GIVEN** `@nextrush/otel` is configured with `OtlpHttpTransportOptions` / `createOtlpHttpTransport` and `@nextrush/profiler` invokes `parseSmapsRollup`
- **WHEN** both packages are built and tested after removing `@nextrush/telemetry/worker`
- **THEN** `@nextrush/otel` continues exporting over OTLP/HTTP and `@nextrush/profiler` continues parsing `smaps_rollup` without behavioral or export changes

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

### Requirement: Compiled route dispatch records accurate route identity and selective stage spans

Telemetry-observed compiled applications SHALL report matched route identity post-guard and pre-handler using the runtime HTTP method for every matched route (including `trace: false`, automatic `HEAD`, and `ALL` routes), while emitting compile-time stage spans only for traced, non-class-observed stages and eliding redundant global telemetry middleware only when safely envelope-managed without `Server-Timing`.

#### Scenario: Interleaved auth guard short-circuit vs matched route, `trace: false`, `autoHead`, and `ALL` route identity
- **GIVEN** a telemetry-observed application with an interleaved auth guard rejecting unauthenticated requests to `/admin/*` with `401`, a public `GET /health` route marked `{ trace: false }`, a `GET /items/:id` route with automatic `HEAD` derivation, and an `ALL /wildcard` route
- **WHEN** requests hit `/admin/secret` (unauthenticated `401`), `GET /health`, `HEAD /items/42`, and `POST /wildcard`
- **THEN** the blocked `/admin/secret` request NEVER fires a speculative or premature `onRouteMatched` for `/admin/secret` (it aggregates as unmatched); `GET /health` records Tier-1 `onRouteMatched` metrics for `/health` while emitting zero child stage spans; `HEAD /items/42` reports the `HEAD` method ID; and `POST /wildcard` reports the `POST` method ID

#### Scenario: Duplicate-span prevention across class controllers, `childStageSpans: 'none'`, shared middleware, and multiple telemetry instances
- **GIVEN** (a) a telemetry-observed application mixing class-decorated controller routes with functional routes and a shared middleware registered at two distinct pipeline positions with distinct custom names, (b) an instance configured with `childStageSpans: 'none'`, and (c) an application registering a second telemetry middleware instance or a router-level telemetry middleware with `serverTiming: true`
- **WHEN** sampled requests execute across each configuration
- **THEN** class controller routes emit zero duplicate handler spans while preserving service CLS parent trace linkage; `childStageSpans: 'none'` emits zero child stage spans; the shared middleware preserves its per-position name and return/sync behavior without cross-position corruption; and neither the second telemetry instance, router-level telemetry middleware, nor `Server-Timing` header injection is elided

### Requirement: Request telemetry finalizes exactly once with exact settlement status under timeouts, errors, streams, and aborts

Telemetry request lifecycle settlement SHALL invoke `onRequestEnd` at most once per request with the actual terminal status (`404`, `422`, `418`, `499`, `504`, `500`, or `2xx`), MUST isolate pooled carrier state against concurrent requests when a handler resolves late after timeout or abort, MUST detach sampled disconnect listeners without leaks, MUST support stream ownership on both sampled and unsampled requests, and MUST skip sentinel all-zero `traceId` exemplars.

#### Scenario: Timeout `504` racing late handler resolution and concurrent traffic never double-finalizes or corrupts pooled carriers
- **GIVEN** a telemetry-observed application with a `30ms` handler timeout where request A hangs for `100ms` before resolving (or rejecting) while 20 concurrent fast requests execute immediately after the `30ms` timeout fires
- **WHEN** request A times out at `30ms` and later settles at `100ms` concurrently with the fast requests
- **THEN** request A invokes `onRequestEnd` exactly once with status `504`, its late resolution at `100ms` is a clean no-op with zero duplicate `onRequestEnd` calls, and none of the 20 concurrent requests suffer overwritten `token`, `routeId`, or `streamTokens` fields from premature carrier reuse

#### Scenario: Sampled vs unsampled streaming ownership, client disconnect `499`, throwing observer cleanup, and tail-promoted sentinel exemplars
- **GIVEN** (a) sampled (`ratio: 1`) and unsampled (`ratio: 0`) SSE/NDJSON streaming routes, (b) a sampled async route aborted mid-flight by the client, (c) a custom observer whose `onRequestEnd` throws an error, and (d) an unsampled request promoted on slow/error tail sampling with an all-zero sentinel `traceId`
- **WHEN** each scenario executes to completion
- **THEN** both sampled and unsampled streaming routes claim stream ownership so `onRequestEnd` waits for stream completion and records TTFT/stream metrics; the aborted sampled route records `499` and detaches all disconnect listeners leaving zero leaked handles; the throwing `onRequestEnd` still detaches its carrier and listeners inside `finally` while preserving error propagation; and the tail-promoted unsampled request records its metric latency without storing an all-zero `000...` exemplar link

### Requirement: Active telemetry trace identity correlates into error envelopes and structured logs without phantom dispatches

Active sampled telemetry requests SHALL expose their real `traceId` to `@nextrush/errors` error envelopes and `@nextrush/logger` structured records without mock context injection, MUST omit the all-zero sentinel `traceId` on unsampled requests, and Next.js development `404` mount-mismatch diagnostics SHALL inspect routing read-only without emitting phantom telemetry lifecycles.

#### Scenario: Real `createTelemetry()` request correlates sampled `traceId` and suppresses unsampled all-zero sentinel across errors and logs
- **GIVEN** an application wired with real `createTelemetry()` (no manual mock symbol injection), `@nextrush/logger`, and a failing route producing an error envelope under both `ratio: 1` (sampled) and `ratio: 0` (unsampled)
- **WHEN** requests fail on the sampled and unsampled configurations
- **THEN** under `ratio: 1` both the error envelope `traceId` and structured log `trace_id` match the active non-zero W3C trace ID; and under `ratio: 0` neither the error envelope nor structured log emits `'00000000000000000000000000000000'`

#### Scenario: Next.js development `404` mount-mismatch probe emits zero phantom telemetry spans or handler side effects
- **GIVEN** a non-production Next.js adapter wrapping a telemetry-observed application mounted with `GET /items` where `/api/items` triggers a `404` mount-mismatch check
- **WHEN** a client requests `/api/items` in development mode
- **THEN** the client receives `404` and the mount-mismatch warning is logged, while `onRequestStart` and `onRequestEnd` are invoked exactly once (for the real `/api/items` request only) and the `/items` handler is NOT executed as a side-effecting probe

### Requirement: Observability SSE streams close their stream controller on client abort and remove legacy `irPass` wiring
The `/_nextrush/logs/stream` (`@nextrush/observe`) and `/_nextrush/traces/stream` (`@nextrush/telemetry`) SSE endpoints SHALL close their `ReadableStreamDefaultController` (guarded against double-close) on both pre-aborted entry and mid-stream `ctx.signal` abort. `@nextrush/telemetry` SHALL integrate exclusively via `observePlan` with legacy `observer.irPass` / `optionsClosedIrPass` removed.

#### Scenario: Client aborting `/_nextrush/logs/stream` or `/_nextrush/traces/stream` closes the stream controller and cleans up listeners
- **GIVEN** a connected client reading either `/_nextrush/logs/stream` or `/_nextrush/traces/stream` with an `AbortController` attached to `ctx.signal`
- **WHEN** the client aborts the request mid-stream (or connects with an already-aborted `ctx.signal`)
- **THEN** the endpoint removes the client listener, invokes `controller.close()` cleanly without throwing `ERR_INVALID_STATE`, and the reader observes `{ done: true }` promptly with zero dangling stream handles

#### Scenario: Telemetry observer attaches cleanly via `observePlan` without legacy `irPass` hooks
- **GIVEN** an application configured with `createTelemetry()` and wrapped via `diagnostics/index.ts`
- **WHEN** `app.compile()` executes
- **THEN** telemetry instrumentation installs exclusively through `observePlan`, `observer.irPass` is absent, and HTTP span timing and route attribution behave identically

### Requirement: Request logger reuses validated request-id state without mutating incoming headers
`logger()` and `attachLogger()` SHALL check own-property string values from `ctx.state[stateKey]` (default `'requestId'`) FIRST, then incoming request headers, then mint a new ID (if enabled), without mutating `ctx.headers`. State values MUST pass correlation-ID safety validation before use, and unsafe `stateKey` names (`__proto__`, `prototype`, `constructor`) SHALL be rejected at construction.

#### Scenario: Pairing requestId() with logger() or attachLogger() emits one consistent ID
- **GIVEN** an application mounting `requestId()` followed by `logger()` (and separately `requestId({ stateKey: 'correlationId' })` followed by `attachLogger({ stateKey: 'correlationId', correlationIdHeader: 'x-correlation-id' })`)
- **WHEN** a client sends a request with no incoming `x-request-id` header
- **THEN** `ctx.state.requestId`, `ctx.log.getCorrelationId()`, emitted log records, and the response `x-request-id` header SHALL all carry the exact same generated ID, and incoming `ctx.headers` SHALL NOT be mutated

#### Scenario: Upstream requestId state defeats spoofed incoming headers while unsafe state values are rejected
- **GIVEN** a request carrying a spoofed incoming header `'x-request-id': 'attacker-spoofed'` alongside trusted `ctx.state.requestId = 'server-minted-id'`, and a second request with no incoming header where `ctx.state.requestId` contains CRLF (`'bad\r\nid'`) or exceeds `128` characters
- **WHEN** `logger()` runs on both requests
- **THEN** the first request SHALL preserve `'server-minted-id'` (state precedence defeats spoofing when `requestId({ trustIncoming: false })` ran), and the second request SHALL reject the unsafe state value, generate a fresh safe correlation ID, and emit zero CRLF characters in headers or logs

#### Scenario: Dangerous stateKey is rejected at construction
- **GIVEN** a caller passing `stateKey: '__proto__'`, `'prototype'`, or `'constructor'` to `logger()` or `attachLogger()`
- **WHEN** the middleware is constructed
- **THEN** construction SHALL throw an explicit configuration error before any request is handled

#### Scenario: Concurrent requests keep requestId-derived correlation IDs isolated
- **GIVEN** `20` concurrent requests passing through `requestId()` and `logger()` with distinct IDs
- **WHEN** handlers complete out of order and log asynchronously
- **THEN** each response header and log entry SHALL contain only its own request's ID with zero cross-request bleed

### Requirement: Removed @nextrush/timer package carries an explicit migration notice to @nextrush/telemetry
The deprecation and release documentation for NextRush v5 SHALL record that `@nextrush/timer` is removed and direct consumers to `responseTime()` / `serverTiming()` in `@nextrush/telemetry` or `@nextrush/observe`, with the corresponding npm deprecation command recorded in the release checklist.

#### Scenario: Release and migration guidance identify the replacement API accurately
- **GIVEN** a consumer migrating from `@nextrush/timer@1.0.2` (pinned to `@nextrush/types@^4.1.0`) to NextRush v5
- **WHEN** they consult the migration docs or `nextrush/errors.json` migrations metadata
- **THEN** the documentation SHALL state `@nextrush/timer` was removed in v5 and name `responseTime()` and `serverTiming()` from `@nextrush/telemetry` (or `@nextrush/observe`) as the replacement

### Requirement: Opt-in cardinality-safe ambient tenant correlation on sampled spans and wide events
`TelemetryOptions` in `@nextrush/telemetry` SHALL support an optional `readAmbientTenant?: boolean` flag (default `false`). When `true`, `finalizeRequest()` SHALL read `readAmbientTenantBinding(token.ctx.state)` via L1 `@nextrush/stage-meta` only for sampled spans or wide events when `token.userContext?.tenantId === undefined`, attaching `nextrush.tenant.id` (plus validated `region`/`cell`) as redactable attributes and NEVER as Prometheus metric labels.

#### Scenario: Sampled spans and wide events inherit ambient tenant id, region, and cell when readAmbientTenant is enabled
- **GIVEN** a telemetry instance configured with `readAmbientTenant: true`, `sampling: { ratio: 1 }`, and a sink recording spans and wide events, paired with middleware that binds `TENANT_CONTEXT_KEY` with `{ tenantId: 'acme', path: [], region: 'eu-west', cell: 'c2' }` during request execution
- **WHEN** a request completes
- **THEN** both the emitted SERVER span and `nextrush.event.v1` wide event SHALL include `nextrush.tenant.id: 'acme'`, `nextrush.tenant.region: 'eu-west'`, and `nextrush.tenant.cell: 'c2'` even though tenant resolution ran after `onRequestStart`

#### Scenario: Explicit setUserContext tenantId takes precedence without mixing ambient region or cell
- **GIVEN** a telemetry instance with `readAmbientTenant: true` where middleware binds ambient tenant `{ tenantId: 'tenant-a', path: [], region: 'eu-west', cell: 'c1' }` and the handler explicitly calls `getTelemetryInternal(telemetry)?.setUserContext({ tenantId: 'tenant-b' })`
- **WHEN** the request completes
- **THEN** the emitted span and wide event SHALL record `nextrush.tenant.id: 'tenant-b'` and SHALL NOT attach `nextrush.tenant.region` or `nextrush.tenant.cell` from `'tenant-a'`

#### Scenario: Ambient tenant IDs never enter Prometheus metric labels and respect custom redaction hooks
- **GIVEN** a telemetry instance with `readAmbientTenant: true`, `cardinality: { allowedTenantTiers: ['pro'] }`, and a `redaction.redactAttribute` hook masking `nextrush.tenant.id`
- **WHEN** 500 requests execute with 500 distinct ambient `tenantId` values
- **THEN** `formatPrometheusText()` SHALL contain zero ambient `tenantId`, `region`, or `cell` label values (metric series count stays bounded by routes, status classes, and `allowedTenantTiers`), and every sampled span SHALL pass `nextrush.tenant.id` through `redaction.redactAttribute`

#### Scenario: Default readAmbientTenant false preserves zero ambient state reads
- **GIVEN** a telemetry instance with default options (`readAmbientTenant` omitted or `false`) and middleware binding `TENANT_CONTEXT_KEY` with `{ tenantId: 'acme', path: [] }`
- **WHEN** a sampled request completes without calling `setUserContext()`
- **THEN** the emitted span and wide event SHALL NOT include `nextrush.tenant.id`, `nextrush.tenant.region`, or `nextrush.tenant.cell`
