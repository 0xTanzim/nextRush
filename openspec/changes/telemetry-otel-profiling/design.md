# Design: Multi-Runtime Telemetry, OpenTelemetry & Sampled Profiling

> **Governing documents:** [RFC-055 v0.2](../../../docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md) · [ADR-0041](../../../docs/adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md)

## 1. Architectural Overview & Package Boundaries

Dependencies point strictly inward and keep optional observability out of `nextrush` root, `@nextrush/core`, and adapter default bundles (`<= 1.0 KB` combined additive hooks across `types`/`router`/`runtime`/`core`/`stream`):

- **L1 Portable Web Core (`@nextrush/telemetry` root + `src/core/**`):** Zero `node:*`, `Bun`, `Deno`, or `process` imports. Runs identically on bare `workerd`, Edge, Serverless, Node, Bun, and Deno.
- **L2 Optional Subpaths (`@nextrush/telemetry/worker`, `./cls`, `./diagnostics`) & `@nextrush/otel`:** Off-thread `SharedArrayBuffer` SPSC worker transport, `@nextrush/cls` `SlottedView` bridge, `node:diagnostics_channel` publisher, and OTLP/HTTP JSON+Protobuf exporter with optional `@opentelemetry/api ^1.9.0` peer.
- **L2/L3 Runtime Profiler (`@nextrush/profiler`):** Capability-negotiated V8/JSC/Deno profiler and `@nextrush/health` `CheckFn` leak-slope watchdog.

## 2. Core Execution Path & Reconciled Seams (`C-06..C-10`)

1. **Router (`packages/router/src/route-id.ts`, `<100 LOC`):** Allocates dense `uint16` `routeId` per `(method, routePattern)` (`0 = UNMATCHED`, `1 = DYNAMIC_OVERFLOW`, `2..65534` registered routes), reuses `autoHead` IDs on explicit `HEAD` replacement, and remaps `routeIdOffset` on `app.route(prefix, subRouter)` mounts. Attaches `routeId` and `routePattern` onto `HandlerEntry` with zero per-request allocation.
2. **Core Pipeline (`packages/core/src/application-pipeline.ts` & `telemetry-wrapper.ts`):** Branches **once at compile time**. When `observer === undefined`, emits the exact uninstrumented direct-router / unrolled closure. When `observer !== undefined`, wraps sync/async settlement, `fetch?.onError` rejection, non-`Error` throws, and `ctx.signal` (`{ once: true }` + cleanup) inside a single `finalizeOnce()` guard.
3. **Class Runtime (`packages/class/src/module-bootstrap.ts` & `route-compiler.ts`):** Records controller compile descriptors before `app.ready()` so attaching telemetry after `registerControllers()` (but before `ready()`) automatically recompiles class routes with all 11 canonical stages (`middlewares -> guards -> validators -> interceptors.before -> handler -> interceptors.after -> settle -> filters -> onRequestEnd`), plus `@Span` / `@Metric` decorators. Attaching after `ready()` throws `TELEMETRY_ALREADY_SEALED`.
4. **Streaming (`packages/stream/src/{run,stream-controller,writers}.ts`):** Guards all hooks behind `if (streamObs !== undefined)`. Excludes `SSEWriter.comment()` heartbeats from TTFT, tracks `_telemetryFirstTokenSent` separately from `_onFirstWrite`, passes `writeBatch` logical item counts, computes UTF-8 bytes on `StreamSink.writeText` only when observed, holds root span/`inFlight` until `_finishStream()`/`onCancel()`, and eagerly calls `_attachBaseListener()` so silent idle disconnects decrement `inFlight`.

## 3. Memory-Optimal Adaptive Transport (`OQ-03`, `C-03`)

- **Topology resolution (`mode: 'auto'`):**
  1. `!caps.workerOffload || !caps.sharedArrayBuffer` -> `'inline'`
  2. `options.sharedWorkerHub` present -> `'shared-worker-pool'` (`N:1` fan-in over disjoint SPSC rings)
  3. `sinks.length === 0` (local scrape only) -> `'inline'`
  4. `cgroupMemoryMaxMb < 512 || cgroupCpuQuota < 2.0 || options.multiProcessReusePort === true` -> `'inline'`
  5. Otherwise -> `'worker'` (`1:1`).
- **Slab & Ring Layout:**
  - `HistogramBank`: `128 B/slot` (`24` `Uint32Array` log-linear buckets = `96 B` + `4` 64-bit accumulators = `32 B`), indexed by `(routeId, statusClass, tierIndex)`. Uses **plain non-atomic `Uint32Array` writes** on the single-writer HTTP thread (avoiding `LOCK XADD` / `dmb ish` barriers).
  - Optional service-global **HDR Histogram**: `9.5 KiB` (`sig_digits: 2`) or `68.0 KiB` (`sig_digits: 3`).
  - **SPSC Ring (`SharedArrayBuffer`, `1 MiB` power-of-2):** Disjoint per HTTP worker in `N:1` mode; parameterized cache-line padding stride (`0 | 64 | 128 B`, benchmarked before locking); amortized batch `Atomics.store` on flush; `Atomics.waitAsync()` only on main thread; dual queue bounds (`maxQueueSize: 2048`, `maxQueueBytes: 4 MiB`); `> 32 KiB` `MessagePort` payloads use Transferables; explicit slab ownership (`OWNED -> BORROWED | SHARED | TRANSFERRED -> RELEASED`).

## 4. Hybrid Extensible OTLP Wire-Codec Pipeline (`OQ-05`)

- Decouples `Normalized Batch IR (SpanBatchIR / MetricBatchIR / ResourceIR) -> TelemetryWireCodec -> TelemetryCompressor -> TelemetryExporterTransport`.
- Ships both zero-dep `otlpJsonCodec` (`application/json`) and zero-dep `otlpProtobufCodec` (`application/x-protobuf` via bounded `ProtoWriter` scratch slab + `TextEncoder.encodeInto()` + length-prefix backpatching).
- `protocol: 'auto'` defaults to `'http/protobuf'` in production (with one-time sticky `415` downgrade to `'http/json'` and `nextrush_telemetry_codec_fallback_total`) and `'http/json'` in development.
- `OTEL_DENO=true` defaults to `'enrich'` mode, attaching `http.route` and stage attributes to Deno's ambient native span instead of creating duplicate root spans.

## 5. Security, Cardinality & Storm Controls (`C-01`, `C-02`, `C-06`, `C-09`)

- **Cardinality:** `maxSeries: 1000` default; prototype-pollution-safe `Map` / `Object.create(null)` tracking; overflow bucket + `nextrush_telemetry_cardinality_overflow_total` + dev `TELEMETRY_CARDINALITY_SUSPECT_KEY` warning.
- **Sampling & Storm Protection:** `ratio: 0.01` in prod (`1.0` in dev), `alwaysSampleErrors: true` bounded by `errorSampleCapPerSec: 100` token bucket (`nextrush_telemetry_error_storm_throttled_total`), `slowRequestThresholdMs: 500`, `alwaysSampleTiers`, and optional per-tier quota reservation.
- **Baggage & PII:** Fail-closed inbound `baggage` (`acceptInbound: false` default); default header denylist (`authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`); query-string & `QUERY`-body suppression; `1024`-char attribute cap; fail-closed redactor (`"[REDACTED_ERROR]"`).
- **Boot & Endpoint Guards:** Mandatory `authorize` in production for `/_nextrush/metrics`, `/_nextrush/traces/stream`, and `/_nextrush/profile` (`TELEMETRY_ENDPOINT_UNPROTECTED`); unsafe `baggage` throws `TELEMETRY_UNSAFE_BAGGAGE`; profiler enforces `allowInProduction: false` default, single-flight mutex (`409`), and cooldown (`429 Retry-After`); `profiler.healthCheck()` implements `@nextrush/health` `CheckFn = (signal?: AbortSignal) => boolean`; profiler drivers select strictly via `RuntimeCapabilities` flags.

## 6. Risks & Trade-offs

- **Hand-written Protobuf encoder:** Mitigated by differential golden tests decoding `otlpProtobufCodec` output against official OTLP `.proto` definitions in dev tests.
- **`@nextrush/timer` removal:** Major breaking change for direct external `@nextrush/timer` imports; mitigated by `responseTime()` / `serverTiming()` in `@nextrush/telemetry` and migration docs.
- **Bundle budget (`2.9–4.2 KB` headroom):** Mitigated by keeping all telemetry/otel/profiler packages external to core root and enforcing `<= 1.0 KB` additive hooks via `bundle-budget.test.mjs`.
