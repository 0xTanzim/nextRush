# Observability, OpenTelemetry & Profiling (v5)

NextRush v5 splits observability into three composable packages:

| Package | Role | Key Exports |
|---|---|---|
| `@nextrush/observe` | Zero-config tracing, logs, metrics, `doctor` & `agent` reports, timing headers | `observe`, `ObserveModule`, `Tracer`, `responseTime`, `serverTiming`, `captureError`, `emitLog`, `tracedFetch`, `runBackground`, `parseOtelEnv` |
| `@nextrush/otel` | Pure OTLP codecs (JSON/Protobuf), gzip compressor, IR mappers, Deno native OTel interop | `otlpJsonCodec`, `otlpProtobufCodec`, `createOtlpProtobufCodec`, `gzipCompressor`, `mapSpansToBatchIR`, `loadOtelApi`, `enrichAmbientDenoSpan` |
| `@nextrush/profiler` | CPU/heap profiling drivers, RSS/heap watchdog (`/proc/self/smaps_rollup`) | `createProfiler`, `createWatchdog` |

## Functional Quick Start (`@nextrush/observe`)

```ts
import { createApp } from 'nextrush';
import { toFetchHandler } from 'nextrush/fetch';
import { observe, responseTime, serverTiming } from '@nextrush/observe';

const app = createApp();
const obs = observe({ serviceName: 'my-api' });

app.use(responseTime({ exposeHeader: true }));
app.use(serverTiming({ exposeHeader: true }));
app.use(obs.middleware());

app.get('/health', (ctx) => ctx.json({ ok: true }));

export default { fetch: toFetchHandler(app) };
```

## Class-Based Quick Start (`ObserveModule`)

```ts
import { Module } from 'nextrush/class';
import { ObserveModule } from '@nextrush/observe';

@Module({
  imports: [ObserveModule.forRoot({ serviceName: 'my-api' })],
})
export class AppModule {}
```

## Timing Headers

In v5, use `responseTime()` and `serverTiming()` from `@nextrush/observe` (or `@nextrush/telemetry`). The legacy `@nextrush/timer` package has been removed.

## Runtime Diagnostics & Profiling

- Use `obs.doctor()` and `obs.agentReport()` from `@nextrush/observe` for machine-readable health and agent diagnostics.
- Use `createProfiler()` and `createWatchdog()` from `@nextrush/profiler` for opt-in memory/CPU profiling and heap-growth alerts.
- Use `@nextrush/otel` directly only when customizing OTLP wire codecs, compression, or Deno native OTel bridging.
