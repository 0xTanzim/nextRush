**NextRush - Package documentation**

# `@nextrush/profiler`

> Capability-negotiated multi-runtime CPU/heap profiler, memory leak watchdog, and guarded profile endpoint for NextRush.

Part of [NextRush](https://nextrush.dev/) - a TypeScript-first backend framework for explicit, composable HTTP APIs.

[Website](https://nextrush.dev/) | [Documentation](https://nextrush.dev/docs) | [Package catalogue](https://nextrush.dev/packages) | [Source](https://github.com/0xTanzim/nextrush)

- **Role:** Observability (On-demand CPU/heap profiling, leak detection, `/readyz` integration)
- **Release status:** New (`1.0.0`)
- **Included in `nextrush`:** No (opt-in package isolating `node:inspector` and `bun:jsc` APIs)
- **Runtime:** Node.js `>=24` (`node-v8`), Bun (`bun-jsc`), Deno (`deno-v8`), Edge/Serverless (`none` stub returning `EPHEMERAL_EDGE_ISOLATE`)

## Install

```bash
npm install @nextrush/profiler
```

<details>
<summary>Other package managers</summary>

```bash
pnpm add @nextrush/observe @nextrush/profiler
```

```bash
yarn add @nextrush/profiler
```

```bash
bun add @nextrush/profiler
```

</details>

## Recommended: One-Line Integration with `@nextrush/observe`

Pass `createProfiler()` into `observe({ profiler })` to auto-mount `GET` and `POST /_nextrush/profile` with fail-closed production auth and automatic cleanup on `app.close()`:

```ts
import { createApp } from 'nextrush';
import { observe } from '@nextrush/observe';
import { createProfiler } from '@nextrush/profiler';

const app = createApp({
  telemetry: observe({
    service: 'orders-api',
    profiler: createProfiler({
      allowInProduction: true,
      authorize: (ctx) => ctx.get('authorization') === `Bearer ${process.env.PROFILE_TOKEN}`,
    }),
  }),
});
```

## Standalone Quick Start (Level 2)

```ts
import { createApp } from '@nextrush/core';
import { health } from '@nextrush/health';
import { createProfiler } from '@nextrush/profiler';

const app = createApp();
const profiler = createProfiler({
  allowInProduction: true,
  authorize: (ctx) => ctx.get('authorization') === `Bearer ${process.env.PROFILE_TOKEN}`,
});

const h = health();
h.registerCheck('heapSlope', profiler.healthCheck());
app.use(h.middleware());

app.post('/_nextrush/profile', profiler.handler());
```

This selects the appropriate profiling driver via `getRuntimeCapabilities()`, wires the memory-slope watchdog into `@nextrush/health` (`/readyz`), and exposes a single-flight, cooldown-protected `POST /_nextrush/profile` endpoint.

## Capabilities

- **Capability-negotiated drivers:** `selectProfilerDriver()` inspects `RuntimeCapabilities` (`denoMemory`, `jscProfiler`, `v8Profiler`) with zero runtime-identity branching:
  - `node-v8`: Lazy `node:inspector/promises` (`Profiler.start/stop`), `node:v8` heap statistics, and `node:perf_hooks` event-loop delay.
  - `bun-jsc`: Lazy `bun:jsc` `heapStats()` executed only on periodic watchdog intervals or on-demand capture (never per request or per `/metrics` scrape).
  - `deno-v8`: Permission-safe `Deno.memoryUsage()` and inspector probe.
  - `none` (Edge/Serverless): Deterministic `{ supported: false, reason: 'EPHEMERAL_EDGE_ISOLATE' }`.
- **Memory leak watchdog & RSS/PSS diagnosis:** Tracks `rss`, `heapTotal`, `heapUsed`, `external`, `arrayBuffers`, and Linux `/proc/self/smaps_rollup` (`pssBytes`, `privateDirtyBytes`), distinguishing managed heap leaks from native allocator fragmentation.
- **3-snapshot heap diff:** `analyzeHeapDiff(s1, s2, s3)` identifies objects growing monotonically across three snapshots.
- **Output formats:** `.cpuprofile` (`cpuprofile`), deterministic `summary-json`, and bounded LLM-friendly `markdown` top-N hot frames.

## Public interface

- **Factory & Drivers:** `createProfiler`, `selectProfilerDriver`, `createNodeV8Driver`, `createBunJscDriver`, `createDenoV8Driver`, `createEdgeStubDriver`
- **Watchdog & Analysis:** `createWatchdog`, `analyzeHeapDiff`, `parseSmapsRollup`
- **HTTP Handler & Formatters:** `createProfileHandler`, `formatCpuProfileJson`, `formatProfileMarkdown`, `summarizeCpuProfile`
- **Errors:** `ProfilerConfigError` (`TELEMETRY_ENDPOINT_UNPROTECTED`, `DISABLED_IN_PRODUCTION`, `PROFILER_INVALID_CONFIG`)

## Security and resource limits

- **Disabled in production by default:** `allowInProduction` defaults to `false` (returns `403` `DISABLED_IN_PRODUCTION`).
- **Mandatory production auth:** Mounting `profiler.handler()` in production with `allowInProduction: true` and no `authorize(ctx)` throws `ProfilerConfigError` (`TELEMETRY_ENDPOINT_UNPROTECTED`).
- **Single-flight & cooldown:** Concurrent `POST /_nextrush/profile` requests return `409 Conflict`; requests within `cooldownMs` (default `60_000`) return `429 Too Many Requests` with `Retry-After`. Capture duration is capped (`maxCaptureDurationMs: 30_000`).

## Related

- [Architecture](./ARCHITECTURE.md)
- [`@nextrush/telemetry`](../telemetry/README.md)
- [`@nextrush/otel`](../otel/README.md)
