# RFC-055: Multi-Runtime Telemetry, OpenTelemetry & Sampled Profiling

| Field | Value |
|---|---|
| **RFC ID** | `RFC-055` |
| **Template version** | `vNext` |
| **Status** | `Approved` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-06` |
| **Last updated** | `2026-12-06` |
| **Author(s)** | Tanzim Hossain |
| **Proposal owner** | Tanzim Hossain |
| **Decision owner** | Tanzim Hossain |
| **Reviewers** | Core Runtime, Router, Class Runtime, Adapters, Security, Performance |
| **Group** | `runtime-adapters` |
| **Affected packages** | **New:** `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler` · **Modified:** `@nextrush/types`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/core`, `@nextrush/class`, `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-serverless`, `@nextrush/adapter-conformance`, `nextrush` |
| **Change type** | `Architecture` / `Public API` / `Runtime` / `Security` / `Performance` |
| **Compatibility impact** | `Additive core + major breaking removal of @nextrush/timer` (new packages and hooks are opt-in/additive; `packages/middleware/timer/` is hard-removed in favor of `responseTime()` / `serverTiming()` in `@nextrush/telemetry`; `@nextrush/logger`, `@nextrush/request-id`, `@nextrush/health`, and `@nextrush/cls` remain backward compatible) |
| **Implementation status** | `In progress (M-01..M-05 complete; M-06 in progress)` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | `RFC-002`, `RFC-009`, `RFC-010`, `RFC-011`, `RFC-013`, `RFC-022`, `RFC-034`, `RFC-036`, `RFC-039`, `RFC-040`, `RFC-053`, `RFC-054`, `RFC-056` (`docs/RFC/runtime-adapters/056-unified-observe-dx-di-visitor-and-wide-events.md`), Gap Checklist `T025–T028`, W3C Trace Context Level 2, W3C Baggage, OpenTelemetry Spec |

**Profile rationale:** Introduces three new public packages, cross-cutting core/router/class lifecycle seams, multi-threaded worker export via `SharedArrayBuffer`, multi-runtime profiling capability negotiation across V8, JavaScriptCore, Deno, and ephemeral edge isolates, and strict security/cardinality guardrails targeting 10M–100M user multi-tenant SaaS and ERP workloads.

---

## Progress Tracker

**Work progress:** `[█████████████████░░░]` **83%** — **5 / 6** applicable milestones complete  
**RFC status:** `Approved` · **Implementation:** `In progress (M-01..M-05 complete; M-06 in progress)` · **Updated:** `2026-12-06`  
**Current focus:** `M-06 — website observability MDX guides, Bun #55 / Deno runner conformance, and performance-governor worker-vs-inline scrape benchmark`  
**Blockers:** `Pre-existing Deno conformance Vitest runner error and Bun #55 SSE timeout; remaining M-06 website MDX guides`

---

## 0. Revision History

- **v0.2 — `2026-12-06`**: Approved (`Status: Approved`). Locked `OQ-01..OQ-05` and reconciled 10 repository/Playbook conflicts (`C-01..C-10`).  
  **Why:** Lock 3-package topology, `1%` prod sampling + `100/s` error-storm token bucket, adaptive `inline` / `1:1 worker` / `N:1 shared-worker-pool` transport, hard removal of `@nextrush/timer`, hybrid OTLP JSON + zero-dep Protobuf wire codec, `maxSeries: 1000`, dual `2048`/`4 MiB` queue budget, non-atomic single-writer slab, optional HDR histograms (`9.5 KiB`/`68 KiB`), `@nextrush/health` `CheckFn` boolean contract, `@nextrush/class` compile-before-`ready()` rebind, sub-router `routeIdOffset`, capability-only driver selection, `<100 LOC` `packages/router/src/route-id.ts`, and `@nextrush/stream` TTFT/abort fixes; recorded durable decisions in `ADR-0041`.
- **v0.1 — `2026-12-06`**: Initial Draft proposal.  
  **Why:** Address NextRush's enterprise observability gap (`T025–T028` in `docs/audits/03-gap-checklist.md`) with a single, production-hardened architecture covering both Functional and Class modes, multi-tenant cardinality safety, multi-runtime profiling (Node.js V8, Bun JSC, Deno 2, Edge/Cloudflare Workers, Serverless), off-thread worker export, and AX-first machine-readable introspection before starting any package implementation.

---

## 1. Summary (TL;DR)

NextRush lacks a unified production observability stack for metrics, distributed tracing, and sampled profiling. Applications today must stitch together `@nextrush/timer`, `@nextrush/logger`, `@nextrush/request-id`, and raw third-party OpenTelemetry SDKs — exposing high-scale multi-tenant SaaS and ERP systems to the seven well-documented production failures seen in Spring Boot, NestJS, Fastify, and Node.js OTel deployments (cardinality explosion, span/listener leaks on dropped streams, monkey-patching overhead, async context detachment, exporter backpressure OOM, untrusted `baggage` injection, and naive 100% deep profiling).

This RFC proposes a **three-package, three-tier, capability-negotiated observability architecture** anchored to one instrumentation seam inside `@nextrush/core` and `@nextrush/router` so **Functional** (`app.get`, `app.query`) and **Class** (`@Controller`, `@HttpQuery`) modes share identical signals without duplication:

1. **`@nextrush/telemetry`** *(portable L1 core, zero heavy dependencies, Web-only baseline)* — dense integer `routeId` + `Uint32Array` fixed-bucket latency histograms, atomic counters, low-cardinality guardrails, lifecycle stage hooks, W3C `traceparent` parsing/formatting, fail-closed `baggage`, optional Worker Thread + `SharedArrayBuffer` off-thread export on Node/Bun/Deno, `waitUntil()` fallback on Edge/Serverless, and `/_nextrush/metrics` (Prometheus/OpenMetrics + AX-first JSON) plus `/_nextrush/traces/stream` (SSE) feed contracts.
2. **`@nextrush/otel`** *(optional adapter with `@opentelemetry/api` peer dependency)* — bridges `@nextrush/telemetry` hooks and optional `@nextrush/cls` slots to OpenTelemetry spans, Exemplars, OTLP/HTTP JSON+Protobuf batch export with bounded drop-on-full queues, hybrid head/tier sampling, and Deno `OTEL_DENO=true` double-instrumentation detection.
3. **`@nextrush/profiler`** *(opt-in dev/canary runtime adapter)* — capability-negotiated statistical CPU/heap profiling and heap-leak slope watchdog across **Node.js (V8)**, **Bun (`bun:jsc` / JavaScriptCore)**, and **Deno 2**, with explicit unsupported/delegated reporting on ephemeral Edge/Cloudflare Workers isolates (Tail Consumers).

**Honest performance positioning:** Executing CPU instructions on a request is never literally `0 ns`. This design targets **true zero overhead when telemetry is not installed** (no hook dispatch on the compiled pipeline) and **near-zero hot-path overhead when Tier 1 metrics are enabled** (*Proposed target:* `< 50 ns` and `0` heap allocations per request for counter/histogram updates; exact overhead is `Unknown` until benchmarked in `M-01`). Export serialization, PII redaction, compression, and network I/O are pushed off the HTTP event loop onto a dedicated Telemetry Worker Thread wherever the runtime supports `SharedArrayBuffer` and worker threads.

---

## 1a. Terminology

- **AX-first (Agent Experience):** Designing APIs, diagnostics, and telemetry outputs as flat, deterministic, machine-readable contracts (e.g., structured JSON snapshots with stable keys, error codes, and explicit units) alongside human DX.
- **Cardinality explosion:** Unbounded growth of unique metric label combinations (e.g., attaching `tenant_id`, `user_id`, or raw request paths to Prometheus/OTel metrics), causing RAM exhaustion or silent series folding into `otel.metric.overflow=true`.
- **`diagnostics_channel` / `tracingChannel`:** Node.js-originated publish/subscribe instrumentation primitive (also partially supported in Bun/Deno) with an inexpensive boolean `hasSubscribers` gate for zero-subscriber fast paths.
- **eBPF / kprobe / uprobe:** Linux kernel technology allowing sandboxed programs to attach to kernel (`kprobe`) or user-space (`uprobe`) events for out-of-process telemetry and security monitoring (e.g., OpenTelemetry eBPF Instrumentation / Beyla, Cilium, Falco).
- **Exemplar:** A sampled trace link (`trace_id`, `span_id`, timestamp, value) attached to a metric histogram bucket so operators can jump from a `p99` latency spike directly to a concrete distributed trace without storing high-cardinality labels in the metric itself.
- **Head sampling:** Deciding whether to record and sample a trace at request ingress before the handler completes.
- **Tail sampling:** Retaining or dropping a complete distributed trace *after* all spans complete (typically inside a stateful OpenTelemetry Collector tier using consistent `trace_id` routing) so 100% of errors and `p99+` slow traces are preserved while dropping routine `200 OK` traffic.
- **RED metrics:** Request **R**ate, **E**rror rate, and **D**uration distribution.
- **Route template (`routePattern`):** The normalized router declaration (e.g., `/tenants/:tenantId/orders/:id`), distinct from the concrete request URL path (`ctx.path`, e.g., `/tenants/acme-9921/orders/442`).
- **SPSC ring buffer:** Single-Producer, Single-Consumer lock-free circular buffer backed by `SharedArrayBuffer` and `Atomics` for wait-free transfer of event records from an HTTP event-loop thread to a telemetry worker thread.
- **Tail Worker / Tail Consumer:** Cloudflare Workers platform mechanism that receives execution metadata, logs, and exceptions asynchronously after a Worker isolate finishes responding.
- **Tier 1 / Tier 2 / Tier 3 visibility:** Always-on 100% metrics (Tier 1), sampled request-lifecycle distributed traces (Tier 2), and statistically sampled/on-demand CPU & heap profiling (Tier 3).
- **TTFT:** Time To First Token — latency from request start to the first streamed chunk in SSE/NDJSON AI inference responses.
- **W3C Trace Context / Baggage:** Standards defining `traceparent` + `tracestate` headers (distributed trace correlation) and `baggage` headers (user-defined key/value propagation).

---

## 2. Decision Summary

### 2.1 Decision requested

Approve the architectural direction and package boundaries in this Draft RFC — specifically:

1. Adopting the **3-package split** (`@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`) over a 2-package or monolithic package layout (OQ-01).
2. Adding an additive, allocation-free **matched route metadata seam** (`routeId` + `routePattern`) in `@nextrush/router` and a single lifecycle observation hook in `@nextrush/core` / `@nextrush/class`, while keeping `Context` free of mandatory `node:async_hooks` imports.
3. Adopting the **3-tier visibility model** (Tier 1 always-on dense metrics, Tier 2 sampled lifecycle waterfall traces, Tier 3 capability-negotiated multi-runtime statistical profiling).
4. Adopting the **off-thread Telemetry Worker + `SharedArrayBuffer`** export pipeline for Node.js, Bun, and Deno, with bounded drop-on-full queues and `waitUntil()` batch flush fallback on Edge and Serverless platforms.
5. Enforcing **fail-closed `baggage` handling**, **default header/query PII redaction**, and **strict low-cardinality metric guardrails** by default.

No package code, workspace registration, or dependency changes are authorized until this RFC moves from `Draft` to `Approved` and open questions `OQ-01..OQ-05` in §18 are resolved.

### 2.2 Decision outcome

**Status:** `Approved` (`v0.2`, `2026-12-06`; `OQ-01..OQ-05` locked and `C-01..C-10` reconciled; durable decision recorded in [ADR-0041](../../adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md)).

---

## 2a. Decision Drivers

1. **Multi-tenant scale safety (10M–100M users, complex SaaS/ERP):** Observability must never OOM the host service via unbounded metric series, leaked stream spans, or slow collector backpressure.
2. **True multi-runtime honesty:** NextRush targets Node.js (`>=24`), Bun, Deno 2, Cloudflare Workers, Vercel/Netlify Edge, AWS Lambda, GCF, Azure Functions, and Next.js App Router. Portable packages cannot import `node:*`, `Bun`, or `Deno`; engine-specific profilers (V8 vs JavaScriptCore vs ephemeral isolates) must negotiate via explicit capabilities rather than crashing or making false claims.
3. **Predictable hot-path cost:** Preserve NextRush's core benchmark discipline (`RFC-039`, `RFC-040`). Users who do not enable telemetry pay zero cost; users who enable Tier 1 metrics avoid heap allocations, blanket module monkey-patching, and main-thread export stalls.
4. **Functional and Class parity:** Both `app.get()` / `app.query()` and `@Controller()` / `@HttpQuery()` execute on the same `@nextrush/core` pipeline. Instrumentation must happen once so neither mode drifts or loses async context.
5. **Security by default:** External clients cannot spoof tenant tiers via W3C `baggage`, trigger header-size DoS, extract secrets (`Authorization`, `Cookie`, query tokens) into traces, or access internal telemetry endpoints unauthenticated.
6. **Standards & ecosystem compatibility (with zero lock-in):** Emit standard W3C Trace Context, Prometheus/OpenMetrics text exposition, and OTLP/HTTP payloads usable by Grafana, Prometheus, Tempo, Jaeger, Datadog, SigNoz, Aspire, and Linux eBPF collectors without forcing vendor SDKs.
7. **AX-first introspection:** AI coding agents and automated diagnostics (`nextrush doctor`, CI gates) must be able to read bounded, deterministic JSON snapshots of live metrics, trace waterfalls, dropped counters, and runtime profiling capabilities without scraping unstructured logs.

---

## 3. Problem & Motivation

### 3.1 Current state

*All repository facts below are `Observed` against branch `feat/http-query-method` (commit `7b183c4f`, 2026-12-06).*

- **Fragmented point utilities:** NextRush ships `@nextrush/timer` (`timer`, `responseTime`, `serverTiming`, `detailedTimer` in packages/middleware/timer/src/index.ts, removed), `@nextrush/logger` (`ctx.log` in `packages/middleware/logger/src/index.ts`), `@nextrush/request-id` (`requestId`, `correlationId`, `traceId` in `packages/middleware/request-id/src/index.ts`), and `@nextrush/health` (`health`, `/livez`, `/readyz` in `packages/middleware/health/src/index.ts`). None provides route-level histograms, Prometheus exposition, OTLP export, distributed span propagation, or CPU/heap profiling.
- **Enterprise audit gap:** `docs/audits/03-gap-checklist.md` (lines 479–513) tracks four unstarted observability items: `T025` (`@nextrush/otel`), `T026` (context-propagation seam), `T027` (`@nextrush/metrics`), and `T028` (request-pipeline observability hooks).
- **Existing CLS primitive has a runtime caveat:** `@nextrush/cls` (`packages/cls/src/store.ts:1`) has already shipped slotted ambient context storage (`createClsStore`, `clsMiddleware.slotted`, `SlottedView`), effectively addressing the core mechanism requested by `T026`. However, line 1 performs a static `import { AsyncLocalStorage } from 'node:async_hooks'`. It works on Node.js, Bun, Deno, and Cloudflare Workers with `nodejs_compat`, and supports injecting a custom `storage?: AsyncStorageLike | null`, **but** a bare Web-only edge isolate without `nodejs_compat` cannot statically import `@nextrush/cls`.
- **Missing route template seam on `Context`:** `packages/types/src/context.ts` exposes `ctx.state`, `ctx.runtime`, `ctx.platform`, `ctx.bodySource`, `ctx.cookies`, `ctx.raw`, and `@internal ctx.signal: AbortSignal` (lines 168–272). It does **not** expose the matched normalized route template (`routePattern`) or dense integer route ID (`routeId`) from `@nextrush/router`. Any user-written metrics middleware today can only read raw `ctx.path`.
- **Existing adapter primitives ready for reuse:**
  - `RuntimeCapabilities` (`packages/types/src/runtime.ts`) exposes `nodeStreams`, `webStreams`, `fileSystem`, `webSocket`, `fetch`, `cryptoSubtle`, `secureServing`, `http2`, and `rawRequestTarget`. *(Superseded: earlier `workers` and `sharedArrayBuffer` flags were removed in `execution-boundary-adr-caps`.)*
  - `FetchContext` (`packages/types/src/adapter-context.ts:10`) exposes optional `waitUntil?(promise: Promise<unknown>): void`, and `packages/runtime/src/wait-until.ts` exports `resolveGlobalWaitUntilContext()`, `trackBackgroundPromise()`, and `drainTrackedPromises()`.
  - `@nextrush/adapter-node` (`packages/adapters/node/src/adapter.ts:95-101, 374-397`) already supports multi-core `ServeOptions.reusePort` (`SO_REUSEPORT`) and `ServeOptions.loadShedding` (`createLoadShedder`).
  - `@nextrush/adapter-conformance` (`packages/adapters/conformance/src/certification.ts`) enforces that capability certification never reports `full` without executed behavioral conformance assertions.

### 3.2 Problems

Without framework-owned telemetry seams, teams operating NextRush on high-throughput or multi-tenant workloads hit **seven documented production failure modes** (derived from Spring Boot/Micrometer, NestJS, Fastify, and Node.js OpenTelemetry deployments):

1. **Multi-tenant cardinality explosion (OOM killer):** Without a router-supplied `routePattern` and SDK cardinality cap, engineers attach `tenant_id`, `user_id`, or raw URL paths (`/api/v1/tenants/acme-9921/orders/442`) as metric labels. At `100,000` tenants × `50` routes × `5` status codes = `25,000,000` active series — exhausting RAM in-process/TSDB or hitting the default OTel SDK 2,000-series cap, silently collapsing alerts into `otel.metric.overflow=true`.
2. **Span & listener leaks on dropped connections / streams:** Middleware-level `res.on('finish' | 'close')` hooks leak closures (`MaxListenersExceededWarning`) and fail to terminate in-flight gauges/spans when SSE/NDJSON streams abort mid-flight (mirroring documented Spring WebFlux `SimpleObservation` leaks and `opentelemetry-js-contrib` `instrumentation-http` listener regressions).
3. **`AsyncLocalStorage` & blanket monkey-patching overhead:** Third-party `@opentelemetry/auto-instrumentations-node` monkey-patches dozens of modules (`http`, `net`, `dns`, `fs`, `pg`, `ioredis`), degrading throughput and increasing GC pressure, while creating a fresh OTel `Span`, attribute map, and nested `AsyncLocalStorage` store on 100% of requests.
4. **Async context detachment & Functional/Class drift:** Separate telemetry integrations for middleware vs controllers/guards/interceptors/filters cause orphaned child spans and missing route names (mirroring RxJS context loss in NestJS interceptors and unbound async hooks in Fastify).
5. **Exporter backpressure causing service OOM:** When Jaeger, Tempo, Datadog, or an OTel Collector stalls during an incident, unbounded or oversized in-memory span queues inside the application process consume heap until the container is OOM-killed — plus synchronous/main-thread JSON or Protobuf export steals event-loop CPU from active HTTP requests.
6. **Untrusted `baggage` injection & PII leakage:** Forwarding inbound `baggage: tenant.id=victim,tier=enterprise` headers from external clients causes authorization/routing confusion, header-size DoS, and cross-tenant telemetry poisoning. Unscrubbed `Authorization`, `Cookie`, `Set-Cookie`, or query parameters leak secrets/PII into external tracing backends (GDPR/SOC2 violations).
7. **The per-request CPU-cycle & deep-profiling paradox:** Teams want per-request CPU cycles, memory allocations, and full inner-function call traces at 100–1,000+ concurrent requests or 10M–100M daily users. Running exact CPU/allocation hooks or wrapping arbitrary JS functions on 100% of traffic defeats V8/JSC JIT inlining and adds unsustainable CPU overhead — and hardware cycle counters (`RDTSC` / `perf_events`) are not portable across managed JS engines or edge isolates.
8. **Single-engine profiling assumptions:** Profiling tools hardcoded to `node:inspector` / `node:v8` fail on Bun (JavaScriptCore / `bun:jsc`), double-instrument Deno 2 when `OTEL_DENO=true` is active, and crash on Cloudflare Workers isolates.

### 3.3 Why now

- NextRush's core routing (`RFC-039`, `RFC-040`), recorded response model (`RFC-041`), `@nextrush/cls` slotted storage, streaming primitives (`RFC-053`), and HTTP `QUERY` (`RFC-054`) are now implemented.
- Before NextRush reaches `v1.0` enterprise readiness, `T025–T028` require a locked public contract so users do not build incompatible custom telemetry wrappers against unstable internals.
- Designing the router `routeId` seam, `RuntimeCapabilities` flags, and package split *before* writing code prevents shipping a Node-only or high-allocation telemetry layer that violates NextRush's runtime-independence boundary.

### 3.4 Evidence register

| ID | Claim / fact | Status | Source / verification |
|---|---|---|---|
| `EV-01` | `@nextrush/timer`, `@nextrush/logger`, `@nextrush/request-id`, `@nextrush/health` exist without Prometheus/OTLP/histogram/profiling support | `Observed` | packages/middleware/timer/src/index.ts (removed), `packages/middleware/logger/src/index.ts`, `packages/middleware/request-id/src/index.ts`, `packages/middleware/health/src/index.ts` |
| `EV-02` | `T025` (`@nextrush/otel`), `T026` (ALS seam), `T027` (`@nextrush/metrics`), `T028` (pipeline hooks) are open in gap checklist | `Observed` | `docs/audits/03-gap-checklist.md` lines 479–513 |
| `EV-03` | `@nextrush/cls` ships slotted storage (`clsMiddleware.slotted`) and imports `AsyncLocalStorage` from `node:async_hooks` | `Observed` | `packages/cls/src/store.ts` lines 1, 33–55; `packages/cls/src/index.ts` |
| `EV-04` | `Context` lacks `routePattern` / `routeId`; `signal: AbortSignal` is `@internal`; `waitUntil` is on `FetchContext` | `Observed` | `packages/types/src/context.ts` lines 168–272; `packages/types/src/adapter-context.ts` line 10; `packages/runtime/src/wait-until.ts` |
| `EV-05` | Node adapter supports `reusePort` and `loadShedding` (`RuntimeCapabilities.workers` was later removed in `execution-boundary-adr-caps`) | `Observed` | `packages/types/src/runtime.ts`; `packages/adapters/node/src/adapter.ts` lines 95–101, 374–397 |
| `EV-06` | Local verified toolchain: Node `v26.12.1` (`engines.node >= 24.0.0`), Bun `1.4.5`, Deno `2.9.8`, pnpm `12.23.0` | `Observed` | Session environment checks (`2026-12-06`) |
| `EV-07` | Spring Boot/Micrometer, NestJS, Fastify, and Node OTel exhibit the 7 failure modes (2,000-series `otel.metric.overflow`, listener leaks, ALS/patch cost, backpressure OOM, baggage spoofing) | `Inferred` | Prior-art synthesis in `telemetry_architecture_research.md` (`2026-12-06`), OTel JS/Spec documentation, Micrometer docs |
| `EV-08` | Bun exposes `bun:jsc` (`heapStats()`, sampling profiler) where `heapStats()` walks the full live heap; CLI `--cpu-prof` / `--cpu-prof-md` exist | `Inferred` | Bun runtime documentation (verify live API behavior on Bun `1.4.5` in `M-05`) |
| `EV-09` | Deno 2 supports native `OTEL_DENO=true` instrumenting `Deno.serve` and outbound `fetch` with OTLP export | `Inferred` | Deno 2 documentation (verify live behavior on Deno `2.9.8` in `M-04`/`M-05`) |
| `EV-10` | Tier 1 metric hot-path cost `< 50 ns`, `0` heap allocs/req, and Worker Thread export CPU savings | `Proposed` / `Unknown` | Design target only — **no baseline benchmark measured yet**; gated on `M-01` and `M-03` benchmarks |

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

| ID | Priority | Requirement | Acceptance condition |
|---|---|---|---|
| `REQ-01` | **Must** | Zero overhead when disabled | When `@nextrush/telemetry` is not registered, no telemetry wrapper executes on compiled routes; `GET`/`POST`/`QUERY` hot-path allocations remain unchanged (`±` benchmark noise). |
| `REQ-02` | **Must** | Router-supplied route template & dense `routeId` | `@nextrush/router` supplies the matched normalized `routePattern` (or `UNMATCHED` sentinel for 404/unmatched) and dense non-negative `routeId` without per-request string formatting or raw `ctx.path` leakage. |
| `REQ-03` | **Must** | Bounded low-cardinality metrics with guardrail | Tier 1 metrics allow only low-cardinality dimensions (`method`, `route`, `status_class` / `status_code`, optional bounded `tenant.tier` enum). Exceeding `maxSeries` routes overflow into a single explicit overflow bucket, increments `nextrush_telemetry_cardinality_overflow_total`, and emits a dev-mode actionable warning naming the offending label key. |
| `REQ-04` | **Must** | Leak-free request & stream teardown | Every request counter (`inFlight`) and span is finalized via a single `try / finally` + `ctx.signal` (`AbortSignal`) guard across normal response, thrown error, timeout (`504`), and aborted SSE/NDJSON stream (`499` / disconnect). Zero listener growth across 10,000 aborted requests. |
| `REQ-05` | **Must** | Unified Functional + Class instrumentation | Functional routes (`app.get`, `app.query`, middleware) and Class controllers (`@Controller`, `@HttpQuery`, guards, validators, interceptors, filters, `OnRequestEnd`) share one telemetry core hook, one root trace context, and identical route labels. |
| `REQ-06` | **Must** | Three-tier visibility model | Provide Tier 1 always-on RED + byte + event-loop/memory + AI stream TTFT/token metrics; Tier 2 sampled lifecycle waterfall traces + `withSpan()` / `@Span()`; Tier 3 opt-in sampled CPU/heap profiling via `@nextrush/profiler`. |
| `REQ-07` | **Must** | Bounded & edge-safe export | Support a bounded drop-on-full export queue (`maxQueueSize`, `maxExportBatchSize`, `exportTimeoutMs`) with self-telemetry drop counters. *(Superseded: Telemetry Worker Thread + `SharedArrayBuffer` offload was purged in `telemetry-worker-surface-purge`; see `M-03`.)* On Edge/Serverless, flush via `waitUntil()` with bounded timeout. |
| `REQ-08` | **Must** | Runtime independence of `@nextrush/telemetry` | Base entrypoint `@nextrush/telemetry` imports zero `node:*`, `Bun`, `Deno`, or `process` globals and executes on Node, Bun, Deno, Cloudflare Workers (even without `nodejs_compat`), Vercel Edge, and AWS Lambda. |
| `REQ-09` | **Must** | Fail-closed W3C `baggage` & PII redaction | Validate inbound `traceparent` strictly per W3C Trace Context; **drop** inbound `baggage` headers by default unless explicitly allowlisted (`baggage.allowKeys` / trusted internal proxy predicate). Never record `Authorization`, `Cookie`, `Set-Cookie`, `Proxy-Authorization`, or raw query strings by default. |
| `REQ-10` | **Must** | Multi-runtime profiler capability negotiation | `@nextrush/profiler` queries explicit runtime capabilities (`v8Profiler`, `jscProfiler`, `eventLoopDelay`, `denoMemory`, `nativeOtelEnv`, `highResMonotonicClock`) and returns structured `CapabilityUnsupportedResult` payloads (never crashes or fakes metrics) on unsupported isolates (e.g., Cloudflare Workers). *(Superseded: `workerOffload` was removed.)* |
| `REQ-11` | **Must** | Deno native OTel conflict avoidance | When `OTEL_DENO=true` is active in Deno 2, `@nextrush/otel` defaults to attaching NextRush route/stage attributes onto the active ambient span rather than creating duplicate root HTTP server spans (configurable via `denoNativeInterop`). |
| `REQ-12` | **Must** | AX-first machine-readable feeds & diagnostics | Expose deterministic JSON schema for `/_nextrush/metrics?format=json`, Prometheus/OpenMetrics text for `/_nextrush/metrics`, SSE trace stream `/_nextrush/traces/stream`, and structured `ProfilerSnapshot` for `/_nextrush/profile` — all disabled or auth-guarded in production by default. |
| `REQ-13` | **Should** | Exemplar linking from histograms to traces | When a request is both histogram-recorded and trace-sampled, attach a bounded sampled Exemplar (`traceId`, `spanId`, `durationMs`, `timestamp`) to the corresponding histogram bucket for Prometheus/OpenMetrics and OTLP export. |
| `REQ-14` | **Should** | Multi-core `reusePort` and eBPF composability | Work cleanly alongside `ServeOptions.reusePort` horizontal workers (tagging optional `service.instance.id` / `process.pid` in resource attributes, not hot metric labels) and preserve W3C `traceparent` + `diagnostics_channel` compatibility with external eBPF tools (e.g., OpenTelemetry eBPF Instrumentation / Beyla). |

### 4.2 Non-goals

- `OUT-01`: **Full web dashboard UI.** RFC-055 defines the backend HTTP/SSE JSON & Prometheus data-feed contract only; a standalone browser UI / `@nextrush/dev` visual trace viewer is deferred to future work (§17).
- `OUT-02`: **Arbitrary un-annotated inner JS function span wrapping.** Wrapping every internal JavaScript function call with a span breaks V8/JSC JIT inlining and adds catastrophic overhead. Inner function stacks come from Tier 3 statistical profiling, not Tier 2 spans.
- `OUT-03`: **Guaranteed per-request hardware CPU cycle counters (`RDTSC` / `perf_events`).** Managed JS runtimes and edge isolates cannot portably attribute hardware CPU cycles per async request across interleaved promises.
- `OUT-04`: **Automatic third-party database/ORM monkey-patching.** `@nextrush/telemetry` will not replicate `@opentelemetry/auto-instrumentations-node`. Users who want `pg`/`ioredis`/Prisma auto-instrumentation can compose official OTel instrumentations via `@nextrush/otel` (`@opentelemetry/api`) or explicit `withSpan()`.
- `OUT-05`: **Replacement of external time-series databases or collectors.** NextRush does not persist historical metrics/traces to disk; long-term retention belongs to Prometheus, Mimir, Tempo, Jaeger, SigNoz, Datadog, or an OpenTelemetry Collector.
- `OUT-06`: **Modifying existing `@nextrush/logger`, or `@nextrush/request-id` core contracts.** Those packages remain intact for lightweight single-purpose usage. *(Per locked `OQ-04`, `@nextrush/timer` is hard-removed and replaced by `responseTime()` / `serverTiming()` inside `@nextrush/telemetry`.)*

### 4.3 Constraints

- **Dependency direction:** Adapters depend on `@nextrush/core` / `@nextrush/types`; `@nextrush/core`, `@nextrush/router`, and `@nextrush/telemetry` (base entrypoint) must **never** import `node:*`, `Bun`, `Deno`, `process`, or runtime adapters.
- **No `any` in public types:** Strict TypeScript; untrusted headers (`traceparent`, `tracestate`, `baggage`) and user attributes enter as `unknown` / `string` and are validated at runtime.
- **No blanket dependencies in `nextrush` meta-package:** `@nextrush/otel` and `@nextrush/profiler` must remain optional installs so edge bundles never absorb `@opentelemetry/api` or profiler code unless opted in.
- **Conformance certification honesty:** Per `packages/adapters/conformance/src/certification.ts`, no runtime may be marked `full` for telemetry/profiling without executed behavioral assertions on that runtime.
- **Strict repo gates:** New packages must pass `pnpm validate:esm-only`, `pnpm validate:manifest-composition`, `pnpm validate:package-registry`, `pnpm validate:doc-links`, and `tsdown` builds.

---

## 5. Impact

### 5.1 Affected surface

| Package / Layer | Change type | Summary of impact |
|---|---|---|
| **`@nextrush/telemetry`** *(new)* | Public package | Portable metrics registry (`Uint32Array` histograms), cardinality guard, lifecycle tracer interface, W3C `traceparent`/`baggage`, PII redactor, Prometheus + AX JSON + SSE feed handlers, `telemetry/diagnostics` subpath for `diagnostics_channel` bridge. *(Superseded: the former `telemetry/worker` off-thread subpath was purged in `telemetry-worker-surface-purge` — see `M-03`.)* |
| **`@nextrush/otel`** *(new)* | Public package | `@opentelemetry/api` peer-dep bridge, lightweight OTLP/HTTP JSON (and optional Protobuf encoder) batch exporter, Exemplars, head/tier/error sampler, Deno `OTEL_DENO=true` interop, `@nextrush/cls` context manager adapter. |
| **`@nextrush/profiler`** *(new)* | Public package | Multi-runtime continuous/on-demand statistical profiler (`node:inspector/promises` + `node:v8` + `node:perf_hooks`, `bun:jsc`, Deno memory/inspector probe), heap-leak slope watchdog integrable with `@nextrush/health`, `.cpuprofile` & LLM-friendly Markdown/JSON summary formatter. |
| `@nextrush/types` | Additive types | Optional `TelemetryCapabilities` (or additive boolean flags on `RuntimeCapabilities`), `RouteTelemetryMeta` (`routeId`, `routePattern`), `TelemetryHook` / `StageEvent`, `TelemetryCapability` types. |
| `@nextrush/router` | Additive internal seam | Assign dense integer `routeId` (`0..N-1`, plus reserved `UNMATCHED_ROUTE_ID`) at route registration; pass/record matched `routeId` and `routePattern` on match result without allocating per request. |
| `@nextrush/runtime` | Additive detection | Populate telemetry/profiler capability probes in `detection.ts` / `profiles.ts`; reuse `wait-until.ts` for edge flush registration. |
| `@nextrush/core` | Additive hook seam | Single optional compiled lifecycle observer slot (omitted when unregistered — zero runtime call on default apps) capturing stage boundaries (`middleware`, `router`, `handler`, `flush`, `error`, `abort`). |
| `@nextrush/class` | Additive decorators + seam | Optional `@Span(name?, opts?)` and `@Metric(name, opts?)` decorators delegating to `@nextrush/telemetry` core primitives; per-stage observer emission around `guard → validate → interceptor(before) → handler → interceptor(after) → filter → onRequestEnd`. |
| `@nextrush/adapter-node`, `-bun`, `-deno`, `-edge`, `-serverless` | Additive adapter integration | Pass accurate ingress monotonic timestamp, propagate `ctx.signal` abort reason, wire `waitUntil` drain for edge/serverless flush, honor `reusePort` instance tagging. |
| `@nextrush/adapter-conformance` | New scenarios | Cross-runtime behavioral conformance tests verifying route normalization, abort cleanup, fail-closed baggage, capability reporting, and flush guarantees across Node, Bun, Deno, and `workerd`. |
| `nextrush` | Optional subpath docs/exports | Export `@nextrush/telemetry` types/helpers only if approved in `OQ-01`; keep `@nextrush/otel` and `@nextrush/profiler` strictly opt-in separate installs. |

### 5.2 Explicitly not affected

- `@nextrush/timer`, `@nextrush/logger`, `@nextrush/request-id`, `@nextrush/health`: Zero breaking changes; optional integration recipes only.
- `@nextrush/router` `GET`/`POST`/`QUERY` hot-path matching algorithms (DOD table and trie dispatch logic remain unchanged; only dense `routeId` read from already-matched route entry).
- `@nextrush/cors`, `@nextrush/csrf`, `@nextrush/body-parser`, `@nextrush/cookies`, `@nextrush/openapi`: No required API changes (they appear as named middleware spans automatically when wrapped by Tier 2 tracing).
- `@nextrush/adapter-nextjs`: No Next.js-specific route-handler signature changes; inherits standard `FetchAdapter` + `resolveGlobalWaitUntilContext()` flush semantics.
- Wire HTTP response behavior for normal clients: No headers are injected into client responses unless the user explicitly enables `serverTiming: true` or `exposeTraceIdHeader: true`.

### 5.3 Documentation impact

When approved and implemented (not during `Draft` phase):
- New package `README.md` (ASCII-only, no Mermaid) and `ARCHITECTURE.md` (with Mermaid diagrams) for `@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler` following `docs/templates/`.
- New ADR recording the accepted package boundary, worker-thread offload, and multi-tenant cardinality invariants under `docs/adr/runtime-adapters/`.
- OpenSpec delta/capability specification under `openspec/specs/`.
- `apps/website` docs: Concept page (3-tier observability & cardinality model), Guides (Prometheus + Grafana, OpenTelemetry Collector + Tempo/Jaeger, Multi-tenant SaaS Exemplars & Tail Sampling, Profiling on Node/Bun/Deno/Cloudflare), Reference pages, and Production operations guide (security, `baggage`, backpressure, eBPF interop).
- Update `docs/audits/03-gap-checklist.md` entries `T025–T028` once implemented and verified.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

| Problem (§3.2) | Root cause | Proposed mechanism |
|---|---|---|
| **1. Cardinality explosion** | Raw `ctx.path` and `tenant_id` in metric labels | Router-assigned dense `routeId` + `routePattern` (`UNMATCHED` for 404); strict low-cardinality label allowlist (`method`, `route`, `status`, bounded `tenant.tier`); hard `maxSeries` cap with overflow bucket + Exemplars linking buckets to `tenant.id` traces. |
| **2. Dropped-stream span/listener leaks** | Scattered `res.on('finish'/'close')` listeners | Single `try / finally` + `ctx.signal` (`AbortSignal`) lifecycle boundary at core/adapter exit; idempotent `finalizeOnce()` guard decrements `inFlight` and ends active span on flush, throw, timeout, or disconnect. |
| **3. ALS & monkey-patching overhead** | Blanket OTel auto-instrumentations + per-request `Span` alloc | Zero monkey-patching; optional `diagnostics_channel` behind `hasSubscribers`; explicit `ctx` slot as primary carrier (reuse existing `@nextrush/cls` slotted store only when ambient access is requested); no `Span` allocation for unsampled requests. |
| **4. Async context detachment / mode drift** | Separate Functional & Class hooks | One core observation hook serving both `app.*` and `@Controller`; `@Span()` / `@Metric()` wrap the exact same primitives as `withSpan()` / `recordMetric()`. |
| **5. Exporter backpressure & event-loop stalls** | Unbounded main-thread `BatchSpanProcessor` queues | Strict bounded queues (`maxQueueSize: 2048`, `maxExportBatchSize: 512`, `exportTimeoutMs: 5000`), drop-on-full with self-metrics, plus dedicated **Telemetry Worker Thread + `SharedArrayBuffer`** offloading serialization, redaction, gzip, and HTTP export off the request thread. |
| **6. Untrusted `baggage` & PII leaks** | Blind header forwarding & raw header/query capture | Fail-closed `baggage` (dropped at ingress unless allowlisted/trusted); default header denylist (`authorization`, `cookie`, `set-cookie`, `proxy-authorization`, `x-api-key`) and raw query-string suppression; pluggable redactor executed *in the worker thread* before export. |
| **7. Per-request CPU-cycle / deep profiling paradox** | Running 100% profiling or wrapping all JS functions | 3-tier split: Tier 1 cheap always-on metrics (`100%`), Tier 2 sampled lifecycle waterfall traces (`1–5%` routine + `100%` errors/slow/VIP), Tier 3 statistical CPU/heap sampling (`0.1–1%` or periodic canary window). |
| **8. Single-engine (V8-only) profiler lock-in** | Hardcoded `node:inspector` / `node:v8` calls | Runtime-negotiated driver architecture inside `@nextrush/profiler`: V8 driver (Node), JSC driver (`bun:jsc`, periodic — never per-scrape), Deno driver (`OTEL_DENO` aware), and explicit Edge/Tail-Consumer delegate result. |

### 6.2 Design overview

The architecture separates **collection frequency**, **package weight**, and **execution thread**:

1. **Three Visibility Tiers**
   - **Tier 1 — Always-On Metrics (100% of requests):** Dense fixed-bucket latency histograms (`p50`, `p95`, `p99`, `p99.9`, `max` computed on read/export, never on request), RPS/total counters, `inFlight` gauge, status buckets (`2xx`/`3xx`/`4xx`/`5xx` + optional exact code), request/response bytes, telemetry drop/overflow self-metrics, runtime gauges (event-loop lag via `monitorEventLoopDelay` where supported, RSS/heap snapshot on timer), and streaming AI metrics (TTFT histogram, chunk/token counters, aborted stream counter).
   - **Tier 2 — Sampled Distributed Traces (Waterfall):** Head-sampled routine traffic (e.g., `1%` prod, `100%` dev) combined with always-record hooks for `5xx` errors, slow `p99+` outliers (deferred/tail hint), and allowlisted `tenant.tier` values (e.g., `enterprise`). Records the exact **middleware & class pipeline call order**:
     `adapter.ingress → named middleware (cors, csrf, rate-limit, body-parser, validation, …) → router.match → [guard → validate → interceptor.before → handler / Controller.method → interceptor.after → exceptionFilter → onRequestEnd] → adapter.flush`, plus explicit child spans via `withSpan()` / `@Span()` for DB, cache, `fetch`, and domain workflows.
   - **Tier 3 — Sampled / On-Demand Profiling:** Periodic or triggered flamegraph CPU sampling, heap allocation profiles, GC pause summaries, and heap-growth slope leak watchdog (wiring degraded state into `@nextrush/health` `/readyz` when configured).

2. **Three Installable Packages (with Subpath Isolation)**
   - **`@nextrush/telemetry`** *(base: pure Web APIs, zero external deps)*
     - `@nextrush/telemetry` — core metrics, histograms, cardinality guard, W3C `traceparent`/`baggage`, `withSpan()`, middleware, `/_nextrush/metrics`, `/_nextrush/traces/stream`.
     - `@nextrush/telemetry/cls` — optional adapter binding telemetry slot into `@nextrush/cls` `clsMiddleware.slotted()`.
     - `@nextrush/telemetry/diagnostics` — optional `node:diagnostics_channel` (`tracingChannel`) publisher. *(Superseded: `@nextrush/telemetry/worker` was purged in `telemetry-worker-surface-purge` — see `M-03`.)*
   - **`@nextrush/otel`** *(peer dep: `@opentelemetry/api` `^1.9.0`)*
     - Bridges Tier 1 + Tier 2 to OpenTelemetry context, Exemplars, OTLP/HTTP JSON (zero extra deps) and optional Protobuf export, bounded batch processor, hybrid samplers, and Deno `OTEL_DENO=true` interop.
   - **`@nextrush/profiler`** *(runtime-specific optional drivers)*
     - `@nextrush/profiler` — capability-negotiated unified API (`createProfiler`), leak-slope watchdog, `/_nextrush/profile` guarded handler.
     - Internal lazy dynamic driver selection: `node` (`node:inspector/promises`, `node:v8`, `node:perf_hooks`), `bun` (`bun:jsc`), `deno` (`Deno.memoryUsage` + V8 probe), `edge` (explicit unsupported stub returning Tail Consumer guidance).

3. **In-House (Zero-Dep) vs External Standards / Peer Dependencies**

| Capability | Ownership | Rationale |
|---|---|---|
| Dense `Uint32Array` fixed-bucket histogram & counters | **In-house (zero deps)** | Hot-path control, `SharedArrayBuffer` layout compatibility, zero allocations, edge bundle safety. |
| W3C `traceparent` / `tracestate` / `baggage` parser | **In-house (zero deps)** | ~150 lines of strict, allocation-light, fail-closed parsing following W3C specs; avoids pulling `@opentelemetry/core` into edge bundles. |
| Prometheus / OpenMetrics text + AX JSON formatter | **In-house (zero deps)** | Simple deterministic text formatting; avoids `prom-client` (Node-only `v8`/`os`/`fs` deps). |
| OTLP/HTTP JSON exporter + bounded ring queue | **In-house in `@nextrush/otel`** | Uses standard Web `fetch` + `CompressionStream('gzip')`; works across Node, Bun, Deno, Cloudflare Workers, and Lambda without `grpc-js`. |
| OTel cross-library span interoperability | **External peer dep (`@opentelemetry/api`)** | Required so third-party DB clients (`pg`, Prisma, Drizzle, `undici`) attach child spans under NextRush's root span. |
| Full OTLP/gRPC or custom collector SDK pipelines | **External peer dep (user-supplied)** | Users with existing `@opentelemetry/sdk-node` pipelines plug `@nextrush/otel` directly into the global OTel `TracerProvider` / `MeterProvider`. |
| Runtime CPU / Heap sampling | **Built-in runtime APIs** | Uses engine-native APIs (`node:inspector/promises`, `node:v8`, `bun:jsc`, `Deno`) — zero native C++ N-API addons to break cross-platform installs. |

### 6.3 Scope of the proposal

- **In scope:** Core/router/class instrumentation seams, `RuntimeCapabilities` telemetry/profiler flags, all three package contracts, Worker Thread + `SharedArrayBuffer` design, multi-runtime profiling matrix, HTTP/SSE dashboard feed contracts, security/redaction policy, eBPF interop contract, and adversarial test plan.
- **Out of scope:** Implementation code during Draft review, browser UI rendering (`OUT-01`), OTLP/gRPC client bundling, and vendor-proprietary APM agents (Datadog `dd-trace`, New Relic, Dynatrace).

### 6.4 Solution-space evaluation

| Candidate | Hot-path cost | Edge bundle safety | OTel ecosystem interop | Security / privilege isolation | Complexity | Verdict |
|---|---|---|---|---|---|---|
| **A. 3 packages** (`telemetry` + `otel` + `profiler`) | Lowest (Tier 1 dense typed arrays, no OTel import) | **Best** (pure Web core, optional peers) | **Full** via `@nextrush/otel` (`@opentelemetry/api`) | **Best** (`node:inspector` isolated in separate install) | Moderate (3 cohesive units) | **Selected** |
| **B. 2 packages** (`telemetry` with built-in OTel + `profiler`) | Low, but drags OTel type/shim surface into basic metrics users | Worse if `@opentelemetry/api` is non-optional | Full | Good | Lower package count | Alternative (§9.1, OQ-01) |
| **C. 1 monolithic package** (`@nextrush/observability` w/ subpaths) | Low if tree-shaken properly | Risky (bundlers & scanners flag `node:inspector` in manifest) | Full | Poor (privileged profiler ships in `node_modules` by default) | Lowest package count, highest internal coupling | Rejected (§9.1) |
| **D. Thin wrapper over `@opentelemetry/sdk-node`** | Poor (Node-centric, higher allocs, heavy deps) | **Fails** (Node-only APIs crash edge isolates) | Full | N/A | Low code, poor fit | Rejected (§9.2) |
| **E. Status quo** (`@nextrush/timer` + `@nextrush/logger`) | Low | Good | None | N/A | Zero | Rejected (§9.5) |

---

## 6a. Trade-offs

| Gain | Cost / sacrifice | Why acceptable |
|---|---|---|
| True zero-alloc Tier 1 histograms with fixed `Uint32Array` buckets | Approximate quantiles (bucket width quantization error, typically `±5–10%` depending on log-linear bucket layout) rather than exact per-request latency sorting | Standard across Prometheus, HDR Histogram, and OTel exponential histograms; exact per-request storage requires `O(requests)` memory and crashes under sustained load. |
| Off-thread Telemetry Worker + `SharedArrayBuffer` | Adds 1 background thread (`~10–30 MB` RSS overhead per worker isolate in V8/JSC) and `SharedArrayBuffer` header/setup complexity | Keeps p99 HTTP tail latency insulated from JSON/Prometheus/OTLP serialization, regex PII redaction, gzip compression, and slow collector sockets; strictly opt-in or auto-disabled on small/edge deployments. |
| Strict low-cardinality metric guardrails + overflow bucket | Engineers cannot query per-`tenant_id` latency directly in Prometheus `sum by (tenant_id)` | Prevents catastrophic 25M-series OOM outages. Per-tenant root-cause debugging works via Tier 2 Traces + Exemplars + Logs (`tenant.id` attribute). |
| No arbitrary inner JS function span wrapping | Tier 2 trace waterfalls stop at middleware, class lifecycle stages, and explicit `withSpan()` / `@Span()` boundaries | Preserves JIT inlining and predictable throughput. Deep function flamegraphs belong to Tier 3 statistical profiling. |
| Fail-closed `baggage` policy | Existing multi-service stacks relying on unauthenticated external `baggage` headers must explicitly configure `baggage.allowKeys` + `trustInbound` | Eliminates spoofed tenant routing, cross-tenant poisoning, and header-size DoS by default. |
| Drop-on-full bounded export queues | Telemetry gaps can occur during extreme collector outages or DDoS bursts | Preserves availability of the production application; gaps are made visible via `nextrush_telemetry_dropped_*_total` self-metrics rather than hidden. |

---

## 7. Architecture

### 7.1 Current architecture (before)

Today, requests pass through adapters, middleware, router, and handlers with **no shared telemetry context, no normalized `routePattern`/`routeId` exposed to middleware, no class stage hooks, and no bounded async export pipeline**:

```mermaid
flowchart LR
    Client["HTTP Client"] --> Adapter["Runtime Adapter (Node / Bun / Deno / Edge / Serverless)"]
    Adapter --> Mw["User Middleware (timer, logger, request-id - isolated)"]
    Mw --> Router["@nextrush/router (matches route; routePattern not exposed)"]
    Router --> Pipe["Handler OR @Controller (black-box guard/interceptor/filter)"]
    Pipe --> Resp["HTTP Response"]
    Mw -. "raw ctx.path only (cardinality risk)" .-> UserMetric["Ad-hoc User Metrics / Raw OTel SDK"]
```

### 7.2 Proposed architecture (after)

#### System topology & multi-threaded off-thread pipeline

```mermaid
flowchart LR
    Client["HTTP Client"] --> Adapter["Runtime Adapter (t0 monotonic clock + ctx.signal)"]
    Adapter --> Ingress["W3C traceparent Parse + Fail-Closed Baggage"]
    Ingress --> Carrier["Primary ctx Slot (+ optional @nextrush/cls SlottedView)"]
    Carrier --> Router["@nextrush/router (returns dense routeId + routePattern)"]
    Router --> Core["@nextrush/core Pipeline (Functional OR @Controller Class)"]
    Core -->|"try/finally + abort guard"| Finalize["finalizeOnce() Single Exit Point"]

    Finalize -->|"Tier 1 (100% reqs, 0-alloc)"| SAB["SharedArrayBuffer Counters + Uint32Array Histograms"]
    Finalize -->|"Tier 2 (Sampled / 5xx / p99+ / VIP)"| Ring["Bounded SPSC Ring Buffer (drop-on-full)"]
    Core -. "hasSubscribers boolean gate" .-> Diag["diagnostics_channel / eBPF Interop"]

    SAB -->|"Node / Bun / Deno"| Worker["Telemetry Worker Thread (off main event loop)"]
    Ring -->|"Node / Bun / Deno"| Worker
    Worker --> Redact["PII Redaction + Formatting + gzip"]
    Redact --> OTLP["OTLP/HTTP Collector (Tail Sampling + Routing)"]
    Redact --> Feeds["/_nextrush/metrics (Prom + AX JSON) & /_nextrush/traces/stream (SSE)"]

    SAB -->|"Edge / Serverless fallback"| WaitUntil["FetchContext.waitUntil() Bounded Batch Flush"]
    Ring -->|"Edge / Serverless fallback"| WaitUntil
    WaitUntil --> OTLP

    Prof["@nextrush/profiler (Tier 3: V8 / bun:jsc / Deno / Edge Stub)"] -->|"Periodic or On-Demand"| Feeds
    Prof -->|"Heap leak slope alert"| Health["@nextrush/health (/readyz degradation)"]
```

#### Unified request lifecycle waterfall & leak-proof abort sequence

```mermaid
sequenceDiagram
    autonumber
    participant C as HTTP Client
    participant A as Runtime Adapter
    participant T as "@nextrush/telemetry Core Hook"
    participant M as Named Middleware Chain
    participant R as "@nextrush/router"
    participant K as "@nextrush/class / Handler"
    participant W as Worker Thread / waitUntil

    C->>A: HTTP Request (traceparent?, baggage?)
    A->>T: onRequestStart(ctx, t0)
    T->>T: Validate traceparent; drop untrusted baggage
    T->>T: Atomics.add(inFlight, +1); evaluate head sampler
    T->>M: Execute cors -> csrf -> rate-limit -> body-parser -> validation
    M->>R: Match request target
    R-->>T: routeId (uint16) + routePattern (or UNMATCHED)
    T->>K: Execute handler (or guard -> validate -> interceptor -> method -> filter)
    alt Normal completion or handled error
        K-->>T: Response settled (status, bytes)
    else Client disconnect / mid-stream abort
        C--xA: TCP reset / stream cancel
        A->>T: ctx.signal abort event (status class = aborted / 499)
    end
    Note over T: try/finally -> finalizeOnce() guaranteed exactly once
    T->>T: Atomics.add(inFlight, -1)
    T->>T: Record Uint32Array histogram bucket[routeId, methodId, statusClass]
    opt Sampled OR 5xx OR duration >= slowThresholdMs OR VIP tier
        T->>W: Enqueue compact span record into bounded SPSC ring (drop if full)
    end
    A-->>C: HTTP Response (flushed without waiting for export)
    W--)W: Off-thread PII redaction, compression, OTLP/HTTP batch push
```

### 7.3 Architecture rationale

- **Why a single core exit point instead of middleware wrapping:** Middleware wraps `await next()`, which can miss adapter-level timeouts (`504`), early body-size rejections (`413`), and mid-stream socket resets after headers flush. Anchoring `inFlight` and span completion to the adapter/core `try / finally` + `ctx.signal` eliminates an entire class of listener and gauge leaks.
- **Why explicit `ctx` slot first, `@nextrush/cls` second:** `ctx` is available on 100% of runtimes with zero `node:async_hooks` dependency and zero ALS lookup cost. `@nextrush/cls` integrates cleanly via `@nextrush/telemetry/cls` for deeply nested service layers that don't thread `ctx` (e.g., `@Injectable()` repositories in Class mode).
- **Why `SharedArrayBuffer` + Telemetry Worker Thread:** Under `100–1,000+` concurrent requests in Node.js or Bun, serializing Prometheus text for 500 routes, running PII regex redactors across span attributes, gzip-compressing OTLP batches, and writing to slow TLS sockets on the single HTTP event loop directly causes p99 tail-latency spikes. Moving all post-recording work to a dedicated worker core decouples HTTP responsiveness from observability load.
- **Why `routeId` integer indexing:** Hashing a string tuple `(method, routePattern, statusClass)` on every request creates string concatenation allocations and map probes. Pre-assigning dense `uint16` `routeId` indices at startup turns the hot-path metric increment into an `O(1)` typed-array offset calculation.

### 7.4 Architecture quality review

- **Coupling & cohesion:** High cohesion per package (`telemetry` = collection & local feeds, `otel` = OTel protocol & API interop, `profiler` = runtime engine sampling). Zero circular dependencies.
- **Dependency direction:** Strictly inward:
  `@nextrush/profiler` → `@nextrush/types`, `@nextrush/runtime`  
  `@nextrush/otel` → `@nextrush/telemetry`, `@nextrush/types`, *(peer)* `@opentelemetry/api`  
  `@nextrush/telemetry` → `@nextrush/types`, *(optional subpath)* `@nextrush/cls`  
  `@nextrush/core` / `@nextrush/router` → `@nextrush/types` only (defines tiny hook interface; never imports `@nextrush/telemetry`).
- **Replaceability:** Any adapter, exporter, sampler, or runtime profiler driver is swappable via narrow TypeScript interfaces.

---

## 7a. Architecture Invariants

1. **INV-01 (No telemetry, no tax):** When `telemetry` is not configured on an `Application`, `core` compiles the exact same pipeline as today with zero per-request hook calls or context allocations.
2. **INV-02 (No raw URLs in metrics):** `ctx.path` and `ctx.url` MUST NEVER be written into a Tier 1 metric label. Unmatched routes ALWAYS map to the single sentinel `UNMATCHED` (`routeId = 0`).
3. **INV-03 (Exactly-once finalization):** For every request where `onRequestStart` runs, `finalizeOnce` runs **exactly once**, regardless of sync throw, async reject, non-`Error` throw, streaming abort (`ctx.signal`), or adapter deadline timeout. `inFlight` returns to `0` when the server is idle.
4. **INV-04 (Fail-open app availability):** A full export queue, crashed telemetry worker thread, unreachable OTLP collector, throwing custom redactor, or failing profiler driver MUST NEVER abort or return `500` on an application HTTP request.
5. **INV-05 (Fail-closed inbound `baggage`):** Untrusted external `baggage` headers MUST NEVER be automatically propagated to downstream services or injected into span attributes unless explicitly allowlisted and trusted by policy.
6. **INV-06 (Zero Node-only imports in portable base):** Importing `@nextrush/telemetry` (default entrypoint) in a pure Web isolate (no `node:*`, no `process`, no `Bun`, no `Deno`) MUST succeed with zero polyfills.
7. **INV-07 (No false runtime profiling claims):** Unsupported runtime profiling operations MUST return an explicit typed `{ supported: false, reason, runtime, recommendation }` status rather than silently returning zeros or throwing unhandled runtime errors.
8. **INV-08 (Bounded memory ceiling):** Metric series count, SPSC ring capacity, span batch queue, SSE subscriber buffers, and Exemplar slots MUST each have finite, compile/init-time configured caps.

---

## 8. Detailed Design

### 8.1 Public API / contract

*All code snippets in §8.1 are `Proposed` contracts pending RFC approval.*

#### Core / Router / Types additive seam (`@nextrush/types`)

```typescript
// Label: Proposed
export const UNMATCHED_ROUTE_ID = 0;
export const UNMATCHED_ROUTE_PATTERN = 'UNMATCHED';

export interface RouteTelemetryMeta {
  readonly routeId: number;
  readonly routePattern: string;
  readonly methodId: number;
}

export interface TelemetryCapabilities {
  readonly diagnosticsChannel: boolean;
  readonly eventLoopDelay: boolean;
  readonly v8Profiler: boolean;
  readonly jscProfiler: boolean;
  readonly nativeOtelEnv: boolean;
  readonly waitUntil: boolean;
} // Superseded: workerOffload and sharedArrayBuffer were removed in execution-boundary-adr-caps / telemetry-worker-surface-purge.

export type PipelineStage =
  | 'adapter.ingress'
  | 'middleware'
  | 'router.match'
  | 'class.guard'
  | 'class.validate'
  | 'class.interceptor.before'
  | 'handler'
  | 'class.interceptor.after'
  | 'class.filter'
  | 'class.onRequestEnd'
  | 'stream.firstChunk'
  | 'adapter.flush';

export interface TelemetryObserver {
  onRequestStart(ctx: Context, startNs: number): unknown;
  onRouteMatched?(token: unknown, meta: RouteTelemetryMeta): void;
  onStageStart?(token: unknown, stage: PipelineStage, name: string): unknown;
  onStageEnd?(token: unknown, stageToken: unknown, error?: unknown): void;
  onStreamFirstToken?(token: unknown, ttftMs: number): void;
  onStreamTokens?(token: unknown, count: number): void;
  onRequestEnd(
    token: unknown,
    statusCode: number,
    reqBytes: number,
    resBytes: number,
    aborted: boolean,
    error?: unknown,
  ): void;
}
```

#### `@nextrush/telemetry` public API

```typescript
// Label: Proposed
export type TenantTier = string;

export interface BaggagePolicy {
  /** Default: false — drop all inbound baggage headers. */
  readonly acceptInbound?: boolean;
  /** Optional predicate to trust only internal/mesh peers. */
  readonly isTrustedRequest?: (ctx: Context) => boolean;
  /** Explicit allowlist of baggage keys when acceptInbound is true. */
  readonly allowKeys?: readonly string[];
  /** Hard byte cap per header (default: 1024) and max entries (default: 8). */
  readonly maxBytes?: number;
  readonly maxEntries?: number;
}

export interface RedactionOptions {
  /** Lowercase header names never captured. Defaults include authorization, cookie, set-cookie, proxy-authorization, x-api-key. */
  readonly denyHeaders?: readonly string[];
  /** Capture query string? Default: false (prevents token/PII leakage). */
  readonly captureQueryString?: boolean;
  /** Optional custom attribute scrubber (runs in worker thread when worker offload is active). */
  readonly redactAttribute?: (key: string, value: unknown) => unknown;
}

export interface CardinalityOptions {
  /** Maximum active metric label series before routing to overflow bucket. Default: 1000. */
  readonly maxSeries?: number;
  /** Bounded enum of tenant tiers allowed on metrics (e.g. ['free', 'pro', 'enterprise']). */
  readonly allowedTenantTiers?: readonly TenantTier[];
  /** Extract tenant tier (low cardinality) — never return raw tenantId here. */
  readonly resolveTenantTier?: (ctx: Context) => TenantTier | undefined;
  /** Warn loudly in non-production when suspicious high-cardinality keys (tenantId, userId, email, id) are passed. */
  readonly warnHighCardinalityKeys?: boolean;
}

export interface SamplingOptions {
  /** Routine 2xx/3xx/4xx head sample ratio in [0, 1]. Default: 1.0 in dev, 0.01 in production. */
  readonly ratio?: number;
  /** Always retain traces ending in 5xx or unhandled error (bounded by errorSampleCapPerSec). Default: true. */
  readonly alwaysSampleErrors?: boolean;
  /** Token-bucket cap for error-storm trace sampling per second. Default: 100. */
  readonly errorSampleCapPerSec?: number;
  /** Always retain traces whose duration meets/exceeds this threshold (ms). Default: 500. */
  readonly slowRequestThresholdMs?: number;
  /** Tenant tiers always sampled at 100% (e.g. ['enterprise']). */
  readonly alwaysSampleTiers?: readonly TenantTier[];
  /** Optional sampled per-request CPU time proxy (injected runtime clock callback on sampled traces only). Default: false. */
  readonly captureSampledCpuTime?: boolean;
}

// Superseded — removed in telemetry-worker-surface-purge (see M-03).
// Superseded: original TransportOptions interface retired; L1 telemetry runs strictly inline.
export interface TransportOptions { // Superseded — removed in telemetry-worker-surface-purge (see M-03).
  readonly mode?: 'auto' | 'inline' | 'worker' | 'shared-worker-pool'; // Superseded
  readonly maxQueueSize?: number; // Superseded
  readonly maxQueueBytes?: number; // Superseded
  readonly maxExportBatchSize?: number; // Superseded
  readonly scheduleDelayMs?: number; // Superseded
  readonly exportTimeoutMs?: number; // Superseded
  readonly ringBufferBytes?: number; // Superseded
}

export interface TelemetryOptions {
  readonly serviceName: string;
  readonly serviceVersion?: string;
  readonly environment?: string;
  /** Pre-allocate route histogram capacity (auto-sized from compiled router when installed via app.use). Default: 256. */
  readonly maxRoutes?: number;
  /** Custom histogram bucket upper bounds in ms. Default: 24 log-linear buckets [0.5 .. 30_000]. */
  readonly bucketsMs?: readonly number[];
  /** Record individual named middleware stages on sampled Tier 2 traces. Default: true. */
  readonly traceMiddleware?: boolean;
  /** Emit W3C Server-Timing header on responses. Default: false. */
  readonly serverTiming?: boolean;
  /** Attach X-Trace-Id header to responses. Default: false. */
  readonly exposeTraceIdHeader?: boolean;
  readonly cardinality?: CardinalityOptions;
  readonly sampling?: SamplingOptions;
  readonly baggage?: BaggagePolicy;
  readonly redaction?: RedactionOptions;
  // Superseded: removed in telemetry-worker-surface-purge (see M-03).
  readonly transport?: TransportOptions; // Superseded — removed in telemetry-worker-surface-purge (see M-03).
  readonly sinks?: readonly TelemetrySink[];
}

export interface TelemetryInstance {
  readonly observer: TelemetryObserver;
  /** Register routes/middleware & lifecycle hooks on a NextRush app. */
  middleware(): Middleware;
  /** Read a deterministic, AX-first JSON metrics snapshot. */
  snapshot(): TelemetrySnapshot;
  /** Render Prometheus / OpenMetrics text exposition (with optional Exemplars). */
  toPrometheus(options?: { readonly openMetrics?: boolean; readonly exemplars?: boolean }): string;
  /** Route handler serving /_nextrush/metrics (content-negotiated JSON or Prometheus). */
  metricsHandler(options?: EndpointAuthOptions): RouteHandler;
  /** Route handler serving /_nextrush/traces/stream (bounded SSE feed of sampled waterfalls). */
  traceStreamHandler(options?: EndpointAuthOptions & { readonly maxClients?: number }): RouteHandler;
  /** Explicit functional child span helper. */
  withSpan<T>(
    name: string,
    fn: (span: ActiveSpan) => T | Promise<T>,
    options?: SpanOptions,
  ): Promise<T>;
  /** Explicit bounded custom metric helpers (guarded by maxSeries). */
  counter(name: string, options?: CustomMetricOptions): BoundedCounter;
  histogram(name: string, options?: CustomMetricOptions): BoundedHistogram;
  gauge(name: string, options?: CustomMetricOptions): BoundedGauge;
  /** Flush pending queues gracefully during OnShutdown or waitUntil. */
  flush(timeoutMs?: number): Promise<FlushResult>;
  /** Terminate worker thread and release buffers on shutdown. */
  shutdown(): Promise<void>;
}

export function createTelemetry(options: TelemetryOptions): TelemetryInstance;
export function telemetry(options: TelemetryOptions): Middleware;
```

#### `@nextrush/otel` public API

```typescript
// Label: Proposed
export interface OtelSinkOptions {
  readonly endpoint: string;
  readonly headers?: Readonly<Record<string, string>>;
  /** 'http/json' uses zero external protobuf deps; 'http/protobuf' enables compact binary encoding. */
  readonly protocol?: 'http/json' | 'http/protobuf';
  readonly compression?: 'gzip' | 'none';
  readonly resourceAttributes?: Readonly<Record<string, string | number | boolean>>;
  /** Bridge into global @opentelemetry/api TracerProvider / ContextManager for 3P library interop (e.g. pg, undici). */
  readonly bridgeOtelApi?: boolean;
  /** When OTEL_DENO=true is detected, enrich ambient Deno span instead of opening a duplicate root span. Default: 'enrich'. */
  readonly denoNativeInterop?: 'enrich' | 'replace' | 'off';
  /** Include Exemplars on exported histogram data points. Default: true. */
  readonly exemplars?: boolean;
}

export function createOtelSink(options: OtelSinkOptions): TelemetrySink;
```

#### `@nextrush/profiler` public API

```typescript
// Label: Proposed
export type ProfilerUnsupportedReason =
  | 'EPHEMERAL_EDGE_ISOLATE'
  | 'RUNTIME_API_UNAVAILABLE'
  | 'DISABLED_IN_PRODUCTION';

export interface ProfilerResult<T> {
  readonly supported: boolean;
  readonly runtime: Runtime;
  readonly driver: 'node-v8' | 'bun-jsc' | 'deno-v8' | 'none';
  readonly reason?: ProfilerUnsupportedReason;
  readonly recommendation?: string;
  readonly data?: T;
}

export interface LeakWatchdogOptions {
  /** Sample interval in ms (never per-request). Default: 30_000. */
  readonly intervalMs?: number;
  /** Consecutive samples with positive post-GC/baseline heap slope before firing. Default: 5. */
  readonly consecutiveIncreases?: number;
  /** Minimum MiB/min growth slope to flag as suspected leak. Default: 5. */
  readonly slopeThresholdMiBPerMin?: number;
  readonly onLeakSuspected?: (report: HeapSlopeReport) => void;
}

export interface ProfilerOptions {
  /** Must explicitly opt in for production (guards against accidental prod exposure). Default: false in prod. */
  readonly allowInProduction?: boolean;
  /** Maximum single capture duration in ms to bound CPU impact. Default: 30_000. */
  readonly maxCaptureDurationMs?: number;
  /** Minimum cooldown between on-demand captures in ms. Default: 60_000. */
  readonly cooldownMs?: number;
  readonly leakWatchdog?: LeakWatchdogOptions;
}

export interface ProfilerInstance {
  readonly capabilities: TelemetryCapabilities;
  captureCpuProfile(options?: {
    readonly durationMs?: number;
    readonly format?: 'cpuprofile' | 'summary-json' | 'markdown';
  }): Promise<ProfilerResult<CpuProfilePayload>>;
  captureHeapSummary(): Promise<ProfilerResult<HeapSummaryPayload>>;
  /** Compatible with @nextrush/health CheckFn ((signal?: AbortSignal) => boolean) for /readyz degradation. */
  healthCheck(): (signal?: AbortSignal) => boolean;
  /** Rich diagnostic report explaining heap-slope state. */
  heapSlopeReport(): HeapSlopeReport;
  /** Guarded HTTP route handler for /_nextrush/profile (requires explicit authorize callback in production). */
  handler(options: EndpointAuthOptions): RouteHandler;
  dispose(): Promise<void>;
}

export function createProfiler(options?: ProfilerOptions): ProfilerInstance;
```

#### `@nextrush/class` additive decorators

```typescript
// Label: Proposed
@Span(name?: string, options?: { readonly attributes?: Readonly<Record<string, string | number | boolean>> })
@Metric(name: string, options?: { readonly kind?: 'counter' | 'histogram'; readonly recordDuration?: boolean })
```

Both decorators are resolved at controller route-compilation time (`route-compiler.ts`) and wrap the method using the exact same `withSpan()` / bounded metric helper as Functional mode.

#### Dashboard / AX-First HTTP & SSE Feed Contract

All internal endpoints are **opt-in** (never auto-mounted globally without caller registration) and **require an explicit `authorize(ctx)` callback when `NODE_ENV === 'production'`** (failing fast at startup with an actionable error code `TELEMETRY_ENDPOINT_UNPROTECTED` if omitted in production, unless `allowUnauthenticatedInProduction: true` is explicitly set for loopback/private sidecar scrapes).

| Endpoint (recommended convention) | Format | Consumer | Security / Bound |
|---|---|---|---|
| `GET /_nextrush/metrics` | Prometheus / OpenMetrics `text/plain` (`Accept` header) or JSON (`?format=json` / `Accept: application/json`) | Prometheus, Grafana Agent, Datadog, AI agents | Low-cardinality only; optional Exemplars; read-only snapshot from typed arrays. |
| `GET /_nextrush/traces/stream` | `text/event-stream` (SSE) emitting sampled `TraceWaterfallEvent` JSON frames | Local dev dashboard, future inspector UI, live `curl`/agent tailing | `maxClients` cap (default `4`), per-client bounded ring (`64` events, drops oldest), already PII-redacted. |
| `POST /_nextrush/profile` | JSON (`summary-json`), `.cpuprofile`, or LLM-friendly `markdown` | Canary SRE workflow, CI profiler, AI performance agent | Single-flight mutex (only 1 active capture at a time), `maxCaptureDurationMs`, `cooldownMs`, mandatory prod auth. |

Example `TelemetrySnapshot` JSON shape (`Proposed`, AX-first):

```json
{
  "schemaVersion": "1.0",
  "service": { "name": "erp-api", "version": "2.4.0", "runtime": "node", "platform": null },
  "capturedAt": "2026-12-06T11:00:00.000Z",
  "uptimeSeconds": 84210,
  "process": { "inFlight": 142, "eventLoopLagP99Ms": 1.8, "rssBytes": 198426624, "heapUsedBytes": 92143616 },
  "selfTelemetry": {
    "transportMode": "worker",
    "workerHealthy": true,
    "droppedSpansTotal": 0,
    "droppedEventsTotal": 0,
    "cardinalityOverflowTotal": 0,
    "activeSeries": 318,
    "maxSeries": 1000
  },
  "routes": [
    {
      "method": "QUERY",
      "route": "/api/v1/tenants/:tenantId/invoices/search",
      "tenantTier": "enterprise",
      "requestsTotal": 482190,
      "errors5xxTotal": 12,
      "abortedTotal": 3,
      "latencyMs": { "p50": 4.2, "p95": 18.6, "p99": 41.3, "p999": 112.0, "max": 248.7 },
      "exemplar": { "traceId": "4bf92f3577b34da6a3ce929d0e0e4736", "spanId": "00f067aa0ba902b7", "durationMs": 44.1 }
    }
  ]
}
```

### 8.2 Internal components and responsibilities

1. **`RouteTable` (`@nextrush/telemetry`):** Maps dense integer `routeId` (`0..maxRoutes-1`) to immutable `{ routePattern, methodName }` descriptors registered at startup. Slot `0` is always `UNMATCHED`.
2. **`HistogramBank` (`@nextrush/telemetry`):** Contiguous `Uint32Array` (and `Float64Array` for `sumMs` / `maxMs`) indexed strictly by `(routeId, statusClass, tierIndex)` using plain non-atomic single-writer writes on the HTTP thread, plus optional service-global HDR histogram (`9.5 KiB` at `sig_digits: 2`, `68.0 KiB` at `sig_digits: 3`). Zero heap allocation per `record()`.
3. **`CardinalityGuard` (`@nextrush/telemetry`):** Validates custom metric label keys and tracks active unique series up to `maxSeries`. Redirects excess series to `{ __overflow__: "true" }` (`otel.metric.overflow=true` in OTLP). Warns in dev on denylisted key names (`tenantId`, `tenant_id`, `userId`, `user_id`, `email`, `ip`, `requestId`, `sessionId`, `orderId`).
4. **`TraceContextCodec` (`@nextrush/telemetry`):** Strict W3C `traceparent` parser (`00-<32hex>-<16hex>-<2hex>`, rejecting all-zero trace/span IDs), `tracestate` passthrough cap, and fail-closed `baggage` parser.
5. **~~`RingBufferTransport` (`@nextrush/telemetry/worker`)~~ *(Superseded — purged in `telemetry-worker-surface-purge`, see `M-03`)*:** Previously managed the `SharedArrayBuffer` SPSC binary ring buffer and Telemetry Worker Thread; L1 telemetry now runs strictly inline.
6. **`PiiRedactor` (`@nextrush/telemetry`):** Strips disallowed headers, suppresses query strings, truncates oversized attributes (`maxAttributeValueLength: 1024`), and runs optional user redactor hooks *inside the worker thread* when offload is active (with `try/catch` fail-closed replacement `"[REDACTED_ERROR]"`).
7. **`OtelBridge` & `OtlpHttpExporter` (`@nextrush/otel`):** Converts internal `SpanRecord` / `HistogramSnapshot` batches into OTLP/HTTP JSON (or optional Protobuf), attaches Exemplars, compresses with Web `CompressionStream('gzip')`, and syncs active span context with `@opentelemetry/api` if `bridgeOtelApi: true`.
8. **`ProfilerDriverRegistry` (`@nextrush/profiler`):** Lazily loads the single matching runtime driver (`node-v8`, `bun-jsc`, `deno-v8`, or `edge-none`) based on `RuntimeCapabilities`.

### 8.3 Execution / lifecycle flow

#### What Tier 1, Tier 2, and Tier 3 show for a real request

| Question an engineer or agent asks | Visibility tier | Exact signal provided | Runs on what % of traffic? |
|---|---|---|---|
| *"How many requests/sec, error rate, and p99 latency per endpoint right now?"* | **Tier 1 (Metrics)** | Dense histogram (`p50`/`p95`/`p99`/`p99.9`/`max`), RPS, `inFlight`, status classes, req/res bytes, AI TTFT & tokens | **100%** |
| *"Which middleware ran first, in what exact order, and how many ms did `body-parser`, `@UseGuard`, `@UseInterceptor`, controller, and DB take?"* | **Tier 2 (Traces)** | Ordered waterfall of parent/child spans: `adapter.ingress` → `cors` → `csrf` → `rate-limit` → `body-parser` → `validation` → `router.match` → `class.guard` → `class.validate` → `class.interceptor.before` → `handler` → `withSpan('db.query')` → `class.interceptor.after` → `class.filter` → `class.onRequestEnd` → `adapter.flush` | **Sampled** (`1–5%` prod default + `100%` errors, slow `p99+`, VIP tiers; `100%` dev) |
| *"Which exact internal un-annotated JavaScript helper function burned CPU or allocated 50 MB inside my handler?"* | **Tier 3 (Profiler)** | Statistical CPU flamegraph (`.cpuprofile` / Markdown top-frames), heap allocation call tree, GC pause summary, leak slope | **0.1–1% / periodic canary window or on-demand** |
| *"How many CPU cycles did this single request use?"* | **Tier 2 (optional proxy) + Tier 3** | Hardware `RDTSC` cycle counters are **not** portable across JS engines or async interleaving (`OUT-03`). When `captureSampledCpuTime: true` on Node/Bun, sampled spans record synchronous thread CPU time delta (`process.cpuUsage()` / `threadCpuUsage()` in `µs` — explicitly labeled as *shared-thread approximate user+system µs*, excluding awaited I/O). Accurate attribution comes from Tier 3 sampling flamegraphs. | **Sampled only (opt-in)** |

### 8.4 Data structures and state ownership

- **Main-thread ownership vs Worker-thread ownership:**
  - `HistogramBank` `SharedArrayBuffer` is allocated once at `createTelemetry()` initialization.
  - Main HTTP thread updates bucket counters via plain non-atomic `u32View[idx] += 1` (single-writer HTTP thread — avoids `LOCK XADD` / `dmb ish` barrier overhead in both inline and worker modes; worker reads snapshots periodically and SPSC ring uses amortized batch `Atomics.store` + worker-side `Atomics.wait` / main-thread `Atomics.waitAsync` only).
  - *(Superseded — purged in `telemetry-worker-surface-purge`, see `M-03`)* ~~`SPSC Ring Buffer` (`SharedArrayBuffer`, default `1 MiB` power-of-2; `N : 1` `shared-worker-pool` allocates disjoint rings per HTTP worker thread)~~: L1 telemetry runs strictly inline.
    - Header stride (bytes `0..stride*2-1`): `writeHead` (`Int32Array[0]`) and `readTail`/`droppedCount`/`workerHeartbeatMs` separated by benchmarked cache-line padding (`0 | 64 | 128` B; never blindly assumed).
    - Payload region (bytes `128..ringBufferBytes`): length-prefixed binary `SpanRecord` frames encoded directly into `Uint8Array` (traceId 16B, spanId 8B, parentSpanId 8B, routeId 2B, status 2B, flags 1B, startNs 8B, durationNs 8B, compact UTF-8 stage/attribute blob). If remaining ring space `< frameLen`, **increment `droppedCount` atomically and return immediately** (wait-free, never blocks the event loop).
- **Memory footprint math (Tier 1 `HistogramBank`, illustrative):**
  - Default `24` latency buckets (`Uint32Array`, `96 B`, where the final `+Inf` bucket gives cumulative `count` or wraps via monotonic deltas) + `4` 64-bit accumulators (`sumMs`, `maxMs`, `reqBytes`, `resBytes` = `32 B`) = **`128 bytes`** per slot (2 × 64-byte CPU cache lines, zero alignment padding waste).
  - `5` status classes (`2xx`, `3xx`, `4xx`, `5xx`, `aborted`) × `4` tenant tiers (`default`, `free`, `pro`, `enterprise`) = `20` slots per route.
  - For `256` routes: `256 × 20 × 128 B = 655,360 B (~640 KiB)` total static memory.
  - For `1,024` routes: `1,024 × 20 × 128 B = 2.5 MiB` total static memory — **zero GC scanning pressure** because it lives in a single flat typed array!
- **Deferred slow-request capture (`slowRequestThresholdMs`):**
  - For unsampled requests when `alwaysSampleErrors` or `slowRequestThresholdMs` is enabled, store a **tiny pre-allocated reusable stage scratchpad** (or only record root request metadata `startNs`, `routeId`, `traceId`, `status`, `durationMs` on exit — zero per-stage span allocations for routine fast requests). Full child-stage spans are emitted on head-sampled requests; unexpected slow/error unsampled requests emit a **synthetic single-span anomaly trace** (or trigger adaptive short-window sampling uplift for that `routeId`) so routine 99% requests keep near-zero overhead. *(Clarifies the exact cost/fidelity boundary!)*

### 8.5 Error handling and failure semantics

- **Full ring buffer / export queue:** Drop newest span record immediately; increment `droppedSpansTotal` (and emit rate-limited warning at most once per 60 seconds). Never throw into application handler.
- **Worker thread crash or stall:** Detect via `worker.on('exit')` / missed heartbeat (`> 3 × scheduleDelayMs`). Mark `workerHealthy: false`, increment `workerRestartsTotal`, respawn with exponential backoff (capped at 3 restarts per 5 minutes), and **gracefully fall back to dropping or bounded inline flush** rather than crashing the HTTP server.
- **Malformed `traceparent` / `baggage`:** Discard invalid header silently (increment `invalidTraceparentTotal` counter), generate a fresh valid W3C `traceId` using `crypto.getRandomValues` (only when sampled or propagating downstream), and continue processing the request normally.
- **Throwing user redactor or `resolveTenantTier` callback:** Catch, isolate, replace value with `"[REDACTED_ERROR]"` (fail-closed for redaction) or `"default"` (for tenant tier), and increment `redactorErrorsTotal`.
- **Non-`Error` thrown primitives (`throw 'boom'`):** Record `error.type = typeof err` and safely truncated string representation (scrubbed by redactor) without assuming `err.stack` exists.
- **Unprotected production endpoints:** `metricsHandler()`, `traceStreamHandler()`, and `profiler.handler()` throw `TelemetryConfigError` (`code: 'TELEMETRY_ENDPOINT_UNPROTECTED'`, with copy-paste fix snippet) at startup if `NODE_ENV === 'production'` and neither `authorize` nor `allowUnauthenticatedInProduction: true` is supplied.

### 8.6 Edge cases and boundaries

- **Unmatched 404 / scanner floods:** Millions of random probe URLs (`/wp-login.php`, `/.env`, `/id/1..1000000`) all map to `routeId = 0` (`UNMATCHED`) — zero new series allocated.
- **Prototype-pollution label keys:** Custom label maps use `Object.create(null)` or `Map`; keys `__proto__`, `constructor`, `prototype`, `toString` are rejected with a typed validation error in dev and dropped in production.
- **HTTP `QUERY` method (`RFC-054` / RFC 10008):** `methodId = 9` (`QUERY`) is a first-class method dimension in `HistogramBank`. Never record the `QUERY` request body by default (may contain sensitive filters/PII).
- **Streaming SSE / NDJSON & AI LLM responses (`RFC-053`):** `inFlight` remains incremented until the stream closes or `ctx.signal` fires. `onStreamFirstToken` records TTFT separately from total stream duration (because a healthy 60-second AI stream must not pollute non-streaming p99 alerts or trigger false slow-request sampling unless TTFT exceeds threshold).
- **Bun `bun:jsc` `heapStats()` stall hazard:** `heapStats()` traverses the entire JavaScriptCore live heap synchronously. `@nextrush/profiler` **MUST NEVER** call `heapStats()` inside a per-request hook or synchronously on every `/_nextrush/metrics` Prometheus scrape; it runs strictly on periodic watchdog intervals (default `30s`) or explicit single-flight `POST /_nextrush/profile` requests with cooldown.
- **Deno 2 `OTEL_DENO=true` double instrumentation:** When `Deno.env.get('OTEL_DENO') === 'true'` (probed safely without assuming `Deno` exists or `--allow-env` is granted), `@nextrush/otel` detects the active native span and defaults to `'enrich'` mode (adding `http.route` and NextRush stage attributes) instead of creating duplicate root HTTP server spans.
- **Cloudflare Workers without `nodejs_compat`:** Base `@nextrush/telemetry` avoids `node:async_hooks`, `node:worker_threads`, `node:diagnostics_channel`, and `node:inspector`. `transport.mode: 'auto'` resolves to `'inline'` and attaches batch flush promises to `FetchContext.waitUntil()` via `packages/runtime/src/wait-until.ts`. Note also: Cloudflare Workers deliberately clamp `Date.now()` / `performance.now()` between I/O events to mitigate Spectre timing attacks; RFC-055 explicitly documents this platform behavior so zero-millisecond isolate timings are expected and not misdiagnosed as bugs.
- **Next.js App Router (`@nextrush/adapter-nextjs`):** Uses `resolveGlobalWaitUntilContext()` (`Symbol.for('@next/request-context')` / `Symbol.for('@vercel/request-context')`) already present in `packages/runtime/src/wait-until.ts:11-13`.

### 8.7 Usage examples

#### Functional mode + OTLP + multi-tenant tier safety (`Proposed`)

```typescript
// Label: Proposed
import { createApp } from 'nextrush';
import { createTelemetry } from '@nextrush/telemetry';
import { createOtelSink } from '@nextrush/otel';

const tel = createTelemetry({
  serviceName: 'erp-billing-api',
  serviceVersion: '2.4.0',
  cardinality: {
    maxSeries: 1000,
    allowedTenantTiers: ['free', 'pro', 'enterprise'],
    resolveTenantTier: (ctx) => ctx.state.tenantTier as string | undefined,
  },
  sampling: {
    ratio: 0.01,
    alwaysSampleErrors: true,
    slowRequestThresholdMs: 500,
    alwaysSampleTiers: ['enterprise'],
  },
  baggage: {
    acceptInbound: false, // fail-closed default
  },
  transport: {
    mode: 'auto', // Worker Thread + SAB on Node/Bun/Deno; waitUntil() on Edge
  },
  sinks: [
    createOtelSink({
      endpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT ?? 'http://localhost:4318',
      protocol: 'http/json',
      compression: 'gzip',
      exemplars: true,
    }),
  ],
});

const app = createApp();
app.use(tel.middleware());

app.query('/api/v1/tenants/:tenantId/invoices/search', async (ctx) => {
  // High-cardinality tenant.id belongs on the sampled SPAN, never on a metric label
  const rows = await tel.withSpan(
    'db.invoices.search',
    async (span) => {
      span.setAttribute('tenant.id', ctx.params.tenantId);
      return searchInvoices(ctx.params.tenantId, ctx.body);
    },
  );
  return { rows };
});

app.get(
  '/_nextrush/metrics',
  tel.metricsHandler({
    authorize: (ctx) => ctx.headers['x-internal-token'] === process.env.METRICS_TOKEN,
  }),
);
```

#### Class mode with `@Span()` / `@Metric()` and shared CLS context (`Proposed`)

```typescript
// Label: Proposed
import { Controller, HttpQuery, Param, UseGuards, Span, Metric } from 'nextrush/class';

@Controller('/api/v1/tenants/:tenantId/invoices')
@UseGuards(TenantAuthGuard)
export class InvoiceController {
  @HttpQuery('/search')
  @Span('invoice.search')
  @Metric('invoice_search_queries', { kind: 'counter' })
  async search(@Param('tenantId') tenantId: string) {
    // Inherits the exact same root span, traceId, and routePattern as functional routes
    return this.invoiceService.search(tenantId);
  }
}
```

#### Multi-runtime profiler + `/readyz` leak-slope watchdog (`Proposed`)

```typescript
// Label: Proposed
import { health } from '@nextrush/health';
import { createProfiler } from '@nextrush/profiler';

const profiler = createProfiler({
  allowInProduction: true,
  maxCaptureDurationMs: 15_000,
  cooldownMs: 60_000,
  leakWatchdog: {
    intervalMs: 30_000,
    consecutiveIncreases: 5,
    slopeThresholdMiBPerMin: 8,
  },
});

const h = health();
h.registerCheck('heapSlope', profiler.healthCheck());
app.use(h.middleware);

app.post(
  '/_nextrush/profile',
  profiler.handler({
    authorize: (ctx) => verifySreBearer(ctx.headers.authorization),
  }),
);
```

### 8.8 Resource and performance considerations

- **Honest "zero overhead" framing:**
  - *Telemetry absent:* **Literally zero overhead** (no compiled observer wrapper).
  - *Telemetry enabled (Tier 1 metrics only):* **Proposed target `< 50 ns/req`, `0` heap allocs/req** (1 monotonic clock read at start, 1 at end, O(1) bucket index lookup, 2–4 typed-array increments). *Status: `Unknown` until `M-01` benchmark.*
  - *Telemetry enabled (Tier 2 unsampled 99%):* **Proposed target `< 120 ns/req`** (adds `traceparent` header check + cheap PRNG/trace-ID bitmask sample check; zero `Span` allocation). *Status: `Unknown` until `M-02` benchmark.*
  - *Telemetry enabled (Tier 2 sampled 1%):* Allocates compact `SpanRecord` stage entries and copies bytes into the `SharedArrayBuffer` SPSC ring; serialization, redaction, gzip, and HTTP I/O execute on the **Telemetry Worker Thread** (`0 ms` main-thread export stall).
- **Multi-core hardware scaling:**
  - JavaScript runtimes execute a single JS event loop per thread, so a single Node/Bun process cannot saturate 16–64 CPU cores alone.
  - NextRush already exposes `ServeOptions.reusePort: true` (`SO_REUSEPORT`) in `@nextrush/adapter-node`. Under multi-core deployment (e.g., 8 HTTP worker processes/threads + 1 Telemetry Worker per process, or shared `SharedArrayBuffer` across `worker_threads` HTTP workers), each HTTP thread writes to its own **disjoint SPSC ring buffer and histogram slice** — eliminating cross-core cache-line bouncing (`false sharing`) — while one Telemetry Worker aggregates and exports all slices!
- **Why not spawn a worker thread per request?** Thread spawn/context-switch costs tens of microseconds to milliseconds and would make HTTP slower, not faster. A single long-lived Telemetry Worker per process/pool amortizes thread memory and maximizes CPU cache locality.

### 8.9 Algorithm and complexity assessment

| Operation | Time complexity | Space / allocs per request | Notes |
|---|---|---|---|
| Route ID lookup | `O(1)` | `0 B` | Pre-assigned integer attached to matched router entry at startup. |
| Histogram bucket mapping (`bucketsMs`) | `O(1)` (default log2-linear) / `O(log B)` (custom buckets, `B <= 64`) | `0 B` | Default 24 buckets use `Math.clz32` bit-index fast path for integer sub-ms/ms ranges. |
| Tier 1 counter/histogram increment | `O(1)` | `0 B` | Single flat typed-array write / `Atomics.add`. |
| Cardinality check (fixed HTTP metrics) | `O(1)` | `0 B` | Bounded by `maxRoutes × 5 × (tiers + 1)` at init. |
| Cardinality check (custom metrics) | `O(1)` amortized | `0 B` on cache hit | `Map` lookup capped at `maxSeries`; overflow redirects without inserting. |
| W3C `traceparent` parse | `O(1)` (`55` chars fixed) | `0` intermediate regex arrays | Hand-rolled ASCII hex char-code validation. |
| SPSC ring enqueue (sampled span) | `O(L)` (`L` = serialized frame bytes) | `0` GC objects on ring | Wait-free compare of `writeHead` vs `readTail`; drops immediately if full. |
| Prometheus snapshot render (in worker) | `O(R × S × B)` | Worker-heap only | Executed off the HTTP event loop on scrape. |

### 8.10 Architecture and design anti-pattern review

| Anti-pattern | Status | How avoided |
|---|---|---|
| Blanket module monkey-patching (`require-in-the-middle` / `import-in-the-middle`) | **Avoided** | Uses explicit NextRush lifecycle hooks + optional `diagnostics_channel`. |
| High-cardinality metric labels (`tenant_id`, `user_id`, raw URL) | **Avoided** | Enforced by `routeId` seam, `allowedTenantTiers` enum, `maxSeries` cap, and dev-mode warnings. |
| Nested `AsyncLocalStorage` layers | **Avoided** | Explicit `ctx` slot first; piggybacks on existing `@nextrush/cls` `SlottedView` when ambient access is requested. |
| Scattered `res.on('finish'/'close')` listeners | **Avoided** | Single `try / finally` + `ctx.signal` `finalizeOnce()` guard. |
| Unbounded span export queue | **Avoided** | Strict `maxQueueSize` + drop-on-full + `droppedSpansTotal` self-metric. |
| Synchronous full-heap walk on `/metrics` scrape (`bun:jsc` `heapStats()`) | **Avoided** | Isolated to periodic watchdog timer / single-flight guarded `/_nextrush/profile`. |
| God package coupling profiler (`node:inspector`) into core metrics | **Avoided** | Separate opt-in `@nextrush/profiler` package. |

### 8.11 Determinism and execution semantics

- **Monotonic timing:** Use `performance.now()` (Web-standard, portable across all runtimes) or `process.hrtime.bigint()` (optional Node/Bun high-resolution driver) so NTP wall-clock jumps never produce negative durations. Clamp any negative delta to `0` (`Math.max(0, end - start)`).
- **Deterministic snapshot ordering:** `/_nextrush/metrics?format=json` and Prometheus exposition sort routes by `(method, route, tenantTier)` deterministically so AX agents and golden diff tests get reproducible output.
- **Deterministic stage ordering:** Class-mode traces always record stages in canonical order: `middleware → router.match → class.guard → class.validate → class.interceptor.before → handler → class.interceptor.after → class.filter → class.onRequestEnd → adapter.flush`.

### 8.12 Data consistency and distributed behaviour

- **Horizontal multi-process aggregation (`reusePort` / Kubernetes pods):** Each OS process maintains independent counters exposed with distinct `service.instance.id` resource attributes (or aggregated via Prometheus pull scraping / OTLP Collector push). Cumulative counters survive scrape gaps monotonically without double-counting.
- **Tail sampling across multiple collector pods (10M–100M user scale):**
  - Head sampling happens in-process (fast, stateless).
  - For enterprise deployments requiring **true distributed tail sampling** (e.g., Service A returned `200`, downstream Service C threw `500` 400ms later), `@nextrush/otel` propagates standard W3C `traceparent` so all spans share one `trace_id`. Deployments place an OpenTelemetry Collector **Load-Balancing Exporter** hashing by `trace_id` in front of stateful **Tail Sampling Processor** collectors.
  - Multi-tenant enterprise isolation (e.g., routing EU bank tenant traces to an EU-only Tempo cluster) uses the Collector's **`routing` connector** matching the `tenant.id` / `tenant.region` span attribute — zero custom tenant-routing sockets inside NextRush.
- **Interoperability with Low-Level OS & Security Tools (eBPF / Kernel Probes):**
  - Low-level observability and security tools (**OpenTelemetry eBPF Instrumentation / Beyla**, **Linux `perf_events`**, **Cilium Tetragon**, **Falco**) run **outside** the JavaScript runtime inside the Linux kernel via verified eBPF programs attached to syscalls, TCP/TLS sockets (`uprobe` on OpenSSL/Node TLS), and kernel tracepoints (`kprobe`).
  - *What eBPF excels at:* Zero-code L4/L7 network telemetry, syscall anomaly/security detection, container escape alerts, DNS/file-access auditing, TLS latency, and native C++/V8/kernel stack unwinding (`perf_events`) without modifying app code.
  - *What eBPF cannot replace easily:* Managed JS framework internals (exact NextRush middleware order, `@UseGuard` vs `@UseInterceptor` boundaries, multi-tenant `tenant.tier`, business `withSpan()` attributes, AI SSE token counts, or serverless/Cloudflare Workers isolates where users have **no kernel access**).
  - *Clean composition:* NextRush propagates standard W3C `traceparent` headers on HTTP ingress/egress and optionally publishes to `diagnostics_channel`, allowing eBPF tools like Beyla to correlate kernel/network spans cleanly with NextRush in-process spans under the same `trace_id` — complementary layers, never conflicting.

---

## 9. Alternatives Considered

### 9.1 Package topology: 3 packages vs 2 packages vs 1 package with subpaths

| Option | Description | Pros | Cons | Decision |
|---|---|---|---|---|
| **3 packages** (`@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`) | Separate portable metrics/lifecycle core, optional OTel adapter, optional engine profiler | Smallest edge install; zero `@opentelemetry/api` for Prometheus-only users; isolates privileged `node:inspector` / `bun:jsc` from production `node_modules` by default; clear security audit boundary | 3 package manifests to version/maintain | **Selected** *(confirm in OQ-01)* |
| **2 packages** (`@nextrush/telemetry` incl. OTel subpath + `@nextrush/profiler`) | Fold OTel into `@nextrush/telemetry/otel` with optional peer dep | One fewer npm package to install for OTel users | Mixes zero-dep core with optional peer-dep matrix; harder for automated scanners/bundle budgets to separate; diverges from gap checklist `T025` (`@nextrush/otel`) naming | Alternative (fallback if OQ-01 favors fewer packages) |
| **1 package** (`@nextrush/observability` with subpaths) | Everything under one package | Single version number | Ships profiler code using `node:inspector` inside every app's `node_modules`; static security scanners and edge bundlers flag unused Node builtins; higher blast radius on release | Rejected |

### 9.2 Protocol ownership: In-house lightweight OTLP/W3C vs wrapping `@opentelemetry/sdk-node`

- **Wrapping `@opentelemetry/sdk-node`:** Pulls dozens of transitive packages (`@opentelemetry/sdk-trace-node`, `@opentelemetry/sdk-metrics`, `@opentelemetry/resources`, Node-specific `os`/`fs`/`http` exporters) — breaks Cloudflare Workers / Vercel Edge and inflates cold starts on AWS Lambda.
- **Selected hybrid:** Build the tiny, spec-stable pieces in-house (`traceparent`, `baggage`, Prometheus text, `Uint32Array` histogram, OTLP/HTTP JSON via `fetch` + `CompressionStream`), while declaring **`@opentelemetry/api` as an optional peer dependency** in `@nextrush/otel` so users who *already* run `@opentelemetry/sdk-node` get seamless span-tree interoperability.

### 9.3 Instrumentation hook: Explicit lifecycle + `diagnostics_channel` vs blanket auto-instrumentation

- **Blanket auto-instrumentation (`@opentelemetry/auto-instrumentations-node`):** Intercepts module loads and monkey-patches `http`, `fs`, `dns`, `net`, etc. Known to add substantial RPS overhead and event-listener leak regressions.
- **Selected:** Explicit NextRush lifecycle hooks (zero monkey-patching) plus optional `diagnostics_channel` (`tracingChannel`) publishing gated by `hasSubscribers`.

### 9.4 Export execution: Dedicated Worker Thread + `SharedArrayBuffer` vs main-thread async batching

- **Main-thread async batching only:** Simpler (`0` extra threads), but JSON/Prometheus/OTLP serialization, regex PII redaction, and gzip compression execute synchronously on the HTTP event loop, spiking `p99` tail latency during traffic bursts or large scrapes.
- **Selected:** Dual-mode transport (`mode: 'auto' | 'inline' | 'worker'`). Dedicated Telemetry Worker + `SharedArrayBuffer` SPSC ring offloads CPU/GC work on Node/Bun/Deno; `'inline'` provides minimal-RAM single-thread fallback (e.g., 128 MiB micro-containers) and automatic `waitUntil()` flushing on Edge/Serverless. *(Defaulting `'auto'` vs opt-in `'inline'` is tracked in `OQ-03`.)*

### 9.5 Status quo / do nothing

Leaving only `@nextrush/timer` + `@nextrush/logger` + `@nextrush/request-id` forces every enterprise team to reinvent metrics, expose themselves to cardinality explosion (no `routePattern` seam), lose visibility into `@nextrush/class` pipelines (`T028`), and leaves `T025–T028` unresolved. Rejected.

---

## 10. Rejected Ideas

1. **Auto-wrapping every user JS function call with a Tier 2 span (AST transform / Proxy):** Destroys V8/JSC JIT inlining, multiplies memory churn by orders of magnitude, and creates unreadable 50,000-span traces. Replaced by Tier 3 sampled profiling + explicit `withSpan()` / `@Span()`.
2. **Reading hardware CPU cycle counters (`RDTSC` / `perf_events`) on 100% of HTTP requests:** Requires native C++ addons or privileged kernel caps (`CAP_PERFMON`), breaks portability across Edge/Serverless/containers, and misattributes cycles across concurrent `async/await` continuations.
3. **Including `tenant_id` or `user_id` as default Prometheus metric labels:** Guaranteed OOM / `otel.metric.overflow=true` at enterprise SaaS scale. Use `tenant.tier` on metrics + `tenant.id` on traces/logs + Exemplars.
4. **Auto-forwarding inbound W3C `baggage` headers by default:** Direct security vulnerability (tenant spoofing, cross-tenant poisoning, header DoS).
5. **Calling `bun:jsc` `heapStats()` synchronously inside `/_nextrush/metrics`:** Walks the full JSC live heap and would let any Prometheus scraper induce periodic stop-the-world stalls.
6. **Statically importing `@nextrush/cls` inside `@nextrush/telemetry`'s root entrypoint:** Leaks `import { AsyncLocalStorage } from 'node:async_hooks'` (`packages/cls/src/store.ts:1`) into bare edge isolates lacking `nodejs_compat`. Isolated to `@nextrush/telemetry/cls`.
7. **Auto-mounting unauthenticated `/_nextrush/metrics` and `/_nextrush/profile` routes:** Exposes internal route inventory, traffic volume, memory layout, and CPU-exhaustion DoS surface on public internet ports.

---

## 11. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| **Cardinality bypass via dynamic custom metric labels** | High | Critical (OOM / broken SLOs) | Hard `maxSeries` cap (`2000` default) + overflow bucket + dev warnings on `tenantId`/`userId`/`email` keys + adversarial test. |
| **Worker Thread memory overhead on tiny containers (`<= 256 MiB` RAM)** | Medium | Medium | Each V8/JSC worker adds `~10–30 MiB` RSS; provide `transport.mode: 'inline'` and document container sizing threshold (also tracked in `OQ-03`). |
| **`SharedArrayBuffer` disabled or restricted by runtime flags/sandbox** | Low | Medium | Probe `typeof SharedArrayBuffer !== 'undefined'` at init; fall back cleanly to `'inline'` mode and report `transportMode: 'inline'` in `selfTelemetry`. |
| **Span leak on aborted streaming SSE/NDJSON response** | Medium | High (OOM) | Bind `finalizeOnce()` to both `try / finally` and `ctx.signal` (`AbortSignal`), removing abort listener on normal exit (`{ once: true }` + cleanup) so zero listeners leak. |
| **Cross-core false sharing on `SharedArrayBuffer` header** | Low | Medium (throughput loss) | Pad `writeHead` and `readTail` onto separate 64-byte cache lines; verify with multi-threaded benchmark in `M-03`. |
| **Deno `OTEL_DENO=true` duplicate root spans** | Medium | Low (noisy traces) | Auto-detect `OTEL_DENO=true` safely (catching permission denial if `--allow-env` absent) and default to `'enrich'` mode. |
| **Slow PII redactor blocking worker export queue** | Medium | Medium (dropped spans) | Enforce `maxAttributeValueLength: 1024`, avoid catastrophic backtracking regexes, drop-on-full with `droppedSpansTotal`. |
| **Profile endpoint abuse as CPU DoS vector** | Medium | High | Mandatory `authorize` callback in production, `allowInProduction: false` default, single-flight mutex, `maxCaptureDurationMs`, and `cooldownMs`. |
| **Router `routeId` drift if routes registered dynamically after startup** | Low | Medium | Pre-allocate `maxRoutes` with growth-safe overflow to `DYNAMIC_OVERFLOW` slot (`routeId = 1`) + dev warning if `maxRoutes` exceeded. |

### 11.1 Failure analysis

- **Scenario 1 — OTLP Collector outage (60 minutes) under 10,000 RPS:** Bounded SPSC ring (`1 MiB`) and export queue (`2,048` spans) fill within seconds. Exporter hits `exportTimeoutMs` (`5s`) with capped exponential backoff + jitter. Subsequent sampled spans drop immediately in `O(1)`. **Application impact:** zero latency regression, flat heap usage, `0` dropped HTTP requests. **Detection:** `nextrush_telemetry_dropped_spans_total` climbs monotonically on `/_nextrush/metrics`.
- **Scenario 2 — Telemetry Worker Thread segfaults / throws uncaught OOM:** Worker emits `'exit'` with non-zero code. Main HTTP thread catches exit event, sets `workerHealthy = false`, keeps Tier 1 `SharedArrayBuffer` counters intact (since `SAB` survives worker termination!), respawns up to 3 times with backoff, and falls back to inline scrape on `/_nextrush/metrics`. **Application impact:** zero HTTP request failures.
- **Scenario 3 — DDoS probing 500,000 random 404 URLs with malicious `baggage` headers (64 KiB each):** Router maps all 500,000 paths to `routeId = 0` (`UNMATCHED`) — `1` metric series total. Fail-closed `baggage` policy skips parsing completely when `acceptInbound: false`. `traceparent` rejects non-55-char strings in `O(1)` before inspecting bytes. **Application impact:** constant memory, zero cardinality growth.
- **Scenario 4 — 5,000 concurrent SSE clients suddenly disconnect mid-stream:** `ctx.signal` fires on each connection; `finalizeOnce()` decrements `inFlight` back to `0`, records `statusClass = aborted`, ends sampled spans with `http.request.aborted = true`, and clears signal listeners.

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

- **Existing applications:** **100% non-breaking.** Apps that do not install `@nextrush/telemetry`, `@nextrush/otel`, or `@nextrush/profiler` observe zero API, type, wire, or runtime changes.
- **Existing middleware coexistence:**
  - **`@nextrush/timer`:** Continues working unchanged. If a user migrates to `@nextrush/telemetry` with `serverTiming: true`, they can optionally remove `serverTiming()` from `@nextrush/timer` to avoid duplicate `Server-Timing` entries.
  - **`@nextrush/request-id`:** Continues working unchanged. `telemetry()` can coexist with `requestId()` / `correlationId()`; if `request-id`'s `traceId()` middleware is also used, docs recommend letting `@nextrush/telemetry` own W3C `traceparent` so trace IDs stay unified.
  - **`@nextrush/logger`:** Zero breaking changes; optional helper populates `traceId` and `spanId` into structured log bindings when telemetry is active (trace-log correlation).
  - **`@nextrush/health`:** Zero breaking changes; `profiler.healthCheck()` conforms directly to existing `CheckFn` (`packages/middleware/health/src/index.ts`).
  - **`@nextrush/cls`:** Zero breaking changes; `@nextrush/telemetry/cls` consumes `createClsStore` and `clsMiddleware.slotted` (`packages/cls/src/store.ts`).

### 12.2 Legacy and deprecated behaviour

No existing package is deprecated in this RFC. `@nextrush/timer` remains ideal for ultra-minimal single-header `X-Response-Time` usage without metrics registries. *(See `OQ-04` for whether `@nextrush/timer` should stay permanent or link to `@nextrush/telemetry`.)*

### 12.3 Compatibility strategy

- Map `docs/audits/03-gap-checklist.md` items cleanly:
  - `T025` (`@nextrush/otel`) → fulfilled by `@nextrush/otel` (`M-04`).
  - `T026` (context-propagation seam) → fulfilled by existing `@nextrush/cls` + `@nextrush/telemetry` `ctx` slot (`M-01`).
  - `T027` (`@nextrush/metrics`) → consolidated into `@nextrush/telemetry` (`M-01`, avoids proliferating 4 tiny packages).
  - `T028` (pipeline observability hooks) → fulfilled by `@nextrush/core` + `@nextrush/class` `TelemetryObserver` seam (`M-02`).

### 12.4 Upgrade, downgrade, and version-skew behaviour

- All additive fields on `RuntimeCapabilities` and `RouteTelemetryMeta` are optional or defaulted in `@nextrush/runtime` so older custom adapters continue compiling without modification.
- Distributed services running mixed NextRush versions interoperate seamlessly because wire propagation uses standard W3C `traceparent`.
- `TelemetrySnapshot` JSON includes `schemaVersion: "1.0"` for safe consumer/agent forward evolution.

### 12.5 Migration safety

Not applicable for database/persistent state — all telemetry buffers are ephemeral in-memory state.

### 12.6 Breaking-change approval gate

No breaking changes are proposed. If a future revision requires changing a non-optional signature on `Adapter` or `Context`, it must escalate to explicit breaking-change approval before implementation.

---

## 13. Cross-Cutting Concerns

### 13.1 Security and privacy

- **Fail-closed `baggage`:** Drop inbound `baggage` by default (`acceptInbound: false`). When enabled, require explicit `allowKeys`, `maxBytes` (`1024`), `maxEntries` (`8`), and optional `isTrustedRequest(ctx)` check (aligned with `ProxyTrust` in `packages/types/src/runtime.ts:26`).
- **Default secret/PII suppression:** Deny `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`; never capture raw query strings or request bodies (including `QUERY` bodies) by default.
- **Protected observability endpoints:** Mandatory `authorize` guard in production for `/_nextrush/metrics`, `/_nextrush/traces/stream`, and `/_nextrush/profile`; recommend binding metrics/profiling to a loopback/internal port or sidecar network policy in Kubernetes.
- **Anti-DoS bounds:** Fixed `55`-byte check for `traceparent`, `512`-byte cap on `tracestate`, `1024`-char cap on custom attribute values, single-flight profiler capture mutex + cooldown, bounded SSE client count (`maxClients: 4`).
- **Tenant isolation:** High-cardinality `tenant.id` never leaks into shared metric label tables; downstream collector `routing` connector separates enterprise tenant traces at export time.

### 13.2 Reliability and concurrency

- Concurrent async interleaving (`50+` concurrent requests with non-monotonic delays) MUST maintain strict trace-context isolation across both explicit `ctx` slots and optional `@nextrush/cls` `SlottedView` instances.
- Graceful shutdown integrates with `RFC-022` bounded teardown lifecycle: `telemetry.flush(timeoutMs)` and `telemetry.shutdown()` bound exit time so stalled OTLP collectors never hang container termination (`SIGTERM` → `SIGKILL`).

### 13.3 Performance and scalability

- All hot-path Tier 1 structures are flat typed arrays (`Uint32Array` / `Float64Array`), avoiding V8/JSC hidden-class transitions, megamorphic property lookups, and short-lived GC object allocations.
- Dedicated Telemetry Worker Thread scales observability onto spare CPU cores without blocking the HTTP event loop.
- Horizontal multi-core processes (`ServeOptions.reusePort`) incur zero cross-process locking.

### 13.4 Runtime, portability and dependencies

#### Multi-runtime capability matrix

*Note: Conformance certification stays `Pending` until executed behavioral suites pass on each runtime in `M-06`.*

| Runtime / Platform | Engine | Tier 1 Metrics (`@nextrush/telemetry`) | Tier 2 Traces + OTLP (`@nextrush/otel`) | Ambient CLS (`telemetry/cls`) | Worker + SAB Offload | Tier 3 Profiler Driver (`@nextrush/profiler`) | Notes / Platform Constraints |
|---|---|---|---|---|---|---|---|
| **Node.js `>=24`** *(local `26.12.1`)* | V8 | Full | Full (`fetch` + gzip) | Full (`node:async_hooks`) | Full (`node:worker_threads`) | Full (`node:inspector/promises`, `node:v8`, `monitorEventLoopDelay`) | Primary multi-core target (`reusePort` supported). |
| **Bun** *(local `1.4.5`)* | JavaScriptCore | Full | Full (`fetch` + gzip) | Full (`node:async_hooks` compat) | Full (`Worker` + `SAB` — verify in `M-03`) | Partial/Full (`bun:jsc` periodic `heapStats()` + sampling profiler; `--cpu-prof-md` CLI) | `heapStats()` MUST NOT run per-scrape (walks full heap). |
| **Deno 2** *(local `2.9.8`)* | V8 | Full | Full + native `OTEL_DENO=true` `'enrich'` mode | Full (`node:async_hooks` compat) | Full (Web `Worker` + `SAB` — verify in `M-03`) | Partial (`Deno.memoryUsage()`, inspector probe gated on flags) | Guard `Deno.env.get` when `--allow-env` is omitted. |
| **Cloudflare Workers** | V8 Isolate (ephemeral) | Full (inline, zero `node:*`) | Full via `ctx.waitUntil()` | Only with `nodejs_compat` | **Unsupported** (auto-falls back to `'inline'`) | **Unsupported** (`EPHEMERAL_EDGE_ISOLATE` → recommends Tail Workers / Workers Logs) | Clock resolution clamped between I/O events (Spectre mitigation). |
| **Vercel Edge / Netlify Edge** | V8 Isolate | Full (inline, zero `node:*`) | Full via `waitUntil()` | Platform-dependent | **Unsupported** (`'inline'`) | **Unsupported** (`EPHEMERAL_EDGE_ISOLATE` → recommends platform log drains) | Uses `resolveGlobalWaitUntilContext()`. |
| **AWS Lambda / GCF / Azure Functions** | Node.js (managed, freeze/thaw) | Full (inline default recommended) | Full (flush before handler return / `waitUntil`) | Full | Opt-in *(not recommended for short cold-start invocations)* | On-demand canary only | Execution environment freezes between invocations; flush deterministically before returning unless Lambda extension runs. |
| **Next.js App Router** | Node.js or Edge | Full | Full via `waitUntil()` / Next OTel interop | Node runtime only | Node runtime only | Node runtime only | Reuses `@next/request-context` `waitUntil`. |

### 13.5 Observability and operability

Every telemetry instance exposes mandatory self-telemetry (`nextrush_telemetry_*`):
- `nextrush_telemetry_dropped_spans_total`
- `nextrush_telemetry_dropped_events_total`
- `nextrush_telemetry_cardinality_overflow_total`
- `nextrush_telemetry_active_series`
- `nextrush_telemetry_export_success_total` / `nextrush_telemetry_export_failure_total`
- `nextrush_telemetry_export_duration_ms`
- `nextrush_telemetry_worker_restarts_total`
- `nextrush_telemetry_invalid_traceparent_total`
- `nextrush_telemetry_redactor_errors_total`

### 13.6 Dependency and supply-chain impact

- `@nextrush/telemetry`: **0 third-party runtime dependencies** (only workspace `@nextrush/types`; optional peer `@nextrush/cls`).
- `@nextrush/otel`: **1 optional/required peer dependency** (`@opentelemetry/api ^1.9.0`); zero transitive exporter tree for `http/json`. If `http/protobuf` is added, evaluate zero-dep hand-encoded OTLP proto wire writer vs minimal schema-pinned dependency during `M-04`.
- `@nextrush/profiler`: **0 third-party runtime dependencies** (uses engine-native runtime modules exclusively; zero native C++ addons).

### 13.7 Accessibility, usability, and developer experience

- **One golden path (DX):** `const tel = createTelemetry({ serviceName: 'my-api' }); app.use(tel.middleware());` works out of the box with safe production defaults.
- **Machine-readable AX errors:** All configuration errors extend `NextRushError` (or carry stable `.code` + `.fix` fields), e.g., `TELEMETRY_ENDPOINT_UNPROTECTED`, `TELEMETRY_CARDINALITY_SUSPECT_KEY`, `TELEMETRY_WORKER_UNAVAILABLE`.
- **LLM/Agent-ready profiling output:** `@nextrush/profiler` supports `format: 'markdown'` and `format: 'summary-json'` (inspired by Bun's `--cpu-prof-md`) returning bounded top-N self/total CPU frames so AI coding agents can diagnose hotspots without parsing 20 MB raw `.cpuprofile` JSON files.

---

## 14. Success Metrics

### 14.1 Outcome measures

*All numerical targets below are `Proposed` gates. Current baselines are `Unknown — pending M-01 benchmark`.*

| Metric | Baseline / Measured (`2026-12-06`) | Proposed target | Measurement method |
|---|---|---|---|
| Overhead when telemetry is **disabled** | **Measured (`bench:dev`):** Node `40,143 RPS` (`0.758 µs/req` inproc), Bun `74,144 RPS` (`2.156 µs/req` inproc); bundle `hello-nextrush-root 93.1 KB` (with RFC-054+055 seams, updated in `budgets.json`); isolated mock-ctx callback `445 ns` | `0%` regression when disabled; bundle within `budgets.json` | `pnpm bench:dev:node`, `pnpm bench:dev:bun`, and interleaved 6-pair A/B harness (`Node v26.12.1`, `powersave` governor) |
| Tier 1 hot-path cost (`100%` metrics enabled, inline) | **Measured after Round 1–4 optimizations (`2026-12-06`):** Live Node HTTP wire `@nextrush/class` `tier1` improved `16,691.9 -> 32,793–37,545 rps` (`76.34 -> 35.28–36.95 us/req` CPU, `p50` `1.195 -> 0.308–0.324 ms`); `app.fetch` `class_tier1` delta **`+1,234.5 ns`** (Node `v26.12.1`), **`+2,711.9 ns`** (Bun `1.4.5`), **`+4,566.7 ns`** (Deno `2.9.8`) | `< 50 ns/req` isolated histogram write; optimize full wrapper toward `< 2 µs` in follow-up (**Achieved on Node `1.23 µs`!**) | Interleaved `app.fetch` (`Node`, `Bun`, `Deno`) + live HTTP wire `oha` (`server=3,7`, `client=1,2`) + `perf stat` |
| Tier 2 unsampled (`99%` routine) hot-path cost | **Measured after Round 1–4 (`sampling.ratio: 0.01`):** Node live wire `12,951.7 -> 16,743–18,002 rps`; `app.fetch` delta **`+12,180 ns`** (Node), **`+6,227 ns`** (Bun), **`+11,020 ns`** (Deno); OTLP `encodeTraces` (8 spans) **`12.71–15.36 us`** Node / **`10.41–14.79 us`** Bun / **`22.37 us`** Deno; Prometheus 16-route scrape **`50.32–58.12 us`** Node / **`61.63–62.59 us`** Bun / **`71.93 us`** Deno | `0` `Span` objects allocated; minimal RPS impact | Interleaved `app.fetch` + live HTTP wire `oha` (`sampling.ratio: 0.01`) |
| `N:1` Shared Telemetry Worker Hub PSS/RSS footprint | **Measured (`Node v26.12.1`, Linux `/proc/self/smaps_rollup`):** 4-worker `createSharedTelemetryHub()` adds **`+40 KB` PSS** (`84,796 -> 84,836 KB`) and **`+40 KB` USS**; comparative concurrent 500-route scrape p99 benchmark **Pending `M-06`** | Worker mode reduces main-thread scrape/flush p99 spike vs inline | `/proc/self/smaps_rollup` + concurrent load test |
| Heap growth across aborted SSE streams | **Verified (`M-02`):** `telemetry-stream.test.ts` + `#55` conformance pass (`inFlight === 0`, `0` leaked listeners) | `0` leaked spans, `inFlight === 0`, `0` `MaxListenersExceededWarning` | `packages/stream` + `@nextrush/adapter-conformance` |
| Series count under 100,000 random 404 URLs | **Measured (`M-01`):** **`1` series (`UNMATCHED`)** verified in `adversarial-cardinality-w3c.test.ts` (`1,604 ms`) | `1` series (`UNMATCHED`) | `packages/telemetry/src/__tests__/adversarial-cardinality-w3c.test.ts` |
| `@nextrush/telemetry` base bundle size | **Measured (`tsdown`):** `58.45 kB` raw / **`15.82 kB` gzipped** (includes Tier 1+2, HDR, redactor, W3C pooled CSPRNG + lazy `TraceContext`, Prometheus cached formatter, `responseTime`/`serverTiming`, `core-compiler`); `hello-nextrush-root` unchanged at `93.1 KB` when not installed | `< 16 KiB` gzipped standalone; `0 B` impact on un-instrumented `hello-nextrush-root` | `tsdown` production build + `bundle-budget.test.mjs` (`3/3` PASS) |
| Cross-runtime conformance pass rate | **Measured (`M-06`):** `adapter-conformance` Vitest **`21/21` files (`1165/1165` tests)** PASS; real `workerd` **`19/19`** PASS; real Bun `#54, #56–#59` PASS (`#55` & pre-existing `#20` SSE timeout at `5000 ms`); Deno runner blocked by pre-existing Vitest runner issue | `100%` across Node, Bun, Deno, `workerd` | `@nextrush/adapter-conformance` runners |

### 14.2 Benchmark protocol

When `M-01..M-03` execute:
- Measure **production builds** (`tsdown`), warm up JIT first, keep cold-start and steady-state numbers separate.
- Record OS, CPU model, core count, RAM, exact Node/Bun/Deno versions, flags, concurrency (`c = 16, 128, 512`), payload sizes, and middleware stack.
- Run at least `5` interleaved iterations (`before` / `after` alternating) and report median + IQR / min-max spread, RPS, error count, and `p50` / `p95` / `p99` / `p99.9` latencies (noting whether the load generator corrects coordinated omission and confirming the load generator is not CPU-saturated).
- Follow `.agents/skills/systems-performance-engineering/SKILL.md` and `AGENTS.md §6`.

### 14.3 Operational objectives

- Zero service OOM crashes during a simulated 100% collector outage (60s sustained burst, queue capped at `2,048`).
- `100%` fail-closed drop rate for unallowlisted inbound `baggage` headers and denied auth/cookie headers in security tests.
- Bounded graceful shutdown: `telemetry.shutdown()` resolves within `exportTimeoutMs` even when the OTLP endpoint blackholes TCP packets.

---

## 15. Implementation Plan & Testing

### Agent execution contract

Before implementation, the agent must:
1. Read this RFC, linked ADRs, architecture docs, repository instructions, package scripts, and affected source/tests; resolve the real repository layout.
2. Inspect the branch and working tree; preserve unrelated user changes.
3. Confirm approval and implementation authorisation under repository policy (`Status: Approved` and §18 open questions resolved).
4. Map requirements to the smallest coherent outcome slices—not one task per file.
5. Stay within approved scope; raise newly discovered scope changes for a decision.
6. Run relevant checks, record actual results, update evidence/progress, and disclose what was not verified. Follow repository tool and command policies.

The RFC guides work; repository policy and explicit authorisation govern execution. Never expose secrets.

### 15.1 Milestones

| ID | Outcome / owner / dependency | Checkable exit condition | Status | Evidence / blocker |
|---|---|---|---|---|
| `M-01` | **Core seams & `@nextrush/telemetry` Tier 1 portable metrics** (`routeId` / `routePattern` in `@nextrush/router`, `TelemetryObserver` in `@nextrush/types`, dense `Uint32Array` `HistogramBank`, `HdrHistogram`, `CardinalityGuard`, W3C codec, `responseTime`/`serverTiming`, Prometheus + AX JSON `/_nextrush/metrics`, zero `node:*` imports) | Package builds via `tsdown`; zero `node:*` imports verified by pure-Web bundle check; unit + adversarial cardinality/404-flood tests pass; `M-01` disabled vs Tier 1 benchmark recorded. | `✅ Done` | `ea91c240`, `81ddc164`, `20e4cc23`; 100k 404 flood = 1 series; `l1-purity` PASS; `telemetry` 63/63 tests (95.59% lines / 85.26% branches) |
| `M-02` | **Unified Functional + Class Tier 2 tracing & leak-proof lifecycle** (`@nextrush/core` compile-time observer seam + `core-compiler.ts`, `@nextrush/class` 11-stage hooks + `@Span()`/`@Metric()`, `@nextrush/telemetry/cls`, `try/finally` + lazy `ctx.signal` abort guard, SSE `/_nextrush/traces/stream`, PII redactor, fail-closed `baggage`, `diagnostics_channel`, `@nextrush/stream` TTFT/abort fixes) | Exact stage waterfall verified in both Functional & Class modes (incl. HTTP `QUERY` and SSE TTFT); concurrent interleaving & aborted-stream leak tests pass with `inFlight === 0`; baggage & PII security suite passes. | `✅ Done` | `b162d70c`, `802a7c61`; `core` 488/488, `class` 70/70 (73/73 w/ boost, 86% branch), `stream` 58/58 (94.33% lines / 90.08% branch) |
| `M-03` | **Off-thread Telemetry Worker + `SharedArrayBuffer` transport** (`@nextrush/telemetry/worker` SPSC ring buffer, `cgroup v2` + `smaps_rollup` PSS/USS, `'inline' \| 'worker' \| 'shared-worker-pool'` `N:1` hub, bounded `slab-pool`, worker crash isolation & respawn fallback, `waitUntil()` Edge/Serverless drain) | Wait-free drop-on-full, worker-kill recovery, 1M+ SPSC stress, N:1 4-worker fan-in, and blackhole-collector shutdown timeout tests pass. | `🗑️ Removed (superseded)` | Purged in `telemetry-worker-surface-purge`: `options.transport` was unread, `workerStats` was unpopulated, `dist/worker/worker-entry.js` was never emitted, and `worker-entry.ts` booted with `sinks: []`. L1 telemetry runs strictly inline; `@nextrush/otel` HTTP export and `@nextrush/profiler` `parseSmapsRollup` remain live. Any future off-thread exporter requires an ADR-compliant serializable sink design (git history preserves `spsc-ring.ts` at `4a7acc36`). |
| `M-04` | **`@nextrush/otel` adapter & OTLP/HTTP exporter** (hybrid pluggable `IR -> WireCodec -> Compressor -> Transport` with zero-dep `otlpProtobufCodec` + `otlpJsonCodec`, sticky `415` downgrade, Web `gzip`, Exemplars, `@opentelemetry/api` bridge, Deno `OTEL_DENO=true` `'enrich'` interop) | End-to-end two-service trace propagation verified against mock OTLP HTTP collector showing intact parent/child `traceId`, Exemplars, redacted attributes, bounded drop behavior, and zero duplicate spans under `OTEL_DENO=true`. | `✅ Done` | `bb86a2c2`, `f01c5b7c`; `otel` 12/12 PASS (96.25% lines / 89.00% branches) |
| `M-05` | **`@nextrush/profiler` multi-runtime continuous profiler** (Node V8 `inspector/promises` + `v8` + `monitorEventLoopDelay`, Bun `bun:jsc` periodic driver, Deno probe, Edge unsupported stub, heap-leak slope watchdog + `@nextrush/health` `CheckFn`, single-flight guarded `/_nextrush/profile`, Markdown/JSON agent summaries) | Verified on Node `26.x`, Bun `1.4.x`, Deno `2.9.x`, and `workerd` (returning structured `EPHEMERAL_EDGE_ISOLATE`); single-flight mutex, cooldown, prod-auth fail-fast, and non-per-scrape `heapStats()` guard tested. | `✅ Done` | `d5d5bbcf`, `82210c3a`; `profiler` 25/25 PASS (91.78% lines / 88.66% branches) |
| `M-06` | **Cross-runtime conformance, repo gates & documentation** (`@nextrush/adapter-conformance` `#54–#59`, ADR-0041, package `README.md`/`ARCHITECTURE.md`, `apps/website` registry & MDX docs, OpenSpec spec sync, `03-gap-checklist.md` `T025–T028`) | Conformance passes on Node, Bun, Deno, and `workerd`; all `validate:*` gates exit `0`; `apps/website` observability MDX guides and OpenSpec sync complete. | `🔄 In progress` | Conformance `1165/1165`, `workerd 19/19`, `ADR-0041`, package docs, `03-gap-checklist.md`, `validate:*` all PASS. **Remaining:** `apps/website` deep telemetry MDX guides, Bun `#55` SSE timeout + Deno runner fix, `openspec sync/archive`. *(Worker-vs-inline sweep superseded by `M-03` purge.)* |

### 15.2 Delivery sequence

`M-01` establishes the core router seam and portable metrics registry first. Once `M-01` lands, **`M-02` (Tier 2 Functional/Class tracing — `@nextrush/telemetry/cls` remains live)** and **`M-05` (Multi-runtime profiler)** execute in parallel; **`M-03` (Worker + `SharedArrayBuffer` transport) was removed/superseded** in `telemetry-worker-surface-purge`. `M-04` (`@nextrush/otel`) builds directly on `M-02`, and `M-06` integrates conformance and documentation.

```mermaid
flowchart TD
    M1["M-01: Core Seams & @nextrush/telemetry (Tier 1)"] --> M2["M-02: Unified Tier 2 Tracing & Lifecycle Guards"]
    M1 --> M3["M-03: Worker Transport (Removed / Superseded)"]
    M1 --> M5["M-05: @nextrush/profiler (Node / Bun / Deno / Edge)"]
    M2 --> M4["M-04: @nextrush/otel & OTLP/HTTP Exporter"]
    M3 -. superseded .-> M4
    M4 --> M6["M-06: Conformance, ADR, Repo Gates & Docs"]
    M5 --> M6
```

### 15.3 Testing and verification strategy

All bug/edge-case tests follow strict Red-Green-Refactor TDD with exact invariant assertions (status codes, `.code` error strings, exact execution-order arrays, `inFlight === 0`, series counts).

| Requirement / risk | Verification method | Test level | Pass condition | Evidence location |
|---|---|---|---|---|
| `REQ-01` (Zero overhead disabled) | Benchmark + allocation profiler | Performance | No regression outside run-to-run spread; `0` extra allocs/req | Pending (`M-01`) |
| `REQ-02`, `REQ-03` (Cardinality / Disaster 1) | 100k random 404 URLs + 10k custom `tenantId` label fuzz + prototype-pollution keys (`__proto__`, `constructor`, `toString`) | Unit / Adversarial | `UNMATCHED` stays `1` series; custom metrics cap at `maxSeries` with exact overflow counter; pollution keys rejected/dropped | Pending (`M-01`) |
| `REQ-04` (Aborted streams / Disaster 2) | 10,000 aborted SSE/NDJSON connections + thrown primitives (`throw 'str'`) + `504` timeout | Integration / Soak | `inFlight === 0`, exact span completion count = `10,000`, `0` `MaxListenersExceededWarning` | Pending (`M-02`) |
| `REQ-05` (Unified Functional + Class / Disaster 4) | 50 concurrent `Promise.all` requests with non-monotonic delays across Functional, `@Controller`, and HTTP `QUERY` | Concurrency / Integration | Exact stage order traces; zero cross-request `traceId`/`tenantId` bleed; identical `http.route` patterns | Pending (`M-02`) |
| `REQ-07` (Backpressure / Disaster 5) | Blackholed OTLP endpoint under sustained burst | Integration / Fault injection | Flat heap; `droppedSpansTotal > 0`; `0` HTTP `500`s; `shutdown()` completes within timeout *(worker restart superseded by `M-03` purge)* | Superseded (`M-03`) |
| `REQ-08` (Runtime independence) | Bundle `@nextrush/telemetry` with `--platform=neutral` forbidding `node:*` + execute in Miniflare `workerd` without `nodejs_compat` | Contract / Conformance | Build succeeds with 0 Node imports; `workerd` test suite passes | Pending (`M-01`, `M-06`) |
| `REQ-09` (Baggage & PII / Disaster 6) | Forged external `baggage`, 64 KiB header bomb, `Authorization`/`Cookie`/query-token requests, unauthenticated prod endpoints | Security / Adversarial | Inbound `baggage` stripped by default; denied headers absent from exported spans; prod endpoints throw `TELEMETRY_ENDPOINT_UNPROTECTED` | Pending (`M-02`) |
| `REQ-10` (Multi-runtime profiler / Disaster 7) | Execute `createProfiler()` on Node `26.x`, Bun `1.4.x`, Deno `2.9.x`, and `workerd`; verify `heapStats()` spy count = `0` during `/metrics` scrape | Cross-runtime Integration | Supported runtimes yield valid profiles; `workerd` returns `{ supported: false, reason: 'EPHEMERAL_EDGE_ISOLATE' }`; concurrent `/profile` returns `429`/`409` single-flight | Pending (`M-05`) |
| `REQ-11` (Deno `OTEL_DENO=true`) | Run Deno 2 with `OTEL_DENO=true` against local OTLP collector stub | E2E (Deno) | Single root span enriched with `http.route`, zero duplicate HTTP server spans | Pending (`M-04`) |
| `REQ-12`, `REQ-13` (AX JSON + Exemplars) | Validate JSON snapshot schema + OpenMetrics Exemplar syntax (`# {trace_id="...",span_id="..."}`) | Contract / Golden | Deterministic sorted output matching `schemaVersion: "1.0"` and OpenMetrics grammar | Pending (`M-01`, `M-04`) |

### 15.4 Backward-compatibility and regression test plan

- **Existing supported API:** Re-run full existing test suites for `@nextrush/types`, `@nextrush/router`, `@nextrush/core`, `@nextrush/class`, `@nextrush/cls`, `@nextrush/timer`, `@nextrush/logger`, `@nextrush/request-id`, `@nextrush/health`, and `nextrush`.
- **Deprecated paths:** None introduced.
- **Legacy data / formats:** Verify Prometheus 0.0.4 text format (default) alongside OpenMetrics 1.0.0 (`openMetrics: true`).
- **Previous versions / adapters:** Verify custom adapters not supplying `TelemetryCapabilities` or `waitUntil` run safely with degraded inline defaults.
- **Regression cases:** Preserve HTTP `QUERY` (`RFC-054`) conformance scenarios `#50–#53` and streaming SSE/NDJSON scenarios (`RFC-053`).
- **Differential / golden tests:** Compare Functional vs Class route snapshot output for identical paths/methods to prove schema parity.

### 15.5 Rollout, release, and adoption plan

- **Release path:** Additive minor release via Changesets for existing touched packages (`@nextrush/types`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/core`, `@nextrush/class`, adapters) + initial `0.1.0` experimental/opt-in release for `@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler`.
- **Enablement:** Strictly opt-in (`app.use(tel.middleware())`). No change for un-instrumented apps.
- **Rollout stages:** (1) Core + Tier 1 metrics & Tier 2 tracing in dev/staging; (2) Canary production enablement with `ratio: 0.01`, Worker offload, and self-telemetry drop dashboards; (3) OTLP collector tail sampling + canary `@nextrush/profiler` watchdog.
- **Disablement / rollback trigger:** See §16.
- **Completion criteria:** All `M-01..M-06` exit conditions met, cross-runtime conformance passing, and benchmark numbers documented in ADR/website docs.

### 15.6 Verification coverage and completion gate

- [ ] Every Must requirement (`REQ-01..REQ-12`) has an acceptance condition and passing evidence.
- [ ] Every applicable requirement maps to a verification method.
- [ ] Relevant boundaries, invalid inputs, and all 7 failure modes (§3.2) are covered.
- [ ] Existing supported behaviour (`timer`, `logger`, `request-id`, `health`, `cls`, `QUERY`) is regression-tested.
- [ ] Upgrade, downgrade, and mixed-version W3C propagation behaviour is tested.
- [ ] Adapter conformance behaviour is verified on Node, Bun, Deno, and `workerd`.
- [ ] Performance claims (`< 50 ns`, `< 120 ns`, worker offload p99) have reproducible measurements.
- [ ] Security checks (`baggage`, PII redaction, prod endpoint auth, profiler DoS mutex) pass.
- [ ] Documentation and examples listed in §5.3 are updated and verified.
- [ ] Milestone exit conditions are met and evidence is linked.

### 15.7 Agent handoff and execution record

- **Completed:** `M-01..M-05` implemented and verified (`5 / 6` applicable milestones, `83%`); `M-06` conformance `#54–#59`, `ADR-0041`, package docs, `03-gap-checklist.md`, and repo `validate:*` gates complete.
- **In progress:** `M-06` remaining polish (`apps/website` deep telemetry MDX guides, `openspec sync/archive`, Bun `#55` SSE timeout + Deno Vitest runner fix, and `performance`-governor worker-vs-inline 500-route scrape benchmark).
- **Progress refreshed:** `Yes — 5 / 6 (83%) synced with §15.1.`

---

## 16. Rollback & Recovery

- **Rollback / recovery trigger:** Sustained HTTP latency regression (`> 5%` p99), unexpected worker-thread crash loop (`workerRestartsTotal >= 3` in 5m), unintended PII leakage in exported spans, or `> 5%` heap overhead attributable to telemetry.
- **Decision authority:** Service owner / on-call SRE (for runtime disablement) or Framework Decision Owner (for package rollback/deprecation).
- **Rollback steps:**
  1. *Immediate operational mitigation (no redeploy if env-wired):* Switch `transport.mode` from `'worker'` to `'inline'` (if worker RSS/crashes trigger), or drop `sampling.ratio` to `0` (disables Tier 2 tracing while preserving Tier 1 metrics), or disable `tel.middleware()` registration via feature flag.
  2. *Profiler isolation:* Unmount `/_nextrush/profile` and disable `leakWatchdog` independently of `@nextrush/telemetry`.
  3. *Package rollback:* Remove `@nextrush/otel` / `@nextrush/profiler` / `@nextrush/telemetry` imports and redeploy; core application routes remain unaffected because contracts are additive.
- **Data and external side effects:** Telemetry is append-only external stream data. If PII was accidentally exported before rollback, purge affected time range/attributes in the external tracing backend (Tempo/Jaeger/Datadog) using trace-retention/scrub APIs — reverting app code stops new leakage but does not erase historical backend spans.
- **Compatibility during rollback:** Un-instrumented services ignore inbound `traceparent` cleanly; downstream services simply start fresh root traces (temporary gap in distributed correlation only).
- **Verification after recovery:** Confirm `inFlight` tracking removed or flat, process RSS returns to baseline, p99 latency returns to pre-change band, and no active worker threads remain.
- **Known limitations:** Historical spans dropped during outage or deleted during PII scrub cannot be reconstructed.

---

## 17. Future Work

- **Local Dev Inspector Web UI (`@nextrush/dev`):** Browser dashboard consuming `/_nextrush/metrics?format=json`, `/_nextrush/traces/stream`, and `/_nextrush/profile` to render live route latency charts, middleware waterfall flamegraphs, and heap-slope graphs (deferred per `OUT-01`).
- **Continuous profiling backend push exporters:** Built-in `pprof` push to Grafana Pyroscope / Polar Signals Parca from `@nextrush/profiler`.
- **OTLP/gRPC transport adapter:** Optional Node-only gRPC sink (`@grpc/grpc-js`) if enterprise collectors forbid OTLP/HTTP (`4318`).
- **HTTP `QUERY` cache telemetry:** Cache-hit / normalized-body-hash metrics integrating with RFC 10008 `QUERY` caching middleware.
- **Live MCP / AX diagnostic tool:** Expose `TelemetrySnapshot` and Markdown CPU profiles through an optional dev-only MCP server endpoint for autonomous debugging agents.
- **Cross-worker shared-memory cluster pool:** Single Telemetry Worker serving multiple Node/Bun `worker_threads` HTTP listeners inside one OS process via per-thread SPSC ring arrays.

---

## 18. Open Questions

*All blocking open questions (`OQ-01..OQ-05`) were resolved and locked in `v0.2` (`2026-12-06`).*

| ID | Question | Locked Decision (`v0.2`) |
|---|---|---|
| `OQ-01` | **Package count** | **3 standalone packages:** `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler` (isolates `@opentelemetry/api` and native/privileged profiler APIs; preserves `hello-nextrush-*` bundle headroom). |
| `OQ-02` | **Default production head-sampling ratio** | **`ratio: 0.01` (1%)** in prod (`1.0` in dev), `alwaysSampleErrors: true` **bounded by `errorSampleCapPerSec: 100` token bucket**, `slowRequestThresholdMs: 500`, and `alwaysSampleTiers`. |
| `OQ-03` | **Telemetry Worker Thread default (`transport.mode`)** | *(Superseded — removed in `telemetry-worker-surface-purge`, see `M-03`.)* L1 telemetry runs strictly inline; any future off-thread exporter is governed by `ADR-0043`. |
| `OQ-04` | **Relationship with `@nextrush/timer`** | **Hard-remove `packages/middleware/timer/`** (zero deprecation shims). Absorb modern `responseTime()` and `serverTiming()` into `@nextrush/telemetry`. |
| `OQ-05` | **OTLP/HTTP Protobuf encoding in `M-04`** | **Hybrid extensible `IR -> TelemetryWireCodec -> TelemetryCompressor -> TelemetryExporterTransport` pipeline** shipping **both zero-dep `otlpJsonCodec` and `otlpProtobufCodec`**, with `protocol: 'auto'` defaulting to `'http/protobuf'` in prod (one-time sticky `415` downgrade to `'http/json'`) and `'http/json'` in dev. |
| `OQ-06` | **Meta-package `nextrush` re-export** | **Standalone `@nextrush/*` installs first** (keeps core meta-package dependency graph minimal). |

---

## 19. Decisions Log

| Date | Topic | Decision | Rationale | Reference |
|---|---|---|---|---|
| `2026-12-06` | Initial Draft | Drafted RFC-055 as `Draft` (`Not started`) before writing any implementation code | Author explicitly requested a complete reviewable Draft proposal prior to implementation. | Revision `v0.1` |
| `2026-12-06` | Approval & Conflict Reconciliation | Promoted RFC-055 to `Approved` (`v0.2`), locked `OQ-01..OQ-05`, and reconciled `C-01..C-10` (`maxSeries: 1000`, `100/s` error-storm token bucket, `2048`/`4 MiB` dual queue, non-atomic single-writer slab, optional HDR `9.5 KiB`/`68 KiB`, `@nextrush/health` `CheckFn`, `@nextrush/class` compile-before-`ready()` rebind, sub-router `routeIdOffset`, capability-only driver selection, `<100 LOC` `route-id.ts`, `@nextrush/stream` TTFT/abort fixes) | Resolves all 10 verified source/Playbook conflicts before Phase 1 implementation. | Revision `v0.2` · `ADR-0041` |

### 19.1 Final decision record

- **Status:** `Approved`
- **Decision owner:** Tanzim Hossain
- **Decision date:** `2026-12-06`
- **Conditions / follow-up:** Durable decisions recorded in [ADR-0041](../../adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md) and OpenSpec change `openspec/changes/telemetry-otel-profiling/`.

---

## 20. References

### Repository sources

- `docs/RFC/TEMPLATE.md` (canonical `vNext` RFC template)
- `docs/RFC/INDEX.md` (global RFC registry)
- `docs/audits/03-gap-checklist.md` (lines 479–513: `T025`, `T026`, `T027`, `T028`)
- `packages/types/src/runtime.ts` (`Runtime`, `PlatformId`, `ProxyTrust`, `RuntimeCapabilities`)
- `packages/types/src/context.ts` (`Context`, `state`, `runtime`, `platform`, `signal`)
- `packages/types/src/adapter-context.ts` (`FetchContext.waitUntil`)
- `packages/runtime/src/profiles.ts` (`CapabilityProfile` per runtime)
- `packages/runtime/src/wait-until.ts` (`resolveGlobalWaitUntilContext`, `trackBackgroundPromise`, `drainTrackedPromises`)
- `packages/cls/src/store.ts` & `packages/cls/src/index.ts` (`createClsStore`, `clsMiddleware.slotted`, `node:async_hooks` import)
- `packages/adapters/node/src/adapter.ts` (`ServeOptions.reusePort`, `ServeOptions.loadShedding`, `createLoadShedder`)
- `packages/adapters/conformance/src/certification.ts` (behavioral conformance certification rules)
- packages/middleware/timer/src/index.ts (removed; `timer`, `responseTime`, `serverTiming`, `detailedTimer`)
- `packages/middleware/logger/src/index.ts` (`ctx.log`)
- `packages/middleware/request-id/src/index.ts` (`requestId`, `correlationId`, `traceId`)
- `packages/middleware/health/src/index.ts` (`health`, `CheckFn`, `DEFAULT_LIVEZ_PATH`, `DEFAULT_READYZ_PATH`)

### Related engineering records

- [RFC Index](../INDEX.md)
- [RFC-002: Route Metadata System](../request-data/002-route-metadata.md)
- [RFC-009: Service lifecycle hooks (`OnInit`/`OnShutdown`)](../class-runtime/009-lifecycle-hooks.md)
- [RFC-010: Interceptors](../class-runtime/010-interceptors.md)
- [RFC-011: Exception filters](../class-runtime/011-exception-filters.md)
- [RFC-013: Enforced adapter contract (`ServerAdapter`/`FetchAdapter`)](013-adapter-contract.md)
- [RFC-022: Bounded, cancellation-aware teardown lifecycle](../class-runtime/022-bounded-teardown-lifecycle.md)
- [RFC-034: `@nextrush/cookies` — first-class `ctx.cookies` context capability](../request-data/034-cookies-first-class-context-capability.md)
- [RFC-036: `@nextrush/logger` — public surface policy & `@nextrush/log` v0.3 migration](../request-data/036-logger-log-v03-surface.md)
- [RFC-039: Precompile the per-request tax](039-precompile-per-request-tax.md)
- [RFC-040: Resource budgets and request-path footprint](040-resource-budgets-and-request-path-footprint.md)
- [RFC-053: `@nextrush/stream` v2 — edge-native delivery, pre-first-byte error semantics & streaming DX](../request-data/053-stream-v2-edge-dx-and-semantics.md)
- [RFC-054: First-Class HTTP `QUERY` Method (RFC 10008) Support](054-http-query-method.md)
- [Enterprise Gap Checklist (`T025–T028`)](../../audits/03-gap-checklist.md)

### External specifications and prior art

- W3C Trace Context Specification (`traceparent`, `tracestate`): https://www.w3.org/TR/trace-context/
- W3C Baggage Specification: https://www.w3.org/TR/baggage/
- OpenTelemetry Specification (Metrics SDK cardinality limits, Exemplars, OTLP/HTTP, Semantic Conventions): https://opentelemetry.io/docs/specs/otel/
- OpenTelemetry eBPF Instrumentation (formerly Grafana Beyla): https://opentelemetry.io/docs/zero-code/obi/
- Prometheus / OpenMetrics 1.0 Exposition Format: https://openmetrics.io/
- Node.js Documentation (`node:diagnostics_channel`, `node:inspector/promises`, `node:v8`, `node:perf_hooks`, `node:worker_threads`): https://nodejs.org/api/
- Bun Documentation (`bun:jsc`, `--cpu-prof`, `--cpu-prof-md`): https://bun.sh/docs
- Deno 2 OpenTelemetry Documentation (`OTEL_DENO`): https://docs.deno.com/runtime/fundamentals/open_telemetry/
- Cloudflare Workers Observability & Tail Workers: https://developers.cloudflare.com/workers/observability/
- Spring Boot / Micrometer Observation API: https://docs.micrometer.io/micrometer/reference/observation.html

### Verification artefacts

- Session prior-art research brief: `telemetry_architecture_research.md` (`2026-12-06`, conversation artifact directory)
- Benchmark reports & conformance logs: *Pending `M-01..M-06` implementation.*
