# Chapter 10 — IR Single-Engine Phase 3: Legacy Dispatch Twin Deletion

**Branch:** `feat/phase3-legacy-deletion`
**Scope:** OpenSpec change `ir-single-engine-phase3-legacy-deletion` (23/23 tasks), completing RFC-058's legacy deletion phase after Phase 1 (PR #116) and Phase 2 (PR #117).

---

## 1. What shipped

NextRush now has **one** route-execution engine. The duplicate standalone-router executor and dispatch twin are deleted; the unified executor lives in the leaf package so both `@nextrush/core` and `@nextrush/router` consume the identical code.

- **Executor leaf extraction:** `compose`/`composePipeline`, middleware fastpaths, the stage executor, and `resetRouteMiss404` moved from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath. Core re-exports its public surface verbatim (`compose`, `flattenMiddleware`, `isMiddleware`, `classifyStageKind`, `compileStageExecutor`, `tagStage`, option types) — the core public-surface lock is unchanged and green. A tsdown multi-entry spike first proved shared chunks are not duplicated (`splitting: false` kept; `publint`/`attw` pass).
- **Leaf primitive centralization:** `isThenable`, canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and the shared `Symbol.for` protocol keys (`TIMED_OUT_KEY`, `CAUGHT_ERROR_KEY`, `TRY_SKIP_UNCOMPRESSED`, `ROUTER_DIRECT_DISPATCH`, remaining `TELEMETRY_CARRIER_KEY` copies) now live in `@nextrush/types` root. Per-site domain error semantics are preserved exactly: telemetry keeps `wrapped.name`/`statusCode`/nested `cause`, Node body reads keep `'Request body read failed'`, stream writes keep `'Stream write failed'`, and `@nextrush/di` stays excluded from the coercion chain (its leaf bundle is byte-identical).
- **Standalone unification:** `Router.routes()` dispatches through `CompiledMatcher` slots compiled by the shared executor, cached in a version-stamped snapshot (`RouterState.version` incremented in every mutation funnel: `addRoute`, `use`, `mount`, `reset`; redirects/groups/`all()` ride `addRoute`). Optional `matchRouteId` omission falls back to `match()` with params bound. `Router.match()` compiles its executor lazily (version-stamped `WeakMap` cache, derived HEAD sharing the GET executor identity) — registration compiles **no** closure anymore (the eager `compileExecutor` call per `addRoute` is gone). `allowedMethods()` behavior is byte-identical.
- **Deleted:** router `compileExecutor` family (~255 lines), legacy dispatch (`dispatchNonStatic`/`dispatchSlowCanonical`), `dispatchMatchedRoute`, `dispatchParamRoute`, `middleware-adapter.ts` sealing, `HandlerEntry.executor`/`directSyncHandler`, and core's `compileApplicationCallback` family — replaced by a minimal `compileUnbakedFallback` inside `compile-app.ts` (direct-router fast path, terminal-last detection, bodyless stack split, runner-managed error delegation, telemetry envelope retained).

## 2. Intentional behavior alignments (standalone now matches compiled dispatch)

- Standalone routes skip `SKIP_ON_BODYLESS`-marked middleware on GET/HEAD/OPTIONS/TRACE (compiled dispatch already did; the standalone twin executed it).
- A settled handler's `ctx.next()` now rejects `next() called multiple times` in standalone dispatch too (the len-0 legacy path left a resolving NOOP slot).
- Direct `match().executor(ctx)` calls now behave exactly like `routes()` dispatch for that route: mount-prefixed stripping and current router middleware included, invalidated on any version bump.
- Independent security review later in the cycle also restored the legacy throwing-`then` semantics in canonical `isThenable` (hostile getters surface into each site's existing error handling instead of being swallowed as sync success), re-sealed direct-stage `next` slots, and made the fallback dot-segment scan query-aware.

## 3. Measured evidence (same machine, Node v26.12.1 / Bun 1.4.5)

- **Bundles (min/gzip):** router-leaf 53,929 B / 18,467 B (cap raised to 54,500/18,800 from 49,500/17,150 — the leaf now carries the shared executor and its canonical `toStageIR` naming logic it previously duplicated in smaller form), di-leaf 40,197 / 12,783 (unchanged, zero executor bleed), edge-core-router 160,079 / 53,995 and node-root 180,070 / 60,427 — both **smaller** than the pre-change baseline because the duplicated engine is gone. Caps carry deliberate measured headroom.
- **Registration:** class/DI path N=1000: 44.3 ms vs 40.7 ms pristine (within noise, cv ~12%) — the eager-compile hypothesis showed no measurable drag at these scales; trie insertion dominates. Recorded honestly rather than claimed as a win.
- **Standalone cold first hit (1000 routes):** legacy paid ~6.8 ms on first request (registration prepaid executor closures); unified snapshot pays matcher+route-walk on first hit. Making slot compilation lazy per route first cut an initially measured 29.4 ms eager-slot build to ~13 ms; that ad-hoc comparison is superseded by the committed harness `apps/benchmark/scripts/standalone-first-hit.js` (`pnpm --filter nextrush-benchmark bench:standalone-first-hit`, cold process per run). At HEAD on Node v26.12.1 it measures 4.3–5.2 ms first hit at N=1000 (5 runs, ±0.2–0.7 ms) and ~1.0 µs/req steady-state.
- **Correctness gates:** full `pnpm verify` exit 0 (incl. coverage gate — `@nextrush/types` now measures `src/executor/**` directly at 96.22% lines / 88.96% branches with dedicated stage-executor unit tests, and core branch coverage was restored with targeted AX/stats tests after executor branches moved packages); conformance Node 772/772, Bun 101/101, Deno 93/93, workerd 25/25; `bench:dev:node` PASS 24/FAIL 0, `bench:dev:bun` PASS 28/FAIL 0; parity OK (9 servers agree); xray smoke 261k requests, 0 errors, client CPU 32.2% (SMOKE_ONLY; Deno/workerd throughput UNMEASURED); local CodeQL 0 alerts on 759 JS/TS + 6 Actions files.
- **Independent review:** fresh-context validator PASS on all six delta requirements; contract review confirmed zero in-repo consumer breaks (three LOW intentional alignments above, disclosed in the changeset); security review confirmed no dot-segment/overflow/mount/next-slot/invalidation bypass across 65k-route overflow probes and 4-runtime attacks, with the `isThenable` findings fixed in-cycle.

## 4. Remaining trade-offs

- Router-leaf standalone bundle carries the shared executor (~+3.9 kB min vs old leaf); combined core+router bundles shrink. Splitting fastpath runners out of the executor graph remains a possible future optimization if a leaf consumer needs less than `compileStageExecutor`.
- Boot mount guards, AX live-stack tracing, RFC-059 IR pass manager, OpenAPI `PATH_PARAM_RE`, class response-settler, and broader utility dedup (`serializeCookie`, `escapeHtml`, clock helpers, `describeThrown` copies) are Phase 4 scope, deliberately untouched here. The executor subpath is pass-agnostic by design as their foundation.
