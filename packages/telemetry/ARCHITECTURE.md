# `@nextrush/telemetry` — Architecture

> Pure-Web L1 telemetry core (`0` runtime dependencies) with dense typed-array route histograms, fail-closed W3C trace propagation, and optional L2/L3 worker offload over `SharedArrayBuffer` SPSC rings.

## At a glance

| | |
| --- | --- |
| **Package** | `@nextrush/telemetry` |
| **Version / maturity** | `1.0.0` (New) |
| **Architectural layer / boundary** | L1 portable core (`.`); L2/L3 optional subpaths (`./cls`, `./diagnostics`, `./worker`) |
| **Repository path** | `packages/telemetry` |
| **Direct internal dependencies** | `@nextrush/types` (optional peer: `@nextrush/cls`) |
| **Important external dependencies** | None (`0` runtime third-party dependencies) |
| **Public entry points** | `.`, `./cls`, `./diagnostics`, `./worker` |
| **Runtime / platform** | Node.js `>=24`, Bun, Deno, Cloudflare Workers (`workerd`), Vercel/Netlify Edge, Serverless |
| **State / resource scope** | Application-scoped `HistogramBank`, bounded queue/ring, `.unref()`'d flush timers |
| **Primary verification** | `pnpm --filter @nextrush/telemetry test` |

## 1. Purpose and system context

`@nextrush/telemetry` separates **hot-path request observation** from **wire serialization and export** (`@nextrush/otel`) and **runtime-specific profiling** (`@nextrush/profiler`). The ergonomic `observe()` / `ObserveModule` entrypoint lives in `@nextrush/observe` (meta-package wrapping telemetry + otel + profiler). Keeping the root entrypoint (`.`) 100% free of `node:*` imports allows the same telemetry core to run on bare Web/Edge isolates (`workerd`) while opting into `AsyncLocalStorage`, `node:diagnostics_channel`, or `worker_threads` + `SharedArrayBuffer` only via dedicated subpaths.

```mermaid
flowchart TB
    subgraph L1["L1 Portable Core (@nextrush/telemetry)"]
        Obs["TelemetryObserver (onRequestStart / onRouteMatched / onStage / onRequestEnd)"]
        Hist["HistogramBank (128 B/slot u32 + f64) & HdrHistogram"]
        W3C["W3C TraceContext + Fail-Closed Baggage + Redactor + Sampler"]
        Obs --> Hist
        Obs --> W3C
    end

    subgraph L2["L2/L3 Optional Subpaths"]
        CLS["./cls (AsyncLocalStorage SlottedView)"]
        Diag["./diagnostics (node:diagnostics_channel)"]
        Worker["./worker (SPSC SAB Ring + SlabPool + cgroup/PSS + N:1 Hub)"]
    end

    Core["@nextrush/core / @nextrush/class / @nextrush/stream"] --> Obs
    W3C -->|"TelemetrySink"| Otel["@nextrush/otel (OTLP JSON/Protobuf)"]
    Obs -.-> CLS
    Obs -.-> Diag
    W3C -.-> Worker
```

## 2. Adaptive transport topologies (`./worker`)

`resolveTransportMode()` selects one of three topologies deterministically from `RuntimeCapabilities` and Linux `cgroup v2` quotas (without spawning unnecessary V8 isolates on constrained containers or `SO_REUSEPORT` multi-process deployments):

1. **`inline`**: Edge/Serverless/constrained containers (`< 512 MiB` or `< 2 vCPU`) or metrics-only setups (`sinks.length === 0`). Plain non-atomic `Uint32Array` writes on the HTTP event loop; flushed via `waitUntil()` or async timer.
2. **`worker` (1:1)**: Single-process Node/Bun with remote sinks and sufficient `cgroup` headroom. HTTP thread writes to a `SharedArrayBuffer` SPSC ring (`SpscRingBuffer`, power-of-2 capacity, dual item + byte budget) and a dedicated Telemetry Worker drains, redacts, and exports off the event loop.
3. **`shared-worker-pool` (N:1)**: In-process `worker_threads` HTTP clusters register disjoint SPSC rings with `createSharedTelemetryHub()`, sharing one Telemetry Worker across `N` HTTP threads to cut telemetry PSS by `N`x.

## 3. Request, streaming, and shutdown lifecycle

```mermaid
sequenceDiagram
    participant Adapter as Runtime Adapter
    participant Core as "@nextrush/core"
    participant Stream as "@nextrush/stream"
    participant Tel as "@nextrush/telemetry"

    Adapter->>Core: request + ingressMs
    Core->>Tel: onRequestStart(ctx, startNs) -> token (inFlight += 1)
    Core->>Tel: onRouteMatched(token, routeId, routePattern, methodId)
    alt Streaming response
        Core->>Stream: runSSEStream / runNDJSONStream
        Stream->>Tel: claimOwnership()
        Stream->>Tel: onStreamFirstToken(token, ttftMs) (excludes SSE comments)
        Stream->>Tel: onStreamTokens(token, count)
        Stream->>Tel: onRequestEnd(token, status, reqBytes, resBytes, aborted)
    else Buffered response
        Core->>Tel: onRequestEnd(token, status, reqBytes, resBytes, false, err)
    end
    Note over Adapter,Tel: Edge adapters call waitUntil(flush()); Node calls app.onClose(shutdown) (2.5s cap).
```

## 4. Constraints and invariants

- **L1 purity:** `packages/telemetry/src/index.ts` and `packages/telemetry/src/core/**` MUST contain zero static `node:*` imports (enforced by `l1-purity-and-ax-hygiene.test.ts`).
- **Cardinality bound:** `CardinalityGuard` caps custom metric series at `maxSeries` (default `1000`) and rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`, `toString`).
- **Error-storm bound:** `createSampler()` bounds `alwaysSampleErrors` via a token bucket (`errorSampleCapPerSec: 100` default) and records throttled events in `selfTelemetry.errorStormThrottled`.
- **Dual queue budget:** Span queues enforce both `maxQueueSize` (`2048`) and `maxQueueBytes` (`4 MiB`).

## 5. Related

- [README](./README.md)
- [RFC-055: Telemetry, OpenTelemetry & Multi-Runtime Profiling](../../docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md)
- [ADR-0041](../../docs/adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md)
