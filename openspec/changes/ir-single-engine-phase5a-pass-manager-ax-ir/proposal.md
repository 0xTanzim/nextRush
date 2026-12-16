# Proposal: IR Single-Engine Wave 5A — Pass Manager, Single-Owner Telemetry, `verifyIR`, AX Trace IR Pass & Zero-Legacy Ledger Elimination

> **Zero-Legacy / Zero-Backward-Compatibility Mandate:** NextRush is pre-public-release (`v5.0.0` clean slate). This change retains **zero** legacy code, **zero** backward-compatibility shims, **zero** deprecated fields/aliases, and **zero** parallel registries or dual input paths.
> **Base & Lineage:** Built on `origin/main` `15a5c986` (PR #122 Phase 4A merged). Governed by [AGENTS.md](../../../AGENTS.md), [openspec/README.md](../../README.md), [RFC-059](../../../docs/RFC/framework-composition/059-ir-pipeline-and-pass-manager.md) (`M-4B`), and the consolidated blueprint `phase5_master_plan.md` (v3).

## Why

With Phase 4A merged at `15a5c986`, request dispatch and registration segments are unified, yet **five parallel legacy mechanisms still fragment compilation, telemetry, AX diagnostics, and route introspection** (`SOURCE` / `OBSERVED` at `15a5c986`):

1. **Duplicate telemetry contract & ad-hoc `Symbol.for` backdoors (`types/src/telemetry.ts` vs `telemetry/src/core/types.ts`):**
   - `TelemetryObserver` and `PipelineStage` are defined twice and diverge (`telemetry`'s copy adds `onMetricSnapshot`/`onProfile`).
   - Core, adapters, logger, errors, and telemetry still communicate through **7 ad-hoc symbols** (`nr.telemetryIrPass`, `nr.telemetryObserver`, `nr.telemetryShutdown`, `nr.telemetryMountEndpoints`, `nr.telemetryFlush`, `nr.telemetryContext`, `nr.telemetry`) plus **3 competing context-carrier lookups** (`rec[TELEMETRY_CARRIER_KEY] ?? rec[TELEMETRY_CONTEXT_KEY]` duplicated in 6 files + hidden `legacy = Symbol.for('nr.telemetryContext')` in `packages/errors/src/trace-context.ts:39`).
2. **AX trace is still a second execution engine (`packages/core/src/middleware-trace.ts`, `301 L`):**
   - `packages/core/src/ax/runtime.ts` (`992 L`) runs `composeTracedPipeline()` over a reconstructed stack with a `syncDispatchSafe: false` proxy hack instead of tracing the exact `StageIR[]` pipeline executed by `CompiledDispatchPlan`.
3. **Class telemetry operates as a third uncoordinated engine (`packages/class/src/{telemetry-stages,provider-tracing}.ts`):**
   - Wraps controller handlers outside `ir-pass.ts` and AX trace using ad-hoc `nr.classObserved` + `nr.observe*` symbols and duplicates `combineSuppressed` vs `combineWithPrimaryError`, with no cross-engine zero-double-wrapping parity gate.
4. **Parallel write-only introspection ledgers & pre-IR `RouteDefinition` surface (`ax-ledger.ts` `58 L` + `66 L`, `routeDefinitions`, `registrations`, `router.getRoutes()`):**
   - `packages/router/src/compiled-matcher.ts:58` ignores `_registrations`, leaving `CompiledRouteIR.origin` unpopulated, `groupPrefix` absent, and `router.all()` expanded into 8 `HTTP_METHODS` without a unified `isAnyMethod` marker.
   - `router.getRoutes()` (`router.ts:184`) leaks a live mutable internal array of pre-IR `RouteDefinition` records that duplicates `CompiledRouteIR`, while `_mwLedger` and `_mountLedger` (`application-boot.ts:195`) duplicate data already owned by `PipelineSegment[]`.
   - `packages/core/src/ax/*.ts` performs `22` double-casts into private `Application` fields instead of reading a typed `AppIntrospection` view.
5. **Eager boot-time `modelHash` & unverified IR structure (`compile-app.ts`):**
   - Every production boot computes an FNV-1a `modelHash` read only by `packages/core/src/ax/compiled-ir.ts:67`, while `CompiledAppIR` lacks an explicit `irSchemaVersion` and dev/test structural verification (`IR-INV-01`..`IR-INV-06`).

**Who is affected:** Application developers, AX/telemetry/class integrators, and framework maintainers who pay double-engine maintenance, boot overhead, and drift between production dispatch, telemetry spans, and AX traces.

**Why now:** Completing `RFC-059 M-4B` cleanly in Wave 5A eliminates the second execution engine (`middleware-trace.ts`), collapses all telemetry contracts onto one typed owner, establishes `CompiledRouteIR` as the sole route truth, and unblocks parallel Wave 5B (`OpenAPI` on `CompiledRouteIR[]` only, `@nextrush/class` + router F-11 spike), Wave 5C (runtime/adapter/security deduplication), Wave 5D (final `@deprecated`/`RouteMatch.executor` sweep + CI gate wiring), Wave 5E (conformance graduation + ABAB perf lock), and Wave 5F (`v5.0.0-beta.0` → `v5.0.0`).

## What Changes

1. **Flat IR Pass Manager (`PASS_REGISTRY`), `irSchemaVersion`, & Dev/Test `verifyIR` (`IR-INV-01`..`IR-INV-06`):**
   - Add required integer `irSchemaVersion: 1` to `CompiledAppIR` (`@nextrush/types`), failing closed on schema mismatch in pass/AX consumers.
   - Introduce a deterministic flat `PASS_REGISTRY` (`{ id, order, phase, run(ir, ctx) }`) inside `@nextrush/core` replacing `Symbol.for('nr.telemetryIrPass')`; any pass failure aborts `app.ready()` fail-closed with `NextRushError` (`NR_IR_PASS_FAILED`).
   - Add dev/test-only `verifyIR()` enforcing all 6 unique IR invariants (`IR-INV-01`..`IR-INV-06`, distinct from RFC-055 telemetry invariants — see `design.md` and `RFC-059 §7b`), failing closed with `NR_IR_INVARIANT_VIOLATION` and strictly tree-shaken out of production bundles (`0 B` growth on `edge-core-router`, `node-root`, `di-leaf`, `router-leaf`).
2. **BREAKING — Single-Owner `TelemetryObserver` & Single `TELEMETRY_CARRIER_KEY` (Zero Legacy Shims):**
   - Make `@nextrush/types` (`packages/types/src/telemetry.ts`) the **sole** owner of `TelemetryObserver` (including typed optional hooks `irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `onMetricSnapshot?`, `onProfile?`), `PipelineStage`, `RouteTelemetryMeta`, `StageStartOptions`, and `TELEMETRY_CARRIER_KEY`.
   - Delete duplicate `TelemetryObserver` / `PipelineStage` definitions in `packages/telemetry/src/core/types.ts` (re-exporting directly from `@nextrush/types`).
   - **DELETE** all ad-hoc telemetry symbol backdoors (`nr.telemetryIrPass`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, `nr.telemetryObserver`), **DELETE** `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`) and `Symbol.for('nr.telemetryContext')` (`packages/errors/src/trace-context.ts:39`), and remove every `?? rec[TELEMETRY_CONTEXT_KEY]` fallback chain across `telemetry`, `class`, `router`, `core`, `adapters`, `logger`, and `errors` — **ONE** canonical `TELEMETRY_CARRIER_KEY` everywhere!
   - Keep `packages/core/src/compiler/telemetry-envelope.ts` (`311 L`) as the single outer per-request lifecycle runner parameterized by typed `envelopeHooks`.
3. **AX Trace IR Pass & Deletion of `middleware-trace.ts` (`301 L`):**
   - Implement a dev-only Trace IR Pass over `CompiledAppIR` inside `@nextrush/core/ax` wrapping the exact `StageIR[]` executed by `CompiledDispatchPlan` (preserving 4xx attribution, bug detection, stream bounds, mounted-prefix labels, and zero drift from production).
   - Relocate `MiddlewareMeta` to `@nextrush/types` (or `@nextrush/core/ax`) and **DELETE** `packages/core/src/middleware-trace.ts` (`301 L`) and the `composeTracedPipeline` / `syncDispatchSafe: false` proxy hack in `packages/core/src/ax/runtime.ts`.
   - Expose typed `AppIntrospection` (replacing all `22` double-casts in `packages/core/src/ax/*.ts`) backed directly by `PipelineSegment[]` and `CompiledAppIR`.
4. **BREAKING — Single Route Truth (`CompiledRouteIR` Only) & Complete Parallel Ledger Deletion:**
   - Populate `CompiledRouteIR.origin`, `CompiledRouteIR.groupPrefix`, `CompiledRouteIR.isAnyMethod`, and `CompiledRouteIR.metadata` cleanly in `packages/router/src/compiled-matcher.ts` (including representing `router.all()` cleanly across all 8 `HTTP_METHODS` with `isAnyMethod: true`).
   - Derive boot router sealing (`application-boot.ts:195`), rollback, and AX inspection (`inspectRouter`, `doctorRouter`, `buildApplicationModel`) directly from `PipelineSegment[]`, minimal router mount/group metadata, and `router.compileRoutes()`.
   - **DELETE** `RouteDefinition`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `router._pushAnyMethodRouteDefinition`, `router.getRoutes()`, `packages/core/src/ax-ledger.ts` (`58 L`), and `packages/router/src/ax-ledger.ts` (`66 L`).
   - Update `@nextrush/openapi` (`middleware.ts` / `generate.ts` minimal seam) and `apps/website/scripts/generate-openapi.ts` if needed so Wave 5A compiles 100% green across the entire monorepo immediately (Wave 5B-1 then replaces `PATH_PARAM_RE` with full IR segment/param generation).
5. **BREAKING — Delete Eager `CompiledAppIR.modelHash` AND `CompiledIRDiagnostic.modelHash`:**
   - Remove eager FNV-1a hashing from `packages/core/src/compiler/compile-app.ts` (`0 ns` production boot cost).
   - **DELETE** `CompiledAppIR.modelHash` and `CompiledIRDiagnostic.modelHash` (zero lazy-compat field!). Provide pure `computeModelHash(ir)` in `@nextrush/core/ax` for callers that explicitly request an IR digest; `buildApplicationModel(app).hashes.modelHash` continues computing AX split hashes cleanly.
6. **Formalize `@nextrush/class` Telemetry Boundary:**
   - Bind `packages/class/src/{telemetry-stages,provider-tracing}.ts` onto the single `@nextrush/types` `TelemetryObserver` + `TELEMETRY_CARRIER_KEY` + shared `CLASS_OBSERVED_KEY`, deduplicate `combineSuppressed` with `combineWithPrimaryError`, and enforce zero-double-wrapping & exact stage-span ordering across `@nextrush/class` + `@nextrush/telemetry` + AX `trace()`.

### Non-Goals (Handled in Waves 5B–5F)

- **Wave 5B:** OpenAPI `PATH_PARAM_RE` full IR path generation (`5B-1`), `@nextrush/class` settler fulfil-throw & StageIR F-13 spike + Router F-11 trie-walk spike (`5B-2`).
- **Wave 5C:** Runtime/adapter/security deduplication (`normalizeMethod`, `kindContentType`, `isForbiddenObjectKey` ×11, `serializeCookie` ×3, `escapeHtml` ×2, `nowMs` ×8, dead constants, `legacyDevCli`, remaining `nr.*` symbols).
- **Wave 5D:** Delete `RouteMatch.executor`, all 7 `@deprecated` items (`ServerAddress.hostname`, Deno `tls` keys, aliases), manual `'4.4.0'` literals, Deno import-map parity gate, and CI gate-wiring meta-test.
- **Wave 5E / 5F:** `Multipart`/`Compression` conformance graduation, `VERDICT_ELIGIBLE` ABAB X-Ray, budget recalibration, clean v5 docs, and `v5.0.0-beta.0` → `v5.0.0` release.

## Capabilities

### New Capabilities

*(None — every behavioral responsibility belongs to an existing durable capability owner.)*

### Modified Capabilities

- `core-middleware`: Deterministic `PASS_REGISTRY`, `irSchemaVersion: 1`, dev/test `verifyIR()` (`IR-INV-01`..`IR-INV-06`), removal of eager `CompiledAppIR.modelHash` and `CompiledIRDiagnostic.modelHash`, and segment-backed boot sealing/rollback without parallel `_mwLedger`/`_mountLedger` storage.
- `observability`: Single-owner `TelemetryObserver` and `PipelineStage` in `@nextrush/types` with typed lifecycle/pass hooks, single `TELEMETRY_CARRIER_KEY` (deleting `TELEMETRY_CONTEXT_KEY` and legacy `nr.telemetryContext`), and coordinated `@nextrush/class` telemetry boundary with zero double-wrapping.
- `agent-experience`: Single-engine AX Trace IR Pass executing the exact `CompiledAppIR` stages (deleting `middleware-trace.ts`), pure on-demand `computeModelHash(ir)`, and typed `AppIntrospection` eliminating internal double-casts.
- `router`: `router.compileRoutes(): readonly CompiledRouteIR[]` as the sole route-introspection truth (populating `origin`, `groupPrefix`, `isAnyMethod`, `metadata`), deleting `RouteDefinition`, `routeDefinitions`, `registrations`, `ax-ledger.ts`, and `router.getRoutes()`.
- `public-surface-lock`: Surface locks updated across `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/telemetry`, `@nextrush/errors`, and `@nextrush/class` with `0 B` growth on `di-leaf` and `router-leaf` and `0 B` production bleed from `verifyIR` / `./ax`.

## Failure-Oriented Pre-Mortem & Alternatives

### Alternatives Considered

- **Status quo (keep `middleware-trace.ts`, dual `TelemetryObserver`, `getRoutes()`, eager `modelHash`):** Leaves 3 competing telemetry mechanisms, 2 execution engines (production vs AX trace), 3 context carrier symbols, and parallel write-only ledgers that drift on every change. Rejected.
- **Keep `getRoutes()` as a derived compat projection and keep `CompiledIRDiagnostic.modelHash` lazily:** Preserves legacy v4 surfaces in a pre-public-release framework with zero external users, violating the owner's strict Zero-Legacy / Zero-Backward-Compatibility policy. Rejected.

### Evidence-Backed Failure Modes

| # | Failure Mode | Trigger & Interacting Conditions | Impact & Blast Radius | Detection, Containment & Recovery |
| --- | --- | --- | --- | --- |
| **FM-1** | **`verifyIR()` leaks into production root bundles or slows production boot** | Non-tree-shakeable import or running `IR-INV-01..06` checks when `app.isProduction === true`. | Breaches `edge-core-router` / `node-root` bundle caps or regresses `startup-hyperfine` `n=1000`. | Gate `verifyIR()` strictly to dev/test (`!app.isProduction` / dedicated entry) and verify `0 B` root growth via `pnpm validate:bundle-size` + `startup-hyperfine`. |
| **FM-2** | **AX Trace IR Pass diverges from production dispatch on mounts, 4xx, or streaming** | Deleting `middleware-trace.ts` and missing mounted-prefix labels, `optionsDiffer` unbaked mounts, `4xx` attribution, or stream bounds in the new Trace IR Pass. | `trace(app, req)` reports phantom hops, drops `4xx` causes, or mutates production `CompiledApp` cache. | Compile trace pass into an isolated trace `CompiledApp` (never mutating production cache) and enforce a seeded `fast-check` **trace-equals-production property test** + full existing AX suites. |
| **FM-3** | **Deleting `_mountLedger` breaks child-router sealing or rollback conflict checks (`application-boot.ts:195`)** | `finalizeApplicationBoot()` iterates `_mountLedger` to call `.seal?.()` on mounted child routers; deleting `_mountLedger` without deriving mounted routers from `PipelineSegment[]` leaves child routers unsealed! | Post-boot mutation on mounted child routers goes undetected. | Store mounted `router` reference directly on `baked-mount` and `unbaked-mount` `PipelineSegment`s so `finalizeApplicationBoot()` seals every mounted router directly from `_segments`. |
| **FM-4** | **Telemetry / `@nextrush/class` double-wrapping or missing trace correlation after deleting `TELEMETRY_CONTEXT_KEY` & `nr.telemetryContext`** | `errors/src/trace-context.ts`, `telemetry/src/core/endpoints.ts`, `logger`, or `class/src/telemetry-stages.ts` still reading/writing deleted `nr.telemetry` / `nr.telemetryContext` keys. | Missing `trace_id` in error envelopes/logs or double spans on class routes. | Migrate every reader/writer atomically onto `TELEMETRY_CARRIER_KEY` + typed `TelemetryObserver`, verify `rg` = `0` hits for removed keys, and run cross-package `telemetry` + `class` + `errors` + `logger` integration tests. |
| **FM-5** | **Deleting `router.getRoutes()` / `RouteDefinition` breaks `@nextrush/openapi` or `apps/website`** | `packages/middleware/openapi/src/middleware.ts:30` and `apps/website/scripts/generate-openapi.ts` still expect `router.getRoutes()`. | Monorepo build or website OpenAPI generation breaks in 5A before 5B-1 lands. | Update `openapi/middleware.ts`, `openapi/generate.ts` input seam, and `apps/website/scripts/generate-openapi.ts` to consume `CompiledRouteIR[]` (`router.compileRoutes()`) directly in 5A so the monorepo builds 100% green at every commit. |
| **FM-6** | **`di-leaf` (`40,197 B`) or `router-leaf` (`53,868 B`) bundle bloat from `@nextrush/types` additions** | Adding runtime helpers or heavy types to `@nextrush/types` root. | Fails `pnpm validate:bundle-size`. | Keep new `TelemetryObserver` hooks, `IrPass`, `AppIntrospection`, and `CompiledRouteIR` metadata **100% erased TypeScript types** (`0 B` runtime) plus a single `Symbol.for` constant (`CLASS_OBSERVED_KEY`); verify `di-leaf <= 40,197 B` and `router-leaf <= 53,868 B`. |

## Impact

- **Affected Packages:** `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/telemetry`, `@nextrush/class`, `@nextrush/errors`, `@nextrush/logger`, `@nextrush/openapi`, `@nextrush/adapters-*` (typed `flush()`), `@nextrush/dev` (`loadCoreAx` / `inspectCompiledIR` callers), and `apps/website/scripts/generate-openapi.ts`.
- **Dependency Direction:** Strictly inward (`@nextrush/types` <- `@nextrush/router` & `@nextrush/core` & `@nextrush/telemetry` & `@nextrush/errors` <- `@nextrush/class` / adapters / `@nextrush/openapi`). Zero circular workspace deps (`devDependencies` included).
- **Governance & Release:** Implements `RFC-059 M-4B` (moving RFC-059 progress `15% -> 50%`), aligns `RFC-059 §7b/§8.1` cleanly with zero-`RouteDefinition` / zero-`modelHash`, adds a v5 `major` changeset under the active release freeze, updates `docs/engineering/journey/`, and enforces **behavior-first test naming** across every new or reconciled test (zero `Phase`, `Wave`, `Commit`, `Step`, or ticket IDs).
