# Design: IR Single-Engine Wave 5A — Pass Manager, Single-Owner Telemetry, `verifyIR`, AX Trace IR Pass & Zero-Legacy Ledger Elimination

> **Reference Context:** Builds on [proposal.md](./proposal.md), [RFC-059](../../../docs/RFC/framework-composition/059-ir-pipeline-and-pass-manager.md) (`M-4B`), and the consolidated blueprint `phase5_master_plan.md` (v3). All source facts verified at `origin/main` `15a5c986`. Zero legacy code, zero backward-compatibility shims, zero deprecated fields, and zero dual input paths are retained.

## Context

Phase 4A (`15a5c986`) replaced boot mount-guard splicing with `PipelineSegment[]` and deleted `structural-matcher.ts`, yet five legacy mechanisms remain across `types`, `core`, `router`, `telemetry`, `class`, `errors`, `logger`, and `openapi`:

1. `TelemetryObserver` and `PipelineStage` are duplicated and diverge between `packages/types/src/telemetry.ts` and `packages/telemetry/src/core/types.ts`, while 7 ad-hoc `Symbol.for('nr.telemetry*')` keys + 3 competing context keys (`TELEMETRY_CARRIER_KEY`, `TELEMETRY_CONTEXT_KEY`, `nr.telemetryContext`) wire telemetry across packages.
2. `packages/core/src/middleware-trace.ts` (`301 L`) + `packages/core/src/ax/runtime.ts` (`992 L`) execute AX traces through a second legacy composer (`composeTracedPipeline`) with a `syncDispatchSafe: false` proxy hack.
3. `packages/class/src/{telemetry-stages,provider-tracing}.ts` acts as a third telemetry engine outside `ir-pass.ts` and AX trace, duplicating `combineSuppressed`.
4. Parallel ledgers (`packages/core/src/ax-ledger.ts` `58 L`, `packages/router/src/ax-ledger.ts` `66 L`, `_mwLedger`, `_mountLedger`, `routeDefinitions`, `registrations`, `RouteDefinition`, mutable `router.getRoutes()`) duplicate `PipelineSegment[]` and `CompiledRouteIR`, while `compiled-matcher.ts:58` ignores `_registrations` (dropping `origin`, `groupPrefix`, and `isAnyMethod`).
5. `compile-app.ts` eagerly hashes every route on every boot (`CompiledAppIR.modelHash`), and `CompiledAppIR` has no `irSchemaVersion` or dev/test structural verifier.

### Package Ownership & Dependency Topology

```text
@nextrush/types  ("sideEffects": false — zero workspace deps)
  ├── src/telemetry.ts  (SINGLE OWNER: TelemetryObserver w/ typed irPass?/shutdown?/flush?/
  │                      mountEndpoints?/onMetricSnapshot?/onProfile?, PipelineStage,
  │                      RouteTelemetryMeta, StageStartOptions, TELEMETRY_CARRIER_KEY,
  │                      CLASS_OBSERVED_KEY — DELETED: TELEMETRY_CONTEXT_KEY)
  ├── src/app-ir.ts     (CompiledAppIR.irSchemaVersion: 1; CompiledRouteIR + groupPrefix/isAnyMethod;
  │                      IrPass/IrPassContext/IrPassResult; AppIntrospection;
  │                      DELETED: CompiledAppIR.modelHash)
  ├── src/router.ts     (compileRoutes(): readonly CompiledRouteIR[] — DELETED: getRoutes())
  └── src/route-metadata.ts (RouteMetadata, EndpointConfig — DELETED: RouteDefinition)
          ▲                                     ▲                                ▲
          │                                     │                                │
  @nextrush/router                      @nextrush/core                   @nextrush/telemetry
  (compileRoutes() populates            ├── compiler/pass-manager.ts     (re-exports TelemetryObserver
   origin, groupPrefix,                 ├── compiler/verify-ir.ts         & PipelineStage from types;
   isAnyMethod, metadata;               │   (dev/test only, 0 B prod)     implements typed irPass/
   DELETED: routeDefinitions,           ├── ax/trace-pass.ts              shutdown/flush/mountEndpoints;
   registrations, getRoutes(),          ├── ax/model-hash.ts              0 Symbol.for backdoors)
   router/ax-ledger.ts)                 │   (pure computeModelHash)
                                        └── DELETED: middleware-trace.ts,
                                            core/ax-ledger.ts, _mwLedger,
                                            _mountLedger, eager modelHash
```

**Hard Constraints:**
- All newly added interfaces (`IrPass`, `AppIntrospection`, `TelemetryObserver` methods, `CompiledRouteIR` metadata fields) are erased TypeScript types (`0 B` runtime cost) so `di-leaf <= 40,197 B` and `router-leaf <= 53,868 B`.
- `verifyIR()` and `./ax` Trace IR Pass contribute **`0 B`** to production `edge-core-router` and `node-root` bundles.
- Zero `node:*`, `process`, `Buffer`, `Bun`, or `Deno` imports in `types`, `router`, `core`, `telemetry` core, or `openapi`.

## Goals / Non-Goals

**Goals:**
1. Ship flat `PASS_REGISTRY`, `irSchemaVersion: 1`, and dev/test `verifyIR()` (`IR-INV-01`..`IR-INV-06`) with fail-closed `NextRushError` codes (`NR_IR_PASS_FAILED`, `NR_IR_INVARIANT_VIOLATION`).
2. Establish `@nextrush/types` as single owner of `TelemetryObserver`, `PipelineStage`, and ONE `TELEMETRY_CARRIER_KEY` — deleting `TELEMETRY_CONTEXT_KEY`, `nr.telemetryContext`, and all 6 ad-hoc telemetry symbol backdoors across `core`, `telemetry`, `class`, `router`, `errors`, `logger`, and adapters.
3. Replace `middleware-trace.ts` (`301 L`) with a dev-only AX Trace IR Pass over `CompiledAppIR` proven identical to production dispatch, and replace all `22` double-casts in `core/src/ax` with typed `AppIntrospection`.
4. Delete `RouteDefinition`, `routeDefinitions`, `registrations`, `router.getRoutes()`, both `ax-ledger.ts` files, `_mwLedger`, `_mountLedger`, `CompiledAppIR.modelHash`, and `CompiledIRDiagnostic.modelHash`, updating `@nextrush/openapi` and `apps/website/scripts/generate-openapi.ts` to consume `CompiledRouteIR[]` cleanly.
5. Formalize `@nextrush/class` telemetry coordination (zero double-wrapping, exact stage span ordering, `combineSuppressed` deduplication).

**Non-Goals (Waves 5B–5F):**
- Replacing OpenAPI `PATH_PARAM_RE` with full IR segment/constraint formatting (`Wave 5B-1`), `@nextrush/class` settler/F-13 & Router F-11 trie-walk spike (`Wave 5B-2`).
- Runtime/adapter/security utility deduplication (`Wave 5C-1` / `5C-2`).
- Deleting `RouteMatch.executor`, 7 `@deprecated` items, manual `'4.4.0'`, Deno import-map gate, CI gate wiring (`Wave 5D`), conformance graduation / ABAB perf lock / beta release (`Waves 5E–5F`).

## Detailed Architecture & Contracts

### 1. Flat IR Pass Manager (`packages/core/src/compiler/pass-manager.ts`)

```ts
export interface IrPassContext {
  readonly isProduction: boolean;
  readonly observer?: TelemetryObserver;
  readonly stackStages: GlobalStackStages;
}

export interface IrPassResult {
  readonly ir: CompiledAppIR;
  readonly stackStages?: GlobalStackStages;
  readonly envelopeHooks?: TelemetryEnvelopeHooks;
}

export interface IrPass {
  readonly id: string;
  readonly order: number;
  readonly phase: 'analyze' | 'transform';
  readonly supportedSchemaVersions: readonly number[];
  run(ir: CompiledAppIR, ctx: IrPassContext): IrPassResult | void;
}
```

- **Execution:** `runIrPasses(rawIr, passes, ctx)` sorts passes stably by ascending `(order, registrationIndex)`.
- **Schema guard:** Verifies `pass.supportedSchemaVersions.includes(ir.irSchemaVersion)` before executing; mismatch throws `NextRushError` (`NR_IR_SCHEMA_MISMATCH`).
- **Immutability in dev/test:** `analyze` passes receive shallow-frozen IR views and cannot mutate caller inputs.
- **Failure policy:** Any thrown error from a pass wraps/rethrows as `NextRushError` (`NR_IR_PASS_FAILED`, citing `pass.id` and actionable `fix`) aborting `app.ready()` / `app.compile()` fail-closed — never caching or serving a partial plan.
- **Built-in pass order:**
  1. `order: 100` — Telemetry IR pass (runs `observer.irPass(ir, observer, stackStages)` when `observer?.irPass !== undefined`, returning transformed `ir`, wrapped `stackStages`, and `envelopeHooks` for `telemetry-envelope.ts`).
  2. `order: 200` — Optional dev-only Trace IR Pass (attached ONLY during isolated `trace(app, req)` compilation; never registered on production `app.compile()`).

### 2. IR Structural Verifier (`packages/core/src/compiler/verify-ir.ts`, Dev/Test Only)

Distinct from RFC-055 telemetry invariants (prefixed `IR-INV-*` per `RFC-059 §7b`), run before and after transform passes ONLY when `!app.isProduction` (dead-code-eliminated / kept out of production root bundles; exported on `@nextrush/core/ax` or dev-gated entry):

| ID | Predicate Verified | Failure Code |
| --- | --- | --- |
| **`IR-INV-01`** | Every compiled route contains a `HANDLER` stage whose `fn === route.handler`, with legal stage ordering (`ONION`/`BEFORE`/`GUARD` before `HANDLER`; `AFTER`/`FILTER` after) and zero duplicate synthetic stage references. | `NR_IR_INVARIANT_VIOLATION` |
| **`IR-INV-02`** | `params.length` equals dynamic non-wildcard segments in `staticSegments`; each `ParamDescriptorIR` `name`/`segmentIndex`/constraint matches its segment; `isWildcard` matches wildcard presence; `mountPrefix` (when present & `!== '/'`) prefixes `pattern` case-insensitively. | `NR_IR_INVARIANT_VIOLATION` |
| **`IR-INV-03`** | `route.caps` (`NEEDS_PARAMS`, `HAS_ONION_WRAPPER`, `HAS_TELEMETRY`, etc.) and `executionTier` agree with `route.stages`, `ir.hasTelemetry`, and `route.metadata?.trace !== false`. | `NR_IR_INVARIANT_VIOLATION` |
| **`IR-INV-04`** | Every compiled route carries valid metadata (`method`, `pattern`, `allowHeader`, and consistent `origin`/`groupPrefix`/`isAnyMethod`); `router.all()` registrations carry `isAnyMethod: true` across all 8 `HTTP_METHODS`. | `NR_IR_INVARIANT_VIOLATION` |
| **`IR-INV-05`** | Every `route.id` is unique in `2..65534` or `DYNAMIC_OVERFLOW_ROUTE_ID (1)` (never `UNMATCHED_ROUTE_ID (0)`); `CompiledDispatchPlan` maps every route deterministically; `syncDispatchSafe === (!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && hasRouter)`. | `NR_IR_INVARIANT_VIOLATION` |
| **`IR-INV-06`** | Compiling the same segment list twice produces structurally identical IR (`irSchemaVersion === 1`), no pass mutates caller-owned inputs, and every failure throws an actionable `NextRushError`. | `NR_IR_INVARIANT_VIOLATION` |

### 3. Single-Owner `TelemetryObserver` & Single `TELEMETRY_CARRIER_KEY`

- `packages/types/src/telemetry.ts` defines the sole `TelemetryObserver` (absorbing `onMetricSnapshot?`, `onProfile?`, `irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `runInContext?`), `PipelineStage`, `RouteTelemetryMeta`, `StageStartOptions`, `TELEMETRY_CARRIER_KEY`, and `CLASS_OBSERVED_KEY`.
- `packages/telemetry/src/core/types.ts` deletes its duplicate `TelemetryObserver` / `PipelineStage` / `RouteTelemetryMeta` / `StageStartOptions` / `TELEMETRY_CONTEXT_KEY` declarations and re-exports from `@nextrush/types`.
- **Every** package (`core`, `telemetry`, `class`, `router`, `errors`, `logger`, `adapters/edge`, `adapters/node`, `adapters/bun`, `adapters/deno`) reads/writes `ctx[TELEMETRY_CARRIER_KEY]` exclusively — **deleting** `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`), `nr.telemetryContext` (`errors/src/trace-context.ts:39`), `nr.telemetryIrPass`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, and `nr.telemetryObserver`.
- `Application.use()` detects telemetry middleware cleanly via a single typed attach helper or explicit `app.setTelemetryObserver(observer)` (removing scattered `Symbol.for('nr.telemetry*')` probes), and `app.close()` / `edge/adapter.ts` invoke `observer.shutdown?.()` and `observer.flush?.()` directly.

### 4. AX Trace IR Pass & Deletion of `middleware-trace.ts` (`301 L`)

```text
trace(app, pathOrUrl, init):
  1. Ensure app is ready (or compile snapshot without mutating app._compiledApp!).
  2. Build isolated traced CompiledApp by passing the dev-only Trace IR Pass (order: 200)
     into compileApp(app, { extraPasses: [createAxTracePass(sink)], skipCache: true }).
  3. Trace IR Pass wraps every StageIR in every route + fallbackStages + unbaked-mount stages
     with non-invasive hop timing, unawaited-next detection, double-response detection,
     mounted-prefix labelling (directly from route.mountPrefix / segment prefixes), and
     4xx attribution — running through the EXACT same CompiledDispatchPlan executor as production!
  4. Execute through createUniversalFetchHandler with stream/body bounds (maxEvents, timeoutMs,
     maxBodyBytes) and default header redaction (authorization, cookie, set-cookie, x-api-key).
  5. Return TraceReport without ever mutating app._compiledApp!
```

- Relocate `MiddlewareMeta` to `@nextrush/types`, **DELETE** `packages/core/src/middleware-trace.ts` (`301 L`), and remove the `composeTracedPipeline` + `syncDispatchSafe: false` proxy hack from `packages/core/src/ax/runtime.ts`.

### 5. Single Route Truth (`CompiledRouteIR`) & Parallel Ledger Elimination

- **`PipelineSegment` owns mount/middleware introspection:**
  - `stage` carries `{ middleware, seq, meta }` (from `MIDDLEWARE_META`, replacing `recordAppMiddleware` + `_mwLedger`!).
  - `baked-mount` and `unbaked-mount` carry `{ prefixes, router, state, seq, ... }` (replacing `recordAppMount` + `_mountLedger`!). `finalizeApplicationBoot()` seals every mounted child router by iterating `_segments` directly!
- **`Router` owns `CompiledRouteIR` directly:**
  - `HandlerEntry` carries `origin?: SourceOrigin`, `groupPrefix?: string`, and `isAnyMethod?: boolean` (stamped during `addRouteImpl` / `group()` / `all()`).
  - `buildCompiledRoutes()` (`packages/router/src/compiled-matcher.ts`) populates `origin`, `groupPrefix`, `isAnyMethod`, and `metadata` onto every `CompiledRouteIR` — returning a fresh array so external mutation can never corrupt router internals.
  - **DELETE:** `RouteDefinition`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `router._pushAnyMethodRouteDefinition`, `router.getRoutes()`, `packages/router/src/ax-ledger.ts` (`66 L`), and `packages/core/src/ax-ledger.ts` (`58 L`).
  - Keep lightweight `router.mounts` / `router.groups` metadata directly for `inspectRouter()` / `doctorRouter()` (reporting single logical any-method entries by grouping `isAnyMethod: true` routes on `(pattern, groupPrefix, mountPrefix)`).
- **`AppIntrospection` & On-Demand `computeModelHash(ir)`:**
  - Expose read-only `getAppIntrospection(app): AppIntrospection` (`@nextrush/core/ax`), replacing all `22` double-casts in `packages/core/src/ax/*.ts`.
  - Delete eager FNV hashing in `compile-app.ts`, delete `CompiledAppIR.modelHash`, and delete `CompiledIRDiagnostic.modelHash`. Export pure `computeModelHash(ir: CompiledAppIR): string` from `@nextrush/core/ax`.
- **Clean Monorepo Compilation Seam for `@nextrush/openapi` & `apps/website`:**
  - Update `packages/middleware/openapi/src/{middleware,generate,types}.ts` to read `options.router.compileRoutes()` (`readonly CompiledRouteIR[]`) and update `apps/website/scripts/generate-openapi.ts` to build its spec via `createRouter()` + `router.compileRoutes()` so 100% of the monorepo compiles and passes in 5A (Wave 5B-1 then replaces `PATH_PARAM_RE` inside `generate.ts` with direct `staticSegments` / `ParamDescriptorIR` formatting).

### 6. Complete Wave 5A Deletion Ledger

| Deleted Target | Exact Locations | Replacement |
| --- | --- | --- |
| Second trace engine (`~380 L`) | `packages/core/src/middleware-trace.ts` (`301 L`), `ax/runtime.ts` `composeTracedPipeline` + `syncDispatchSafe: false` proxy hack | Dev-only `createAxTracePass` over `CompiledAppIR` |
| Duplicate telemetry contract & 8 legacy symbols (`~160 L`) | `packages/telemetry/src/core/types.ts` duplicate `TelemetryObserver`/`PipelineStage`/`RouteTelemetryMeta`/`StageStartOptions`; `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`), `nr.telemetryContext` (`errors/trace-context.ts:39`), `nr.telemetry{IrPass,Observer,Shutdown,Flush,MountEndpoints}`; all `?? rec[TELEMETRY_CONTEXT_KEY]` fallback chains across 6 files | Single-owner `@nextrush/types/src/telemetry.ts` + typed hooks + single `TELEMETRY_CARRIER_KEY` |
| Parallel ledgers & pre-IR `RouteDefinition` (`~250 L`) | `packages/core/src/ax-ledger.ts` (`58 L`), `packages/router/src/ax-ledger.ts` (`66 L`), `_mwLedger`, `_mountLedger`, `RouteDefinition`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `router.getRoutes()`, 22 double-casts in `core/src/ax/*.ts` | `PipelineSegment[]`, `router.compileRoutes()` (`CompiledRouteIR` w/ `origin`, `groupPrefix`, `isAnyMethod`), `AppIntrospection` |
| Eager boot hashing & duplicate `modelHash` fields (`~40 L`) | `compile-app.ts` FNV loop, `CompiledAppIR.modelHash`, `CompiledIRDiagnostic.modelHash` | Pure on-demand `computeModelHash(ir)` in `@nextrush/core/ax` |
| Duplicate class error combiner (`~25 L`) | `packages/class/src/telemetry-stages.ts` `combineSuppressed` duplicate | Shared canonical error combiner + single `CLASS_OBSERVED_KEY` |

## Risk-Ranked Failure Analysis

| Rank | ID | Failure Mode | Preconditions & Interacting State | Propagation / Blast Radius | Severity / Likelihood | Detection, Containment & Recovery | Guarding Requirement & Test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **1** | **FM-1** | `verifyIR()` leaks into production bundle or regresses boot | Production build imports `verifyIR` eagerly or runs invariants when `isProduction === true` | Exceeds `edge-core-router`/`node-root` caps or slows `n=1000` boot | High / Medium | Dev/test-only gating + `validate:bundle-size` + `startup-hyperfine` | Core Middleware Req 1 — bundle & boot gates |
| **2** | **FM-2** | AX Trace IR Pass diverges from production dispatch or mutates prod cache | Mounted sub-routers (`baked` + `optionsDiffer`), telemetry, `4xx`, streaming, errors | Wrong hop attribution or corrupted production `CompiledApp` cache | High / Medium | Isolated trace `CompiledApp` + seeded `fast-check` trace-equals-production property test | Agent Experience Req 2 — `ax-trace-production-parity.test.ts` |
| **3** | **FM-3** | Deleting `_mountLedger` leaves mounted child routers unsealed after boot | `app.route()` mounted child routers + failed-then-retried `app.ready()` | Post-boot child mutations silently accepted | High / Medium | Store `router` ref directly on mount `PipelineSegment`s; seal from `_segments` | Core Middleware Req 1 — child-router sealing & rollback retry test |
| **4** | **FM-4** | Missing `trace_id` or double-wrapped class spans after deleting `TELEMETRY_CONTEXT_KEY` / `nr.telemetryContext` | Telemetry + `@nextrush/class` + `@nextrush/errors` + `@nextrush/logger` + edge flush | Broken distributed trace correlation or duplicate OTel spans | High / Medium | Atomic migration onto `TELEMETRY_CARRIER_KEY` + cross-package integration suite + `rg` zero-hit gate | Observability Req 1 — telemetry/class/errors/logger/edge E2E tests |
| **5** | **FM-5** | Monorepo or website build breaks after deleting `RouteDefinition` / `router.getRoutes()` | `@nextrush/openapi` & `apps/website/scripts/generate-openapi.ts` | Build break before Wave 5B-1 | Medium / High | Migrate `openapi` seam + `apps/website/scripts/generate-openapi.ts` onto `CompiledRouteIR[]` in 5A | Router Req 1 — full monorepo `pnpm build` + website OpenAPI script run |
| **6** | **FM-6** | `di-leaf` or `router-leaf` bundle growth from `@nextrush/types` additions | Non-erased runtime code added to `@nextrush/types` root | Fails `validate:bundle-size` | Medium / Low | Keep all new contracts type-only + 1 symbol constant; gate on Commit 1 | Public Surface Lock Req 1 — `validate:bundle-size` |

## Risk-Based Scenario Matrix

| Dimension | Covered Scenarios | Applicability |
| --- | --- | --- |
| **Normal** | Standard compiled app, telemetry-observed app, class controller app, AX `trace()`, `buildApplicationModel()`, `inspectCompiledIR()`, `computeModelHash()`, `router.compileRoutes()` | Applicable |
| **Boundary** | Empty app (0 routes/middleware); `router.all()` (8 `HTTP_METHODS` with `isAnyMethod: true`); `route.id` boundaries (`0`/`1` overflow/`2..65534`); `irSchemaVersion` mismatch (`0` / `99`) | Applicable |
| **Invalid / Untrusted Input** | Failing transform pass (`NR_IR_PASS_FAILED`); 6 deliberate `IR-INV-01..06` violations (`NR_IR_INVARIANT_VIOLATION`); external mutation of array returned by `router.compileRoutes()`; sensitive headers redacted in `trace()` | Applicable |
| **Ordering / State Interaction** | Pass ordering by `(order, index)`; failed-then-retried `app.ready()` sealing child routers only on success; `ERROR_HANDLER_AFTER_ROUTES` & `NR_AX_OPAQUE_MIDDLEWARE` from `AppIntrospection`; `trace()` never mutating cached production `CompiledApp` | Applicable |
| **Concurrency** | Concurrent production requests during/after `trace()` confirming zero cache contamination; concurrent telemetry + class controller requests preserving isolated `TELEMETRY_CARRIER_KEY` spans | Applicable |
| **Retries / Duplicates** | Zero double-wrapping on `@nextrush/class` + `@nextrush/telemetry` routes; idempotent `compileApp()` determinism (`IR-INV-06`) | Applicable |
| **Timeout / Cancellation** | SSE/NDJSON stream trace bounds (`maxEvents`, `timeoutMs`, `maxBodyBytes`); telemetry `499` abort finalization via `telemetry-envelope.ts` | Applicable |
| **Partial Failure** | Throwing pass aborts `app.ready()` cleanly; class teardown suppressed error combined cleanly with primary fault; error envelopes correlate `trace_id` via `TELEMETRY_CARRIER_KEY` | Applicable |
| **Resource Exhaustion** | Zero eager boot FNV hashing; `verifyIR` & `./ax` `0 B` production root bleed; `di-leaf <= 40,197 B`, `router-leaf <= 53,868 B` | Applicable |
| **Startup / Shutdown** | `startup-hyperfine` `n=25/1000` (with & without telemetry); `app.close()` invokes typed `observer.shutdown()`; edge adapter invokes typed `observer.flush()` | Applicable |
| **Cleanup** | Zero leftover `middleware-trace.ts`, `core/ax-ledger.ts`, `router/ax-ledger.ts`, `RouteDefinition`, `getRoutes()`, `TELEMETRY_CONTEXT_KEY`, `nr.telemetryContext`, `CompiledAppIR.modelHash`, `CompiledIRDiagnostic.modelHash` | Applicable |
| **Runtime Differences** | Node, Bun, Deno (incl. `deno.json` import map audit), and Cloudflare `workerd` conformance suites; Web-standards-only imports | Applicable |

## Behavior-First Test-Layer Mapping

> **Naming Rule:** Every new or reconciled test file, `describe(...)`, and `it(...)` block MUST describe the durable domain contract or defect — never `Phase`, `Wave`, `Commit`, `Step`, or ticket/trap IDs.

| Requirement / Failure Mode | Test Layer | Real Boundary | Fixture & Independent Oracle | Observable Assertions | Expected Failure Signal (RED / ATTACK) | Target Test File (Existing or Planned) |
| --- | --- | --- | --- | --- | --- | --- |
| `PASS_REGISTRY`, `irSchemaVersion`, & `verifyIR` (`IR-INV-01..06`) (`FM-1`) | Unit / Mutation | Real `compileApp()` + `runIrPasses()` + `verifyIR()` | Valid compiled apps + 6 targeted invariant-breaking mutations + throwing pass + mismatched schema version | Exact `NextRushError` codes (`NR_IR_PASS_FAILED`, `NR_IR_INVARIANT_VIOLATION`, `NR_IR_SCHEMA_MISMATCH`); deterministic double-compile; `0 B` prod bundle bleed | Disabling any of the 6 invariant checks lets its mutation slip past `verifyIR` | Planned: `packages/core/src/__tests__/ir-pass-manager-and-verification.test.ts` |
| Single `TelemetryObserver`, single `TELEMETRY_CARRIER_KEY`, & class coordination (`FM-4`) | Cross-Package Integration | Real `createApp` + `@nextrush/telemetry` + `@nextrush/class` + `@nextrush/errors` + `@nextrush/logger` + `@nextrush/adapter-edge` | Functional + class controller app with throwing handlers, suppressed teardown errors, error envelopes, structured logs, edge flush, `app.close()` | Exact span order, zero double-wrapping, exact `trace_id` in error envelope & logs from `TELEMETRY_CARRIER_KEY`, `observer.flush()` & `observer.shutdown()` called | Reading removed key or double-wrapping class handler fails span-count / `trace_id` assertions | Planned: `packages/telemetry/src/__tests__/single-owner-observer-and-class-parity.test.ts` + reconcile existing telemetry/class/errors/logger tests |
| AX Trace IR Pass === Production Dispatch (`FM-2`) | Property (`fast-check`) + E2E | Real `trace(app, req)` vs production `app.fetch(req)` | Seeded random apps (global mw, baked & `optionsDiffer` mounts, telemetry, `4xx`, throws, SSE streaming) | Exact hop sequence === production executed stage order; identical status/body; stream bounds & header redaction; `app._compiledApp` reference unchanged | Diverging trace hop order or mutating prod cache fails with minimal shrinking counterexample | Planned: `packages/core/src/__tests__/ax-trace-production-parity.test.ts` + reconcile `ax-engine.test.ts` & `ax-v3-parity.test.ts` |
| Single Route Truth `CompiledRouteIR` & Segment Boot Sealing (`FM-3`, `FM-5`) | Integration / Immutability | Real `createRouter()`, `createApp()`, `inspectRouter()`, `doctorRouter()`, `buildApplicationModel()`, `computeModelHash()`, `@nextrush/openapi` | `captureOrigins: true`, `endpoint()` metadata, `group()`, `mount()`, `all()` (8 methods), failed-then-retried `app.ready()`, array mutation attempt | `origin`/`groupPrefix`/`isAnyMethod`/`metadata` present; array mutation isolated; child routers sealed only after successful boot; `computeModelHash(ir)` deterministic; `getRoutes` absent | Mutating returned array or failing to seal child router fails immediately | Planned: `packages/router/src/__tests__/compiled-route-introspection-truth.test.ts` + reconcile `ax-model.test.ts`, `compiled-ir-diagnostics.test.ts`, `openapi` tests |
| Surface Locks, Bundle Budgets & 4-Runtime Portability (`FM-6`) | Contract / Conformance / Build Gate | Built ESM + `.d.ts` + `validate:package-exports` + `validate:bundle-size` + 4 real runtimes | Locked exports + `di-leaf`/`router-leaf`/`edge-core-router`/`node-root` + conformance runners | Removed symbols absent; `di-leaf <= 40,197 B`; `router-leaf <= 53,868 B`; `edge`/`node-root` `0 B` bleed; Node/Bun/Deno/`workerd` 100% green | Any leak, bloat, or runtime drift fails gates | Existing: `public-surface.test.ts` across touched pkgs + `scripts/validate-bundle-size.ts` + `packages/adapters/conformance` |

## Quantified Exit Criteria (Measured Same-Machine vs Post-4A Baseline `15a5c986`)

- **Deletion:** `middleware-trace.ts` (`301 L`), `core/ax-ledger.ts` (`58 L`), `router/ax-ledger.ts` (`66 L`), duplicate `TelemetryObserver`/`PipelineStage`, `RouteDefinition`/`getRoutes()`, `TELEMETRY_CONTEXT_KEY`, `nr.telemetryContext`, `CompiledAppIR.modelHash`, and `CompiledIRDiagnostic.modelHash` completely deleted (zero grep hits in `packages/**/src`).
- **Bundle Gate (`pnpm validate:bundle-size`):** `di-leaf <= 40,197 B`, `router-leaf <= 53,868 B`, `edge-core-router` & `node-root` `<=` post-4A baseline (`0 B` bleed from `verifyIR` and `./ax`).
- **Boot & Perf:** `startup-hyperfine` `n=1000` `<= 0%` regression vs `21.6 ms` Bun / `95.1 ms` Node (`n=25`), measured both with & without telemetry; `validate-parity.js` PASS; `bench:dev:node` & `bench:dev:bun` PASS (Deno & `workerd` throughput labeled `UNMEASURED`).
- **Quality & Security:** Full `pnpm build && pnpm verify` exit `0` (`>= 90%` lines / `>= 85%` branches); 4-runtime conformance 100% green + `deno.json` audit; local `pnpm security:codeql` `0` alerts; independent `se-validator`, `se-security-reviewer`, and `se-contract-checker` on exact final `HEAD`.
- **Governance:** Sync `RFC-059` progress to `50%` (aligning `§7b/§8.1` with zero-`RouteDefinition` / zero-`modelHash`), add v5 `major` changeset under the release freeze, and record Chapter 12 in `docs/engineering/journey/`.
