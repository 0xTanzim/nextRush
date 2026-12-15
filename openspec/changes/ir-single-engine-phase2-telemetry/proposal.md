# Proposal: Unified Core Telemetry Envelope, Pre-Compilation Telemetry IR Pass & Legacy Telemetry Compiler Deletion (`ir-single-engine-phase2-telemetry`)

> **Self-Contained Multi-Agent Context & Mandatory Reading Order:**
> - **Repository Constitution:** [AGENTS.md](../../../AGENTS.md) — strict `RED -> GREEN -> REFACTOR -> ATTACK` test-first workflow, subtract dead code before adding, test-code synchronization (reconcile rather than append-only), **behavior-first test naming (zero `Phase`, `Commit`, `Wave`, or ticket/trap IDs in test files/`describe`/`it` names)**, local-first + local CodeQL (`pnpm security:codeql`) with zero premature `git push`, zero non-mandatory `//` comments, and AX-first contracts.
> - **Governing Architecture RFC:** [058-unified-dispatch-compiled-route-tables.md](../../../docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md) — Phase 2 telemetry unification milestone (deleting the legacy telemetry compiler and moving 100% of telemetry-observed applications onto `CompiledDispatchPlan`).
> - **Master Planning Artifacts (local session references, fully absorbed inside this OpenSpec change):** `phase2_telemetry_plan.md` (v3, Round-1 + Round-2 peer-audit-hardened), `ir_single_engine_plan.md` (Plan 1 v5), `future_ir_platform_plan.md` (Plan 2 v2).
> - **Base Verified Against:** `origin/main` `f066f4b3` (PR #116 Phase 1 merged `2026-12-15`, all CI/CodeQL/Bugbot/runtime-parity/Snyk/Socket checks green, Phase 1 OpenSpec synced & archived). Preserve local unstaged [openspec/config.yaml](../../config.yaml) untouched throughout Phase 2.

---

## Why

Phase 1 (`f066f4b3`) cut default non-telemetry execution across all runtime adapters onto `CompiledDispatchPlan`, but left telemetry-observed applications on the legacy `compileApplicationCallback()` -> `compileInstrumentedApplicationCallback()` bridge (`packages/core/src/application.ts:562-564`). As a result (`SOURCE FACT` on `f066f4b3`):

1. **Telemetry apps miss Phase 1's single-engine & error-settlement guarantees:** `applyTelemetryIRPass()` runs *after* executors, matchers, `modelHash`, and `CompiledDispatchPlan` are already compiled (`compile-app.ts:174-279`), making it a runtime no-op; `CompiledDispatchPlan` never calls `observer.onRouteMatched()`; and legacy `settleTelemetryError` (`ir-pass.ts:361-377`) ignores `runnerManagedErrors: true`, breaking Phase 1's armed-deadline `504` timeout and `options.fetch.onError` parity.
2. **Unsampled production traffic (99% under `ratio: 0.01`) pays avoidable per-request overhead:** Legacy `ir-pass.ts:409-418` allocates `{ observer, token }` + 3 global `WeakMap` operations (`UNSAMPLE_CARRIER_MAP`) on every unsampled request and denies unsampled streaming handlers `STREAM_OBSERVER_KEY` ownership.
3. **Timeout `504` & `fetch.onError` `418` responses misreport status or risk double-finalization:** `web-runner.ts:330-338` (`onTimeoutUnanswered`) and `web-runner.ts:289-304` (`options.onError`) return a `Response` without mutating `ctx.status`, and `adapter-node` `onNodeTimeout` (`adapter.ts:151-160`) never notifies telemetry.
4. **Live production defects exposed by forensic audit:**
   - `@nextrush/errors` (`trace-context.ts:1`) reads only `Symbol.for('nr.telemetryContext')` (which has no production writer in `packages/*/src`), causing real `createTelemetry()` apps to emit `undefined` `traceId` on error envelopes and `@nextrush/logger` logs while tests mask the gap with mocks.
   - `inspectCompiledIR()` (`packages/core/src/ax/compiled-ir.ts:40`) falsely flags opted-out `trace: false` routes as `'HAS_TELEMETRY'` because it ORs app-level `hasTelemetry` with route-level `RouteCaps.HAS_TELEMETRY`, while `compile-app.ts:192` pre-stamps `HAS_TELEMETRY` globally before the IR pass.
   - `packages/runtime/src/universal-runner.ts:91-93` (`app.fetch`) never stamps `INGRESS_TIME_KEY`, skewing universal ingress duration.
   - `packages/adapters/nextjs/src/index.ts:109-111` invokes a full synthetic `engine(probeRequest)` on every dev `404`, emitting phantom telemetry lifecycles and executing user middleware/handlers.
   - `packages/telemetry/src/core/telemetry.ts:670-671` records all-zero `UNTRACEABLE_SENTINEL` (`000...`) exemplars when tail-promoting unsampled requests.
   - Pre-existing `.changeset/per-package-lint.md` references unpublished private `@nextrush/adapter-conformance`, breaking `pnpm validate:changeset-baselines`.

---

## What Changes

- **Single Core-Owned Telemetry Envelope (`@nextrush/core`):**
  - Introduce ONE canonical `packages/core/src/compiler/telemetry-envelope.ts` handling both `@nextrush/telemetry` observers and bare custom `TelemetryObserver`s (guarded safely when required hooks are absent), with pooled `TelemetryCarrierImpl` (`-1` `WeakMap` and `-1` object allocation per unsampled request, to be measured), exact per-request `finalized`/`owned` state machine, pool-safe non-aliasing cleanup (`try/finally` preserving observer throws while guaranteeing listener/carrier detach), sampled-only `499` disconnect listeners, and CLS `runInContext` propagation.
  - Split `compileApp()` into 2 phases so an options-closed Telemetry IR Pass executes **before** materializing `modelHash`, `executionTier`, `matcher`, `fallbackExec`, `overflowExecutors`, `slotsById`, and `CompiledDispatchPlan`.
  - Inject post-guard / pre-handler `onRouteMatched` preamble onto `baseSlotExec` (`compose(preStages, preamble ∘ base)`) using runtime `methodToId(ctx.method)` for **all** matched routes (including `trace: false`, `autoHead`, and `ALL`), decoupled from `RouteCaps.HAS_TELEMETRY`.
  - Wrap `dispatchRaw`, `dispatchTracked`, AND unbaked custom-router `legacyRaw` (`compile-app.ts:301-315`) with the same core envelope; preserve app-global `!hasTelemetry` guard on `directHandlerOnly` so Bun native routes remain cleanly on `createWebRunner` -> `CompiledDispatchPlan` when telemetry is enabled.
  - Fix `inspectCompiledIR()` (`compiled-ir.ts:40`) to check route-level `(caps & RouteCaps.HAS_TELEMETRY) !== 0` cleanly.
  - **BREAKING (Internal Symbol Seam):** Remove `Symbol.for('nr.telemetryCompiler')`, `Application._telemetryCompiler`, `TelemetryCompilerFn`, and the legacy telemetry bypass branch (`application.ts:562-564`).
- **Real Options-Closed Telemetry IR Pass & Legacy Compiler Deletion (`@nextrush/telemetry`, `@nextrush/router`):**
  - Bind an options-closed pass closure (`childStageSpansMode`, `serverTiming`, `runInContext`, `isSampled`) onto `observer[TELEMETRY_IR_PASS_KEY]`, keeping public `applyTelemetryIRPass(ir, observer)` additive (`{ ir, routeCount, tracedRouteCount, stackStages?, envelopeHooks? }`).
  - Perform per-`StageIR`-occurrence wrapping (`{ ...stage, fn }`) across global/guard/post/fallback stages and traced route-local stages (skipping `childStageSpans === 'none'`, `trace: false`, `[CLASS_OBSERVED_KEY]` handlers, and strictly-scoped global self-`tel.middleware()` when `!serverTiming`), preserving handler return values and the `RESOLVED_PROMISE` sentinel.
  - **DELETE** `compileInstrumentedApplicationCallback`, `compileInstrumentedStack`, `createFunctionalRouteDispatcher`, `instrumentStack`, `settleTelemetryError`, `CoreCompilerHelpers`, and `UNSAMPLE_CARRIER_MAP` (~386 named / ~460 gross lines deleted in `ir-pass.ts` + ~35L in `core`; ~240–280 net lines removed). Keep `route-id.ts` `notifyRouteMatched` (reading `TELEMETRY_CARRIER_KEY ?? TELEMETRY_CONTEXT_KEY`) for standalone `Router.routes()` until Phase 3.
  - Skip recording all-zero `UNTRACEABLE_SENTINEL` exemplars in `telemetry.ts:670-674`.
- **Centralized Leaf Contracts & Live Bug Fixes (`@nextrush/types`, `@nextrush/errors`, `@nextrush/logger`, `@nextrush/adapter-nextjs`):**
  - Export `TELEMETRY_CARRIER_KEY`, `RAW_ABORTED_KEY`, `RAW_SIGNAL_KEY`, `RAW_CLOSE_TARGET_KEY`, `INGRESS_TIME_KEY`, `methodToId()`, `GlobalStackStages`, `TelemetryEnvelopeHooks`, `TelemetryCarrier`, and additive `TelemetryIRPassResult` from `@nextrush/types` (zero `di-leaf` bundle growth).
  - Update `@nextrush/errors` (`trace-context.ts`) and `@nextrush/logger` (`index.ts`) to read `TELEMETRY_CARRIER_KEY` (`carrier.token?.traceCtx`), explicitly skipping all-zero `UNTRACEABLE_SENTINEL` (`000...`).
  - Replace synthetic `engine(probeRequest)` in `@nextrush/adapter-nextjs` (`diagnoseIfMismatched`) with read-only `resolvedApp.compile().matcher?.match('GET', split.stripped) !== null`.
- **Exact-Status Structural Runner Finalization (`@nextrush/runtime`, `@nextrush/adapter-node`):**
  - Add structural optional `finalizeTelemetry?(ctx, statusCode, error?)` to `BootableApp` and `WebRunnerApp` (zero `@nextrush/core` import inversion) and capture it after `boot.ensure()`.
  - Pass exact `Response.status` (Web `504` timeout, `fetch.onError` `418`, formatted `404`/`422`, fallback `500`, sync throws) and Node status (`504`, `ctx.status || 200`, `500`) into `finalizeTelemetry` with exactly-once `finalized`-bit isolation.
  - Stamp `INGRESS_TIME_KEY` in `packages/runtime/src/universal-runner.ts` when `app.telemetryObserver !== undefined`.
- **Mandatory Standalone Hygiene Commit 0:** Remove private `@nextrush/adapter-conformance` from `.changeset/per-package-lint.md` so `pnpm validate:changeset-baselines` exits `0`.

---

## Capabilities

### New Capabilities
- None (all behavioral changes extend existing durable capabilities).

### Modified Capabilities
- `core-middleware`: Lift the legacy telemetry compiler bypass so telemetry-observed applications (including bare custom observers and unbaked custom routers) execute through the single core-owned Telemetry Envelope + pre-compilation Telemetry IR Pass on `CompiledDispatchPlan`, with accurate `inspectCompiledIR()` `trace: false` reporting.
- `observability`: Specify compiled `onRouteMatched` Tier-1 accuracy (including `trace: false`, `autoHead`, `ALL`, and post-guard timing), exact-status runner settlement (`404`/`422`/`418`/`499`/`504`/`500`) without double-finalization or pool aliasing, compile-time stage-wrapping & strictly-scoped `tel.middleware()` elision, sentinel exemplar suppression, real `createTelemetry()` trace-ID correlation in `@nextrush/errors` and `@nextrush/logger`, and zero phantom spans on Next.js dev 404 probes.
- `node-adapter`: Wire `app.finalizeTelemetry(ctx, status, error)` across Node `onNodeTimeout` (`504`), `finishFormatted`, `failFormatted`, and sync-throw exits while keeping load-shedding `503` pre-dispatch requests orphan-free and non-telemetry paths zero-overhead.
- `runtime-adapter-contract`: Define structural `BootableApp`/`WebRunnerApp.finalizeTelemetry`, exact `Response.status` telemetry settlement on Web timeouts (`504`) and `options.onError` (`418`), `universal-runner` ingress timestamp stamping, and Cloudflare Workers `waitUntil`-safe synchronous finalization.

---

## Impact

- **Affected Packages:** `@nextrush/types`, `@nextrush/core`, `@nextrush/telemetry`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/adapter-node`, `@nextrush/adapter-nextjs`, `@nextrush/errors`, `@nextrush/logger`, `@nextrush/adapter-conformance`.
- **Zero New Workspace Cycles:** All shared symbols/types (`TELEMETRY_CARRIER_KEY`, `RAW_*`, `INGRESS_TIME_KEY`, `methodToId`, `GlobalStackStages`) home in leaf `@nextrush/types`; `@nextrush/runtime` uses structural interfaces only (zero `@nextrush/core` import).
- **Phase 3 Runway:** After Phase 2, zero production `Application` paths use `compileApplicationCallback()` except unbaked custom routers, clearing the runway for Phase 3's ~745L legacy router/pipeline deletion.
- **Compatibility & Release:** Public `applyTelemetryIRPass(ir, observer)` export stays backwards-compatible (additive optional fields); internal `Symbol.for('nr.telemetryCompiler')` removal documented in `.changeset/ir-single-engine-phase2-telemetry.md`.
