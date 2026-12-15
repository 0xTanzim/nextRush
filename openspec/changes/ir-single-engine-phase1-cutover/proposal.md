# Proposal: Universal Single-Engine Cutover Across All 8 Runtime Seams (`ir-single-engine-phase1-cutover`)

> **Authoritative Multi-Agent Context & Mandatory Reading Order:**
> Any engineer or coding agent implementing this change MUST read these sources in full before editing code:
> 1. **Repository Engineering Constitution:** [AGENTS.md](../../../AGENTS.md) — obey all hard principles: subtract dead code before adding (`"Delete half the codebase without breaking anything"`), find all implicit invariants/variants and formally prove or counterexample them, strict `RED -> GREEN -> REFACTOR -> ATTACK` test-first workflow, test-code synchronization (reconcile rather than append-only), local-first + local CodeQL (`pnpm security:codeql`) with zero premature `git push`, zero non-mandatory `//` comments, and AX-first contracts.
> 2. **Plan 1 — Zero-Allocation IR-First Single Engine Master Blueprint (v5):** `ir_single_engine_plan.md` (local session artifact)
> 3. **Plan 2 — Post-v5 Future IR & AX Platform Roadmap (v2):** `future_ir_platform_plan.md` (local session artifact)
> 4. **Peer-Audit-Verified Phase 1 Technical Blueprint (v3):** `phase1_cutover_plan.md` (local session artifact)
> 5. **Governing Architecture RFC:** [058-unified-dispatch-compiled-route-tables.md](../../../docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md) — **Phase 1 Milestone Freeze recorded by this proposal** (maintainer-authorized cutover milestone under RFC-058; legacy telemetry & standalone router paths remain intact as a reversible two-way door until Phases 2–3).
> 6. **Completed Phase 0 Archives:** [2026-12-14-ir-single-engine-phase0](../archive/2026-12-14-ir-single-engine-phase0/proposal.md) | [2026-12-15-ir-single-engine-phase0-lockin](../archive/2026-12-15-ir-single-engine-phase0-lockin/proposal.md)
>
> **Branch & Baseline Verified Against:** Branch `feat/phase1-single-engine-cutover` cut cleanly from `origin/main` `7b0c838f` (PR #115 merged `2026-12-15`). Preserve pre-existing local uncommitted changes in [openspec/config.yaml](../../config.yaml) untouched. All verification gates, conformance counts, CodeQL scans, and benchmarks MUST be executed fresh on this branch — prior PR #115 numbers are historical only.

---

## Why

Phase 0 (`ir-single-engine-phase0` + `ir-single-engine-phase0-lockin`, merged in PR #93 and PR #115 at `7b0c838f`) built and verified the zero-allocation `CompiledDispatchPlan` engine, closed every Phase 0 defect, achieved `0` local CodeQL alerts, passed all 4 real-runtime conformance suites, and cleared its 36-run `ABABAB` Hard Gate (`errors = 0`, `0` saturated runs).

Yet today on `main` (`7b0c838f`), **default application execution still runs on the legacy `compileApplicationCallback()` engine** ([packages/core/src/application.ts:561](../../../packages/core/src/application.ts#L561)) across every runtime except Bun's lowered native route table! Specifically (`SOURCE FACT`):
1. **All 6 Web-based dispatch entrypoints** (`app.fetch` via `universal-runner.ts`, `@nextrush/adapter-edge`, `@nextrush/adapter-serverless`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-deno`, and `@nextrush/adapter-bun` fallback) route through `createWebRunner` -> `createBootGate(..., { runnerManagedErrors: true })` -> `app.compileRunnerCallback()` -> `_compileCallback()` -> legacy `compileApplicationCallback()`.
2. **`@nextrush/adapter-node`** ([packages/adapters/node/src/adapter.ts:215](../../../packages/adapters/node/src/adapter.ts#L215)) calls `createBootGate(app, { label: 'node' })` *without* `runnerManagedErrors: true`, paying an extra per-async-request `attachError` `.then()` closure AND running legacy `compileApplicationCallback()`, because `createNodeSettler` ([adapter.ts:187-196](../../../packages/adapters/node/src/adapter.ts#L187-L196)) hardcodes `500 Internal Server Error` instead of invoking `app.formatDispatchError(error, ctx)`.
3. **`compileApp()`** ([packages/core/src/compiler/compile-app.ts:236](../../../packages/core/src/compiler/compile-app.ts#L236)) still calls `app.compileRunnerCallback()` at boot (a wasted legacy stack build today that becomes an **infinite recursion hazard** once `_compileCallback()` switches to `compileApp()`), bakes ambient `app._runnerManagedErrors` into cached `CompiledApp` instances (first-caller-wins cache pollution), and leaves sync throws in `executeRoute`/`executeFallback` unguarded.
4. **Live parity bugs found by our forensic audit (`SOURCE FACT`):**
   - [dispatch-plan.ts](../../../packages/core/src/compiler/dispatch-plan.ts) sets `_routeMiss404 = true` on miss (`L341`) but never resets `ctx.status = 200` on a subsequent route hit across its **5** `slot.exec` call sites (`357, 407, 427, 441, 449`) or `executeRoute`, breaking mixed unbaked-child -> baked-router fallback routes (unlike legacy [route-id.ts:86-89](../../../packages/router/src/route-id.ts#L86-L89)).
   - Node's `createNodeSettler` lacks armed-deadline parity during async `app.setErrorHandler` execution (unlike [web-runner.ts:184-207](../../../packages/runtime/src/web-runner.ts#L184-L207) and [native-routes.ts:122-148](../../../packages/runtime/src/native-routes.ts#L122-L148)) and only checks `res.headersSent` (not `res.writableEnded || res.destroyed`) when a client aborts mid-error-handler.

**Phase 1** cuts all 8 runtime entrypoints over onto ONE mode-agnostic `CompiledDispatchPlan` instance (keeping telemetry-observed apps safely on the legacy bridge until Phase 2), wires armed-deadline `formatDispatchError` into Node, closes all 13 verified cutover traps (`T1`–`T13`), elevates cross-runtime mount/timeout error parity into the shared conformance suite, and enforces a **fast `<= 10–15` minute local development performance gate** with honest evidence labeling.

---

## Master Multi-Phase Roadmap & Legacy Deletion Runway (Single Authoritative Tracker)

- [x] **Change 1a (`2026-12-14-ir-single-engine-phase0` — ARCHIVED, PR #93):** Phase 0a/0b/0c foundation + interleaved-mount security fix + test cleanup.
- [x] **Change 1b (`2026-12-15-ir-single-engine-phase0-lockin` — ARCHIVED, PR #115 `7b0c838f`):** Single-pass interleaved guards, `Accept-Query` parity, single-loop CodeQL-clean `query.ts`, Bun native `directHandlerOnly` + raw-TCP dot-segment/`#fragment` hardening, `workerd` `ctx.headers` `R6`, and 36-run `ABABAB` Hard Gate PASS.
- [ ] **Change 2 (THIS CHANGE — `ir-single-engine-phase1-cutover`):** Universal cutover across all 8 runtime seams onto mode-agnostic `CompiledDispatchPlan`, Node armed-deadline `formatDispatchError` + `runnerManagedErrors: true`, `_routeMiss404` reset across all 5 sites + `executeRoute`, sync-throw guards, shared 4-runtime `#12` conformance scenarios, Bun-native mounted-throw twin, changeset, and `<= 10–15` minute local dev performance gate. *(Deletes redundant `app.compileRunnerCallback()` legacy build inside `compileApp()`; keeps legacy telemetry & standalone router intact as reversible two-way door.)*
- [ ] **Change 3 (`ir-single-engine-phase2-telemetry` — NEXT):** Upgrade `applyTelemetryIRPass` (outer envelope + `TELEMETRY_CARRIER_KEY` + `TELEMETRY_RUN_IN_CONTEXT_KEY` class CLS spans + 499 abort cleanup + selective per-route stage wrapping), lift `hasTelemetry` exclusion, and **DELETE ~520 lines** of legacy `compileInstrumentedApplicationCallback` / `compileInstrumentedStack` / `createFunctionalRouteDispatcher` / `UNSAMPLE_CARRIER_MAP` / `_telemetryCompiler`.
- [ ] **Change 4 (`ir-single-engine-phase3-delete-legacy` — NEXT):** Move pure executor (`stage-executor.ts`, `middleware.ts`, `middleware-fastpaths.ts`, `toError`) to tree-shakeable `@nextrush/types` exports (`di-leaf` `0` B growth), re-implement standalone `Router.routes()` on `matchRouteId`, and **DELETE ~745 lines** of legacy `compileExecutor` (~200L), legacy `dispatch.ts` (~170L, keeping ~33L `createAllowedMethodsMiddleware`), `route-id.ts` runtime telemetry dispatch (~95L), `match-route.ts` `dispatchParamRoute` (~50L), `createMountGuard` splicing (~100L), and `compileApplicationCallback` / `compileSingleStack` (~130L) — reclaiming Phase 0 bundle headroom.
- [ ] **Change 5 (`ir-single-engine-phase4-consumers` — NEXT):** Unify AX `trace()`, `@nextrush/openapi` (from `CompiledAppIR`, deleting `PATH_PARAM_RE`), and `@nextrush/class` (`StageIR` + fused DI action, 2-arg `.then(onFulfill, onReject)` in `response-settler.ts`).
- [ ] **Post-v5 Plan 2 (`future_ir_platform_plan.md` v2 — STRICTLY POST-v5 per `ADL-001`):** `RFC-059` (IR Schema v1 + Pass Manager + `verifyIR` + `StageEffects`), `RFC-060` (Configurable Security Policy Analyzer + Compiler Decision Trace + `SourceOrigin`), `RFC-061` (Unified SHA-256 `semanticHash` + Optional Build-Time Edge Manifest).

---

## What Changes

### 1. Mode-Agnostic Core Cutover & Parity Hardening (`@nextrush/core` — Commit 1)
- Add optional `runnerManagedOverride?: boolean` to `compileApplicationCallback()` and `compileSingleStack()` in `packages/core/src/application-pipeline.ts` so unbaked custom-router fallbacks (`matcher === null && app.router !== undefined`) compile unconditionally runner-managed without touching ambient `app._runnerManagedErrors`.
- Update `packages/core/src/compiler/dispatch-plan.ts`:
  - Add zero-alloc `resetRouteMiss404(ctx)` / `execMatchedSlot(ctx, slot)` across all **5** `slot.exec` call sites (`L357`, `L407`, `L427`, `L441`, `L449`), fixing mixed unbaked-child -> baked-router `404`-sticky hits (`T3`).
  - Return `{ slotsById, dispatchRaw, dispatchTracked }` (no redundant alias), where `dispatchRaw` ALWAYS wraps `rawDispatch(ctx)` in `try/catch -> rejectSyncError(err)` (preventing `web-runner.ts:396-398` sync-throw bypass of `formatDispatchError`, `T11`).
- Update `packages/core/src/compiler/compile-app.ts`:
  - Remove the redundant `const execute = app.compileRunnerCallback()` call (`L236`), preventing cutover infinite recursion (`T1`) and eliminating duplicate boot-time legacy stack compilation.
  - Compile mode-agnostically (`runnerManagedErrors = options?.runnerManagedErrors === true`, never reading ambient `app._runnerManagedErrors`): `CompiledApp.execute` is ALWAYS runner-managed (`dispatchRaw` or explicit `runnerManagedOverride=true` fallback for unbaked custom routers), `CompiledApp.dispatch` defaults to `dispatchTracked`, and `executeRoute` (with `resetRouteMiss404`) + `executeFallback` catch synchronous throws cleanly (`T4`, `T10`).
- Update `packages/core/src/application.ts`:
  - Invalidate `this._compiledApp = undefined` in `setTelemetryObserver()` (`T4`).
  - Cut over `_compileCallback()` to return `this._runnerManagedErrors ? compiled.execute : (compiled.dispatch ?? compiled.execute)` from ONE shared `this._compiledApp`, while keeping `this._telemetryObserver !== undefined && this._telemetryCompiler !== undefined` on `compileApplicationCallback(...)` until Phase 2 (`T7`) and preserving custom subclass `app.callback` overrides (`T9`).
- Keep `shouldMarkSync = false` on inner multi-stage onion handlers in `packages/core/src/compiler/stage-executor.ts:319-320` (confirmed safe against `web-runner.ts:386` early-flush bug, `T8`), pinned with a steady-state async-onion attack test.

### 2. Node Adapter Armed-Deadline Runner-Managed Error Boundary (`@nextrush/adapter-node` — Commit 2)
- Add free `_resFlags` bit `NODE_RES_ERROR_SETTLING = 1 << 12` and `@internal _beginNodeErrorSettle(): boolean` to `packages/adapters/node/src/context.ts` (zero new fields on `NodeContext`).
- Update `packages/adapters/node/src/adapter.ts`:
  - Flip `createBootGate(app, { label: 'node', runnerManagedErrors: true })` (`L215`).
  - Upgrade `createNodeSettler(app, deadlines, logger)` to invoke `app.formatDispatchError(error, ctx)` while keeping `_settleDeadlineId` **armed** (exact parity with `web-runner.ts:184-207` and `native-routes.ts:122-148`, `T2`, `T5`): when `timeout > 0 && !res.headersSent`, a hung async `setErrorHandler` receives `504` and late completion no-ops cleanly; when `res.headersSent || res.writableEnded || res.destroyed`, `onNodeTimeout` and `answerNodeFallback` exit cleanly without `ERR_HTTP_HEADERS_SENT` or writing to a destroyed socket (`T13`); when `formatDispatchError` throws/rejects, both the original error and handler error are logged (logging once for `options.fetch?.onError` propagation, `T9`), and `ctx.raw` stays unallocated (`RAW_CLOSE_TARGET_KEY`).

### 3. Shared 4-Runtime Conformance Elevation, Bun-Native Twin, Changeset & Bounded Local Dev Gate (Commit 3)
- Elevate two cross-runtime error/mount contracts into `packages/adapters/conformance/src/suite.ts` beside `#12`: (a) mounted route async throw restores `ctx.path` before `app.setErrorHandler` observes it (`T6`), and (b) hung async `app.setErrorHandler` respects `handlerTimeout504` with `504` and zero double-write (`T5`).
- Add a Bun-native mounted async-throw `ctx.path` restoration test in `packages/runtime/src/__tests__/native-routes-settle-matrix.test.ts` (`T6` twin).
- Add `.changeset/ir-single-engine-phase1-cutover.md` and gate with `pnpm validate:changeset-baselines`.
- Define a **fast `<= 10–15` minute Local Dev Performance Gate** (`validate-parity.js` + `dev-check` + 5-repeat alloc medians + bounded `ABAB` `--warmup 5s --duration 10s --diag-duration 6s` X-Ray honestly labeled `SMOKE_ONLY` with strict `clientCpuPct < 70%` and `errors === 0`, escalating ONLY a regressing cell to a targeted 30s `VERDICT_ELIGIBLE` check) so local Phase 1 validation never stalls for 40–50 minutes while maintaining zero dishonesty about verdict tiers.

### Non-Goals & Cleanup Boundaries (What We Deliberately Do NOT Delete Yet)
- **No deletion of legacy telemetry compiler (`~520L`)** in Phase 1 (strictly Change 3 / Phase 2 once `applyTelemetryIRPass` is complete).
- **No deletion of legacy `compileExecutor`, `dispatch.ts` executor, `route-id.ts` runtime dispatch, `createMountGuard`, or `compileApplicationCallback` (`~745L`)** in Phase 1 (strictly Change 4 / Phase 3 so Phase 1 stays a reversible two-way door and standalone `Router.routes()` stays green).
- **No Post-v5 Plan 2 feature implementation** (`RFC-059..061`, per `ADL-001`).
- **No 40–50 minute full 36-run 30s benchmark sweep during routine local development** (use the bounded `<= 10–15` min local dev gate; reserve full 30s `VERDICT_ELIGIBLE` / AWS 2-machine runs for publishable release milestones or targeted single-cell escalation).
- **No upstream `git push`** without explicit maintainer approval.

---

## Capabilities

### New Capabilities
*(None — every behavioral contract belongs to an existing durable capability under `openspec/specs/`.)*

### Modified Capabilities
- `core-middleware`: Require default application dispatch (`app.callback()` and `app.compileRunnerCallback()`) to cut over to `CompiledDispatchPlan` via a single mode-agnostic cached compilation (excluding telemetry-with-compiler until Phase 2), reset `_routeMiss404` status on subsequent route hits across all dispatch paths, guard synchronous throws through `dispatchRaw`/`executeRoute`/`executeFallback`, and preserve `DISPATCH_SETTLED_SYNC = false` inside multi-stage onion pipelines.
- `node-adapter`: Require `@nextrush/adapter-node` to run in runner-managed error mode invoking `app.formatDispatchError(error, ctx)` with an armed handler deadline during async error formatting (matching Web and Bun parity), single-settle race safety, destroyed-socket guards, and hostile non-`Error` throw resilience while keeping `ctx.raw` unmaterialized.
- `runtime-adapter-contract`: Strengthen cross-adapter error and mount conformance (`#12`) to prove mounted async-throw `ctx.path` restoration before `app.setErrorHandler` and hung async `app.setErrorHandler` timeout (`504`) across all timeout-capable runtimes.
- `performance-gate`: Add a bounded `<= 10–15` minute Local Dev Cutover Performance Gate tier with explicit honest `SMOKE_ONLY` vs `VERDICT_ELIGIBLE` evidence separation, A/A noise check, strict `clientCpuPct < 70%` and `errors === 0` predicates, and targeted single-cell escalation on regression.

---

## Failure-Oriented Pre-Mortem (Status Quo vs. Proposed Phase 1 Cutover)

**Status Quo Alternative:** Keep legacy `compileApplicationCallback()` as the default execution path permanently while maintaining `CompiledDispatchPlan` only for Bun native routes and opt-in `app.compile()`. **Rejected** because: (a) NextRush pays permanent dual-engine maintenance and bundle coexistence bloat (`~1,265` lines of duplicated legacy compilers/dispatchers); (b) Node, Deno, Edge, Serverless, Next.js, and Bun fallback never gain Phase 0's allocation/instruction wins in real user apps; and (c) Post-v5 Plan 2 (`RFC-059..061`) requires ONE authoritative IR execution engine governing 100% of production traffic.

| # | Production Failure Mode | Trigger & Interacting State | Blast Radius / Impact | Detection, Containment & Recovery | Blocking Verification Scenario |
| --- | --- | --- | --- | --- | --- |
| **FM-1** | **Boot infinite recursion or first-caller cache pollution (`T1`/`T4`/`F2b`)** | `_compileCallback()` calls `compileApp()` while `compileApp()` calls `app.compileRunnerCallback()`, OR `compileRunnerCallback()` runs before `app.callback()` / `app.compile()` (incl. unbaked custom routers) | **CRITICAL (Startup Crash / Silent Error Leak):** Stack overflow at boot OR `app.callback()` leaks unhandled rejections instead of formatting errors | Remove `app.compileRunnerCallback()` from `compileApp()`, add explicit `runnerManagedOverride` param to `compileApplicationCallback`, always cache mode-agnostic `CompiledApp` | Order-independence matrix (`compile()`/`callback()`/`compileRunnerCallback()`/subclass `super.callback()`/unbaked router) + `setTelemetryObserver()` invalidation test |
| **FM-2** | **Node `runnerManagedErrors: true` breaks `setErrorHandler` / `ctx.throw(404)` (`T2`)** | Flipping `createBootGate(app, { label: 'node', runnerManagedErrors: true })` while `createNodeSettler` hardcodes `500` | **CRITICAL (Contract Break):** Every `400`/`404`/`422` and custom error handler on Node becomes `500` | Wire `app.formatDispatchError(error, ctx)` into `createNodeSettler` preserving `RAW_CLOSE_TARGET_KEY` (zero `ctx.raw` alloc) | Real Node HTTP tests for `ctx.throw(404)`, `NextRushError(422)`, sync/async `setErrorHandler`, throwing `setErrorHandler`, `Node + fetch.onError` |
| **FM-3** | **Hung async `setErrorHandler` hangs Node socket OR races `504` double-write (`T5`/`T13`)** | Async `setErrorHandler` stalls past `timeout` (`timeout > 0 && !res.headersSent`), OR client destroys TCP socket mid-error-handler, OR handler throws hostile non-`Error` (`Symbol`/throwing getter) | **HIGH (DoS / Process Crash):** Socket exhaustion, `ERR_HTTP_HEADERS_SENT`, or uncaught error | `NODE_RES_ERROR_SETTLING = 1 << 12` keeps deadline armed; `claimSettle(ctx)` enforces exactly-once settlement; guard `res.headersSent \|\| res.writableEnded \|\| res.destroyed` | Shared `#12` conformance hung-error-handler scenario + Node real-HTTP hostile-throw & destroyed-socket tests |
| **FM-4** | **Mixed unbaked-router miss causes sticky `404` on subsequent compiled hit (`T3`)** | `app.route('/strict', strictChild)` (`optionsDiffer === true`) or `app.use(sub.routes())` misses (`status = 404, _routeMiss404 = true`), then `app.router` route matches | **HIGH (Silent Data/Status Corruption):** Valid matched route responds `404` instead of `200` | `execMatchedSlot(ctx, slot)` resets `ctx.status = 200; _routeMiss404 = false` at all 5 `dispatch-plan.ts` sites + `executeRoute` | Mutation-verified RED->GREEN test covering all 5 `dispatch-plan.ts` sites + `executeRoute` |
| **FM-5** | **Sync throw escapes `dispatchRaw` and bypasses `formatDispatchError` on Web (`T11`/`T10`)** | Middleware/handler throws synchronously in `dispatchRaw` -> `web-runner.ts:396-398` calls `handleError` directly, skipping `app.formatDispatchError` | **HIGH (Contract Break):** Custom `setErrorHandler` bypassed on sync throws in Edge/Deno/Bun/`app.fetch` | `dispatchRaw`, `executeRoute`, and `executeFallback` ALWAYS catch sync throws into `rejectSyncError(err)` | Mutation-verified RED->GREEN test on `app.fetch` with sync-throwing handler + custom `setErrorHandler` |
| **FM-6** | **Premature sync flush in multi-middleware async onion (`T8`) or stripped `ctx.path` in error handler (`T6`)** | Inner handler sets `DISPATCH_SETTLED_SYNC = true` while outer onion has `await postWork()` (`syncDispatchSafe === true`), OR mounted route rejects asynchronously without restoring `ctx.path` | **HIGH (Response Truncation / Wrong Path):** Post-`next()` headers dropped; error logger sees stripped `/orders/99` | Keep `shouldMarkSync = false` on multi-stage onion handlers; verify `wrapMountedExecutor` & Bun-native twin restore `ctx.path` before rejection reaches error handler | Steady-state async-onion attack test + shared `#12` mounted-async-throw conformance scenario + Bun-native twin test |
| **FM-7** | **Telemetry app breaks OTel/CLS/499 before Phase 2 (`T7`)** | App attaches `@nextrush/telemetry` before `app.ready()` | **HIGH (Observability Regression):** Missing spans, broken `@nextrush/class` CLS, or 499 listener leak | Keep `_telemetryObserver && _telemetryCompiler` routed to legacy `compileApplicationCallback` until Phase 2; pin observer-without-compiler edge | Full `@nextrush/telemetry` + `@nextrush/class` test suites + observer-only pin test |

---

## Impact

- **Affected Packages:** `@nextrush/core`, `@nextrush/adapter-node`, `@nextrush/adapter-conformance`, `@nextrush/runtime` (tests), plus full regression verification across `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-serverless`, `@nextrush/adapter-nextjs`, `@nextrush/telemetry`, `@nextrush/class`, and `apps/benchmark`.
- **Public API & Compatibility:** Non-breaking cutover. `CompiledApp`, `CompiledSlot`, `NativeRouteTableOptions`, `app.callback()`, `app.compile()`, `app.fetch`, and all adapter entrypoints retain 100% public type and behavioral compatibility. Includes `.changeset/ir-single-engine-phase1-cutover.md` gated by `pnpm validate:changeset-baselines`.
- **Runtimes:** Verified fresh across Node.js `v26.12.1` (V8), Bun `1.4.5` (JSC), Deno `2.9.8`, and real Cloudflare `workerd` (Miniflare). Node & Bun performance verified via the `<= 10–15` minute local dev gate; Deno & `workerd` throughput explicitly labeled `UNMEASURED`.
- **Governing RFC:** Records the **Phase 1 milestone freeze** under [RFC-058](../../../docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md#L103).
