# Design: Unified Core Telemetry Envelope, Pre-Compilation Telemetry IR Pass & Legacy Telemetry Compiler Deletion (`ir-single-engine-phase2-telemetry`)

> **Self-Contained Multi-Agent Context:**
> - **Repository Constitution:** [AGENTS.md](../../../AGENTS.md)
> - **Proposal:** [proposal.md](./proposal.md)
> - **Governing RFC:** [058-unified-dispatch-compiled-route-tables.md](../../../docs/RFC/framework-composition/058-unified-dispatch-compiled-route-tables.md)
> - **Master Plans (fully absorbed below):** `phase2_telemetry_plan.md` (v3), `ir_single_engine_plan.md` (Plan 1 v5), `future_ir_platform_plan.md` (Plan 2 v2).
> - **Base:** `origin/main` `f066f4b3`. Preserve local unstaged [openspec/config.yaml](../../config.yaml) untouched.

---

## Context

See [proposal.md](./proposal.md) for motivation. On `f066f4b3`, non-telemetry dispatch runs on `CompiledDispatchPlan`, while telemetry-observed applications still bypass it through `Application._compileCallback()` (`application.ts:562-564`) -> `compileApplicationCallback()` -> `compileInstrumentedApplicationCallback()` (`packages/telemetry/src/core/ir-pass.ts:593`). Phase 2 unifies telemetry onto ONE core-owned request envelope and a true pre-compilation options-closed IR pass, deleting the legacy telemetry compiler (~386 named / ~460 gross lines in `ir-pass.ts` + ~35L in `core`; ~240–280 net lines removed) while fixing live trace-correlation, Next.js dev-probe, and sentinel-exemplar defects.

### Package Ownership & Inward Dependency Direction (Zero New Cycles)

```text
@nextrush/types  (leaf: TELEMETRY_CARRIER_KEY, RAW_ABORTED_KEY, RAW_SIGNAL_KEY,
                  RAW_CLOSE_TARGET_KEY, INGRESS_TIME_KEY, methodToId(),
                  GlobalStackStages, TelemetryEnvelopeHooks, TelemetryCarrier,
                  additive TelemetryIRPassResult — 0 B di-leaf growth)
   ^            ^               ^                ^               ^
   |            |               |                |               |
@nextrush/router  @nextrush/runtime   @nextrush/errors   @nextrush/logger   @nextrush/telemetry
(re-export        (BootableApp &      (readActiveTraceId  (readTraceCorrelation (options-closed
 methodToId;       WebRunnerApp        reads CARRIER_KEY   reads CARRIER_KEY     applyTelemetryIRPass;
 drop dead         structural          skipping 000...)    skipping 000...)      delete legacy compiler;
 UNSAMPLE_MAP)     finalizeTelemetry;                                            skip sentinel exemplar)
                   universal-runner
                   INGRESS_TIME_KEY)
   ^                   ^
   |                   |
@nextrush/core    @nextrush/adapter-node & @nextrush/adapter-nextjs
(telemetry-envelope.ts;  (Node finalizeTelemetry on timeout/error/throw;
 2-phase compileApp();    Next.js read-only matcher dev 404 probe)
 delete _telemetryCompiler;
 fix inspectCompiledIR())
```

- **Zero dependency inversions:** `@nextrush/runtime` NEVER imports `@nextrush/core` (`BootableApp` and `WebRunnerApp` remain purely structural). `@nextrush/core` NEVER imports `@nextrush/router` or `@nextrush/telemetry` (`methodToId` and `GlobalStackStages` live in `@nextrush/types`).

---

## Architecture & Execution Path Traces

### 1. Shared Leaf Contracts in `@nextrush/types`

1. **Centralized Symbols (`packages/types/src/telemetry.ts`):**
   - `TELEMETRY_CARRIER_KEY = Symbol.for('nr.telemetryCarrier')` (replaces 7 copy-pasted definitions across `ir-pass.ts`, `telemetry.ts`, `span-record.ts`, `route-id.ts`, `telemetry-stages.ts`, `web-context-base.ts`, `node/context.ts`).
   - `RAW_ABORTED_KEY = Symbol.for('nr.rawAborted')`, `RAW_SIGNAL_KEY = Symbol.for('nr.rawSignal')`, `RAW_CLOSE_TARGET_KEY = Symbol.for('nr.rawCloseTarget')`, `INGRESS_TIME_KEY = Symbol.for('nr.ingressMs')`.
   - `UNTRACEABLE_TRACE_ID = '00000000000000000000000000000000'` (or explicit sentinel guard in `@nextrush/errors`, `@nextrush/logger`, and `@nextrush/telemetry`).
2. **Canonical `methodToId(method: string): number` (`packages/types/src/http.ts`):**
   - Pure switch (`GET->0, POST->1, PUT->2, DELETE->3, PATCH->4, HEAD->5, OPTIONS->6, CONNECT->7, TRACE->8, QUERY->9, default->-1`), re-exported by `@nextrush/router` for backwards compatibility.
3. **Canonical `TelemetryCarrier` (`packages/types/src/telemetry.ts`):**
   ```ts
   export interface TelemetryCarrier {
     readonly observer: TelemetryObserver;
     readonly token: unknown;
     readonly startMs: number;
     owned: boolean;
     finalized: boolean;
     claimOwnership(): void;
     finalize(aborted: boolean, error?: unknown, statusOverride?: number): void;
   }
   ```
   - **Consumers verified:** `span-record.ts:281`, `class/telemetry-stages.ts:68`, `stream/stream-controller.ts:109`, `router/route-id.ts:64`, `errors/trace-context.ts`, `logger/index.ts`.
   - **`dispatchRoute` disposition:** Removed from `TelemetryCarrier`. `Application` routes use compile-time IR stage wrapping; standalone `Router.routes()` never ran `compileInstrumentedApplicationCallback` (`telemetry.ts:1169` middleware mode never populated `dispatchRoute`). `packages/router/src/route-id.ts` keeps `notifyRouteMatched` reading `TELEMETRY_CARRIER_KEY ?? TELEMETRY_CONTEXT_KEY` (dropping dead `UNSAMPLE_CARRIER_MAP`) until Phase 3 deletes legacy router dispatch.
4. **Additive IR Pass Contracts (`packages/types/src/app-ir.ts`):**
   ```ts
   export interface GlobalStackStages {
     readonly guardPreStages: readonly (readonly StageIR[])[];
     readonly rootPreStages: readonly StageIR[];
     readonly postStages: readonly StageIR[];
     readonly fallbackStages: readonly StageIR[];
   }

   export interface TelemetryEnvelopeHooks {
     readonly runInContext?: (token: unknown, run: () => unknown) => unknown;
     readonly isSampled?: (token: unknown) => boolean;
   }

   export interface TelemetryIRPassResult {
     readonly ir: CompiledAppIR;
     readonly routeCount: number;
     readonly tracedRouteCount: number;
     readonly stackStages?: GlobalStackStages;
     readonly envelopeHooks?: TelemetryEnvelopeHooks;
   }
   ```

---

### 2. True 2-Phase `compileApp()` Split & Exact `onRouteMatched` Preamble Placement

```text
PHASE A — Pre-Pass Model (NO executors, NO matcher, NO global HAS_TELEMETRY pre-stamp):
  1. rawRoutes = app.router?.compileRoutes?.() ?? []
     - toStageIR() resolves MIDDLEWARE_NAME_KEY -> stage.name
     - handler StageIR resolves metadata.trace custom string label -> stage.name
  2. rawStackModel = buildGlobalStackModel(app.middlewareStack, ...)
  3. Build prePassRoutes (merge routePreStages; DO NOT OR RouteCaps.HAS_TELEMETRY globally!)
  4. rawIr = { routes: prePassRoutes, fallbackStages: rawStackModel.fallbackStages, hasTelemetry, ... }

PHASE B — Pre-Compilation Options-Closed Telemetry IR Pass (only when app._telemetryObserver !== undefined):
  5. createTelemetry() binds an OPTIONS-CLOSED pass closure onto observer[TELEMETRY_IR_PASS_KEY]
     capturing { childStageSpansMode, serverTiming, observer, runInContext, isSampled }:
       a. Sets RouteCaps.HAS_TELEMETRY on traced routes; clears it on metadata.trace === false (INV-06).
       b. Strictly-scoped tel.middleware() elision:
            Elide ONLY when (envelope-managed && mw[TELEMETRY_OBSERVER_KEY] === observer
                             && global stack && !serverTiming).
            Preserves 2nd telemetry instances, router-level use(), standalone middleware, and Server-Timing!
       c. Per-StageIR-occurrence wrapping (NOT Map<Middleware, Middleware>!):
            - Wrap each StageIR in stackStages (guardPreStages, rootPreStages, postStages, fallbackStages)
              returning fresh { ...stage, fn: wrappedMw } per occurrence.
            - Skipped entirely when childStageSpansMode === 'none' OR observer lacks onStageStart/onStageEnd.
            - Wrap route-local base.stages per occurrence ONLY when (route.caps & RouteCaps.HAS_TELEMETRY) !== 0:
                * Non-handler stages -> middleware stage wrapper preserving RESOLVED_PROMISE sentinel.
                * StageKind.HANDLER  -> handler-specific wrapper preserving handler return value AND
                  RESOLVED_PROMISE sentinel, SKIPPED at compile time when fn[CLASS_OBSERVED_KEY] === true!
       d. Returns additive { ir, routeCount, tracedRouteCount, stackStages, envelopeHooks }.

PHASE C — Full Post-Pass Materialization:
  6. Recompute modelHash from post-pass ir.routes (two apps differing only in trace:false now differ!).
  7. Recompute executionTier from post-pass caps/stages.
     KEEP directHandlerOnly app-global !hasTelemetry guard verbatim (prevents Bun native bypass on trace:false).
  8. Compile baseSlotExec, fullSlotExec, overflowExecutors, fallbackExec, matcher from post-pass IR:
       - EXACT onRouteMatched PREAMBLE PLACEMENT (post-guard / pre-handler):
         When observer?.onRouteMatched !== undefined, wrap baseSlotExec ONLY:
           baseWithRouteMatch = (ctx) => {
             const carrier = ctx[TELEMETRY_CARRIER_KEY];
             if (carrier !== undefined) {
               observer.onRouteMatched(carrier.token, route.id, route.pattern, methodToId(ctx.method));
             }
             return baseSlotExec(ctx);
           };
           fullSlotExec = compileSlotWithPrefix(activePreStages, baseWithRouteMatch, warnDoubleResponse);
         * Fires post-guard / pre-handler (never before auth guards, never during speculative guard matching).
         * Decoupled from RouteCaps.HAS_TELEMETRY so trace:false routes STILL record Tier-1 metrics!
         * Uses runtime methodToId(ctx.method) (exact parity on autoHead & ALL routes!).
  9. Build CompiledDispatchPlan from post-pass routeBuildEntries + post-pass stackModel.
 10. Wrap dispatchPlan.dispatchRaw, dispatchPlan.dispatchTracked, AND unbaked custom-router legacyRaw
     (compile-app.ts:301-315) with ONE core-owned createTelemetryEnvelope().
 11. Expose CompiledApp.finalizeTelemetry & Application.finalizeTelemetry (delegating to active carrier).
     (executeRoute / executeFallback execute post-pass route/fallback slots directly without outer envelope.)
```

---

### 3. Single Core-Owned Telemetry Envelope & Carrier State Machine (`packages/core/src/compiler/telemetry-envelope.ts`)

```text
                       +-------------------------------------------+
                       |  ENTER ENVELOPE                           |
                       |  - Guard bare observer: if missing        |
                       |    onRequestStart or onRequestEnd ->      |
                       |    return innerDispatch directly          |
                       |  - token = observer.onRequestStart(...)   |
                       |  - sampled = hooks.isSampled?.(token)     |
                       |      ?? token?.traceCtx?.sampled ?? true  |
                       |  - carrier = acquireCarrier(...)          |
                       |  - ctx[TELEMETRY_CARRIER_KEY] = carrier   |
                       |  - ctx[STREAM_OBSERVER_KEY]   = carrier   |
                       +---------------------+---------------------+
                                             |
                      (sampled && runInContext ? runInContext(token, run) : run)
                                             |
              +------------------------------+------------------------------+
              |                              |                              |
              v                              v                              v
      SYNC COMPLETE                  ASYNC RESOLVE/REJECT           ASYNC EXTERNAL EVENT
  (res === RESOLVED_PROMISE)      (Promise settles)              (onAbort 499 / Runner 504)
              |                              |                              |
              v                              v                              v
  if (!carrier.owned):          If !runnerManagedErrors:         carrier.finalize(aborted, err, status)
    carrier.finalize(             attachError ran inside inner     1. if (finalized) { lateErr? -> return }
      syncAborted, err)           -> carrier.finalize(false)       2. finalized = true; detachDisconnect()
  finally:                                                         3. clear ctx[CARRIER_KEY] & [STREAM_KEY]
    if (!owned) pool(carrier)   If runnerManagedErrors:            4. try { observer.onRequestEnd(...) }
                                  - resolve -> if (!owned)            finally { /* DO NOT POOL HERE! */ }
                                      carrier.finalize(false)         (Handler/stream may still hold ref!)
                                  - reject  ->
                                      * if runner-owned: rethrow
                                        (runner calls app.finalizeTelemetry(ctx, res.status, err))
                                      * else (direct call): carrier.finalize(false, err) + rethrow
                                finally (ONLY when handler/stream promise completes):
                                  if (!carrier.owned && !carrier.abortedInFlight) pool(carrier)
```

**Critical Guarantees:**
- **Zero cross-request pool aliasing:** A carrier finalized externally via `onAbort` (`499`) or runner `onDeadline` (`504`) is **immediately detached from `ctx`**, marked `finalized = true`, and **NEVER pushed back into `BRIDGE_POOL` while the handler or stream is still alive**.
- **Observer-throw & sync-hook contracts:** Hooks are strictly synchronous/`void`-typed (`packages/types/src/telemetry.ts:37-62`); `try/finally` guarantees carrier detach and disconnect-listener cleanup while preserving observer throw propagation.
- **Unsampled `499` policy:** Disconnect listeners (`RAW_CLOSE_TARGET_KEY` -> `RAW_SIGNAL_KEY` -> `ctx.signal`, plus `RAW_ABORTED_KEY` peek) attach **ONLY when `sampled === true`**; unsampled traffic (99% prod) attaches zero listeners while gaining pooled carrier (`-1` WeakMap + `-1` object alloc per unsampled request, to be measured) and `STREAM_OBSERVER_KEY` ownership.
- **Unified structural runner API:** `BootableApp` and `WebRunnerApp` add optional `finalizeTelemetry?(ctx, statusCode, error?)` captured after `boot.ensure()` alongside `syncDispatchSafe`. Web runners pass exact `Response.status` (`504` on timeout, `418` on `options.onError`, formatted `404`/`422`, fallback `500`, sync throws); Node passes exact `504` / `ctx.status || 200` / `500` (and load-shedding `503` cleanly no-ops because `ctx[TELEMETRY_CARRIER_KEY]` is `undefined`).

---

## Goals / Non-Goals

**Goals:**
1. Move 100% of telemetry-observed applications (full `@nextrush/telemetry`, bare custom `TelemetryObserver`, observer swaps, and unbaked custom routers) onto ONE core-owned Telemetry Envelope + pre-compilation options-closed IR pass on `CompiledDispatchPlan`.
2. Delete the legacy telemetry compiler (~386 named / ~460 gross lines in `ir-pass.ts` + ~35L in `core`; ~240–280 net lines removed) and `UNSAMPLE_CARRIER_MAP`.
3. Close all 17 verified Phase 2 traps (`P2-T1`..`P2-T17`) plus carry-overs `CO-1`..`CO-8` (`nr.telemetryContext` live correlation, Next.js read-only dev probe, sentinel exemplar guard, `inspectCompiledIR` `trace: false`, `.changeset/per-package-lint.md`).
4. Enforce **behavior-first test naming** (zero `Phase`, `Commit`, `Wave`, or ticket/trap IDs in test names) and complex adversarial / race / property / mutation tests.

**Non-Goals:**
- Wiring telemetry into Bun native route lowering (`buildBunNativeRoutes` continues falling through to `createWebRunner` -> `CompiledDispatchPlan` when `compiled.hasTelemetry === true`).
- Re-enabling `directHandlerOnly` lean slots on unsampled telemetry routes (tracked as a post-Phase-2 optimization).
- Deleting standalone `Router.routes()` legacy execution (`~745L`, Phase 3) or implementing Plan 2 (`RFC-059..061`).
- Tail-sampling stage span buffering (explicitly rejected on allocation grounds; tail-promoted requests intentionally omit child stage spans).

---

## Decisions & Alternatives Considered

| Decision | Chosen Design | Alternatives Considered | Rationale & Trade-off |
| --- | --- | --- | --- |
| **D1. Single vs Dual Envelope** | ONE core-owned `telemetry-envelope.ts`; `@nextrush/telemetry` provides only pure IR pass + hooks | Core 35L fallback + telemetry 170L envelope | Eliminates mirrored implementations; bare custom observers and full telemetry share one hardened state machine. |
| **D2. Runner Finalization Plumbing** | Structural optional `finalizeTelemetry?` on `BootableApp`/`WebRunnerApp`; carrier `finalized` bit | (a) Importing `Application` in `@nextrush/runtime`; (b) Gating on monotonic `ctx._telActive` | (a) Inverts package dependency graph. (b) `_telActive` is monotonic (never cleared), causing double-finalization on pooled carriers. |
| **D3. Stage Wrapping Strategy** | Per-`StageIR`-occurrence fresh `{ ...stage, fn }` + handler-specific wrapper | `Map<Middleware, Middleware>` fn-keyed dedup | Preserves per-position `name`/`kind`/`skipOnBodyless`/`metadata`, `RESOLVED_PROMISE` sentinel, and handler return values. |
| **D4. `onRouteMatched` Preamble Placement** | Wrap `baseSlotExec` ONLY (`compose(preStages, preamble ∘ base)`), decoupled from `HAS_TELEMETRY`, using runtime `methodToId(ctx.method)` | (a) Wrapping `fullSlotExec` outermost; (b) Firing in matcher lookup; (c) Gating on `HAS_TELEMETRY` | Prevents premature firing before auth guards or during speculative guard matching; preserves Tier-1 metrics on `trace: false` and exact `methodId` on `autoHead`/`ALL`. |
| **D5. Pool Safety on Abort/Timeout** | Detach `ctx` refs on `finalize()`, NEVER return carrier to pool from async `onAbort`/`onDeadline` while handler/stream is live | Returning carrier to pool inside `finalizeOnce()` | Prevents cross-request `token`/`routeId`/`streamTokens` corruption under concurrent traffic after a `504` or `499`. |
| **D6. Observer-Throw & Sync-Hook Policy** | Preserve observer throw propagation with `try/finally` cleanup; document hooks as sync/`void`-only | Silently swallowing observer throws or awaiting async hooks | Avoids silent telemetry failure masking and avoids adding per-request promise overhead on hot hooks. |
| **D7. Next.js Dev `404` Probe** | Read-only `resolvedApp.compile().matcher?.match('GET', split.stripped) !== null` | Full `await engine(probeRequest)` | Eliminates phantom telemetry spans and unintended middleware/handler side effects on every dev `404`. |

---

## Risk-Ranked Failure Analysis & Scenario Matrix

### Risk-Ranked Failure Analysis

| ID | Failure Mode | Trigger & Preconditions | Propagation & Blast Radius | Sev / Lik | Detection & Containment | Recovery | Catching Behavior Test |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **FM-1** | Timeout `504` / `fetch.onError` `418` misrecorded as `200`/`500` or double-finalized | Handler hangs past `timeout` (leaving `ctx.status === 200`), then resolves late while concurrent traffic runs | **CRITICAL / High:** Wrong SLO/error metrics, duplicate spans, or cross-request carrier corruption | Crit / High | Pass `Response.status` via structural `finalizeTelemetry`; `finalized` bit + never pool on async abort/timeout | Atomic single-PR revert | Deadline × late-dispatch × concurrent-traffic stress & property test |
| **FM-2** | `onRouteMatched` missing, premature before auth guard, or wrong `methodId` on `autoHead`/`ALL` | Auth guard rejects `401` on `/admin/*`; `HEAD` hits `autoHead`; `trace: false` route executes | **HIGH / High:** Missing/corrupted Tier-1 metrics or phantom `/admin` route metrics on blocked requests | High / High | Preamble strictly on `baseSlotExec`, decoupled from `HAS_TELEMETRY`, runtime `methodToId(ctx.method)` | Mutation test removing preamble fails RED | Route identity & interleaved-guard telemetry parity test |
| **FM-3** | Broken `compileApp()` ordering or stale pre-pass state | `telemetryIrPass` mutates stages after `matcher`/`modelHash`/`fallbackExec` built | **HIGH / High:** Silent runtime no-op (zero child spans) or duplicate `modelHash` across `trace: false` | High / High | 2-phase `compileApp()` split rebuilding all artifacts post-pass | Mutation test reversing order fails RED | Pre-compilation IR pass & `inspectCompiledIR` parity test |
| **FM-4** | Over-broad `tel.middleware()` elision or duplicate class handler spans | 2nd telemetry instance, router-level `use(tel.middleware())`, `serverTiming: true`, or `@Controller` route | **HIGH / Med:** Missing `Server-Timing`, broken 2nd observer, or double handler spans | High / Med | Strictly-scoped elision (`envelope-managed && same observer && global && !serverTiming`) + compile-time `[CLASS_OBSERVED_KEY]` skip | Focused regression tests | Class controller + multi-instance + `Server-Timing` telemetry test |
| **FM-5** | Unsampled stream ownership loss or sampled `499` listener leak | Unsampled SSE/NDJSON route or aborted sampled async request under load | **HIGH / Med:** Premature stream `onRequestEnd`, missing TTFT, or unbounded `close`/`abort` listener leak | High / Med | Set `STREAM_OBSERVER_KEY` for sampled & unsampled; unconditional `detachDisconnect()` in `finally` | Active-resource leak check (`process.getActiveResourcesInfo()`) | Sampled + unsampled streaming & `499` listener leak test |
| **FM-6** | Bogus `000...` `traceId` leakage in errors/logs/exemplars or Next.js dev phantom spans | Unsampled `createTelemetry()` failure or Next.js dev `404` | **MEDIUM / High:** Corrupt trace links in logs/Prometheus exemplars; phantom spans/handler runs in dev | Med / High | Skip `UNTRACEABLE_SENTINEL` in `errors`/`logger`/`telemetry`; read-only matcher in Next.js dev probe | Real non-mocked integration tests | Real trace-correlation, sentinel-exemplar, and Next.js dev-404 probe tests |
| **FM-7** | Bisect break or telemetry-OFF perf regression | Commit 1–2 split breaks intermediate tests, or envelope leaks work onto non-telemetry path | **HIGH / Low-Med:** Broken CI bisect or slower default runtime | High / Low | Bisect-safe additive Commit 1 -> atomic Commit 2; zero telemetry instructions when `observer === undefined` | Revert or tighten fast path | Per-commit `pnpm build && pnpm verify` + perf gate |

### Risk-Based Scenario Matrix

| Risk Dimension | Applicable? | Concrete Phase 2 Coverage |
| --- | --- | --- |
| Normal / Composite | Yes | Full `@nextrush/telemetry` (`ratio: 1` & `0.01`), `observe()`, bare custom `TelemetryObserver`, unbaked custom router + telemetry, `@nextrush/class` + DI CLS, `@nextrush/otel` export, `app.fetch` + Node + Bun fallback + Deno + Edge + Serverless + Next.js |
| Boundary values | Yes | `ratio: 0` vs `1`, `childStageSpans: 'none'` vs `'all'` vs `'middleware-only'`, `trace: false` vs `trace: 'custom'`, `timeout: 0` vs `timeout > 0`, empty routerless app + telemetry, `autoHead` + `ALL` |
| Invalid / Untrusted input | Yes | Hostile non-`Error` throws under telemetry (`'str'`, `Symbol`, `null`, throwing `message` getter), dot-segment `400` under telemetry, malformed `traceparent` header |
| Ordering / State interaction | Yes | Interleaved auth guard `401` before `onRouteMatched`, shared middleware at 2 positions with distinct `MIDDLEWARE_NAME_KEY`, `setTelemetryObserver()` swap pre-boot, `app.use(tel.middleware())` with/without `serverTiming` + 2nd instance + router-level `use()` |
| Concurrency | Yes | 20 concurrent fast requests overlapping a timed-out (`504`) and an aborted (`499`) request verifying zero pooled-carrier aliasing (`token`, `routeId`, `streamTokens`) |
| Retries / Duplicates | Yes | Late handler resolve/reject after `504` timeout or `499` abort guarantees `onRequestEnd` called at most once; `@Controller` emits zero duplicate handler spans |
| Timeout / Cancellation | Yes | Web `onDeadline` (`504`, `ctx.status === 200`), Node `onNodeTimeout` (`504`), hung async `setErrorHandler` (`504`), client TCP destroy mid-error-handler, sampled client abort (`499`) |
| Partial failure | Yes | Throwing `observer.onRequestEnd` preserves throw while detaching carrier/listeners in `finally`; throwing `setErrorHandler` records single `500` |
| Resource exhaustion | Yes | Zero leaked `close`/`abort` listeners (`process.getActiveResourcesInfo()`), bounded `BRIDGE_POOL` (64), Node load-shedding `503` emits zero orphan `onRequestEnd`, measured unsampled allocation delta |
| Startup / Shutdown | Yes | Pre-boot `setTelemetryObserver()` invalidation + swap, `app.close()` telemetry shutdown hook, `TELEMETRY_ALREADY_SEALED` post-`ready()` guard |
| Cleanup | Yes | Unconditional `detachDisconnect()`, `ctx[TELEMETRY_CARRIER_KEY] = undefined`, `ctx[STREAM_OBSERVER_KEY] = undefined` on every exit |
| Runtime differences | Yes | All 4 real-runtime conformance suites (Node, Bun, Deno, `workerd` zero-`node:*`), Next.js read-only dev probe, Bun native telemetry fallback, Workers `waitUntil`-safe synchronous finalization |
| Persistence / DB schema | **N/A** | Phase 2 touches HTTP dispatch, observability, and adapter settlement only. |
| Network TLS / Wire framing | **N/A** | No TLS or HTTP/2 framing changes. |

---

## Behavior-First Test-Layer Mapping (Zero Phase/Commit/Ticket Names)

> **Mandatory Naming Rule:** Every test file, `describe(...)`, and `it(...)` block MUST be named after the durable domain behavior, invariant, contract, or defect — NEVER after workflow markers (`Phase 2`, `Commit 1`, `Wave 2`) or opaque ticket/trap IDs (`P2-T3`, `CO-6`, `RFC-058`).

| Durable Behavior / Invariant | Test Layer | Real Component Boundary | Independent Oracle & Observable Assertions | Expected RED Signal |
| --- | --- | --- | --- | --- |
| Single core telemetry envelope, 2-phase `compileApp()`, bare custom observer, observer swap, unbaked router, `inspectCompiledIR` `trace: false` | Integration + Property (`fast-check`) + Mutation | Real `Application` (`app.fetch`, `app.callback()`, `app.compile()`, `inspectCompiledIR`) in planned `packages/core/src/__tests__/telemetry-dispatch-envelope.test.ts` | `onRequestStart`/`onRequestEnd` exact counts, distinct `modelHash` for `trace: false`, zero `'HAS_TELEMETRY'` deopt on `trace: false`, unbaked router records telemetry, observer swap clears old pass | Legacy compiler bypass, missing `onRequestStart` on bare observer, or false `'HAS_TELEMETRY'` deopt |
| Compiled post-guard `onRouteMatched`, `autoHead`/`ALL` `methodId`, `childStageSpans: 'none'`, shared-stage per-occurrence wrapping, strictly-scoped `tel.middleware()` elision, sentinel exemplar skip | Integration + Property + Mutation | Real `Application` + `createRouter()` + `createTelemetry()` + `@nextrush/class` in reconciled `packages/telemetry/src/__tests__/` suites | `401` blocked guard never triggers `onRouteMatched`; `trace: false` records Tier-1 metrics with 0 stage spans; `HEAD` reports `5`; `Server-Timing` & 2nd instance preserved; 0 duplicate class spans; 0 all-zero exemplars | Missing `onRouteMatched`, premature guard match, duplicate spans, or sentinel exemplar recorded |
| Deadline `504` × late-dispatch × concurrent-pool isolation × `404`/`422`/`418`/`499`/`500` × streaming ownership × throwing `onRequestEnd` × Node load-shedding `503` | Real-HTTP Integration (`node:http`) + Web Runner + Concurrency Stress | Real `@nextrush/adapter-node` `serve()`, `createWebRunner` / `app.fetch`, `@nextrush/stream` in planned `packages/adapters/node/src/__tests__/node-telemetry-settlement.test.ts` and `packages/runtime/src/__tests__/web-runner-telemetry-settlement.test.ts` | Exact terminal status (`504`/`418`/`404`/`422`/`499`/`500`), `onRequestEnd` called `<= 1` time (`=== 1` for dispatched, `=== 0` for `503` load-shed), 0 carrier corruption across 20 concurrent requests, 0 leaked handles, sampled & unsampled SSE ownership | Wrong `200`/`500` status on `504`/`418`/`404`, double `onRequestEnd`, or carrier bleed |
| Real non-mocked `traceId` correlation (`@nextrush/errors` + `@nextrush/logger`) & Next.js read-only dev `404` probe | Integration | Real `createApp` + `createTelemetry` + `@nextrush/errors` + `@nextrush/logger` + `@nextrush/adapter-nextjs` | Sampled `ratio: 1` emits exact active W3C `traceId` in error envelope & logs; unsampled `ratio: 0` never emits `'000...000'`; Next.js dev `404` triggers exactly 1 telemetry lifecycle and 0 handler probe runs | `traceId === undefined` under real `createTelemetry()`, or 2 telemetry lifecycles on Next.js dev `404` |
| Performance & Unsampled Allocation Proof | Benchmark + Allocation Probe | Built `dist/` default `nextrush-v4` & `nextrush-bun` + new parameterized telemetry alloc probe (`off`, `0.01`, `1.0`) | Parity 100%, `bench:dev` green, measured `-1 WeakMap / -1 object` unsampled alloc reduction, telemetry-OFF `SMOKE_ONLY` (`<= 15` min) + `perf-loop.mjs --pairs 5` / `30s` `VERDICT_ELIGIBLE` escalation if needed; Deno & `workerd` throughput `UNMEASURED` | Saturation (`>= 70%`), errors, or telemetry-OFF regression beyond A/A noise floor |
