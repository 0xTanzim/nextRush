# Tasks: Multi-Runtime Telemetry, OpenTelemetry & Sampled Profiling

## 1. Phase 1 — Core Seams, `@nextrush/telemetry` Tier 1 & `@nextrush/timer` Removal

- [x] 1.1 Update `@nextrush/types` (`runtime.ts`, `router.ts`, `telemetry.ts`, `index.ts`) with additive `RuntimeCapabilities` flags, `TelemetryObserver`, `RouteMatch` telemetry fields, and symbol keys; update `public-surface.test.ts` and verify `pnpm --filter @nextrush/types test`.
- [x] 1.2 Extract `packages/router/src/route-id.ts` (`<100 LOC`) and update `segment-trie.ts`, `state.ts`, `registration.ts`, `dispatch.ts`, and `router.ts` for dense `uint16` `routeId` allocation, `autoHead` ID reuse, and `Router.reset()`; verify `pnpm --filter @nextrush/router test`.
- [x] 1.3 Update `packages/runtime/src/{detection,profiles,load-shedder}.ts` to populate new `RuntimeCapabilities` fields and support optional `onShed` callback; verify `pnpm --filter @nextrush/runtime test`.
- [x] 1.4 Scaffold `packages/telemetry/` (`@nextrush/telemetry` L1 pure Web core) with `histogram-bank.ts` (`128 B/slot` non-atomic single-writer slab), `hdr-histogram.ts` (`9.5 KiB` / `68.0 KiB`), `cardinality-guard.ts` (`maxSeries: 1000`), `w3c-codec.ts`, `timing-headers.ts` (`responseTime`, `serverTiming`), `formatters.ts`, `endpoints.ts`, `errors.ts`, and `public-surface.test.ts` + `adversarial-cardinality-w3c.test.ts`; verify `pnpm --filter @nextrush/telemetry test`.
- [x] 1.5 Hard-remove `packages/middleware/timer/` and migrate all active repo references (benchmark entrypoints, conformance `l1-purity-and-ax-hygiene.test.ts`, website registry/docs, READMEs, and skills) to `@nextrush/telemetry`; verify `pnpm validate:package-registry` and `pnpm validate:doc-links`.

## 2. Phase 2 — Unified Functional + Class Tier 2 Tracing, Streaming TTFT & Security

- [x] 2.1 Update `packages/core/src/{application,application-pipeline}.ts` with compile-time `TelemetryObserver` branching (`core-compiler.ts` in `@nextrush/telemetry`), `fetch.onError` rejection finalization, and bounded `app.onClose()` flush; verify `pnpm --filter @nextrush/core test`.
- [x] 2.2 Update `packages/class/src/` and `packages/nextrush/src/class.ts` with `@Span`, `@Metric`, 11-stage waterfall instrumentation, and compile-before-`ready()` route rebinding; verify `pnpm --filter @nextrush/class test`.
- [x] 2.3 Update `packages/stream/src/{run,stream-controller,writers}.ts` to exclude SSE heartbeats from TTFT, track `_telemetryFirstTokenSent`, pass `writeBatch` logical counts, compute observed UTF-8 bytes, and hold root span/`inFlight` until completion/abort; verify `pnpm --filter @nextrush/stream test`.
- [x] 2.4 Implement `@nextrush/telemetry` Tier 2 + L2 subpaths (`sampler.ts` with `1%` prod ratio & `100/s` error-storm token bucket, `redactor.ts`, `trace-stream.ts`, `span-record.ts`, `src/cls/index.ts`, `src/diagnostics/index.ts`) and wire adapter ingress `t0` / `waitUntil()` / `onShed` across `adapter-{node,bun,deno,edge,serverless}`; verify affected package tests.

## 3. Phase 3 — Memory-Optimal Worker + SAB SPSC Transport (`Inline` / `1:1` / `N:1`)

- [x] 3.1 Implement `packages/telemetry/src/worker/` (`cgroup.ts`, `topology.ts`, `spsc-ring.ts`, `slab-pool.ts`, `worker-entry.ts`, `worker-hub.ts`, `supervisor.ts`) supporting `'inline'`, `'worker'` (`1:1`), and `'shared-worker-pool'` (`N:1` fan-in) with dual `2048` / `4 MiB` queue bounds and crash-recovery fallback.
- [x] 3.2 Run `adversarial-worker-spsc.test.ts` (1M+ SPSC stress, dual drop-on-full, mid-traffic `worker.terminate()` recovery, `N:1` 4-worker RSS/PSS test, blackholed-collector `shutdown()` timeout — 13/13 PASS) and benchmark `0` vs `64` vs `128` B cache-line padding sweep (`Node v26.12.1`, 500k msgs: `0B=100.91ms / 4.95 Mops/s`, `64B=83.77ms / 5.97 Mops/s`, `128B=90.89ms / 5.50 Mops/s`; `64B` wins by +20.6%).

## 4. Phase 4 — `@nextrush/otel` Hybrid Wire Codec & Deno Interop

- [x] 4.1 Scaffold `packages/otel/` (`@nextrush/otel`) with normalized IR (`ir/types.ts`, `ir/mapper.ts`), zero-dep `otlpProtobufCodec` (`proto-writer.ts`, `otlp-protobuf.ts`), zero-dep `otlpJsonCodec` (`otlp-json.ts`), Web `gzip` compressor, `OtlpHttpTransport` (sticky `415` fallback + `429 Retry-After`), `@opentelemetry/api` bridge, and `OTEL_DENO=true` `'enrich'` mode.
- [x] 4.2 Verify `otlp-codec-differential.test.ts`, `otlp-e2e-collector.test.ts`, and `public-surface.test.ts` via `pnpm --filter @nextrush/otel test`.

## 5. Phase 5 — `@nextrush/profiler`, Conformance, Benchmarks & Documentation

- [x] 5.1 Scaffold `packages/profiler/` (`@nextrush/profiler`) with capability-only `registry.ts`, `node-v8.ts`, `bun-jsc.ts`, `deno-v8.ts`, `edge-stub.ts`, `watchdog.ts` (`healthCheck(): CheckFn` + `heapSlopeReport()` + 3-snapshot heap diff), `formatters.ts` (`.cpuprofile`, `summary-json`, `markdown`), and `handler.ts` (prod auth, single-flight `409`, cooldown `429`); verify `pnpm --filter @nextrush/profiler test`.
- [ ] 5.2 Add conformance scenarios `#54–#59` in `packages/adapters/conformance/src/suite.ts`, update `certification.ts`, and run conformance + bundle-budget checks across Node, Bun, Deno, and `workerd`.
- [ ] 5.3 Run Evidence-First `G0 -> G5` benchmarks (`inline` vs `1:1 worker` vs `N:1 shared-worker-pool` RSS/PSS/latency) and verify all Playbook Proof Gates `PG-01..PG-16`.
- [ ] 5.4 Write package `README.md` + `ARCHITECTURE.md` for all 3 new packages, update `apps/website` docs & `docs/audits/03-gap-checklist.md` (`T025–T028`), add `.changeset/telemetry-otel-profiling.md`, and run all repo gates (`pnpm validate:*`, `pnpm check:coverage`, `oxlint`, `typecheck`).

## 6. Phase 6 — RFC-056 Observability DX Redesign & v3.1 Gap Closure

- [x] 6.1 Implement `observe()` / `ObserveModule` (`forRoot` / `forRootAsync` with DI `inject`) / `nextrush/observe` subpath, `trace()` / `wrap()` / `tracedFetch()` / `captureError()` / `setContext()` / `logContext()` / `emitLog()` / `count()` / `timing()` / `runBackground()` / `toAgentReport()`, startup OTLP buffer, and `profiler` + `sourceContext` wiring.
- [x] 6.2 Implement zero-cost functional route stage tracing via `StreamBridgeImpl.dispatchRoute` (`core-compiler.ts`) + lean `dispatchMatchedRoute` (`@nextrush/router`), preserving RFC-050 return settlement and static `GET`/`POST` fast paths.
- [x] 6.3 Export `SpanLinkIR` + `mapLogRecordsToBatchIR` in `@nextrush/otel`, auto-detect `sdkLanguage`, encode `SpanLink` (`field 14`) & OTLP `/v1/logs`, and verify adversarial test suites across `@nextrush/{router,telemetry,otel,class,nextrush}`.
