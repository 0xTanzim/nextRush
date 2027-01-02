# `@nextrush/telemetry` — Architecture

> Pure-Web L1 telemetry core (`0` runtime dependencies) with dense typed-array route histograms and fail-closed W3C trace propagation, running strictly inline. *(Superseded: the former `./worker` `SharedArrayBuffer` offload subpath was purged in `telemetry-worker-surface-purge` — see `ADR-0043`.)*

## At a glance

| | |
| --- | --- |
| **Package** | `@nextrush/telemetry` |
| **Version / maturity** | `2.0.0` (Stable) |
| **Architectural layer / boundary** | L1 portable core (`.`); L2 optional subpaths (`./cls`, `./diagnostics`) |
| **Repository path** | `packages/telemetry` |
| **Direct internal dependencies** | `@nextrush/types` (optional peer: `@nextrush/cls`) |
| **Important external dependencies** | None (`0` runtime third-party dependencies) |
| **Public entry points** | `.`, `./cls`, `./diagnostics` |
| **Runtime / platform** | Node.js `>=24`, Bun, Deno, Cloudflare Workers (`workerd`), Vercel/Netlify Edge, Serverless |
| **State / resource scope** | Application-scoped `HistogramBank`, bounded queue/ring, `.unref()`'d flush timers |
| **Primary verification** | `pnpm --filter @nextrush/telemetry test` |

## 1. Purpose and system context

`@nextrush/telemetry` separates **hot-path request observation** from **wire serialization and export** (`@nextrush/otel`) and **runtime-specific profiling** (`@nextrush/profiler`). The ergonomic `observe()` / `ObserveModule` entrypoint lives in `@nextrush/observe` (meta-package wrapping telemetry + otel + profiler). Keeping the root entrypoint (`.`) 100% free of `node:*` imports allows the same telemetry core to run on bare Web/Edge isolates (`workerd`) while opting into `AsyncLocalStorage` or `node:diagnostics_channel` only via dedicated subpaths.

```mermaid
flowchart TB
    subgraph L1["L1 Portable Core (@nextrush/telemetry)"]
        Obs["TelemetryObserver (onRequestStart / onRouteMatched / onStage / onRequestEnd)"]
        Hist["HistogramBank (128 B/slot u32 + f64) & HdrHistogram"]
        W3C["W3C TraceContext + Fail-Closed Baggage + Redactor + Sampler"]
        Obs --> Hist
        Obs --> W3C
    end

    subgraph L2["L2 Optional Subpaths"]
        CLS["./cls (AsyncLocalStorage SlottedView)"]
        Diag["./diagnostics (node:diagnostics_channel)"]
    end

    Core["@nextrush/core / @nextrush/class / @nextrush/stream"] --> Obs
    W3C -->|"TelemetrySink"| Otel["@nextrush/otel (OTLP JSON/Protobuf)"]
    Obs -.-> CLS
    Obs -.-> Diag
```

## 2. Inline execution model

Telemetry records metrics into flat typed arrays on the HTTP event loop and flushes configured `TelemetrySink` implementations asynchronously (via `waitUntil()` on Edge/Serverless or `.unref()`'d timers on long-running runtimes). *(Superseded: the former off-thread `./worker` subpath and `TransportOptions` modes were purged in `telemetry-worker-surface-purge`; any future off-thread exporter must follow `ADR-0043`.)*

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
- **Opt-in ambient tenant correlation:** `TelemetryOptions.readAmbientTenant` (default `false`) reads `readAmbientTenantBinding(token.ctx.state)` inside `finalizeRequest()` strictly for sampled spans and `nextrush.event.v1` wide events when `token.userContext?.tenantId === undefined`, never adding tenant IDs to Tier-1 Prometheus labels. `nextrush.tenant.{id,region,cell}` are listed in `OPAQUE_ALLOWED_KEYS` in `redactor.ts` to prevent opaque-shape false positives on hyphenated identifiers while keeping known-secret scrubbing and custom `redactAttribute` hooks active.

## 5. Related

- [README](./README.md)
- [RFC-055: Telemetry, OpenTelemetry & Multi-Runtime Profiling](../../docs/RFC/runtime-adapters/055-telemetry-otel-and-multi-runtime-profiling.md)
- [ADR-0041](../../docs/adr/runtime-adapters/ADR-0041-telemetry-otel-and-multi-runtime-profiling.md)
