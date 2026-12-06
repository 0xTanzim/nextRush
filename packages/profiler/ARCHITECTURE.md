# `@nextrush/profiler` — Architecture

> Capability-negotiated multi-runtime CPU/heap profiling, periodic memory-slope watchdog, and guarded single-flight HTTP capture endpoint.

## At a glance

| | |
| --- | --- |
| **Package** | `@nextrush/profiler` |
| **Version / maturity** | `1.0.0` (New) |
| **Architectural layer / boundary** | L2/L3 opt-in runtime package |
| **Repository path** | `packages/profiler` |
| **Direct internal dependencies** | `@nextrush/runtime`, `@nextrush/types` |
| **Important external dependencies** | None (`0` runtime third-party dependencies, `0` native addons) |
| **Public entry points** | `.` |
| **Runtime / platform** | Node.js `>=24`, Bun, Deno, Edge/Serverless (capability stub) |
| **State / resource scope** | Application-scoped watchdog timer (`.unref()`'d) and single-flight capture mutex |
| **Primary verification** | `pnpm --filter @nextrush/profiler test` |

## 1. Purpose and system context

`@nextrush/profiler` isolates privileged runtime inspection APIs (`node:inspector/promises`, `node:v8`, `node:perf_hooks`, `bun:jsc`, `Deno.memoryUsage`) out of `@nextrush/core` and `@nextrush/telemetry`. Driver selection uses `RuntimeCapabilities` flags exclusively so it satisfies `nextrush/no-runtime-identity-capability` and degrades deterministically on ephemeral Edge isolates.

```mermaid
flowchart LR
    Caps["getRuntimeCapabilities()"] --> Reg["selectProfilerDriver()"]
    Reg -->|"caps.denoMemory"| Deno["createDenoV8Driver"]
    Reg -->|"caps.jscProfiler"| Bun["createBunJscDriver"]
    Reg -->|"caps.v8Profiler"| Node["createNodeV8Driver"]
    Reg -->|"none supported"| Edge["createEdgeStubDriver (EPHEMERAL_EDGE_ISOLATE)"]
```

## 2. Guarded `/_nextrush/profile` state machine

`createProfileHandler()` protects production processes from overlapping inspector sessions or profiler-induced CPU spikes using a strict single-flight mutex and cooldown window:

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Capturing: "POST /_nextrush/profile (authorized, allowInProduction)"
    Capturing --> Capturing: "Concurrent POST -> 409 Conflict"
    Capturing --> Cooldown: "Capture complete / capped at maxCaptureDurationMs"
    Cooldown --> Cooldown: "POST before cooldownMs -> 429 + Retry-After"
    Cooldown --> Idle: "now >= lastFinishedAt + cooldownMs"
```

## 3. Watchdog & RSS/PSS diagnosis

`createWatchdog()` samples `rss`, `heapTotal`, `heapUsed`, `external`, `arrayBuffers`, and (on Linux) `/proc/self/smaps_rollup` on a `.unref()`'d periodic interval—never on the HTTP hot path and never inside `/_nextrush/metrics` scrapes. `watchdog.healthCheck()` returns a `@nextrush/health`-compatible `CheckFn` (`(signal?: AbortSignal) => boolean`) that flips `/readyz` to `503` when consecutive positive heap slopes are detected, while `heapSlopeReport()` distinguishes managed JS heap growth from native allocator fragmentation.

## 4. Constraints and invariants

- **Zero runtime-identity branching:** `src/registry.ts` MUST branch only on `RuntimeCapabilities` booleans (`denoMemory`, `jscProfiler`, `v8Profiler`).
- **No per-scrape `heapStats()`:** `bun:jsc` `heapStats()` is invoked only by periodic watchdog ticks or explicit `capture()`, never during `/metrics` scrapes.
- **Production fail-closed:** `allowInProduction` defaults to `false`; enabling it without `authorize(ctx)` throws `ProfilerConfigError('TELEMETRY_ENDPOINT_UNPROTECTED')`.

## 5. Related

- [README](./README.md)
- [RFC-055: Telemetry, OpenTelemetry & Multi-Runtime Profiling](../../docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md)
- [ADR-0041](../../docs/adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md)
