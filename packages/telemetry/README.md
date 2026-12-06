**NextRush - Package documentation**

# `@nextrush/telemetry`

> Zero-dependency, pure-Web L1 telemetry, low-cardinality metrics, W3C trace context, and timing middleware for NextRush.

Part of [NextRush](https://nextrush.dev/) - a TypeScript-first backend framework for explicit, composable HTTP APIs.

[Website](https://nextrush.dev/) | [Documentation](https://nextrush.dev/docs) | [Package catalogue](https://nextrush.dev/packages) | [Source](https://github.com/0xTanzim/nextrush)

- **Role:** Observability (Tier 1 metrics, Tier 2 tracing, timing headers, optional worker offload)
- **Release status:** New (`1.0.0`)
- **Included in `nextrush`:** No (install directly to keep core bundle size minimal)
- **Runtime:** Node.js `>=24`, Bun, Deno, Cloudflare Workers (`workerd`), Vercel/Netlify Edge, AWS Lambda (L1 core `.` has zero `node:*` imports)

## Install

```bash
npm install @nextrush/telemetry
```

<details>
<summary>Other package managers</summary>

```bash
pnpm add @nextrush/telemetry
```

```bash
yarn add @nextrush/telemetry
```

```bash
bun add @nextrush/telemetry
```

</details>

## Quick start

```ts
import { createApp } from '@nextrush/core';
import { createTelemetry } from '@nextrush/telemetry';

const tel = createTelemetry({
  serviceName: 'orders-api',
  environment: process.env.NODE_ENV,
});

const app = createApp({ telemetry: tel.observer });

app.get('/users/:id', (ctx) => {
  ctx.json({ id: ctx.params.id });
});

app.get(
  '/_nextrush/metrics',
  tel.metricsHandler({
    authorize: (ctx) => ctx.get('authorization') === `Bearer ${process.env.METRICS_TOKEN}`,
  }),
);
```

This records per-route latency histograms keyed by route template (`/users/:id`, or `UNMATCHED` for 404s) and serves Prometheus, OpenMetrics, or JSON snapshots at `/_nextrush/metrics`.

## Capabilities

- **Tier 1 low-cardinality metrics:** Flat `Uint32Array` + `Float64Array` 24-bucket log-linear `HistogramBank` (`128 B/slot`) keyed by dense `(method, routePattern)` `routeId`, plus optional `createHdrHistogram()` (`1 us .. 60 s`).
- **Cardinality & prototype-pollution guard:** `CardinalityGuard` enforces `maxSeries` (default `1000`), routes overflow to `DYNAMIC_OVERFLOW`, and blocks `__proto__`, `constructor`, `prototype`, and `toString` keys.
- **Tier 2 W3C Trace Context & sampling:** Parses/propagates `traceparent` and `tracestate`, keeps `baggage` fail-closed by default (`acceptInbound: false`), redacts sensitive headers (`authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`), and bounds error storms with a `100/s` token bucket.
- **Outbound propagation & log correlation:** `injectTraceHeaders()`, `createTracedFetch()`, and `getLogCorrelation(ctx)` (`{ trace_id, span_id, trace_flags }`).
- **Timing headers (replaces `@nextrush/timer`):** Built-in `responseTime()` and `serverTiming()` middleware with sanitized headers and descriptions.
- **Optional subpaths:**
  - `@nextrush/telemetry/cls`: Ambient `AsyncLocalStorage` integration via `@nextrush/cls`.
  - `@nextrush/telemetry/diagnostics`: `node:diagnostics_channel` bridge gated by `hasSubscribers`.
  - `@nextrush/telemetry/worker`: `SharedArrayBuffer` SPSC ring, bounded slab pool, Linux `cgroup v2` / `smaps_rollup` PSS reader, and `N:1` shared telemetry worker hub.

## Public interface

- **Core:** `createTelemetry`, `telemetry`, `getTraceContext`, `setTraceContext`, `injectTraceHeaders`, `createTracedFetch`, `getLogCorrelation`, `nameMiddleware`, `createMetricsHandler`, `assertEndpointAuth`
- **Histograms & Guards:** `HistogramBank`, `createHdrHistogram`, `HdrHistogram`, `CardinalityGuard`, `createSampler`, `createRedactor`, `createTraceStreamHub`
- **Timing Middleware:** `responseTime`, `serverTiming`, `defaultTimeGetter`, `formatTimingMs`, `sanitizeTimingMetricName`, `sanitizeTimingDescription`
- **Errors & Symbols:** `TelemetryConfigError`, `TELEMETRY_CONTEXT_KEY`, `TELEMETRY_OBSERVER_KEY`, `MIDDLEWARE_NAME_KEY`, `STREAM_OBSERVER_KEY`, `UNMATCHED_ROUTE_ID`, `DYNAMIC_OVERFLOW_ROUTE_ID`

## Security and resource limits

- **Production endpoint auth:** Mounting `tel.metricsHandler()` or `tel.traceStreamHandler()` in production without `authorize(ctx)` (or explicit `allowUnauthenticatedInProduction: true`) throws `TelemetryConfigError` (`TELEMETRY_ENDPOINT_UNPROTECTED`).
- **Fail-closed baggage:** `baggage.acceptInbound` defaults to `false`. Enabling it in production without `isTrustedRequest` or `allowKeys` throws `TELEMETRY_UNSAFE_BAGGAGE`.
- **Bounded queues:** Default `maxQueueSize: 2048` items and `maxQueueBytes: 4_194_304` (4 MiB). Drops increment `selfTelemetry.droppedSpans`.

## Related

- [Architecture](./ARCHITECTURE.md)
- [`@nextrush/otel`](../otel/README.md)
- [`@nextrush/profiler`](../profiler/README.md)
