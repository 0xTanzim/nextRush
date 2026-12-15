# Design: Universal Single-Engine Cutover Across All 8 Runtime Seams (`ir-single-engine-phase1-cutover`)

> **Authoritative Multi-Agent Context & Mandatory Reading Order:**
> - **Repository Constitution:** [AGENTS.md](file:///home/tanzim/project/framework/nextrush/AGENTS.md)
> - **Plan 1 — Active Master Blueprint (v5):** [ir_single_engine_plan.md](file:///home/tanzim/.gemini/antigravity/brain/fafaee2f-1c46-4ee6-ab34-555e859f2ea3/ir_single_engine_plan.md)
> - **Plan 2 — Post-v5 Future Roadmap (v2):** [future_ir_platform_plan.md](file:///home/tanzim/.gemini/antigravity/brain/fafaee2f-1c46-4ee6-ab34-555e859f2ea3/future_ir_platform_plan.md)
> - **Peer-Audit-Verified Phase 1 Plan (v3):** [phase1_cutover_plan.md](file:///home/tanzim/.gemini/antigravity/brain/fafaee2f-1c46-4ee6-ab34-555e859f2ea3/phase1_cutover_plan.md)
> - **Governing RFC (Phase 1 milestone freeze):** [058-unified-dispatch-compiled-route-tables.md](file:///home/tanzim/project/framework/nextrush/docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md)
> - **Change Proposal & Phase 0 Archives:** [proposal.md](file:///home/tanzim/project/framework/nextrush/openspec/changes/ir-single-engine-phase1-cutover/proposal.md) | [2026-12-15-ir-single-engine-phase0-lockin](file:///home/tanzim/project/framework/nextrush/openspec/changes/archive/2026-12-15-ir-single-engine-phase0-lockin/design.md)
> - **Branch & Base:** `feat/phase1-single-engine-cutover` off `origin/main` (`7b0c838f`).

---

## Context

Phase 0 built, hardened, and gated `CompiledDispatchPlan` (`36/36` `ABABAB` `VERDICT_ELIGIBLE`, `errors = 0`, `0` CodeQL alerts, `4/4` real-runtime conformance suites green). Phase 1 switches default execution across **all 8 production adapter entrypoints** onto ONE mode-agnostic `CompiledDispatchPlan` instance while preserving telemetry-observed apps (`_telemetryObserver && _telemetryCompiler`), unbaked custom routers (`matcher === null && app.router !== undefined`), and standalone `Router.routes()` until Phases 2–3 delete legacy paths cleanly.

### Package Ownership & Inward Dependency Direction

```text
@nextrush/types  (leaf: unchanged public CompiledApp / CompiledSlot contracts; 0 B growth)
   ^           ^
   |           |
@nextrush/router        @nextrush/runtime (web-runner, boot-gate, universal-runner, native-routes)
   ^                       ^            ^
   |                       |            |
@nextrush/core          @nextrush/adapter-node      @nextrush/adapter-bun / deno / edge
(application.ts,        (context.ts _resFlags bit     ^-- adapter-serverless
 application-pipeline,   1<<12, adapter.ts armed-     ^-- adapter-nextjs
 compile-app.ts,         deadline formatDispatchError)
 dispatch-plan.ts)
```

- **Zero new workspace dependency edges** (including `devDependencies` — prevents Turborepo `core#build <-> router#build` cycles).
- **Zero runtime additions to `@nextrush/types`** (`di-leaf` stays untouched).
- **Zero `./ax` imports or markers** in production root bundles (`scripts/validate-bundle-size.ts`).

---

## Execution Path Traces (Entry -> Result -> Teardown)

### 1. Single Mode-Agnostic `CompiledApp` Cache & Cutover Topology (`T1`, `T4`, `F2b`, `T7`, `T9`, `T11`, `T12`)

```text
BOOT / ENTRY RESOLUTION (PAID ONCE PER Application):
====================================================
  All 8 entrypoints:
    app.fetch (universal-runner.ts) ----+
    @nextrush/adapter-edge -------------+--> createWebRunner (runnerManagedErrors: true)
      ^-- @nextrush/adapter-serverless  |         |
      ^-- @nextrush/adapter-nextjs      |         v
    @nextrush/adapter-deno -------------+--> createBootGate --> app.compileRunnerCallback()
    @nextrush/adapter-bun (fallback) ---+                               |
    @nextrush/adapter-node ----------------> createBootGate(node, runnerManagedErrors: true)
    @nextrush/adapter-bun (native) --------> app.compile()              |
                                                  |                     |
                                                  v                     v
                                       ONE shared this._compiledApp (mode-agnostic!)

  Inside Application._compileCallback():
    1. Pre-boot guard: if !(FLAG_READY) && this.router -> throw APP_NOT_READY
    2. Telemetry bridge (until Phase 2):
         if (this._telemetryObserver !== undefined && this._telemetryCompiler !== undefined):
           return compileApplicationCallback(this.middlewareStack, this._rootRoutesMiddleware, this)
    3. Default IR single-engine path:
         const compiled = (this._compiledApp ??= compileApp(this as unknown as CompilableApplication))
         return this._runnerManagedErrors
           ? compiled.execute                     // ALWAYS dispatchRaw (runner-managed, 0 attachError)
           : (compiled.dispatch ?? compiled.execute) // ALWAYS dispatchTracked (attachError)

  Inside compileApp(app, options?) [NO app.compileRunnerCallback() call!]:
    const runnerManagedErrors = options?.runnerManagedErrors === true   // NEVER reads ambient app._runnerManagedErrors!
    dispatchPlan = buildCompiledDispatchPlan(...) -> { slotsById, dispatchRaw, dispatchTracked }
      - dispatchRaw(ctx): try { return rawDispatch(ctx); } catch (err) { return rejectSyncError(err); }
      - dispatchTracked(ctx): const p = dispatchRaw(ctx); return p === RESOLVED_PROMISE ? p : attachError(p, ctx)
    if (matcher === null && app.router !== undefined):   // unbaked custom router fallback
      legacyRaw = compileApplicationCallback(app.middlewareStack, app._rootRoutesMiddleware, app, true)
      execute  = legacyRaw                               // ALWAYS runner-managed (explicit override!)
      dispatch = runnerManagedErrors ? legacyRaw : (ctx) => attachError(legacyRaw(ctx), ctx)
    else:
      execute  = dispatchPlan.dispatchRaw                // ALWAYS runner-managed
      dispatch = runnerManagedErrors ? dispatchPlan.dispatchRaw : dispatchPlan.dispatchTracked
```

**Why this eliminates T1, T4, F2b, T10, and T11 simultaneously:**
- **Zero recursion (`T1`):** `compileApp()` never calls `app.compileRunnerCallback()`.
- **Zero first-caller-wins pollution (`T4` + `F2b`):** `this._compiledApp` is always built with `options === undefined` (`runnerManagedErrors = false`), while `compileApplicationCallback(..., true)` explicitly builds `legacyRaw` without reading or mutating ambient `app._runnerManagedErrors`. Calling `compile()`, `callback()`, `compileRunnerCallback()`, or subclass `super.callback()` in ANY order produces the exact same cached artifact and exact right error-handling behavior.
- **Cache invalidation (`T4`):** `setTelemetryObserver()` resets `this._compiledApp = undefined` (matching `assertConfigurable()`).
- **Web-runner sync-throw safety (`T11`):** `web-runner.ts:396-398` catches synchronous throws from `ready(ctx)` directly into `handleError(err, ctx)` (bypassing `app.formatDispatchError`). Because `dispatchRaw` ALWAYS wraps `rawDispatch(ctx)` in `try/catch -> rejectSyncError(err)`, sync throws NEVER escape synchronously and ALWAYS flow into `handleDispatchError` -> `app.formatDispatchError`!
- **Unguarded `executeRoute`/`executeFallback` fixed (`T10`):** Both wrap invocation in `try/catch` returning `runnerManagedErrors ? rejectSyncError(err) : handleApplicationError(app, err, ctx)`.

---

### 2. `_routeMiss404` Status-Reset Invariant Across All 5 Dispatch Sites + `executeRoute` (`T3`)

```text
execMatchedSlot(ctx, slot):
  if (ctx.status === 404 && (ctx as { _routeMiss404?: boolean })._routeMiss404 === true) {
    ctx.status = 200;
    (ctx as { _routeMiss404?: boolean })._routeMiss404 = false;
  }
  return slot.exec(ctx);
```
Applied at **all 5** `dispatch-plan.ts` call sites (`L357` terminal, `L407` guard static, `L427` guard match-only, `L441` guard `matchRouteId` dense, `L449` guard overflow `-3`) AND `resetRouteMiss404(ctx)` at the start of `compile-app.ts:executeRoute`. On 99.99% of hits (`ctx.status === 200`), `ctx.status === 404` short-circuits in 1 integer comparison with zero allocation.

---

### 3. Node Adapter Armed-Deadline Runner-Managed Settlement (`T2`, `T5`, `T9`, `T13`)

**Bit Allocation (`packages/adapters/node/src/context.ts:221-233`, verified free):**
- Used bits today: `0..5`, `9..11` (`NODE_RES_SETTLE_DONE = 1 << 11`), `14`.
- Add `const NODE_RES_ERROR_SETTLING = 1 << 12;` (zero new fields on `NodeContext`!).
- Add `@internal _beginNodeErrorSettle(): boolean`:
  ```ts
  _beginNodeErrorSettle(): boolean {
    if ((this._resFlags & (NODE_RES_SETTLE_DONE | NODE_RES_ERROR_SETTLING)) !== 0) return false;
    this._resFlags |= NODE_RES_ERROR_SETTLING;
    return true;
  }
  ```

**State Machine (`packages/adapters/node/src/adapter.ts` `createNodeSettler`):**
```text
                         +-------------------------------+
                         |  PENDING (deadline armed if   |
                         |  timeout > 0, !settled, !err) |
                         +---------------+---------------+
                                         |
            +----------------------------+----------------------------+
            | handler resolves           | handler rejects (error)    | deadline fires
            v                            v                            v
   claimSettle(ctx)?             _beginNodeErrorSettle()?     res.headersSent ||
   YES -> cancel id,             YES -> deadline STAYS ARMED  writableEnded || destroyed?
          flushResponse()        invoke formatDispatchError   YES -> return (no-op)
                                         |                    NO  -> claimSettle(ctx)?
                            +------------+------------+              YES -> triggerTimeout(),
                            |                         |                     answerNodeFallback(504)
                 format resolves/sync       format throws/rejects
                            |                         |
                            v                         v
                 claimSettle(ctx)?          claimSettle(ctx)?
                 NO  -> late no-op!         NO  -> late no-op!
                 YES -> cancel id;          YES -> cancel id;
                   if (destroyed/ended)       log(original error);
                     return;                  if (fmtErr !== error) log(fmtErr);
                   if (!responded &&          if (!headersSent && !ended && !destroyed)
                       !headersSent)            answerNodeFallback(500);
                     answerNodeFallback(500)  else ctx.flushResponse();
                   else ctx.flushResponse()
```

**Exact Guarantees:**
- **Parity with `web-runner.ts:184-207` and `native-routes.ts:122-148`:** Deadline stays armed during async `app.setErrorHandler` when `timeout > 0 && !res.headersSent`.
- **Single-settle race safety:** `claimSettle(ctx)` atomically sets `NODE_RES_SETTLE_DONE` and cancels `_settleDeadlineId`. Whichever finishes first (`onNodeTimeout` vs `formatDispatchError`) wins; the loser becomes a clean no-op.
- **Destroyed/ended socket safety (`T13`):** Checking `res.headersSent || res.writableEnded || res.destroyed` prevents writing `500`/`504` onto a client-aborted stream.
- **Diagnostics & `Node + options.fetch?.onError` (`T9`):** When `handleApplicationError` rejects with `err` (because `options.fetch?.onError` is set and `_errorHandler === null`), `fmtErr === error` (or `toError(error)`) logs **once** and writes a single `500` response. When a custom `setErrorHandler` throws a *different* error `fmtErr`, BOTH the original `error` and `fmtErr` are logged and a single `500` is written.
- **Zero `ctx.raw` materialization:** `ServerResponse` is read exclusively through `RAW_CLOSE_TARGET_KEY`.

---

### 4. Multi-Stage Onion `DISPATCH_SETTLED_SYNC` Anti-Regression Invariant (`T8`)

- Keep `shouldMarkSync = false` inside `stage-executor.ts:319-320` (matching legacy `segment-trie.ts:190, 222, 277`).
- Because `Application.syncDispatchSafe` is `true` whenever `middlewareStack.length === 1` (even if the matched route itself has route-level middleware!), marking `DISPATCH_SETTLED_SYNC = true` inside an inner sync handler wrapped by `async (ctx, next) => { await next(); await postWork(); ctx.set('x-after', 'done'); }` would satisfy `web-runner.ts:386` `(syncDispatchSafe && settledSync)` synchronously inside `next()` before `await postWork()` resumes — truncating `x-after`! Pinned with an explicit steady-state attack test.

---

### 5. Local Development Performance Gate (Bounded `<= 10–15` Minutes, Honest Tiering)

To eliminate 40–50 minute local benchmark bottlenecks while keeping zero scientific compromise:

```text
LOCAL DEV CUTOVER GATE (TARGET WALL-CLOCK: ~10–13 MIN TOTAL, HARD CAP <= 15 MIN)
================================================================================
  1. Response Parity Pre-Check (~15s):
       node apps/benchmark/scripts/validate-parity.js
       node apps/benchmark/scripts/validate-parity.js raw-bun nextrush-bun

  2. Fast Dev-Check Guardrails (~60s):
       pnpm bench:dev:node && pnpm bench:dev:bun
       (bundle caps + cold start + inproc ratios)

  3. 5-Repeat Allocation Medians (~40s):
       --expose-gc (Node) + bun:jsc (Bun) across hello-world, post-json, realistic-api

  4. A/A Negative Control (~90s):
       1 same-side-vs-same-side AB check (2 pairs, 5s warmup / 10s steady / 6s diag)
       on hello-world -> empirically bounds host noise floor

  5. Bounded Interleaved ABAB X-Ray Across All 6 Cells (~8–10 min):
       Default built dist/ servers:
         - Node: apps/benchmark/catalog/servers/node/nextrush-v4.js (id: nextrush-v4)
         - Bun:  apps/benchmark/catalog/servers/bun/nextrush-bun.js (id: nextrush-bun)
       Command per run:
         node apps/benchmark/scripts/xray.mjs --rt <node|bun> --server <relPath> \
           --scenario <hello-world|post-json|realistic-api> --passes 1,2 \
           --warmup 5s --duration 10s --diag-duration 6s --rate <calibratedRate> --json
       2 interleaved pairs (ABAB = 4 runs/cell x 6 cells = 24 runs x ~24s ~= 9.5 min)

  HONEST EVIDENCE LABELING & TARGETED ESCALATION:
    - Because warmup=5s / duration=10s produces verdictClass === 'SMOKE_ONLY',
      results MUST be reported honestly as Local Dev Gate (SMOKE_ONLY) — NEVER
      mislabeled VERDICT_ELIGIBLE.
    - Hard predicates on EVERY run:
        passes.wire.status === 'OK' (oha & wrk clientCpuPct < 70%)
        passes.wire.oha.errors.total === 0
    - Escalation rule: ONLY if a specific cell regresses passes.pmu.instructionsPerReq
      by > +1.5% (or exceeds A/A spread) does that single cell escalate to a targeted
      30s VERDICT_ELIGIBLE run (or perf-loop.mjs init/evaluate --entry serve-nextrush --pairs 5).
    - Optional boot check: node apps/benchmark/scripts/startup-hyperfine.mjs (30 runs)
      before stating any boot-latency improvement number.
```

---

## Goals / Non-Goals

**Goals:**
1. Cut over default `app.callback()` and `app.compileRunnerCallback()` across all 8 adapter seams to ONE mode-agnostic `CompiledDispatchPlan`.
2. Close all 13 verified cutover traps (`T1`–`T13`) with `RED -> GREEN -> REFACTOR -> ATTACK` + mutation verification (`T3`, `T11`).
3. Elevate mounted-async-throw `ctx.path` restoration (`T6`) and hung-async-`setErrorHandler` `504` timeout (`T5`) into the shared 4-runtime conformance suite (`suite.ts`) + Bun-native twin test.
4. Keep local Phase 1 performance verification within **`<= 10–15` minutes** with honest `SMOKE_ONLY` labeling and targeted single-cell escalation.
5. Prepare a zero-friction legacy deletion runway for Phases 2–3 (`~1,265` lines) and Plan 2 (`RFC-059..061`, `ADL-001` compliant).

**Non-Goals:**
- Deleting legacy telemetry compiler (`~520L`, Phase 2) or legacy router/pipeline execution code (`~745L`, Phase 3).
- Implementing Plan 2 (`RFC-059..061`) features inside Phase 1.
- Running 40–50 minute full 36-run 30s benchmarks during routine local development or running AWS 2-machine benchmarks.
- Pushing upstream without explicit maintainer approval.

---

## Decisions & Alternatives Considered

| Decision | Chosen Design | Status Quo / Alternatives Considered | Trade-off & Rationale |
| --- | --- | --- | --- |
| **D1. Unbaked fallback error-mode plumbing (`F2b`)** | Explicit optional `runnerManagedOverride?: boolean` param on `compileApplicationCallback()` / `compileSingleStack()` | (a) Mutating ambient `app._runnerManagedErrors` around build; (b) Building two separate `CompiledApp` caches | Explicit parameter has zero ambient side effects, zero race/pollution, and builds only one `CompiledApp` per `Application`. |
| **D2. Node armed-deadline error settlement (`T5`)** | `_resFlags` bit `NODE_RES_ERROR_SETTLING = 1 << 12` keeping `_settleDeadlineId` armed during async `formatDispatchError` + `claimSettle` single-settle | (a) Cancelling deadline before `formatDispatchError`; (b) Adding a new boolean field to `NodeContext` | (a) Allows hung `setErrorHandler` DoS and breaks parity with `web-runner.ts` / `native-routes.ts`. (b) Grows `NodeContext` object shape. Bit `1 << 12` is verified free and zero-allocation. |
| **D3. Multi-stage onion `DISPATCH_SETTLED_SYNC` (`T8`)** | Keep `shouldMarkSync = false` + add steady-state async-onion attack test | Setting `shouldMarkSync = true` on terminal multi-stage handlers | Setting `true` causes premature `web-runner.ts:386` response finalization before async post-`next()` work finishes. Keeping `false` preserves exact legacy parity and correctness. |
| **D4. Cross-runtime parity placement (`T5`/`T6`)** | Add mounted-throw `ctx.path` + hung-error-handler scenarios to shared `packages/adapters/conformance/src/suite.ts` + Bun-native twin | Node-only unit tests | One shared conformance contract proves parity across Node, Bun, Deno, and Edge simultaneously and stays permanent regression protection for Phases 2–4. |
| **D5. Local dev benchmark time budget** | Bounded `<= 10–15` min local gate (`SMOKE_ONLY` paired `ABAB` 5s/10s/6s + `dev-check` + 5-repeat alloc + A/A) with targeted 30s escalation only on regression | Running 45-min 36-run 30s sweep on every local change | Saves ~35 min/cycle locally while preserving strict saturation/error predicates, honest tier labeling, and zero silent regressions. |
| **D6. Two-way door cutover before legacy deletion** | Cut over all 8 seams in Phase 1; delete `~520L` telemetry in Phase 2 and `~745L` legacy router/pipeline in Phase 3 | Big-bang cutover + deletion in one PR | Keeps Phase 1 cleanly revertible, isolates blast radius, and protects standalone `Router.routes()` and OTel/CLS telemetry during cutover. |

---

## Risk-Ranked Failure Analysis & Scenario Matrix

### Risk-Ranked Failure Analysis

| ID | Failure Mode | Trigger & Preconditions | Propagation & Blast Radius | Sev / Lik | Detection & Containment | Recovery | Catching Requirement / Test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **FM-1** | Cutover recursion or cache mode pollution (`T1`/`T4`/`F2b`) | `_compileCallback()` invokes `compileApp()`, or `compile()` / `callback()` / `compileRunnerCallback()` / `super.callback()` called in varying orders | **CRITICAL / High:** Boot stack overflow or unhandled rejection leak | Crit / High | Atomic Commit 1 removing `app.compileRunnerCallback()` from `compileApp()`, explicit `runnerManagedOverride`, single mode-agnostic `_compiledApp` | Single-commit revert restores legacy callback | `phase1-cutover-parity.test.ts` order-independence matrix |
| **FM-2** | Node `runnerManagedErrors: true` breaks `setErrorHandler` / `ctx.throw` (`T2`) | Node adapter flips `runnerManagedErrors: true` without `formatDispatchError` | **CRITICAL / High:** All custom/HTTP errors collapse to `500` on Node | Crit / High | Wire `app.formatDispatchError(error, ctx)` into `createNodeSettler` in Commit 2 | Single-commit revert restores legacy `attachError` | `node-runner-managed-errors.test.ts` real-HTTP matrix |
| **FM-3** | Hung async `setErrorHandler` DoS, double-write race, or destroyed-socket crash (`T5`/`T13`) | Slow async `setErrorHandler` exceeds `timeout`, client kills TCP socket mid-error, or hostile non-`Error` thrown | **HIGH / Med:** Hung sockets, `ERR_HTTP_HEADERS_SENT`, or uncaught stream error | High / Med | `NODE_RES_ERROR_SETTLING = 1 << 12` armed deadline + `claimSettle` + `headersSent \|\| writableEnded \|\| destroyed` guard | Clean single `504`/`500` or no-op exit | Shared `#12` conformance + Node real-HTTP hostile/socket tests |
| **FM-4** | Sticky `404` after mixed unbaked-router miss (`T3`) | Unbaked child (`optionsDiffer`) or `app.use(sub.routes())` misses before compiled route matches | **HIGH / Med:** Valid matched route answers `404` instead of `200` | High / Med | `execMatchedSlot` resets `ctx.status = 200; _routeMiss404 = false` at all 5 sites + `executeRoute` | Mutation-verified RED->GREEN test | `phase1-cutover-parity.test.ts` `T3` + mutation test |
| **FM-5** | Sync throw bypasses `formatDispatchError` on Web runners (`T10`/`T11`) | Sync throw escapes `dispatchRaw`, hitting `web-runner.ts:396-398` directly | **HIGH / Med:** Custom `setErrorHandler` bypassed (`500`) on Edge/Deno/Bun/`app.fetch` | High / Med | `dispatchRaw`, `executeRoute`, and `executeFallback` always catch sync throws into `rejectSyncError` | Mutation-verified RED->GREEN test | `phase1-cutover-parity.test.ts` `T10`/`T11` + mutation test |
| **FM-6** | Early sync flush in async onion (`T8`) or un-restored `ctx.path` (`T6`) | Inner handler marks sync under `syncDispatchSafe === true` OR mounted async throw skips path restore | **HIGH / Med:** Dropped post-`next()` headers; wrong path in error handler | High / Med | Keep `shouldMarkSync = false` for multi-stage onion; verify `wrapMountedExecutor` + Bun-native twin restore | Steady-state async-onion attack + shared `#12` conformance | `phase1-cutover-parity.test.ts` `T8` + `suite.ts` `#12` + `native-routes-settle-matrix.test.ts` |
| **FM-7** | Telemetry bridge break (`T7`) or silent perf regression | Telemetry app hits uninstrumented plan before Phase 2, OR default server regresses >1.5% insn | **HIGH / Low-Med:** Lost OTel spans/CLS/499 or slow production runtime | High / Low | Keep `_telemetryObserver && _telemetryCompiler` on legacy bridge; run `<= 15` min local gate + escalate any >1.5% cell | Targeted fix or revert before merge | `@nextrush/telemetry` + `@nextrush/class` + local dev perf gate |

### Risk-Based Scenario Matrix

| Risk Dimension | Applicable? | Concrete Phase 1 Coverage |
| --- | --- | --- |
| Normal / Composite | Yes | Default `app.callback()`, `app.fetch`, Node, Bun (native & fallback), Deno, Edge/`workerd`, Serverless, Next.js; mixed static/param/constrained/wildcard/interleaved/unbaked routers |
| Boundary values | Yes | `timeout: 0` vs `timeout > 0`, empty `createApp()`, middleware-only app, unbaked custom router (`matcher === null && app.router !== undefined`), 0/1/2+ route middleware stages |
| Invalid / Untrusted input | Yes | Hostile non-`Error` throws over real Node HTTP (`'str'`, `Symbol`, `null`, `undefined`, throwing `message` getter), dot-segment 400s, malformed requests |
| Ordering / State interaction | Yes | Call-order permutations (`compile()` / `callback()` / `compileRunnerCallback()` / subclass `super.callback()`), `setTelemetryObserver()` after pre-boot `compile()`, mixed unbaked-miss -> compiled-hit (`_routeMiss404` reset), mounted async throw `ctx.path` restore before `setErrorHandler` |
| Concurrency | Yes | Concurrent failing + timing-out + streaming + mounted requests on Node & Web runners verifying zero cross-request `_resFlags` / `ctx.path` / cache bleed |
| Retries / Duplicates | Yes | Timeout firing while `formatDispatchError` completes late (single-settle `claimSettle` guarantees zero duplicate write); `Node + fetch.onError` logs once |
| Timeout / Cancellation | Yes | Armed deadline during hung async `setErrorHandler` (`504` when `timeout > 0 && !res.headersSent`), mid-stream timeout when `res.headersSent === true`, client TCP socket destruction mid-async-error-handler (`T13`) |
| Partial failure | Yes | `setErrorHandler` throwing synchronously or rejecting asynchronously -> logs both root + handler error, writes single `500` fallback |
| Resource exhaustion | Yes | Zero lingering deadline timers after settle/abort, zero `ctx.raw` allocation on Node error/happy paths, bundle-size caps & `--expose-gc` 5-repeat medians |
| Startup / Shutdown | Yes | Single compilation at boot (no double legacy compile), `APP_NOT_READY` pre-boot guard preserved, `app.close()` clears `_compiledApp` |
| Cleanup | Yes | Deadline cancellation on every sync/async/error/destroyed-socket exit; `ctx.path` restoration across sync/async/throw |
| Runtime differences | Yes | Shared `#12` conformance across Node `v26.12.1`, Bun `1.4.5` (native + fallback), Deno `2.9.8`, Edge/`workerd` (Miniflare), plus Serverless & Next.js test suites |
| Persistence / DB schema | **N/A** | Phase 1 touches HTTP dispatch and adapter error/settlement boundaries only; no persistence or schema layer is involved. |
| Network TLS / Wire framing | **N/A** | No TLS or HTTP/2 framing changes. |

---

## Test-Layer Mapping (Scenario -> Real Boundary -> Independent Oracle)

| Trap / Scenario | Test Layer | Real Component Boundary | Realistic Fixture | Independent Oracle | Observable Assertions | Expected RED Signal |
| --- | --- | --- | --- | --- | --- | --- |
| **T1/T4/F2b/T9** Mode-agnostic cache & order matrix | Unit / Integration | Real `Application` (`compile()`, `callback()`, `compileRunnerCallback()`, subclass `super.callback()`, unbaked custom router) | App with custom `setErrorHandler` (`418`), routes, unbaked custom router, `setTelemetryObserver` | Expected error-handling (`418`) vs rejection-propagation per entrypoint | Zero stack overflow, single compile count, exact `418` vs rejection across all 6 call orders, telemetry invalidation works | Recursion crash or wrong mode on second caller |
| **T3** `_routeMiss404` reset (all 5 sites + `executeRoute`) | Integration + Mutation | Real `Application` (`compileApp` + `CompiledDispatchPlan`) | Unbaked child (`optionsDiffer: true`) & `app.use(sub.routes())` missing before static/dynamic/guard/overflow/`executeRoute` hits | Legacy `route-id.ts:86-89` (`status === 200`) | Every matched hit returns `200` (not `404`); reverting `execMatchedSlot` fails RED | RED fails returning `404` on matched route |
| **T2/T5/T9/T13** Node armed-deadline settler + hostile throws | Real-HTTP Integration (`node:http`) | Real `@nextrush/adapter-node` `serve()` + TCP client | `ctx.throw(404)`, `NextRushError(422)`, hung async `setErrorHandler` (`timeout: 60`), throwing `setErrorHandler`, mid-stream throw, client socket `.destroy()`, `fetch.onError`, hostile `'str'`/`Symbol`/`null`/throwing-getter throws | Expected HTTP status, body, single response, timer cleanup, `ctx.raw` unmaterialized | `404`/`422`/`504`/`500` exact, zero `ERR_HTTP_HEADERS_SENT`, zero `unhandledRejection`, `ctx.raw` unallocated, logs once on `fetch.onError` and logs both on throwing error handler | RED fails with `500` on `404`/`422` or hung socket on stalled error handler |
| **T6 & T5** Shared 4-runtime conformance + Bun twin | Cross-Runtime Conformance | Real Node, Bun (`bun-runner` native + fallback), Deno (`deno-runner`), Edge (`workerd-runner`) | Mounted `/api/v1` async throw (`ctx.path`) + hung async `setErrorHandler` (`504`) | Shared `#12` conformance oracle in `suite.ts` + `native-routes-settle-matrix.test.ts` | All 4 runtimes report `observedPath === '/api/v1/orders/99'` and `504` on hung error handler | Stripped `/orders/99` or hung socket |
| **T8** Async-onion post-`next()` attack | Integration (`app.fetch`) | Real `Application` (`syncDispatchSafe === true`) + `createWebRunner` | Route-level async onion `await next(); await delay(5); ctx.set('x-after', 'done')` wrapping sync `ctx.json` | Expected HTTP `200` + `x-after: done` header | Header `x-after` equals `'done'`; `DISPATCH_SETTLED_SYNC` not prematurely set | Missing `x-after` header if early sync flush triggered |
| **T10/T11** Sync-throw guard + mutation | Integration + Mutation | Real `Application` (`app.fetch` -> `web-runner.ts:396-398`, `executeRoute`, `executeFallback`) | Sync-throwing handler/middleware + custom `setErrorHandler` (`422`) | Expected `422` custom formatted error | Client receives `422` (never bypassed to `500`); removing `dispatchRaw` `try/catch` fails RED | Bypass to hardcoded `500` or sync escape |
| **T12** Routerless & `fast-check` fuzz parity | Property / Differential (`fast-check`) | Real `Application` (`app.fetch` vs `app.callback()`) | Empty, middleware-only, manual `router.routes()` + `allowedMethods()`, pre-`ready()` snapshot, seeded mixed route tables | Legacy `composePipeline` / `app.callback()` observable status, headers, body | Byte-identical status/headers/body across all seeded tables | Counterexample seed exposing parity drift |
| **Local Perf Gate** `<= 15` min cutover check | Benchmark + Allocation + Bundle | Built `dist/` default `nextrush-v4` & `nextrush-bun` servers | `hello-world`, `post-json`, `realistic-api` | Clean `origin/main` (`7b0c838f`) built `dist/` baseline + A/A noise control | Parity green, `dev-check` green, 5-repeat alloc `<= baseline`, `SMOKE_ONLY` `ABAB` (`<= 15` min total, `clientCpuPct < 70%`, `errors === 0`, `insn` non-regressed; escalate single cell if `> +1.5%`) | Saturation, errors, or >1.5% insn regression |
