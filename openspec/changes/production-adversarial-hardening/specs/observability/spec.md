# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
