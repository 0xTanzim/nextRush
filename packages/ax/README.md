# @nextrush/ax

Agent Experience (AX) engine for NextRush: application model, route/mount inspection, doctor/explain, security matrix, single-engine request tracing, batch verification, and statistical closed-loop benchmarking.

## Install

```bash
bun add -D @nextrush/ax
```

Optional re-export via `nextrush/ax` (peer dependency `@nextrush/ax`).

## Quick Start

```ts
import { createApp } from 'nextrush';
import {
  buildApplicationModel,
  diffModels,
  doctor,
  explain,
  matrix,
  trace,
} from '@nextrush/ax';

const app = createApp();
app.get('/health', (ctx) => ctx.json({ ok: true }));
await app.ready();

const model = buildApplicationModel(app);
const report = doctor(app, { profile: 'strict-api' });
const posture = matrix(app, { format: 'markdown' });
const routeInfo = explain(app, 'GET', '/health');
const traced = await trace(app, '/health');
const diff = diffModels(model, model);
```

## Key Capabilities

- `buildApplicationModel(app, { fresh? })` — builds `nextrush.model.v1` with 6 SHA-256 hashes (`apiHash`, `topologyHash`, `securityHash`, `semanticHash`, `planHash`, `modelHash`).
- `doctor(app, { profile, format, baseline, failOn })` — static diagnostics and CI ratchet (`nextrush.doctor.v1` / `nextrush.doctor.v2`). Static security checks are tagged `state: 'inferred'`.
- `matrix(app, { scope, method, format })` — segment-safe security posture matrix (`nextrush.matrix.v1`) covering `*` wildcard mutations, `authPolicy`, verified `StageEffects`, and escaped Markdown tables.
- `explain(app, method, path)` — route match/miss attribution (`nextrush.explain.v1`).
- `trace(app, path, opts)` / `batch(app, steps, opts)` — single-engine in-process execution with default header and JSON body secret redaction via `@nextrush/http-codec/redact` (pass `showSecrets: true` to opt out). Reports `traceMode: 'fetch-only'` if `HOST_INSPECTION_PORT` is unavailable.
- `diffModels(before, after)` — structural route and hash diff (`nextrush.model-diff.v1`).
- `inspectCompiledIR(app)` — IR execution tiers, deopt reasons, and verified opaque-stage diagnostics (`nextrush.compiler-report.v1`).
- `benchmark(app, opts)` / `compareBenchmarks(a, b)` — closed-loop statistical benchmark harness with error-free latency percentiles, R-7 quantiles, Tukey IQR diagnostics, and Welch t-test comparison.

## Notes

- In this monorepo, build workspace dependencies before running tests (`pnpm --filter @nextrush/ax... build`).
- For CLI workflows (`nextrush routes`, `doctor`, `request`, `check`, `benchmark` / `bench`), install `@nextrush/dev`.
- For production runtime telemetry and `/_nextrush/agent-report`, see `@nextrush/observe` and `@nextrush/telemetry`.
