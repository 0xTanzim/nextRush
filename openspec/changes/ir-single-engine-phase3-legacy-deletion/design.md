# Design: IR Single-Engine Phase 3 — Executor Leaf Extraction, Standalone Router Unification & Legacy Dispatch Twin Deletion

> **Reference Context:** Builds on [proposal.md](./proposal.md) and the Phase 3 engineering blueprint `phase3_legacy_deletion_plan.md` (v2 + Audit Addendum `A1`–`A8`), aligned with `ir_single_engine_plan.md` (Plan 1 v5), `future_ir_platform_plan.md` (Plan 2 v2), and [RFC-058](../../../docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md). All source citations verified on `origin/main` `50febc06`.

## Context

After Phase 1 (PR #116) and Phase 2 (PR #117), default `Application` dispatch runs end-to-end through `CompiledDispatchPlan` + `compileStageExecutor` + a single core-owned telemetry envelope. However, `@nextrush/router` cannot import `compileStageExecutor` or `composePipeline` from `@nextrush/core` because `@nextrush/core` depends on `@nextrush/router` — importing in reverse would create a Turborepo build cycle. That dependency direction forced `@nextrush/router` to keep a ~525-line duplicate executor and dispatch twin (`segment-trie.ts`, `middleware-adapter.ts`, `dispatch.ts`, `route-id.ts`, `match-route.ts`) and forced `registration.ts:328` to eagerly compile an unused executor closure on every route registration.

### Package Dependency & Bundle Topology

```text
@nextrush/types  ("sideEffects": false — verified packages/types/package.json:62)
  ├── "."          (root barrel: types, symbols, settleHandlerReturn, methodToId,
  │                 + isThenable, TIMED_OUT_KEY, CAUGHT_ERROR_KEY,
  │                 + TRY_SKIP_UNCOMPRESSED, ROUTER_DIRECT_DISPATCH,
  │                 + canonical toError for errors/core only)
  │
  └── "./executor" (dedicated subpath export — pass-agnostic, Web-primitives only,
                    NEVER imported by @nextrush/di!)
        ├── middleware.ts           (compose, composePipeline, flattenMiddleware, isMiddleware)
        ├── middleware-fastpaths.ts (rejectMultipleNext, rejectSyncError, MULTIPLE_NEXT_MESSAGE)
        └── stage-executor.ts       (compileStageExecutor, compileSlotWithPrefix,
                                     wrapMountedExecutor, resetRouteMiss404,
                                     classifyStageKind, tagStage, CompileStageOptions)
              ▲                                      ▲
              │                                      │
      @nextrush/router                        @nextrush/core
      (standalone Router.routes()             (CompiledDispatchPlan, compileApp(),
       + lazy RouteMatch.executor;             minimal compileUnbakedFallback();
       0 legacy executor twin!)                RE-EXPORTS all public middleware &
                                               stage-executor symbols verbatim!)
              ▲                                      ▲
              └──────────────┬───────────────────────┘
                             │
                Adapters / Meta (`nextrush`)
```

**Dependency & Runtime Invariants:**
- Dependencies point strictly inward: `@nextrush/types` has zero workspace dependencies (runtime or dev); `@nextrush/router` and `@nextrush/core` depend on `@nextrush/types`; `@nextrush/core` depends on `@nextrush/router`.
- `@nextrush/types`, `@nextrush/router`, and `@nextrush/core` remain 100% Web-standards-only (zero `node:*`, `process`, `Buffer`, `Bun`, or `Deno` imports).
- `@nextrush/types/executor` stays strictly **pass-agnostic** (operates only on `StageIR[]` and `CompileStageOptions`), forming the foundation for Phase 4 (AX runtime trace, boot mount guards, RFC-059 IR pass manager / `StageEffects`, OpenAPI `PATH_PARAM_RE`, and class `response-settler` 2-arg `.then()`).

## Goals / Non-Goals

**Goals:**
1. Extract the unified middleware/stage executor into `@nextrush/types/executor` with zero breaking changes to `@nextrush/core` exports and zero executor bleed into `di-leaf`.
2. Unify standalone `Router.routes()` and lazy `Router.match()` onto `CompiledMatcher` + `@nextrush/types/executor`, eliminating eager `compileExecutor` allocations at `addRoute()` time.
3. Delete all legacy twin code in scope (`L-1`..`L-5` + corrected `L-7`, ~710–735 gross / ~500–580 net LOC) behind a RED->GREEN differential shadow suite and bisect-safe 4-commit stack.
4. Preserve every observable edge/corner case: post-`routes()` mutations, `reset()`, optional `matchRouteId` fallback, `allowedMethods()`, sticky `404` reset, mounted-prefix vs `prefix`-option stripping across all 4 exit paths, `RouteMatch.executor` lazy compatibility, unbaked custom `Routable` fallback, and per-site `toError` contracts.

**Non-Goals (Deferred to Phase 4):**
- Boot mount guards (`createMountGuard`, `_mountGuardMiddlewareS`, `_rootRoutesMiddleware`, `packages/core/src/application-boot.ts:276-380`) and AX live-stack tracing (`packages/core/src/ax/runtime.ts` `930 L`, `packages/core/src/middleware-trace.ts` `301 L`).
- RFC-059 IR Pass Manager (`StageEffects`), OpenAPI `PATH_PARAM_RE`, class `response-settler` 2-arg `.then()`, and non-executor utility sweeps (`serializeCookie`, `escapeHtml`, clock helpers, `describeThrown`, AX deduplication).

## Execution Path Traces

### 1. Standalone `Router.routes()` Request Lifecycle

```text
Incoming (ctx, next?)
  │
  ▼
ensureCompiledCache(state)
  ├─ cache !== undefined && cache.version === state.version  ──► reuse cache (1 integer compare)
  └─ stale or absent ──► buildCompiledRoutes(root, routerMiddleware, registrations)
                          + createCompiledMatcher(state, routes)
                          + compile slots via compileStageExecutor(route.stages, {
                              warnDoubleResponse: false,
                              isBodyless: isBodylessMethod(route.method),
                              mountPrefix: route.mountPrefix,
                            })
                          + populate dense slotsById[route.id] (id >= 2)
                            and overflowByKey (`${method}\0${pattern}`) for id < 2
  │
  ▼
Route Lookup
  ├─ cache.matcher.matchRouteId !== undefined:
  │     id = cache.matcher.matchRouteId(method, originalPath, ctx, false)
  │     ├─ id === -2  ──► rejectDotSegment(ctx, originalPath) -> 400 + DISPATCH_SETTLED_SYNC + RESOLVED_PROMISE
  │     ├─ id >= 2    ──► slot = cache.slotsById[id]
  │     └─ id === -3  ──► slow fallback cache.matcher.match(method, originalPath)
  │                        -> bind ctx.params -> lookup slotsById[id] or overflowByKey
  └─ cache.matcher.matchRouteId === undefined (custom/structural matcher):
        hit = cache.matcher.match(method, originalPath)
        ├─ dot-segment rejected inside canonicalization -> 400
        └─ hit !== null -> bind ctx.params -> lookup slotsById[hit.route.id] or overflowByKey
  │
  ▼
Dispatch or Miss
  ├─ slot !== undefined:
  │     resetRouteMiss404(ctx)                        // resets sticky 404 -> 200 if prior router missed
  │     notifyRouteMatched(ctx, slot.route, method)   // zero-cost peek when no telemetry carrier
  │     return slot.exec(ctx)                         // unified compileStageExecutor (incl. wrapMountedExecutor!)
  └─ slot === undefined:
        return finishRouteMiss(ctx, next)             // marks _routeMiss404 = true, status = 404, forwards next()
```

### 2. `Router.match()` Lazy Executor Path (Zero Registration Allocation)

```text
addRouteImpl(...)
  └─ inserts HandlerEntry WITHOUT compiling executor or directSyncHandler (0 closure allocs)
  └─ increments state.version++

router.match(method, path)
  └─ resolves staticEntry or trie entry
  └─ getOrCompileMatchExecutor(state, entry):
       checks per-state WeakMap<HandlerEntry, { version: number; exec: (ctx) => Promise<void> }>
       ├─ hit && cached.version === state.version -> return cached.exec
       └─ miss -> compile single route's StageIR (routerMiddleware + entry.middleware + entry.handler)
                  via unified compileStageExecutor({ warnDoubleResponse: false, isBodyless, mountPrefix })
                  and cache against state.version
  └─ returns RouteMatch { handler, params, middleware, executor, routeId, routePattern }
```
- **Why this satisfies every invariant simultaneously:**
  - `addRoute()` allocates **zero** executor closures (`registration.ts:328` deleted).
  - Auto-`HEAD` shares the exact `HandlerEntry` object with `GET` (verified `registration.ts`), so `head?.executor === get?.executor` holds identically.
  - Calling `router.use(mw)` or `router.reset()` increments `state.version` (and `reset()` clears the cache), so a subsequent `router.match()` never returns a stale pre-middleware executor.

### 3. Unbaked Custom `Routable` Fallback in `compile-app.ts`

```text
if (matcher === null && app.router !== undefined):
  compileUnbakedFallback(app.middlewareStack, app._rootRoutesMiddleware, isProduction):
    ├─ collect middleware stack (including _rootRoutesMiddleware)
    ├─ partition/skip SKIP_ON_BODYLESS entries cleanly for bodyless methods (GET/HEAD/DELETE/OPTIONS)
    │  or run full stack for body-bearing methods (POST/PUT/PATCH/QUERY) via composePipeline
    └─ wrap with createTelemetryEnvelope (if telemetry active) and runnerManagedErrors / attachError
```

## Key Decisions & Trade-offs

### D1. `@nextrush/types/executor` Subpath & `tsdown` Multi-Entry Chunking (`P3-T1`, `P3-T8`, `P3-T9`)
- **Decision:** Export executor from `"./executor"` (`packages/types/package.json`), NOT root `.`. Before locking Commit 1, run a targeted `tsdown` spike (`packages/types/tsdown.config.ts`) comparing `splitting: true` vs `splitting: false` (currently `splitting: false` for single entry `src/index.ts`) and verify:
  1. `./dist/index.js` + `./dist/index.d.ts` + `./dist/executor.js` + `./dist/executor.d.ts` pass `publint` and `attw`.
  2. Consumers importing both `@nextrush/types` and `@nextrush/types/executor` (`@nextrush/core`, `@nextrush/router`) do NOT pay duplicated shared root helpers in both entry chunks.
  3. `di-leaf` pulls `0 B` of executor code (`pnpm validate:bundle-size`).
  4. `router-leaf` stays within its `49,500 B` min / `17,150 B` gzip budget (if `middleware-fastpaths.ts` `415 L` pushes `router-leaf` close to or over cap, evaluate splitting only the fastpath helpers actually required by `stage-executor.ts` vs general `compose`, or measure exact net delta before any budget update per `AGENTS.md` §6).
- **Trade-off:** Adds one subpath entry to `@nextrush/types` in exchange for strict leaf isolation and zero workspace cycles.

### D2. `RouterState.version` Mutation Funnels & Snapshot Timing (`P3-T4`, `A3`, `A7`)
- **Decision:** Add `version: number` (initialized to `0`) and `compiledRoutesCache` to `RouterState` (`packages/router/src/state.ts`). Increment `state.version++` inside every actual mutation funnel verified in `packages/router/src/`:
  - `addRouteImpl()` in `packages/router/src/registration.ts` (covers `get/post/put/delete/patch/query/head/options/route`, `all`, `redirect`/`registerRedirect`, `group`, and `mountRouter`'s copied routes)
  - `router.use()` in `packages/router/src/router.ts` (when pushing `routerMiddleware`)
  - `router.mount()` / `mountRouter()` in `packages/router/src/router.ts` (covers even an empty child router mount or mount metadata mutation)
  - `router.reset()` in `packages/router/src/router.ts` (increments `state.version++` AND explicitly clears `state.compiledRoutesCache = undefined` and match-executor cache)
- **Snapshot Timing (`A7`):** Build `compiledRoutesCache` lazily on first request through `routes()` (or when `version` changes), AND if `routes()` has already been called and the caller subsequently calls `router.seal()`, optionally allow eager warm-up inside `seal()`? **Locked Choice:** Keep lazy-on-first-request as default (zero wasted compile work if a caller constructs a router and calls `seal()` only for `app.compile()`, which builds its own `CompiledDispatchPlan`!) AND explicitly measure standalone `r.routes()` first-request latency vs legacy in Task 6.2 so any shift from registration-time to first-request is measured, not hidden.

### D3. Guarding Optional `CompiledMatcher.matchRouteId?` & Preserving `allowedMethods()` (`A1`, `P3-T3`)
- **Decision:** Never use `cache.matcher.matchRouteId!` non-null assertion. Check `cache.matcher.matchRouteId !== undefined`; when absent, invoke `cache.matcher.match(method, originalPath)` cleanly. Re-home `rejectDotSegment` and `finishRouteMiss` directly into the unified standalone routes module, and preserve `createAllowedMethodsMiddleware` (`dispatch.ts:173-203`) untouched in public behavior (`405`, `Allow`, `OPTIONS 200`, `Accept-Query`).

### D4. `HandlerEntry` Cleanup & `RouteMatch.executor` Compatibility (`A2`, `P3-T2`)
- **Decision:** Audit every `.executor` and `.directSyncHandler` reference across `packages/router/src/` (`segment-trie.ts`, `registration.ts`, `middleware-adapter.ts`, `match-route.ts`, `dod-table.ts`, `walk-pool.ts`, `compiled-matcher.ts`, `matching.ts`, `state.ts`, `index.ts`). Delete `middleware-adapter.ts` (`sealRouterMiddleware`) and remove `HandlerEntry.executor` and `HandlerEntry.directSyncHandler` completely. Preserve `RouteMatch.executor` (`packages/types/src/router.ts:17`) lazily in `resolveMatch()` (`match-route.ts`) using `compileStageExecutor` cached per `HandlerEntry` + `state.version`.

### D5. Mounted-Prefix vs `prefix`-Option Semantics (`A6`)
- **Decision:** Source verification confirms `route-id.ts:85-124` (`dispatchMatchedRoute`) and `stage-executor.ts:155-195` (`wrapMountedExecutor`) apply identical segment-boundary, case-insensitive prefix stripping and 4-path restoration (`sync return`, `async resolve`, `sync throw`, `async reject`) ONLY when `entry.mountPrefix` is set (`parent.mount('/api', child)` -> `registration.ts:351` -> `CompiledRouteIR.mountPrefix`). Routers created with `createRouter({ prefix: '/prefixed' })` bake `/prefixed` into the pattern with `mountPrefix === undefined` and MUST NOT strip `ctx.path`. Verify all three forms (`parent.mount('/api', child)` incl. nested mounts, `createRouter({ prefix })`, and `app.use(sub.routes())`) in the differential shadow suite BEFORE deleting legacy dispatch.

### D6. Corrected L-7 Primitive & Symbol Deduplication (`A5`, `P3-T5`)
- **Centralize in `@nextrush/types` root (`.`):**
  - `isThenable` (replacing 8 identical copies: `stage-executor.ts`, `segment-trie.ts`, `validation/run-schema.ts`, `validation/validate.ts`, `di/lifecycle.ts`, `class/response-settler.ts`, `telemetry/core/observe.ts`, `telemetry/core/span-record.ts`).
  - Shared `Symbol.for(...)` keys: `TIMED_OUT_KEY` (`x2`), `CAUGHT_ERROR_KEY` (`x3`), `TRY_SKIP_UNCOMPRESSED` (`x3`), `ROUTER_DIRECT_DISPATCH` (`x3`), plus switching the remaining local `TELEMETRY_CARRIER_KEY` definitions to import from `@nextrush/types`.
- **Per-Site `toError` Boundary Policy (Strict No-Drift):**
  - Write per-site semantics tests FIRST for all 5 `toError` implementations.
  - Canonical `toError` (hostile-getter-safe, preserves `message`, `status`, `code`, `{ cause: value }`) lives in `@nextrush/types` root and is shared by `@nextrush/errors` (`coerce.ts`, re-exported) and `@nextrush/core` / `@nextrush/types/executor`.
  - **Explicitly preserve local domain semantics (do NOT silently flatten):**
    - `packages/telemetry/src/core/span-record.ts:82`: preserves `wrapped.name = described.name`, `statusCode` fallback, and nested `(err as { cause?: unknown }).cause`.
    - `packages/adapters/node/src/context.ts:182`: preserves sanitized `'Request body read failed'` fallback.
    - `packages/stream/src/stream-controller.ts:8`: preserves sanitized `'Stream write failed'` fallback.
    - `packages/di/src/lifecycle.ts:15`: **excluded** from importing the full `coerce` helper chain so `di-leaf` incurs zero bundle growth; keeps its minimal 5-line `NATIVE_IS_ERROR` / `describeThrown` wrapper (switches only `isPromiseLike` -> `isThenable`).

### D7. Complete Legacy Deletion Ledger & Phase 4 Continuity (`A8`)

| Target | Exact Files / Symbols Deleted | Replacement |
| --- | --- | --- |
| **L-1 (~275 L)** | `packages/router/src/segment-trie.ts:76-315` (`compileExecutor`, unrolled twins, `sealNextAfter`, `invokeRouteEntry`, `invokeRouteHandler`, `rejectMultipleNext`, `rejectSyncError`, `isThenable`, `HandlerEntry.executor`, `HandlerEntry.directSyncHandler`); `packages/router/src/registration.ts:328`; `packages/router/src/middleware-adapter.ts` (entire file) | `@nextrush/types/executor` (`compileStageExecutor`, `rejectMultipleNext`, `rejectSyncError`) + lazy `RouteMatch.executor` in `match-route.ts` |
| **L-2 (~150 L)** | `packages/router/src/dispatch.ts:21-171` (`createRoutesMiddleware`, `dispatchNonStatic`, `dispatchSlowCanonical`, `ROUTER_DIRECT_DISPATCH`) — **KEEP** `createAllowedMethodsMiddleware` | Lean `createCompiledRoutesMiddleware` + re-homed `rejectDotSegment` / `finishRouteMiss` |
| **L-3 (~85 L)** | `packages/router/src/route-id.ts:37-125` (`dispatchMatchedRoute`, duplicate `TELEMETRY_CARRIER_KEY`) | `resetRouteMiss404` + `wrapMountedExecutor` from `@nextrush/types/executor`; keep thin `notifyRouteMatched` importing `TELEMETRY_CARRIER_KEY` from `@nextrush/types` |
| **L-4 (~15 L)** | `packages/router/src/match-route.ts:259-270` (`dispatchParamRoute`) | `CompiledMatcher.matchRouteId` (+ `match()` fallback) |
| **L-5 (~90 L)** | `packages/core/src/application-pipeline.ts:84-172` (`attachErrorHandler`, `isDirectRouterMiddleware`, `compileSingleStack`, `compileApplicationCallback`) | Minimal ~25 L `compileUnbakedFallback()` inside `compile-app.ts` |
| **L-7 (~95–120 L)** | 8 duplicate `isThenable`/`isPromiseLike`, duplicate `TIMED_OUT_KEY`/`CAUGHT_ERROR_KEY`/`TRY_SKIP_UNCOMPRESSED`/`TELEMETRY_CARRIER_KEY`/`ROUTER_DIRECT_DISPATCH`, compatible `toError` copies | `@nextrush/types` root (`.`) |
| **Phase 4 (Deferred)** | Boot mount guards (`application-boot.ts:276-380`), `ax/runtime.ts` (`930 L`), `middleware-trace.ts` (`301 L`), RFC-059 IR pass manager / `StageEffects`, OpenAPI `PATH_PARAM_RE`, class `response-settler` 2-arg `.then()` | Dedicated Phase 4 spike & OpenSpec change |

## Risk-Ranked Failure Analysis

| Rank | ID | Failure Mode | Preconditions & Interacting State | Propagation / Blast Radius | Severity / Likelihood | Detection, Containment & Recovery | Guarding Requirement & Test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **1** | **FM-1** | Stale standalone `Router.routes()` or `Router.match()` after post-capture mutation | Caller captures `const mw = r.routes()` or `r.match()`, then mutates via `addRoute`/`all`/`redirect`/`group`/`use`/`mount`/`reset` | Silent `404`s, bypassed auth `router.use()` middleware, or stale routes surviving `reset()` | High / High | `state.version++` in every mutation funnel; `reset()` drops caches; recovery: rollback Commit 2 | Router Req 1 & 3 — mutation-after-`routes()` & post-`match()` invalidation tests |
| **2** | **FM-2** | `router-leaf` (`49.5 kB`) or `di-leaf` (`42 kB`) bundle cap breach or duplicate `tsdown` chunks | Multi-entry `@nextrush/types` with `splitting: false` or `@nextrush/router` pulling full `middleware-fastpaths.ts` | CI `validate:bundle-size` failure or bloated downstream edge/serverless bundles | High / Medium | Commit 1 `tsdown` chunking spike + mandatory Commit 1 & Commit 2 `pnpm validate:bundle-size` gates; exclude `@nextrush/di` from heavy coerce chain | Public Surface Lock Req 1 — bundle-size gate & chunk-dedup verification |
| **3** | **FM-3** | Mounted-prefix vs `prefix`-option `ctx.path` stripping or restoration divergence | `parent.mount('/api', child)` (nested) vs `createRouter({ prefix })` vs `app.use(sub.routes())` combined with sync/async throw | Downstream middleware/loggers/error handlers see corrupted stripped `ctx.path`, or handlers see unstripped path | High / Medium | Unified `wrapMountedExecutor` verified by differential shadow suite across all 4 exit paths | Router Req 2 — mounted-prefix 4-exit differential & adversarial tests |
| **4** | **FM-4** | Crash on custom `CompiledMatcher` omitting `matchRouteId` or missing `RouteMatch.executor` | Structural/custom matcher without `matchRouteId`; external consumer or test calling `router.match(...).executor(ctx)` | Uncaught `TypeError` at request time or breaking regression on `RouteMatch` | High / Medium | Explicit `matchRouteId !== undefined` branch + lazy `RouteMatch.executor` compilation | Router Req 1 & 3 — optional-`matchRouteId` fallback + `RouteMatch.executor` parity suite |
| **5** | **FM-5** | Silent semantic drift in `toError` across telemetry, Node body, stream, or DI | Non-Error throws with custom `name`, `statusCode`, hostile getters, or raw payloads hitting boundary error wrappers | Corrupted OTel span error names/statuses or leaked raw non-Error messages | Medium / Medium | Per-site `toError` contract tests run RED/GREEN first; domain boundaries kept intact | Core Middleware Req 3 — per-site `toError` & hostile-getter contract suite |
| **6** | **FM-6** | Broken `allowedMethods()` or multi-router fallback sticky-`404` chain | `app.use(r1.routes()).use(r2.routes()).use(r1.allowedMethods())` where `r1` misses and `r2` matches, or `405`/`OPTIONS`/`Accept-Query` triggers | Downstream `200` routes reply `404`, or `405`/`Allow`/`Accept-Query` disappears | High / Low | Keep `createAllowedMethodsMiddleware`; re-home `finishRouteMiss` + `resetRouteMiss404` | Router Req 2 — multi-router chaining & `allowedMethods()` end-to-end suite |
| **7** | **FM-7** | Unbaked custom `Routable` regression or standalone first-request latency spike | App using custom `Routable` with `SKIP_ON_BODYLESS` + error handler + telemetry; standalone router with large route table on cold first hit | Broken custom-router error/bodyless handling or unmeasured standalone cold-hit spike | Medium / Low | Minimal `compileUnbakedFallback()` + standalone first-hit latency benchmark | Core Middleware Req 2 + Task 6.2 standalone first-hit timing |

## Risk-Based Scenario Matrix

| Dimension | Covered Scenarios | Applicability |
| --- | --- | --- |
| **Normal** | Standalone `Router.routes()` static/param/wildcard/autoHead/QUERY routes; `@nextrush/core` compiled routes; `Router.match()` lazy executor; unbaked custom `Routable` | Applicable |
| **Boundary** | Empty router (0 routes); mount root (`/` -> stripped `'/'`); trailing slash (`strict: true/false`); `caseSensitive: true/false`; `decode: true/false`; dense route-ID ceiling (`> 65,533` routes -> overflow sentinel `1` / `-3`); single-handler vs multi-middleware onion/before/after stages | Applicable |
| **Invalid / Untrusted Input** | Dot-segment traversal (`/files/../admin/secret`, `/files/%2e%2e/admin/secret`, encoded variants -> `400`); `%2F` inside params (no re-segmentation); constrained param mismatches (`:id<int>`, `<uuid>`); hostile objects with throwing `message`/`status`/`code`/`then` getters in `toError`/`isThenable` | Applicable |
| **Ordering / State Interaction** | Post-`routes()` mutations (`addRoute`, `all`, `redirect`, `group`, `use`, `mount`, `reset`) before `seal()`; post-`match()` `use()`/`reset()`; multi-router fallback (`r1` misses -> sticky `404` -> `r2` matches -> `200`); `r1.allowedMethods()` after chained misses; interleaved global auth guard before/after mounted router; `SKIP_ON_BODYLESS` on `GET` vs `POST` | Applicable |
| **Concurrency** | Concurrent standalone & core requests where one invokes `next()` twice, one throws synchronously, and a sibling succeeds cleanly; concurrent requests through mounted sub-routers verifying per-request `ctx.path` strip/restore isolation; concurrent `Router.match()` calls lazily populating cache | Applicable |
| **Retries / Duplicates** | Repeated `routes()` calls on same router; duplicate route registration conflict (`NR_RTR_ROUTE_CONFLICT`); repeated `next()` call rejection (`MULTIPLE_NEXT_MESSAGE`); double-response warning parity | Applicable |
| **Timeout / Cancellation** | Request deadline timeout symbol (`TIMED_OUT_KEY`) centralized across `telemetry-envelope.ts` and `web-context-base.ts`; existing timeout/abort behavior preserved across all 4 runtimes | Applicable (invariant preservation; no new timeout state machine added) |
| **Partial Failure** | Sync throw and async rejection inside mounted sub-router middleware/handler restoring outer `ctx.path`; sync throw in runner-managed unbaked custom `Routable` delegating to `setErrorHandler` (`418`) and settling telemetry with exact `418` status | Applicable |
| **Resource Exhaustion** | Zero eager executor closure allocation on `addRoute()` (registration memory/time for `n=1000` routes); `reset()` releasing `compiledRoutesCache` and match-executor cache; bundle-size caps (`di-leaf`, `router-leaf`, `edge-core-router`, `node-root`) | Applicable |
| **Startup / Shutdown** | Cold startup & `registration-cost.js` before/after; standalone first-request compile latency; DI teardown error preservation on shutdown hooks | Applicable |
| **Cleanup** | `Router.reset()` dropping compiled cache, static maps, route IDs, and match executors; `ctx.path` restoration on every exit path; zero leftover legacy files (`middleware-adapter.ts`) or dead references | Applicable |
| **Runtime Differences** | Node, Bun, Deno, and Cloudflare `workerd` conformance parity; Web-only imports in `@nextrush/types`, `@nextrush/router`, `@nextrush/core`; Node-specific `'Request body read failed'` error contract preserved | Applicable |

## Behavior-First Test-Layer Mapping

> **Mandatory Naming Rule:** Every new or reconciled test file, `describe(...)`, and `it(...)` block MUST name the durable domain behavior, invariant, contract, or defect — NEVER transient workflow markers (`Phase`, `Commit`, `Wave`, `Step`) or opaque ticket/trap IDs (`P3-T1`, `FM-1`, `L-1`, `A1`).

| Requirement / Failure Mode | Test Layer | Real Boundary | Fixture & Independent Oracle | Observable Assertions | Expected Failure Signal (RED / ATTACK) | Target Test File (Existing or Planned) |
| --- | --- | --- | --- | --- | --- | --- |
| Per-site `toError` & `isThenable` semantics (`FM-5`) | Unit / Contract | Real exported/module boundaries across `@nextrush/types`, `@nextrush/errors`, `@nextrush/telemetry`, `@nextrush/adapters-node`, `@nextrush/stream`, `@nextrush/di` | Primitives, structured objects, hostile throwing getters, `{ name, statusCode, cause }` | Exact `Error` instance, `.name`, `.message`, `.status`, `.code`, `.cause`, zero throw during inspection | Replacing telemetry/node/stream `toError` with generic coercion fails exact `.name`/message/`cause` assertions | Planned: `packages/types/src/__tests__/error-coercion-and-thenable.test.ts` + existing `packages/errors`, `packages/telemetry`, `packages/adapters/node`, `packages/stream`, `packages/di` tests |
| `@nextrush/types/executor` surface & bundle isolation (`FM-2`) | Contract / Build Gate | Built ESM + `.d.ts` + `validate:package-exports` + `validate:bundle-size` | Locked runtime `Object.keys()` + compile-time type tuples + esbuild bundle graph | Exact exports on `.` and `./executor`; `@nextrush/core` exports unchanged; `di-leaf` `0 B` executor bleed; `router-leaf` <= budget; no duplicate root chunk | Missing export, broken `.d.ts`, `di-leaf` executor import, or chunk duplication fails gate | Existing: `packages/types/src/__tests__/public-surface.test.ts`, `packages/core/src/__tests__/public-surface.test.ts`, `scripts/validate-bundle-size.ts` |
| Standalone `Router.routes()` legacy-vs-unified parity (`FM-1`, `FM-3`, `FM-4`, `FM-6`) | Differential Property (`fast-check`) + Integration | Real `Router.routes()`, `Router.allowedMethods()`, `createApp().use(r.routes()).fetch()` | Seeded `fast-check` route/request/option generator comparing pre-deletion legacy behavior (independent oracle) vs unified compiled dispatch | Identical status (`200`/`301`/`400`/`404`/`405`), headers (`Allow`, `Accept-Query`), body, `ctx.params`, `ctx.path` before/during/after, `DISPATCH_SETTLED_SYNC`, `RESOLVED_PROMISE` identity, `onRouteMatched` calls | Any mismatch in dot-segments, `%2F`, constraints, overflow, `autoHead`, sticky-`404`, mount-prefix restore, or double-`next()` fails with shrinking counterexample | Planned: `packages/router/src/__tests__/standalone-routes-unified-parity.test.ts` |
| Post-`routes()` & post-`match()` mutation invalidation + optional `matchRouteId` (`FM-1`, `FM-4`) | Integration / State Machine | Real `createRouter()` calling `routes()` / `match()` before `addRoute`/`all`/`redirect`/`group`/`use`/`mount`/`reset` | Live router mutated across every funnel + custom matcher omitting `matchRouteId` | Newly added routes/middleware execute; `reset()` returns `404`/`null`; custom matcher without `matchRouteId` returns `200` with bound params | Removing `state.version++` from any funnel or restoring `matchRouteId!` fails immediately | Planned: `packages/router/src/__tests__/standalone-routes-mutation-and-fallback.test.ts` |
| Reconciled router & V8 bytecode guardrails (`P3-T7`) | Unit / Integration / V8 Bytecode | Real `Router.routes()`, `Router.match()`, and `compileStageExecutor` hot paths | Existing router behavioral suites + V8 bytecode size gate | Exact allocation, sync-settlement, unrolled/unified executor parity, and V8 bytecode budget on unified hot-path functions | Reintroducing async frames, extra allocations, or deopt patterns fails guardrails | Reconcile existing: `packages/router/src/__tests__/{match-single-alloc,dispatch-deasync,executor-unrolled,executor-settled-sync,routes-settled-sync,mount-multi-prefix,head-auto-registration}.test.ts` & `packages/nextrush/src/__tests__/v8-bytecode-gate.test.ts` |
| Unbaked custom `Routable` fallback & RB-03 mount isolation (`FM-7`) | End-to-End (`app.fetch` + `app.callback`) | Real `createApp({ router: customRoutable })` with `SKIP_ON_BODYLESS`, `setErrorHandler`, telemetry observer | Minimal `Routable` implementing only `routes()` + interleaved mounted app | `GET` skips bodyless middleware; `POST` runs it; errors hit `418`; telemetry records exact status; interleaved auth guard blocks unauthenticated mounted access | Deleting `compileUnbakedFallback` or breaking `SKIP_ON_BODYLESS` / guard order fails E2E assertions | Planned/Reconcile: `packages/core/src/__tests__/unbaked-custom-router-fallback.test.ts` + `packages/core/src/__tests__/skip-on-bodyless-split.test.ts` |
| 4-Runtime Portability | Conformance | Real Node, Bun, Deno, Cloudflare `workerd` HTTP servers | Full `@nextrush/adapter-conformance` suite | 100% conformance pass on all 4 runtimes | Any runtime-specific leak or semantic drift fails conformance | Existing: `packages/adapters/conformance` (`node`, `bun-runner`, `deno-runner`, `workerd-runner`) |

## Performance, Registration-Cost & Bundle Measurement Plan

- **Baseline Commit:** `origin/main` `50febc06` (recorded with exact Node/Bun versions, CPU, OS, warm-up, and sample counts during apply).
- **Parity First:** Run `node apps/benchmark/scripts/validate-parity.js` before any timing run.
- **Registration & Cold-Start Verification (testing `registration.ts:328` dead-executor removal hypothesis):**
  - Run `node apps/benchmark/scripts/registration-cost.js` and `node apps/benchmark/scripts/startup-hyperfine.mjs` before vs after Phase 3.
  - Measure standalone `Router.routes()` cold first-request latency (with a 100-route and 1000-route table) before vs after to quantify the registration-time -> first-request shift (`A7`).
- **Throughput Verification (Honest Local Tiering):**
  - Run `pnpm bench:dev:node && pnpm bench:dev:bun`.
  - Run bounded local `xray.mjs` (`--rt <node|bun> --server <relpath> --passes 1,2 --warmup 5s --duration 10s --diag-duration 6s --json`, checking `< 70%` client CPU saturation and `0` errors — labeled `SMOKE_ONLY`).
  - Escalate any regressed cell to `perf-loop.mjs init/evaluate --entry serve-nextrush --pairs 5` or `30s` `VERDICT_ELIGIBLE`.
  - Deno and Cloudflare `workerd` throughput remain explicitly labeled `UNMEASURED` (conformance verified, throughput not measured locally).
- **Bundle Size Gate (`P3-T8`):**
  - Run `pnpm validate:bundle-size` after Commit 1, Commit 2, Commit 3, and Commit 4.
  - Record exact measured minified & gzipped bytes for `di-leaf`, `router-leaf`, `edge-core-router`, and `node-root` vs baseline. Tighten caps in Commit 4 ONLY from measured post-Phase-3 output.
