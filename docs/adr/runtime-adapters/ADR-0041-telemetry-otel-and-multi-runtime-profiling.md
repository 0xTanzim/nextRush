# ADR-0041 — Multi-runtime telemetry, hybrid OTLP codec, adaptive worker transport, and `@nextrush/timer` removal

- **Status:** `Accepted`
- **Primary group:** `runtime-adapters`
- **Secondary tags:** `package-governance`, `security`, `performance`
- **Date:** `2026-12-06`
- **Deciders:** Tanzim Hossain
- **Governing RFC:** `docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md`
- **OpenSpec change:** `openspec/changes/telemetry-otel-profiling/`
- **Supersedes:** `—`
- **Superseded by:** `—`
- **Related:** `ADR-0005`, `ADR-0009`, `ADR-0012`, `ADR-0029`, `ADR-0040`

---

## Lifecycle progress

`Proposed ▶ Accepted ▶ Shipped` · `[████████████░░░░░░░░]` **Accepted** — Phase 0 Governance & Spec Lock complete

---

## Context

NextRush previously lacked a unified production observability stack (`T025–T028` in `docs/audits/03-gap-checklist.md`), relying on fragmented utilities (`@nextrush/timer`, `@nextrush/request-id`, `@nextrush/logger`). Delivering enterprise-grade observability across Node.js (`>=24`), Bun, Deno 2, Cloudflare Workers (`workerd`), Vercel/Netlify Edge, and Serverless platforms requires locking five architectural boundaries that cannot be changed cheaply after public release:

1. **Bundle-budget and peer-dependency isolation:** `hello-nextrush-root`, `hello-nextrush-bun`, and `hello-nextrush-node` have only `2.9–4.2 KB` of bundle headroom in `apps/benchmark/suites/dev-check/budgets.json`. Core packages and adapters must remain free of `@opentelemetry/api` and privileged profiler APIs (`node:inspector`, `bun:jsc`).
2. **Multi-tenant scale & storm resilience:** Unbounded metric series, unbounded error sampling during 500-storms, or unbounded exporter queues cause container OOMs.
3. **RSS/PSS cost of worker offloading:** Spawning one dedicated Telemetry Worker per `SO_REUSEPORT` OS process wastes `15–30 MiB` of private dirty memory per isolate and burns `cgroup v2` CFS quota; hot-path `Atomics.add` adds unnecessary `LOCK XADD` / `dmb ish` barriers on single-writer HTTP threads.
4. **No-legacy surface policy:** Maintaining `@nextrush/timer` (`236 LOC`, zero internal runtime dependents) alongside `@nextrush/telemetry` creates duplicate timing middleware, double monotonic clock reads, and dead maintenance surface.
5. **Zero-dep OTLP wire transport:** Requiring `@protobufjs` bloats edge bundles, while shipping JSON-only OTLP sacrifices ~2x wire efficiency for trace/span IDs in production.

---

## Decision

1. **Three standalone packages (`OQ-01`):**
   Ship `@nextrush/telemetry` (portable L1 Web core + L2 `./worker`, `./cls`, `./diagnostics` subpaths), `@nextrush/otel` (L2 OTLP exporter + optional `@opentelemetry/api` peer bridge + `OTEL_DENO=true` enrich interop), and `@nextrush/profiler` (L2/L3 capability-negotiated V8/JSC/Deno profiler + `@nextrush/health` `CheckFn` leak-slope watchdog). Keep all three out of `nextrush` root, `@nextrush/core`, and adapter default bundles (`<= 1.0 KB` combined additive hooks in `types`/`router`/`runtime`/`core`/`stream`).
2. **Bounded sampling & cardinality guardrails (`OQ-02`, `C-01`, `C-02`, `C-04`):**
   Default `maxSeries: 1000` with overflow bucket + dev suspect-key warning; default production head sampling `ratio: 0.01` (`1.0` in dev) with `alwaysSampleErrors: true` bounded by a `100/s` token bucket (`errorSampleCapPerSec: 100`), `slowRequestThresholdMs: 500`, `alwaysSampleTiers`, and dual export queue caps (`maxQueueSize: 2048`, `maxQueueBytes: 4 MiB`). Support `128 B/slot` 24-bucket log-linear route histograms plus opt-in service-global HDR histograms (`9.5 KiB` at `sig_digits: 2`, `68.0 KiB` at `sig_digits: 3`).
3. **Adaptive 3-mode transport & single-writer slab (`OQ-03`, `C-03`):**
   Resolve `transport.mode: 'auto'` deterministically from `RuntimeCapabilities`, sink presence, `cgroup v2` memory/CPU quotas (`>= 512 MiB` and `>= 2 vCPU`), and cluster hub configuration into `'inline'`, `'worker'` (`1:1`), or `'shared-worker-pool'` (`N:1` fan-in over disjoint power-of-2 SPSC `SharedArrayBuffer` rings). Use plain non-atomic `Uint32Array` writes on single-writer HTTP threads and amortized batch `Atomics.store` on SPSC publication.
4. **Hard-remove `@nextrush/timer` (`OQ-04`):**
   Delete `packages/middleware/timer/` (zero deprecation shims) and absorb modern tree-shakeable `responseTime()` and `serverTiming()` helpers into `@nextrush/telemetry`.
5. **Hybrid extensible OTLP wire-codec pipeline (`OQ-05`):**
   Decouple `IR -> TelemetryWireCodec -> TelemetryCompressor -> TelemetryExporterTransport`, shipping both zero-dep `otlpJsonCodec` and zero-dep `otlpProtobufCodec` (`ProtoWriter` over bounded scratch slab). `protocol: 'auto'` defaults to `'http/protobuf'` in production (with one-time sticky `415` downgrade to `'http/json'`) and `'http/json'` in development.
6. **Reconciled integration contracts (`C-06..C-10`):**
   `profiler.healthCheck()` returns `@nextrush/health` `CheckFn` (`boolean`); `@nextrush/class` records controller descriptors for compile-before-`ready()` rebinding; mounted sub-routers assign monotonic `routeIdOffset`; profiler drivers select strictly via `RuntimeCapabilities` flags; `@nextrush/router` extracts `route-id.ts` (`< 100 LOC`); `@nextrush/stream` excludes SSE heartbeats from TTFT and holds root span/`inFlight` until stream completion/abort.

---

## Options considered

- **3 standalone packages + adaptive 3-mode transport + hybrid JSON/Protobuf codecs + `@nextrush/timer` removal** — ✅ chosen: isolates peer/privileged deps, protects `hello-nextrush-*` bundle budgets, eliminates `2N` isolate RSS/PSS waste, and removes duplicate timing middleware.
- **2 packages (merging `@nextrush/otel` into `@nextrush/telemetry/otel`)** — ❌ rejected: couples `@opentelemetry/api` peer metadata and OTLP pipeline into the base telemetry package.
- **JSON-only OTLP or `@protobufjs` dependency** — ❌ rejected: JSON-only doubles trace/span ID wire size in production; `@protobufjs` violates the zero-runtime-dep edge budget.
- **Keep `@nextrush/timer` permanently alongside `@nextrush/telemetry`** — ❌ rejected: violates the repository's zero-legacy-package policy and duplicates monotonic clock reads and header formatting.

---

## Consequences

- **Positive:** Enterprise `T025–T028` observability with zero overhead when disabled, bounded memory and storm protection under multi-tenant load, portable L1 core on bare `workerd`, and honest capability-negotiated profiling across Node/Bun/Deno/Edge.
- **Negative / cost:** Removing `@nextrush/timer` (`v1.0.2`) is a major breaking change for external consumers importing `@nextrush/timer` directly (mitigated by `responseTime()` / `serverTiming()` in `@nextrush/telemetry` and migration docs). Hand-written `otlpProtobufCodec` requires differential golden tests against official OTLP `.proto` definitions.
- **Neutral:** Standalone `nextrush/telemetry` meta-package re-export remains deferred (`OQ-06`).
