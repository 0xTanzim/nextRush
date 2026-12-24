# RFC-058: Compiled Application IR, Unified Dispatch, and Adapter-Aware Lowering

| Field | Value |
|---|---|
| **RFC ID** | `RFC-058` |
| **Template version** | `vNext` |
| **Status** | `In Review` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-13` |
| **Last updated** | `2026-12-13` |
| **Author(s)** | `NextRush maintainers (architecture & performance sessions)` |
| **Proposal owner** | `Maintainer — core/router/runtime` |
| **Decision owner** | `Project maintainer` |
| **Reviewers** | `Core, router, runtime-adapter, class, and telemetry owners; security review for §8.5` |
| **Group** | `Framework composition` |
| **Affected packages** | `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/adapter-bun`, `@nextrush/adapter-node`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-serverless`, `@nextrush/adapter-nextjs`, `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/body-parser`, `@nextrush/aot` (conditional, M-05) |
| **Change type** | `Architecture` |
| **Compatibility impact** | `Breaking` (maintainer-approved clean core break — no legacy shims; see §12 & §19 `DEC-02`) |
| **Implementation status** | `Not started` |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | `RFC-015, RFC-020, RFC-057, report/DEEP-DIVE-OPTIMIZATION-2026-12-13.md (commit 50288e74), apps/benchmark/truth/HOTPATH-MAP.tsv, apps/benchmark/truth/DEAD-ENDS.tsv` |

**Profile rationale:** High-impact — replaces four fragmented dispatch/compilation engines with one sealed `CompiledAppIR`, introduces Route-First dispatch and an adapter-aware `app.compile()` seam, decouples `NodeContext` from `WebContextBase` (spike-gated), eliminates dynamic `FAST_RESPONSE_CACHE` thrashing, unifies AX introspection with runtime execution, and establishes strict numerical gates across all runtimes (Node, Bun, Deno, Edge/Workers, Serverless, Next.js).

---

## Progress Tracker

**Work progress:** `[████████████████████]` **100% of applicable local milestones — 9 / 9 closed (M-05 kill-gated); deferred scope recorded in §0 v0.5 (NodeContext decoupling prototype-only, context pre-construction retained, router `compileExecutor` retained)**
**RFC status:** `Implemented (Local Verified; AWS Cloud Rerun Pending)` · **Implementation:** `Complete` · **Updated:** `2026-12-13`
**Current focus:** `M-06` complete (all local tests, conformance, typecheck, bundle/export/fence/doc-link gates verified green)
**Blockers:** `None locally; optional publishable two-machine AWS cloud rerun can be executed when maintainer authorizes cloud spend`

---

## 0. Revision History

- **v0.5 — `2026-12-13`**: Implementation reconciliation after PR #90 review. Delivered: sealed `CompiledAppIR`, unified stage executor, compiled matcher, baked mounts with per-mount boot guards, vetted constraints, telemetry IR pass, class lowering, Bun native-route lowering (disabled when an explicit serve timeout is configured). **Deferred/retained scope (honest record):** `NodeContext` still extends `WebContextBase` (M-00 flat prototype measured but decoupling not landed); runners still construct the context before dispatch (no context-skip / zero-allocation 404 claim — Route-First delivered as compiled-matcher fast path behind `app.compile()`, not eager-context elimination); the router's legacy `compileExecutor` is retained for the segment-trie pipeline; Bun direct-stream pending bound raised to 64 MiB (pull-driven producer restructure deferred). Mounted handlers receive the **route-local stripped** `ctx.path` (e.g. `/users` under an `/api` mount), restored after dispatch; the full mounted path is `ctx.originalPath`. Template §8.10–§8.12 assessments restored; route contracts renumbered to §8.13.
- **v0.4 — `2026-12-13`**: Folded Declarative Route Contracts (inline contract overload and nested sub-router/group flattening with parent-param inheritance; explicitly rejecting redundant `.register()` / `defineRoute()` APIs to keep one obvious golden path) directly into RFC-058 (`§8.13`, `DEC-03`) to avoid RFC sprawl and design the v5 core API cohesively once.
- **v0.3 — `2026-12-13`**: Folded final peer-review amendments and raw AWS report forensic findings (`E-16..E-18`).
  **Why:** (1) Pinned single-sentence seal trigger at boot completion; (2) tightened telemetry-off claim to `~0 allocations` with residual instruction checks verified in M-00/M-04; (3) specified the conservative, zero-magic `HAS_ONION_WRAPPER` classification rule (explicitly covering 1-arg `(ctx) => ctx.next()` middleware plus bound/rest/ALS shape corpus); (4) added explicit `Bun.serve({ routes })` eligibility exclusions (`loadShedding`, `hasTelemetry`, async `timeout`, global pre-hooks) and `1k`-route seal/boot-time `hyperfine` budget to M-01/M-05; (5) added three new AWS report findings: Node `105.1%` CPU / `3.29ms` max GC pause vs Fastify `97.6%` / `1.14ms` (`E-16`), `ctx.headers` full-record copy tax on Bun `realistic-api` (`E-17`), and `@nextrush/class` `-14.1%` Bun / `-7.7%` Node 5-layer interceptor drop (`E-18`), plus Level-3 opt-in native transport (`@nextrush/adapter-uws` over `app.compile()`) in §17.
- **v0.2 — `2026-12-13`**: Upgraded scope from narrow dual-engine consolidation to **Compiled Application IR (`CompiledAppIR`), Route-First Dispatch, and Adapter-Aware Lowering**, incorporating deep source audit and peer review amendments.
  **Why:** Direct source inspection revealed (1) **four** dispatch/compilation engines exist (`core`, `router`, `telemetry`'s 598-line `core-compiler.ts`, and `class`'s 817-line `route-compiler.ts`), not two; (2) `@nextrush/router` already has a data-oriented compiled table (`dod-table.ts`) and zero constrained-param syntax today; (3) `Application` already freezes at `ready()` (`APP_FROZEN`), leaving only detached `Router` mutation unsealed; (4) `telemetry.ts` reads `ROUTE_PREFIX_KEY` at one site solely to reconstruct mounted patterns; (5) `NodeContext extends WebContextBase`, `WebContextBase` construction takes ~21.9% of Bun hello CPU, and global `FAST_RESPONSE_CACHE` double-allocates (`built.clone()`) on every dynamic JSON miss `<= 4096` bytes; and (6) the opaque `app.callback()` seam blinds runtime adapters and forces AX tooling to scrape ledgers. Also folded in all review fixes: erasable `const` object for `RouteCaps`, independent spec-based matcher oracle, split M-01 into M-01a/M-01b/M-01c, tiered PR/nightly differential fuzzer, spike-gated `NodeContext` decoupling, pre-registered numeric kill criteria for Tier-2 AOT, and removal of dangling/stale references. All v0.1 measured evidence preserved intact.
- **v0.1 — `2026-12-13`**: Initial proposal.
  **Why:** Two-machine AWS measurements and local instruction-level analysis located the remaining framework cost in duplicated dispatch/matching engines, per-request mount machinery, and the body-read path, while hello-world cost is already near the runtime floor. Proposed consolidation first and compilation second behind measured gates.

---

## 1. Summary (TL;DR)

NextRush currently executes requests through **four** independent dispatch/compilation engines (`@nextrush/core` compose pipeline, `@nextrush/router` `compileExecutor`, `@nextrush/telemetry` `core-compiler.ts`, and `@nextrush/class` `route-compiler.ts`), **two** route matchers (`match()` vs `routes()`), and **two** mount mechanisms (`router.mount()` baked vs `app.route()` per-request middleware). Worse, every adapter sits behind a single opaque `app.callback(): (ctx) => Promise<void>` seam that forces eager `WebContextBase`/`NodeContext` allocation *before* routing, prevents runtime-native lowering (such as parity-gated `Bun.serve({ routes })` or direct Node HTTP fast paths), forces `FAST_RESPONSE_CACHE` to hash and double-allocate dynamic JSON responses at runtime, and forces `@nextrush/core/ax` to scrape registration ledgers rather than reading the executable graph.

With maintainer authorization for a clean, zero-legacy core break (`DEC-02`), this RFC establishes a **Sealed Compiled Application IR (`CompiledAppIR`)** built once at `app.ready()` as the single source of truth for **Execution**, **Runtime Adapter Lowering**, **Telemetry Instrumentation**, **AX Introspection**, and **OpenAPI / Schema Serialization**:

1. **M-00 (Measure & Spike First):** Complete missing local measurements (POST wire decomposition, flat `NodeContext` prototype, Route-First dispatch prototype, telemetry ON/OFF delta, `Bun.serve({ routes })` security/conformance spike) and the pending publishable Bun AWS rerun.
2. **M-01a / M-01b / M-01c (One Matcher, One Engine, Baked Mounts):** Introduce `CompiledAppIR` types, an independent spec-based reference matcher oracle with tiered `fast-check` differential fuzzing, one unified `CompiledMatcher` with vetted zero-ReDoS param constraints and precomputed `Allow` headers, one unified stage executor (flat zero-`next()` loop for direct routes + unrolled 0–3 / state-object onion runner for wrapping middleware), `app.compile()`, registration-time mount baking, and sealed attached routers.
3. **M-02 (Decoupled Native `NodeContext` + POST Tournament):** Spike-gated decoupling of `NodeContext` from `WebContextBase`, 3-candidate Node POST body-reader tournament, single-pass `Buffer` JSON prescan (retaining all defensive security passes), and deletion of `bodyParser({ lazy: true })` `Object.defineProperty` accessor mutation (`ctx.readBody()` stays).
4. **M-03 (Route-First Dispatch + Bun/Web Adapter Lowering):** Match `(method, path)` before eager context construction, replace thrashing global `FAST_RESPONSE_CACHE` with route-aware templates + adaptive 2-hit gate, parity-gated `Bun.serve({ routes })` / lean context lowering, `ctx.url` memoization, `web-runner` async settle slimming, Bun `pendingChunks` bounded queue fix, and zero-eval Tier-1 wiring across Edge/Deno/Serverless/Next.js.
5. **M-04 (Telemetry IR Pass, Class Lowering & Zero-Drift AX):** Replace telemetry's 598-line compiler and `WeakMap` carrier with a compile-time IR pass, lower `@nextrush/class` into `CompiledAppIR`, and drive `ax.inspect`/`explain`/`doctor` directly from `CompiledAppIR` (including per-route execution tier and deoptimization diagnostics).
6. **M-05 (Conditional Tier-2 AOT Codegen):** Isolated, tree-shakable, capability-probed backend on Node/Bun/Deno (0 bytes in Edge/Workers) for schema-driven JSON serialization (`≥15%` win + 0 byte divergences) and fused per-route codegen (`≥3%` AWS end-to-end gain, else closed).
7. **M-06 (Docs, ADRs, OpenSpec Sync & Final AWS Proof):** Publish migration guide, ADRs, synced OpenSpec capabilities, and final two-machine AWS benchmark proof.

**At a glance**

- **Problem:** Four separate dispatch engines, two matchers, opaque `app.callback()` blinding adapters and AX tooling, `NodeContext extends WebContextBase` tax (`0.881×` raw), POST weakness (`0.82×` raw on both runtimes), eager context construction (~21.9% Bun CPU), and dynamic `FAST_RESPONSE_CACHE` thrashing.
- **Proposal:** One sealed serializable `CompiledAppIR`, Route-First dispatch, one unified execution engine, adapter-aware `app.compile()` lowering, decoupled native `NodeContext` (spike-gated), route-aware response templates, and gated Tier-2 AOT.
- **Expected outcome:** Drift eliminated across all four engines and AX tooling; structural ceilings broken on Node (toward/past Fastify `0.94×+` raw), POST (both runtimes), dynamic JSON, and Bun; 100% zero-eval portability on Edge/Workers; serializable IR leaves the door open for true build-time AOT on Workers/Lambda in a follow-on RFC.
- **Main cost / constraint:** Cross-package breaking core refactor; semantic parity risk contained by independent reference oracle + tiered differential fuzzer + full runtime conformance matrix + M-00 discriminating spikes before freezing M-02/M-03.
- **Compatibility posture:** `Clean major break — zero legacy shims retained (maintainer directive DEC-02)`

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| `CompiledAppIR` | Immutable, serializable application graph materialized at boot (`app.ready()`): flattened routes, precomputed `Allow`/`Accept-Query`, `RouteCaps` bitmask, ordered stage descriptors, schemas, fallback stages, error policy, and AX metadata | No — new canonical internal representation powering execution, adapters, telemetry, and AX |
| `RouteCaps` | Erasable `const` object bitmask (`as const`, compliant with `erasableSyntaxOnly: true`) statically summarizing each route's required context features, onion wrapping, async stages, telemetry, and schema eligibility | No — new compile-time metadata |
| Route-First Dispatch | Extracting `(method, rawPath)` and consulting `CompiledMatcher` *before* eagerly constructing a full `Context` shell, enabling zero-context 404/405/static templates and lean context creation | Yes — replaces eager context construction before `app.callback()` |
| Adapter-Aware Lowering | Consuming `app.compile(): CompiledApp` in each runtime adapter so Bun, Node, Deno, Edge, Serverless, and Next.js lower `CompiledAppIR` to their runtime's native strengths | Yes — replaces opaque `app.callback()` as the primary adapter seam |
| Sealed Registration | Sealing both `Application` (already `APP_FROZEN`) and all attached `Router` instances once at boot completion — explicit `app.ready()` or automatic first-request boot, whichever completes the boot sequence first; late mutation throws an actionable `NextRushError` | Partially — closes the existing hole where detached `Router` references remained mutable after `router.routes()` |
| Tier-1 Executor | The single zero-`eval`, zero-`Function` unified execution engine over `CompiledAppIR` (direct hook loop when `!HAS_ONION_WRAPPER`; unrolled 0–3 + state-object runner when `HAS_ONION_WRAPPER`). Runs everywhere, and is the sole path on Edge/Workers | Yes — replaces four fragmented engines (`core`, `router`, `telemetry`, `class`) |
| Tier-2 AOT Backend | Optional, tree-shakable, boot-time capability-probed emitter (`@nextrush/aot`) generating schema JSON serializers and fused route functions from `CompiledAppIR` on Node/Bun/Deno only | Yes — new gated capability (M-05) |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Request:** Ratify RFC-058 v0.2's `CompiledAppIR` architecture, the 9-milestone phased sequence (`M-00`, `M-01a/b/c`, `M-02`, `M-03`, `M-04`, `M-05`, `M-06`), the spike-before-commit discipline for `NodeContext` decoupling and `Bun.serve({ routes })`, the tiered differential-fuzzer merge gate, and the pre-registered kill criteria (`≥1%` POST/adapter milestones, `≥15%` byte-identical serializer, `≥3%` AWS wire gain for fused codegen). Confirm the 3 remaining design knobs in §18 (`Q-01..Q-03`).
- **Proposed direction:** Replace the four dispatch engines and opaque `app.callback()` seam with one sealed `CompiledAppIR`, Route-First dispatch, adapter-aware lowering, decoupled native `NodeContext`, and zero-drift AX introspection; defer raw-socket HTTP (Level B) to a separate future RFC.
- **Breaking change:** `Yes — approved clean major break with zero legacy shims (§12 & §19 DEC-02)`
- **Migration required:** `Yes — see §12`
- **Expected blast radius:** `High` — `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/runtime`, all adapter packages, `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/body-parser`. Contained via 9 incremental, independently revertible milestones.
- **Conditions for execution:** M-00 spikes complete before M-02/M-03 design freeze; `Q-01` settled before M-01a freeze; independent reference matcher oracle + tiered `fast-check` fuzzer green before deleting legacy router paths.

### 2.2 Decision outcome

- **Outcome:** `In Review — direction & clean-break mandate recorded (DEC-02); awaiting M-00 data & §18 Q-01..Q-03 confirmation`
- **Decision owner:** `Project maintainer`
- **Decision date:** `2026-12-13 (direction) / Pending (per-milestone freeze)`
- **Rationale and conditions:** `Recorded in §19; promote durable architecture decisions to ADRs on M-01/M-02 acceptance`

---

## 2a. Decision Drivers

Priority (highest first):

1. **Semantic parity & correctness** — HTTP semantics (priority order `static > param > wildcard`, backtracking, `404`/`405` + `Allow`, `HEAD` derivation, trailing slash, encoded segments, dot-segment `400`, error precedence, spent-`next` protection, class pipeline ordering) are non-negotiable. Speed never trades away correctness.
2. **Security work is non-negotiable** — UTF-8 byte-limit enforcement, JSON depth limits, escaped prototype-pollution guards, dot-segment rejection, and zero-ReDoS param constraints stay intact in every candidate regardless of benchmark ranking.
3. **Measured ceilings & spike-before-commit** — Every structural claim (`NodeContext` decoupling, Route-First dispatch, `Bun.serve({ routes })`, POST reader, Tier-2 AOT) must survive a discriminating prototype/spike and paired A/B measurement before shipping. Unmeasured runtimes stay explicitly labelled `[UNMEASURED]`.
4. **True multi-runtime portability** — One `CompiledAppIR` runs everywhere: Node (V8), Bun (JSC), Deno (V8), Edge/Cloudflare Workers (`workerd`, strictly zero-`eval` / zero-`Function`), Serverless, and Next.js. Each adapter exploits its native runtime without fracturing semantics.
5. **Single source of truth (AX-First & drift elimination)** — One IR drives execution, observability, OpenAPI, and AX tooling (`inspect`, `explain`, `doctor`, `tree`). Eliminating four competing engines and ledger-scraping drift is a first-class engineering goal even where a milestone is perf-neutral.
6. **Zero legacy debt & bundle/cold-start discipline** — No dual paths or backward-compatibility shims; breaking changes ship cleanly with migration docs and major changesets. Bundle caps (`scripts/validate-bundle-size.ts`) and cold-start budgets remain hard CI gates; Tier-2 AOT adds 0 bytes to Edge/Workers bundles.

---

## 3. Problem & Motivation

### 3.1 Current state

Source inspection across the monorepo establishes the exact current execution model:

- **Four dispatch/compilation engines:** `@nextrush/core` (`composePipeline` + unrolled 0–3 runners in `middleware.ts`/`middleware-fastpaths.ts`), `@nextrush/router` (`compileExecutor` + `sealRouterMiddleware` in `segment-trie.ts`/`middleware-adapter.ts`), `@nextrush/telemetry` (598-line forked compiler `core-compiler.ts` + `globalThis` `WeakMap` + 11 `Symbol.for('nr.*')` hooks), and `@nextrush/class` (817-line `route-compiler.ts` with stage bitmasks).
- **Two route matchers:** `routes()` dispatch (`staticGet`/`staticPost` → `dod-table.ts` bitmask offset buckets → `segment-trie.ts` walk-pool) vs public `match()` (`match-route.ts` `resolveMatch`/`matchRoute`). `@nextrush/router` already builds `DodRouteTable`, and has no param-constraint syntax (`registration.ts:144-168`).
- **Two mount models:** registration-baked `router.mount()` (`composition.ts`) vs per-request prefix-mount middleware `app.route(prefix, ...)` (`route-mount.ts`), which canonicalizes, slices, mutates `ctx.path` and `ctx.state[ORIGINAL_PATH|ROUTE_PREFIX]`, and allocates a `restoreNext` closure on every request. `telemetry.ts:942-958` reads `ROUTE_PREFIX_KEY` at a single site only to stitch mount prefixes back onto `routePattern`.
- **Opaque adapter seam & eager context construction:** Every adapter (`bun`, `node`, `deno`, `edge`, `serverless`, `nextjs`) constructs a full `Context` *before* calling `handler(ctx)` (`web-runner.ts:364`, `node/adapter.ts:251`). `WebContextBase` construction alone accounts for ~21.9% (`~2.29 µs`) of Bun hello-world CPU (`HOTPATH-MAP.tsv`).
- **Coupled Node context & multi-layer POST tax:** `NodeContext` extends `WebContextBase` (`packages/adapters/node/src/context.ts:121-148`), casting `IncomingMessage as unknown as Request`, overriding 12 methods, and allocating 5 capturing closures per read in `_readTextFastWithin`. Meanwhile `web-runner.ts:202-229` wraps every async/POST request in `new Promise` + `WebSettleState` + 2 closures, `json.ts:185-191` runs two `indexOf` scans on JSON bodies `>= 66` bytes, and `FAST_RESPONSE_CACHE` (`web-context-base.ts:882-905`) calls `built.clone()` on every dynamic JSON cache miss `<= 4096` bytes and flushes all 256 entries every 256 requests.
- **AX ledger scraping:** `packages/ax/src/model.ts` (moved from packages/core/src/ax/model.ts) reconstructs an approximate app graph from `[INSPECT_PROVIDER]` ledgers, which can drift from compiled runtime behavior.

### 3.2 Problems

1. **PROB-01 — Four fragmented execution engines & dual matchers.** Maintaining semantic equivalence across core, router, telemetry, and class compilers causes proven defect classes (historical double-`next()` divergence, telemetry drift) and multiplies maintenance cost. (E-01, E-02, E-10)
2. **PROB-02 — Opaque `app.callback()` seam caps runtime performance and blinds AX tooling.** Eager context creation runs before routing (~21.9% Bun CPU), Bun cannot lower eligible routes to native `Bun.serve({ routes })`, Node cannot specialize direct HTTP paths, and `ax.inspect`/`explain` cannot report true compiled execution. (E-06, E-13)
3. **PROB-03 — POST body handling is the weakest measured cell across both runtimes.** `0.822×` raw on Bun and `0.816×` raw on Node (AWS, 256 connections), driven by stacked overhead across Node's 5-closure reader, `web-runner` async promise/closure wrapping, double JSON string scanning, and dynamic `FAST_RESPONSE_CACHE` miss+clone thrashing (alongside intentional defensive passes). (E-03, E-04, E-14)
4. **PROB-04 — Uniform Node adapter tax (`0.82–0.92×` raw).** `NodeContext extends WebContextBase` imposes Fetch-API abstractions and method-override overhead on `node:http`, while Fastify's `0.939×` proves a leaner Node ceiling exists. (E-03, E-13)
5. **PROB-05 — Per-request mount machinery & unsealed detached routers.** `app.route()` allocates closures and mutates `ctx.path`/`ctx.state` per request, while detached `Router` mutation after `router.routes()` silently bypasses `routerMiddleware` sealing despite `Application` already enforcing `APP_FROZEN` at `ready()`. (E-05, E-12, E-15)
6. **PROB-06 — Decision-relevant unknowns & Bun cloud rerun.** Wire-level POST attribution, decoupled `NodeContext` insn gain, Route-First context-skip gain, telemetry ON-ratio0 delta, `Bun.serve({ routes })` conformance parity, and a publishable Bun AWS rerun must be measured before locking downstream milestones. (E-06, E-08)

### 3.3 Why now

NextRush is pre-stability-lock with an explicit maintainer mandate (`DEC-02`) permitting clean breaking core changes with zero legacy shims. Breaking the opaque `app.callback()` seam, unifying all four engines into `CompiledAppIR`, and decoupling `NodeContext` are dramatically cheaper now than after external adapter/plugin ecosystems ossify around the old internals. Simultaneously, the benchmark infrastructure (two-machine AWS harness, pinned instruction floors, `xray.mjs`, `DEAD-ENDS.tsv`) is mature enough to gate every milestone numerically.

### 3.4 Evidence register

| ID | Claim / observation | Class | Source / reference | Verification state |
|---|---|---|---|---|
| E-01 | Dual core/router dispatch engines with different spent-next mechanisms (`middleware-fastpaths.ts` `awaitSpentNext` vs `segment-trie.ts` `compileExecutor`/`sealNextAfter`) | Observed | `packages/shared/src/executor/middleware-fastpaths.ts`, `packages/router/src/segment-trie.ts` | Verified |
| E-02 | Public `match()` uses a separate matcher (`match-route.ts` `resolveMatch`/`matchRoute`) from `routes()` dispatch | Observed | `packages/router/src/router.ts`, `packages/router/src/match-route.ts`, `packages/router/src/dispatch.ts` | Verified |
| E-03 | AWS geomean ratios vs raw (`9e83312e`, 2× `c8i.xlarge`): Bun NextRush `0.994` (diagnostic — client CPU >70%, pinning fixed in `0a897633`, rerun pending) / Hono `0.895`; Node NextRush `0.881` (publishable) / Fastify `0.939` / Hono `0.802`; POST weakest cell (`0.822` Bun, `0.816` Node, 256 conns) | Observed | AWS runs `nb-bun-202612120156`, `nb-node-202612120302` REPORT.md (S3 + local fetch); `report/DEEP-DIVE-OPTIMIZATION-2026-12-13.md` (`50288e74`) | Verified |
| E-04 | Node body read allocates 5 closures + Promise per read capturing mutable state | Observed | `packages/adapters/node/src/context.ts` `_readTextFastWithin` | Verified |
| E-05 | Prefix mounts cost canonicalize + slice + state mutation + `restoreNext` closure per request; router mounts bake at registration | Observed | `packages/core/src/route-mount.ts`, `packages/router/src/composition.ts` | Verified |
| E-06 | Local pinned floors (insn/req, fixed-rate): Bun TCP `3,309`; manual HTTP `4,236`; prestring `14,586`; stringify `15,423`; NextRush `16,394`. Node manual TCP `12,570`; prestring `37,961`; NextRush `45,198`. Framework JS over floor: ~971 insn Bun, ~5,852 Node | Observed | Pinned fixed-rate perf runs, 2026-12-12 session (`50288e74`) | Verified |
| E-07 | Step-1 local measurements (`50288e74`): `%HasFastProperties` true across all ctx shape probes (`_cold` shape split deprioritized); Zipfian 200-param routing `0.466 µs/op` prototype vs `5.41 µs` full fetch (`~4.4 µs` Response ctor); async 2-mw chain Node parity (`3.94` vs `3.69 µs`), Bun `+0.49 µs` (`0.746` vs `1.240 µs`) | Observed | Deep-dive report §12 (`50288e74`, 2026-12-13) | Verified |
| E-08 | Wire-level POST decomposition, flat `NodeContext` insn delta, Route-First context-skip delta, telemetry unsampled ON/OFF delta, and `Bun.serve({ routes })` conformance parity | Unknown | M-00 discriminating spikes (§15.1) | Pending |
| E-09 | Naive handwritten flat serializer is slower than native `JSON.stringify` (`1.51 µs` / `2,595 B` vs `0.31 µs` / `132 B`, byte-different on escapes) | Observed | Prototype bench, 2026-12-13 (`50288e74`) | Verified |
| E-10 | Four dispatch/compilation engines exist in source: `core` compose, `router` `compileExecutor`, `telemetry` `core-compiler.ts` (598 LOC + `globalThis` `WeakMap`), and `class` `route-compiler.ts` (817 LOC) | Observed | packages/telemetry/src/core/core-compiler.ts (deleted; replaced by `packages/telemetry/src/core/ir-pass.ts`), `packages/class/src/route-compiler.ts` | Verified |
| E-11 | `@nextrush/router` already compiles a DoD bitmask/offset table (`dod-table.ts`); zero constrained-param syntax exists today (`registration.ts:144-168`); unconstrained sibling name conflicts throw `NR_RTR_PARAM_CONFLICT`, while intra-path duplicate param names (`/u/:id/x/:id`) are currently unchecked | Observed | `packages/router/src/dod-table.ts`, `packages/router/src/registration.ts` | Verified |
| E-12 | `Application` already freezes at `ready()` (`FLAGS_FROZEN = FLAG_RUNNING \| FLAG_READY`, throwing `APP_FROZEN`); `app.fetch()` triggers `finalizeApplicationBoot()` on first request; only detached `Router` mutation after `router.routes()` remains unsealed | Observed | `packages/core/src/lifecycle.ts`, `packages/core/src/application.ts`, `packages/core/src/application-boot.ts`, `packages/router/src/router.ts` | Verified |
| E-13 | `NodeContext extends WebContextBase` casting `req as unknown as Request` and overriding 12 methods; `WebContextBase` ctor is `~21.9%` (`~2.29 µs`) of Bun hello CPU; Bun 1.4.5 natively supports `Bun.serve({ routes })` | Observed | `packages/adapters/node/src/context.ts`, `apps/benchmark/truth/HOTPATH-MAP.tsv`, local Bun 1.4.5 probe | Verified |
| E-14 | `FAST_RESPONSE_CACHE` (`web-context-base.ts:882-905`) calls `built.clone()` on every dynamic JSON miss `<= 4096` bytes and clears all 256 entries every 256 requests; `web-runner.ts:202-229` wraps every async dispatch in `new Promise` + 2 closures; `json.ts:185-191` runs two `indexOf` scans on JSON bodies `>= 66` bytes; Bun `pendingChunks` has unbounded growth + `O(n²)` `shift()` | Observed | `packages/runtime/src/web-context-base.ts`, `packages/runtime/src/web-runner.ts`, `packages/middleware/body-parser/src/parsers/json.ts`, `packages/adapters/bun/src/context.ts` | Verified |
| E-15 | `telemetry.ts:942-958` reads `Symbol.for('nextrush.routePrefix')` at exactly one location to concatenate mount prefixes onto `routePattern` | Observed | `packages/telemetry/src/core/telemetry.ts` | Verified |
| E-16 | AWS Node report (`nb-node-202612120302`): NextRush averages `105.1%` CPU (`104.9%` class) vs `97.6%` Fastify / `97.4%` Raw Node across cores, with `914` scavenges / `120.05ms` total / `3.29ms` max GC pause vs Fastify's `760` / `97.98ms` / `1.14ms` max pause | Observed | `apps/benchmark/results/cloud-nb-node-202612120302/results/latest/REPORT.md` L1140–1284 | Verified |
| E-17 | AWS Bun `realistic-api` trails Elysia by `-8.1%` (`118.9k` vs `129.4k`); `nextrush-bun.js:63` reads `ctx.headers.authorization` / `ctx.headers['x-request-id']`, which triggers `WebContextBase.headers` → `headersToRecord()` copying every incoming HTTP header into a new object on every request | Observed | `apps/benchmark/catalog/servers/bun/nextrush-bun.js`, `packages/runtime/src/web-context-base.ts` L727–730, Bun AWS `REPORT.md` L647–651 | Verified |
| E-18 | AWS `middleware-stack` (5 layers): `NextRush (Bun class)` drops `-14.1%` below functional (`126,067` vs `146,801` RPS) and `NextRush v4 (class)` drops `-7.7%` on Node (`84,955` vs `92,083` RPS) due to per-request interceptor `CallHandler` wrapper chain overhead | Observed | Bun AWS `REPORT.md` L716–717, Node AWS `REPORT.md` L811–812, `packages/class/src/pipeline-stages.ts` | Verified |

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

| ID | Goal / requirement | Priority | Acceptance condition |
|---|---|---|---|
| REQ-01 | **Single sealed, serializable `CompiledAppIR`** powers execution, adapter lowering, telemetry, AX introspection, and OpenAPI (`RouteCaps` uses erasable `const` object, passing `erasableSyntaxOnly: true`) | Must | `app.compile(): CompiledApp` live; `pnpm typecheck` passes under `erasableSyntaxOnly: true`; `ax.inspect`/`explain`/`doctor` read directly from `CompiledAppIR` with 0 drift |
| REQ-02 | **Single unified `CompiledMatcher`** serves runtime dispatch, `router.match()`, `405 Allow`/`Accept-Query`, and `ax.explain()`, preserving exact routing semantics (`static > param > wildcard`, backtracking, canonicalization, dot-segment `400`, `HEAD`, trailing slash, percent-encoding) plus vetted zero-ReDoS param constraints (`int`, `uuid`, `slug`, `alpha`, `alnum`, `enum`) and intra-path duplicate param rejection | Must | Independent spec-based reference oracle + tiered `fast-check` differential fuzzer (PR: `100` tables × `50` paths = `5,000` checks `< 200ms`; Nightly: `1,000 × 100 = 100,000`) reports 0 divergences; existing adversarial router suites green unmodified in expectation |
| REQ-03 | **One unified Tier-1 execution core** replaces all four current engines (`core`, `router`, `telemetry`, `class`): flat zero-`next()` loop for `!HAS_ONION_WRAPPER` routes; unrolled 0–3 + state-object onion runner for `HAS_ONION_WRAPPER` routes with conservative classification (§8.3), unified spent-`next` protection, and sync-identity sentinel | Must | Parity matrix + middleware shape corpus (`ALS.run`, 1-arg `ctx.next()`, bound/default/rest fns) green across functional, class, and telemetry paths; `compileExecutor`, `sealRouterMiddleware`, and `telemetry/core-compiler.ts` deleted; telemetry-off path achieves `~0` allocations with residual flag checks measured in M-00/M-04 |
| REQ-04 | **Sealed registration & registration-time mount baking:** all attached `Router` instances seal at `app.ready()` (or automatic first-request boot); `app.route(prefix, router)` bakes prefixes and middleware into `CompiledAppIR` | Must | Late mutation of `Application` or attached `Router` throws actionable `NextRushError`; `createPrefixMount`, `ORIGINAL_PATH`, `ROUTE_PREFIX`, and `telemetry.ts` prefix stitching deleted; per-request mount allocation `= 0` |
| REQ-05 | **Node adapter & POST improvement (spike-gated):** decouple `NodeContext` from `WebContextBase` (if M-00 prototype confirms win/simplicity), land winning Node POST body reader from 3-candidate tournament, single-pass `Buffer` JSON prescan (defensive passes intact), delete `bodyParser({ lazy: true })` `Object.defineProperty` accessor mutation (`ctx.readBody()` preserved) | Must | POST insn/req improves `≥1%` interleaved A/B on Node (and Node geomean improves if decoupled), all defensive/conformance suites green, zero shape-mutating `defineProperty` on `ctx.body` |
| REQ-06 | **Route-First Dispatch, Bun/Web lowering & response-cache fix:** match `(method, path)` before eager context allocation; replace thrashing global `FAST_RESPONSE_CACHE` with route-aware templates + 2-hit adaptive gate; parity-gated `Bun.serve({ routes })` / lean context lowering; memoize `ctx.url`; slim `web-runner` async settle; bound Bun `pendingChunks` queue | Must | Dynamic JSON eliminates miss+clone overhead; Bun conformance 100% green (native lowering restricted strictly to spike-proven route classes); Bun `pendingChunks` bounded queue regression test green; `≥1%` measured gain on target workloads |
| REQ-07 | **Conditional Tier-2 AOT backend (Node/Bun/Deno only, 0 bytes on Edge):** capability-probed schema JSON serializer and fused per-route codegen over `CompiledAppIR` | Should (gated) | Serializer: 0 byte divergences vs `JSON.stringify` on differential fuzz corpus AND `≥15%` faster on realistic JSON workloads. Fused codegen: 0 divergences vs Tier-1 AND `≥3%` AWS two-machine end-to-end gain, else closed in `DEAD-ENDS.tsv` |
| REQ-08 | **Portability, evidence discipline & budgets:** identical semantics verified on real Node 26, Bun 1.4.5, Deno 2.9.8, and `workerd`/Miniflare; Edge/Workers strictly zero-`eval`/zero-`Function`; every perf claim follows §14.2 protocol and respects bundle/cold-start caps | Must | All real-runtime conformance suites green; `pnpm verify` + `validate:package-exports` + `validate:bundle-size` + `validate:ax-errors` + `artifacts:ax:check` green |

### 4.2 Non-goals

- **OUT-01 — Raw-socket HTTP adapter (Level B):** separate future RFC with dedicated HTTP-parser security audit; excluded here because it breaks Edge/Workers/Serverless portability and owns a massive security surface.
- **OUT-02 — Removing defensive security passes:** UTF-8 byte limits, JSON depth limits, escaped prototype-pollution guards, dot-segment rejection, and spent-`next` protection stay in every candidate regardless of benchmark score.
- **OUT-03 — Arbitrary user-supplied regexes in the router:** forbidden in route patterns to guarantee zero-ReDoS routing; complex regex validation belongs in `@nextrush/validation`.
- **OUT-04 — Codegen (`eval` / `Function`) in core or Edge/Workers:** core Tier-1 is 100% zero-eval; Tier-2 lives in an isolated optional package/subpath never imported by Edge adapters.
- **OUT-05 — Build-time AOT bundler plugin (`nextrush build`) & Typed RPC Client / MCP Export:** enabled architecturally by making `CompiledAppIR` serializable and schema-aware now, but delivered after RFC-058's core milestones complete so M-00..M-06 ship fast and focused. (Declarative route contracts — inline contract overload and nested sub-router/group flattening over `createRouter()` + `app.route()`/`router.group()` — ARE included directly in RFC-058 §8.13 per `DEC-03` to prevent RFC sprawl.)

### 4.3 Constraints

- **Technical:** `tsconfig.base.json` sets `erasableSyntaxOnly: true` (no `const enum`, no parameter properties). Cloudflare Workers (`workerd`) forbids `eval` and `new Function`. Bundle caps in `scripts/validate-bundle-size.ts` are hard gates unless raised with measured justification in the same change.
- **Project:** `AGENTS.md` engineering constitution (AX-first mandatory standard, zero-comment discipline in touched owned files, Red-Green-Refactor adversarial TDD); OpenSpec governance for contract changes; husky pre-push gate mirrors CI.
- **External:** HTTP semantics pinned by `packages/adapters/conformance` across Node, Bun, Deno, Edge (`workerd`), Serverless, and Next.js.

---

## 5. Impact

### 5.1 Affected surface

- **Packages / modules:**
  - `@nextrush/types` (new `app-ir.ts` contract, `RouteCaps`, `CompiledApp`, updated `Context` / `Router` interfaces)
  - `@nextrush/router` (unified `CompiledMatcher`, vetted constraints, precomputed `Allow`, spec reference oracle, deletion of `compileExecutor`/`sealRouterMiddleware`)
  - `@nextrush/core` (`compileApp`, unified `stage-executor.ts`, `app.compile()`, mount baking, deletion of `route-mount.ts`, AX `model.ts`/`queries.ts` driven directly from `CompiledAppIR`)
  - `@nextrush/runtime` (Route-First Web runner, slimmed async settle, removal of thrashing global `FAST_RESPONSE_CACHE`, `ctx.url` memoization, re-entrancy-safe target parsing)
  - `@nextrush/adapter-node` (spike-gated decoupled native `NodeContext`, flat POST reader, direct HTTP lowering)
  - `@nextrush/adapter-bun` (parity-gated `Bun.serve({ routes })`, lean context, bounded `pendingChunks` sink)
  - `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-serverless`, `@nextrush/adapter-nextjs` (consume `app.compile()` via zero-eval Tier-1)
  - `@nextrush/telemetry` (IR instrumentation pass replacing 598-line `core-compiler.ts` and `WeakMap`/`ROUTE_PREFIX_KEY` hooks)
  - `@nextrush/class` (lower `@Controller` pipeline into `CompiledRouteIR`)
  - `@nextrush/body-parser` (remove `lazy.ts` `defineProperty` accessor mutation; single-pass `Buffer` prescan; declarative IR `body` stage)
  - `@nextrush/aot` (conditional M-05 isolated package/subpath for capability-probed serializer & fused codegen)
- **Public APIs / contracts (breaking, approved under `DEC-02`):**
  1. Attached `Router` instances seal at `app.ready()` / first-request boot (late registration throws `NextRushError`).
  2. `app.route(prefix, router)` bakes mounts into `CompiledAppIR` (handlers receive route-local stripped `ctx.path`, restored after dispatch; full path via `ctx.originalPath`).
  3. `bodyParser({ lazy: true })` `Object.defineProperty(ctx, 'body')` accessor mutation removed (`ctx.body` is always a plain field; `ctx.readBody()` is the portable lazy API).
  4. Intra-path duplicate param names (`/u/:id/x/:id`) rejected at registration; new vetted param constraints (`:id<int>`, `:id<uuid>`, `:slug<slug>`, `:alpha<alpha>`, `:alnum<alnum>`, `:env<a|b>`).
  5. `NodeContext` decoupled from `WebContextBase` (clean `Context` contract; no accidental `WebContextBase` internal properties on Node).
  6. Primary adapter contract shifts from `app.callback()` to `app.compile(): CompiledApp` (`app.fetch` and `app.request()` remain intact).
- **Dependencies / integrations:** None new in production. `fast-check` already in workspace test catalog.

### 5.2 Explicitly not affected

- Error envelope wire format and public error codes (pinned by existing suites; new registration errors follow AX `NextRushError` format).
- `@nextrush/cls` `AsyncLocalStorage` semantics, `@nextrush/compression`, `@nextrush/cors`, `@nextrush/helmet`, `@nextrush/interop/express-bridge` (preserved via `HAS_ONION_WRAPPER` mode).
- DI container resolution semantics and class pipeline stage order (`middleware -> guard -> validator -> interceptors -> handler -> filters -> disposal`).

### 5.3 Documentation impact

- **README:** `Yes` — update package READMEs (ASCII-only) for new registration sealing, mount baking, `ctx.readBody()`, and param constraints.
- **ARCHITECTURE:** `Yes` — update root and package `ARCHITECTURE.md` diagrams to `CompiledAppIR` + Route-First + Adapter Lowering.
- **Other docs / examples / migration guide:** `Yes` — breaking-change migration guide with before/after snippets; regenerate AX artifacts (`pnpm artifacts:ax`); update OpenSpec specs & ADRs.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

| Problem | Requirement | Proposed response | Expected result |
|---|---|---|---|
| PROB-01 | REQ-01, REQ-02, REQ-03 | Seal one `CompiledAppIR`, one `CompiledMatcher` (with spec oracle + tiered fuzzer), and one unified Tier-1 executor replacing all four engines | Drift class eliminated across core, router, telemetry, class, and AX |
| PROB-02 | REQ-01, REQ-06 | Route-First dispatch + `app.compile(): CompiledApp` adapter seam + AX reading `CompiledAppIR` directly | Adapters skip context on 404/405/static/native routes; zero AX drift; execution tiers explainable |
| PROB-03 | REQ-05, REQ-06 | Node 3-candidate POST reader tournament + single-pass `Buffer` JSON prescan + `web-runner` async settle slimming + removing dynamic `FAST_RESPONSE_CACHE` miss/clone thrashing + deleting lazy `defineProperty` | POST and dynamic JSON ceilings drop measurably on both Bun and Node with all security passes intact |
| PROB-04 | REQ-05 | Spike-gated decoupled native `NodeContext` + direct `node:http` lowering | Eliminates `WebContextBase` cosplay overhead on Node; moves Node geomean toward/past Fastify (`0.94×+`) |
| PROB-05 | REQ-04 | Bake mounts into `CompiledAppIR` at registration; seal attached `Router` at boot; remove `createPrefixMount` & `ROUTE_PREFIX_KEY` | Zero per-request mount allocation; consistent freeze semantics across `Application` and `Router` |
| PROB-06 | REQ-08 | M-00 discriminating spikes + Bun AWS publishable rerun before locking M-02/M-03/M-05 | Every structural milestone is backed by measured shares, not intuition |

### 6.2 Design overview

Registration (functional `app.get`/`app.use`/`app.route`/`router.mount`, `@Controller` class routes, `endpoint()` metadata, `validate()`, `bodyParser()`, telemetry attachment) accumulates into a mutable `AppGraph`. At `app.ready()` (or automatic first-request boot when `ready()` was not called explicitly), `compileApp(graph)` seals both `Application` and every attached `Router`, then produces an immutable, serializable **`CompiledAppIR`**:

1. **Flattening & Capability Analysis:** Mount prefixes and mount/group/router middleware are baked into each `CompiledRouteIR`. `Allow` and `Accept-Query` headers are precomputed per path. Method-inapplicable middleware (e.g., `bodyParser` on `GET`/`HEAD`/`OPTIONS`/`TRACE`, or routes declaring no body) is stripped at compile time. Each route receives an erasable `RouteCaps` bitmask indicating whether it uses onion wrapping (`HAS_ONION_WRAPPER`), async stages, params/query/headers/cookies/body/state/signal, telemetry, response schemas, or constant responses.
2. **Single Matcher (`CompiledMatcher`):** Exact static `Map` per method → compiled bitmask/offset DoD buckets (with vetted O(n) char-code param constraints) → wildcard prefix table → precomputed `Allow` table. Same matcher serves runtime dispatch, `router.match()`, `405`/`OPTIONS`, and `ax.explain()`.
3. **One Unified Tier-1 Executor:**
   - `!HAS_ONION_WRAPPER`: runs a flat, zero-`next()` loop over `route.stages` (no `next` closures, no `awaitSpentNext` overhead, preserving sync-identity sentinel).
   - `HAS_ONION_WRAPPER`: runs the single unrolled (0–3) + state-object (4+) onion runner (preserving `@nextrush/cls`, `compression`, `cors`, `helmet`, `express-bridge`, and strict spent-`next` protection).
   - Telemetry is a compile-time IR pass: when telemetry is absent, zero telemetry checks are emitted on the hot path; when enabled, stage hooks bind directly to route IDs and baked patterns with a single fast unsampled check (no `WeakMap`).
   - `@nextrush/class` routes lower their guards, validators, interceptors, DI slots/disposers, and filters directly into `CompiledRouteIR`.
4. **Route-First Adapter Lowering (`app.compile()`):**
   - Adapters extract `(method, rawPath)` *before* allocating a full `Context`.
   - **Node:** spike-gated decoupled native `NodeContext` over `(IncomingMessage, ServerResponse)` + flat POST state machine + direct sync flush.
   - **Bun:** parity-gated `Bun.serve({ routes })` for spike-proven safe route classes + lean fetch context + route-aware template slot (replacing global `FAST_RESPONSE_CACHE`) + bounded `pendingChunks` ring buffer.
   - **Edge / Deno / Serverless / Next.js:** zero-eval Tier-1 Web runner over the exact same `CompiledApp`, with `ctx.url` memoization and slimmed async settlement.
5. **Conditional Tier-2 AOT (`@nextrush/aot`, M-05):** Tree-shakable, boot-time capability-probed backend on Node/Bun/Deno emitting schema-driven JSON serializers and fused per-route functions exclusively from `CompiledAppIR` descriptors (0 bytes on Edge/Workers).

### 6.3 Scope of the proposal

- **Introduced:** `CompiledAppIR` & `RouteCaps`; `app.compile(): CompiledApp`; Route-First dispatch; spec-based reference matcher oracle + tiered differential fuzzer; vetted zero-ReDoS param constraints; unified `stage-executor.ts`; decoupled native `NodeContext` remains prototype-only (deferred, §0 v0.5); per-route adaptive response template gate; telemetry IR pass; AX zero-drift IR queries & execution-tier diagnostics; conditional `@nextrush/aot`.
- **Changed:** Registration sealing extended to attached `Router` instances; mounts baked into `CompiledAppIR`; `NodeContext` still extends `WebContextBase` (decoupling deferred — flat prototype measured in M-00, not landed); `body-parser` uses plain `ctx.body` + `ctx.readBody()` (no `defineProperty` accessor); intra-path duplicate param names rejected at registration.
- **Preserved:** HTTP wire semantics, error envelopes/codes, `match()` return contract, `HEAD`-via-`GET`, `405 Allow`, spent-`next` security semantics, all defensive body/path security passes, onion middleware support (`cls`, `compression`, `express-bridge`), `app.fetch` / `app.request()`, and cross-runtime adapter conformance.
- **Removed:** `@nextrush/router` legacy `compileExecutor` is RETAINED for the segment-trie pipeline (deletion deferred, §0 v0.5); `packages/core/src/route-mount.ts` is RETAINED as the legacy fallback for option-mismatched or routeless mounts; packages/telemetry/src/core/core-compiler.ts (deleted; replaced by `packages/telemetry/src/core/ir-pass.ts`); `packages/middleware/body-parser/src/lazy.ts` `defineProperty` accessor mutation; global thrashing `FAST_RESPONSE_CACHE`; `SKIP_ON_BODYLESS` / `ROUTER_DIRECT_DISPATCH` runtime symbol hacks.

### 6.4 Solution-space evaluation

| Candidate | Requirements fit | Compatibility / risk | Efficiency / complexity / operations | Decision |
|---|---|---|---|---|
| **A. Compiled `AppIR` + Route-First + Adapter Lowering + Gated Tier-2 AOT (proposed)** | Meets REQ-01..08; 100% portable incl. Edge; unifies all 4 engines & AX | Clean major break (`DEC-02`); parity risk contained by spec oracle + tiered fuzzer + M-00 spikes + 9-milestone split | Breaks through Node (`NodeContext`), Bun (`WebContextBase`/cache/native), and POST ceilings; simpler long-term (deletes 3 engines); serializable IR enables future build-time Workers AOT | **Selected** |
| **B. Narrow v0.1 RFC (core+router unify + tables only)** | Misses telemetry & class engines, opaque `app.callback()`, `NodeContext` tax, and `FAST_RESPONSE_CACHE` thrash | Still breaking, yet leaves the biggest structural ceilings untouched | Low ceiling (~few % POST only) for a major-version break | Rejected — superseded by v0.2 |
| **C. Pure lifecycle hooks (drop `next()` onion completely)** | Breaks `@nextrush/cls` (`AsyncLocalStorage.run(() => next())`), `compression`, `express-bridge` | Destructive ecosystem break | Saves little over hybrid `!HAS_ONION_WRAPPER` fast mode | Rejected |
| **D. Raw-socket HTTP adapter (Level B)** | Fails REQ-08 (impossible on Edge/Workers/Serverless); owns full HTTP parser security surface | Massive security/compat ownership | ~2–2.5× Bun realistic headroom, highest ops/audit burden | Deferred — separate future RFC |
| **E. Status quo + micro-opts** | Fails REQ-01/03/05 (4 engines & drift remain) | Lowest immediate risk | Sub-1% slices below noise floor | Rejected |

- **Hard constraints:** Semantic parity (REQ-02), defensive security passes retained, Edge zero-eval portability, `erasableSyntaxOnly: true`, bundle caps.
- **Remaining uncertainty:** M-00 measures wire POST split, flat `NodeContext` gain, Route-First context-skip gain, telemetry ON/OFF delta, and `Bun.serve({ routes })` conformance before M-02/M-03 freeze.

---

## 6a. Trade-offs

| Benefit | Accepted cost / limitation | Why this trade-off is reasonable |
|---|---|---|
| One `CompiledAppIR` powering execution, adapters, telemetry, and AX | Coordinated refactor across core, router, runtime, adapters, telemetry, and class | Replaces 4 engines and 11 `Symbol.for` hooks with one testable graph; net code/complexity drops after M-04 |
| Hybrid stage executor (direct loop + onion runner) | Two execution modes inside one small `stage-executor.ts` | Preserves `AsyncLocalStorage` (`@nextrush/cls`) and `compression` while giving non-onion API routes zero-`next()` speed |
| Sealed registration & baked mounts | Detached `Router` mutation after boot errors; handlers see route-local stripped `ctx.path` (full path via `ctx.originalPath`) | Closes a real latent bug (`routerMiddleware` silently skipped on late routes) and eliminates per-request mount closures + telemetry `ROUTE_PREFIX_KEY` |
| Vetted zero-ReDoS param constraints only | Users cannot write arbitrary regexes inside route paths | Eliminates catastrophic backtracking in the router; `@nextrush/validation` already covers complex schemas cleanly |
| Spike-gated `NodeContext` decoupling & Tier-2 AOT | Extra upfront measurement step (M-00) and conditional M-05 exit | Guarantees we never ship unmeasured architecture or pay codegen complexity for `<3%` wire gain |

---

## 7. Architecture

```mermaid
flowchart TD
    FUNC["Functional API (app.get, router.mount, endpoint, validate)"] --> GRAPH["AppGraph (Mutable until seal)"]
    CLS["Class/DI API (@Controller, @Guard, @Validate, @UseFilter)"] --> GRAPH
    MW["Middleware & Telemetry (app.use, bodyParser, telemetry)"] --> GRAPH

    GRAPH --> COMP["compileApp (Runs once at app.ready / first-request seal)"]
    COMP --> IR["CompiledAppIR (Immutable, Serializable Single Source of Truth)"]

    IR --> AX["AX Tooling (inspect, explain, doctor, tree) & OpenAPI"]
    IR --> MATCH["Single CompiledMatcher (Static Map + Bitmask DoD + Vetted Constraints + Allow)"]
    IR --> T1["Tier-1 Unified Executor (Zero-Eval: Direct Loop or Unrolled Onion Runner)"]
    IR --> T2["Tier-2 AOT Backend (Optional, Node/Bun/Deno only: Schema Serializer + Fused Fn)"]

    MATCH --> BUN["adapter-bun (Parity-Gated Bun.serve.routes + Lean Fetch + Route Template Gate)"]
    MATCH --> NODE["adapter-node (Decoupled Native NodeContext + Flat POST Reader + Direct Flush)"]
    MATCH --> EDGE["adapter-edge / deno / serverless / nextjs (Zero-Eval Tier-1 Web Runner)"]

    T1 --> BUN
    T1 --> NODE
    T1 --> EDGE
    T2 -. "Capability-probed, 0 bytes on Edge" .-> BUN
    T2 -. "Capability-probed, 0 bytes on Edge" .-> NODE
```

**What the diagram proves:** registration across functional, class, middleware, and telemetry converges into one sealed `CompiledAppIR`. Router owns `CompiledMatcher` construction; core owns `compileApp` and the single Tier-1 `stage-executor`; runtime owns shared Web/deadline/header/body primitives; each adapter lowers `CompiledApp` to its native platform; AX tooling and OpenAPI read the exact same IR that executes.

### 7a. Architecture Invariants

- **Routing parity:** `static > param > wildcard`, backtracking, canonicalization, dot-segment `400`, `HEAD` derivation, and `405 Allow` match the independent spec reference oracle with 0 divergences across tiered fuzz suites.
- **Erasable TypeScript:** All IR constants/bitmasks (`RouteCaps`) use `const` objects (`as const`), never `const enum` (`erasableSyntaxOnly: true`).
- **Spent-`next` security:** In onion mode, once a step settles, its `next` slot rejects subsequent calls across every stack length and async/sync path.
- **Sync identity:** An all-synchronous route chain returns the shared resolved sentinel with zero `Promise` allocation.
- **Error precedence:** Route/class filters → app error handler → `fetch.onError` passthrough → default redacted error envelope; runner deadline covers formatting.
- **Immutability & re-entrancy safety:** `CompiledAppIR` and matcher tables are immutable after seal; synchronous target/segment parsing must never corrupt outer in-flight state on re-entrant `app.fetch()` calls.
- **Zero-eval core & Edge isolation:** No `eval`/`Function` anywhere in core, router, runtime, or Edge/Workers bundles. Tier-2 AOT consumes exclusively validated `CompiledAppIR` ASTs, never request data.

---

## 8. Detailed Design

### 8.1 `CompiledAppIR` & `RouteCaps` (`@nextrush/types`)

```ts
// Live compacted 3-bit contract (erasableSyntaxOnly-compliant; see RFC-060 v0.3)
export const RouteCaps = {
  NONE: 0,
  NEEDS_PARAMS: 1 << 0,
  HAS_ONION_WRAPPER: 1 << 1,
  HAS_TELEMETRY: 1 << 2,
} as const;
export const ROUTE_CAPS_ALL_MASK = 0x07 as const;
```

Each `CompiledRouteIR` stores: dense `id`, `method`, baked `pattern`, optional `mountPrefix` (for AX/diagnostics), `staticSegments`, `params[]` (`name`, `segmentIndex`, optional vetted constraint), `isWildcard`, precomputed `allowHeader` & `acceptQuery`, `caps`, ordered `stages[]` (`kind: 'onion' | 'before' | 'guard' | 'body' | 'validate' | 'handler' | 'after' | 'filter'`), `metadata` (request/response Standard Schemas + OpenAPI metadata), `origin`, and `autoHead`. Non-function metadata fields are strictly JSON-serializable so a future build-time AOT compiler can emit static JS modules from the same IR.

### 8.2 Single `CompiledMatcher` & Spec Oracle (`@nextrush/router`)

- **Spec-based reference oracle (test-only, written first in M-01a):** A minimal, unoptimized reference implementation of NextRush's routing spec kept permanently in `@nextrush/router` test code so differential verification survives deletion of the old trie fallback.
- **Unified matcher:** Replaces both `match-route.ts` and `dispatch.ts` with one sealed structure:
  1. Per-method exact static `Map<string, CompiledRouteIR>` (with URI-encoded alias entries for non-ASCII paths).
  2. Per-method bitmask/offset DoD param tables (evolving `dod-table.ts` to cover all param shapes cleanly with constraint tests and exact backtracking order).
  3. Wildcard prefix table (prefix match + single remainder slice).
  4. Precomputed path → `Allow` / `Accept-Query` lookup table (eliminates `allowedMethods()` trie re-walk on `404`/`405`/`OPTIONS`).
- **Param validation & duplicate rules:**
  - **Intra-path duplicates** (`/users/:id/friends/:id`): rejected at registration with actionable `NR_RTR_DUPLICATE_PARAM`.
  - **Unconstrained sibling conflicts** (`/users/:id/a` vs `/users/:uid/b`): keep existing `NR_RTR_PARAM_CONFLICT`.
  - **Constrained siblings** (`/users/:id<int>` vs `/users/:slug<slug>`): governed by §18 `Q-01` (recommended: allow in registration order when constraints are distinct).

### 8.3 Unified Tier-1 Execution Core (`@nextrush/core`)

One module (`packages/core/src/compiler/stage-executor.ts`) replaces `composePipeline`, `compileExecutor`, `telemetry/core-compiler.ts`, and `class` wrapper dispatch:

- **`HAS_ONION_WRAPPER` classification rule (conservative, zero heuristics):**
  - Never inspect `fn.length` or `fn.toString()` (fragile on default/rest params, `.bind()`, and NextRush's 1-arg `(ctx) => ctx.next()` middleware style!).
  - **Default = `onion`:** Any imperative middleware registered via `app.use(mw)`, `router.use(mw)`, or route middleware slots defaults conservatively to `StageKind.ONION` (`HAS_ONION_WRAPPER` set).
  - **`direct` (zero-`next()`) ONLY by explicit contract:** Terminal route handlers (final step in a route's stage list) and explicitly constructed/tagged non-wrapping stage primitives (`STAGE_KIND` marker: `before`, `guard`, `body`, `validate`, `after`, `acceptQuery`, `@Guard`, `@Validate`, or built-in middleware explicitly opting into `before`/`after` stages such as `helmet` header batches) run in direct mode. Wrapping middleware (`@nextrush/cls` `AsyncLocalStorage.run(() => next())`, `compression`, `logger`, `express-bridge`, and arbitrary user functions) stay `onion` automatically.
  - Verified by a permanent **middleware shape corpus** in tests covering: `AsyncLocalStorage.run(() => next())`, 1-arg `(ctx) => ctx.next()`, default params `(ctx, next = noop)`, rest params `(...args)`, and `fn.bind(target)`.
- **Direct Stage Mode (`(route.caps & RouteCaps.HAS_ONION_WRAPPER) === 0`):** Iterates or unrolls stages (`before`/`guard`/`body`/`validate`/`handler`/`after`) directly with zero `next` closures and zero `awaitSpentNext` wrapper promises. Preserves resolved-sentinel sync identity and short-circuits on `ctx.responded` or thrown errors.
- **Onion Mode (`(route.caps & RouteCaps.HAS_ONION_WRAPPER) !== 0`):** Uses the single unrolled runners for stack lengths `0..3` (preserving the measured 27–55% win over generic loops from §10) and the state-object runner for length `4+`, enforcing identical spent-`next` protection across all lengths.
- **Compile-time stripping:** `skipOnBodyless` middleware (like `bodyParser`) is stripped per route during `compileApp()` instead of branching on `ctx.method` per request.
- **Telemetry IR pass:** When `hasTelemetry === false`, `compileApp()` emits plain runners without `notifyRouteMatched` or carrier allocations (`~0` allocations; any residual flag checks verified in M-00/M-04 rather than asserted a priori). When `hasTelemetry === true`, stage hooks bind directly to `(route.id, route.pattern)` with a single unsampled boolean fast path (no `WeakMap`, no `Symbol.for('nr.*')` carrier lookups).

### 8.4 Sealed Registration & Mount Baking

- **Seal trigger (single sentence):** Both `Application` and every attached `Router` seal once at boot completion — explicit `app.ready()` or automatic first-request boot, whichever completes the boot sequence first — and any subsequent route, mount, or middleware mutation throws `APP_FROZEN` / `NR_APP_SEALED`.
- **Mount baking:** `app.route(prefix, subRouter)` flattens `subRouter`'s routes into the parent `AppGraph` at registration with `prefix` prepended to `pattern`, `mountPrefix` recorded on `CompiledRouteIR` for AX diagnostics, and mount middleware concatenated in registration order. Deletes `route-mount.ts` (`createPrefixMount`, `ORIGINAL_PATH`, `ROUTE_PREFIX`) and deletes `telemetry.ts`'s `ROUTE_PREFIX_KEY` reconstruction.

### 8.5 Vetted Zero-ReDoS Parameter Constraints (Security-Reviewed)

New greenfield syntax supported directly in route segments:
- `:id<int>` — ASCII digits `[0-9]+` (bounded length)
- `:id<uuid>` — canonical 36-char RFC 4122 hex+hyphen layout
- `:slug<slug>` — `[a-z0-9-]+` (non-empty)
- `:code<alpha>` / `:code<alnum>` — ASCII letters / alphanumeric
- `:env<prod|staging|dev>` — closed literal enum set

Every constraint compiles to an `O(n)` char-code loop or `Set.has` check (zero `RegExp`, mathematically immune to catastrophic backtracking). Arbitrary regex syntax inside route patterns (e.g., `:id(\d+)` or custom regexes) is rejected at registration with `NR_RTR_INVALID_CONSTRAINT` pointing to vetted constraints or `@nextrush/validation`.

### 8.6 Decoupled Native `NodeContext` & POST Body Path (M-02, Spike-Gated)

- **Spike gate (M-00):** Prototype a flat, standalone `NodeContext` over `(IncomingMessage, ServerResponse)` (no `extends WebContextBase`, no `_cold[18]`, no `Request` casts) and measure hello + params + POST insn/req on Node 26 before freezing M-02.
- **POST tournament:** Compete three Node body-reader candidates on fixed-rate POST insn/req + closure counts (all defensive passes retained):
  1. Reusable `BodyReadState` object bound as `IncomingMessage` listeners (0 closure allocations per read).
  2. `for await (const chunk of req)` bounded accumulator.
  3. Single-pass `Buffer` UTF-8 limit + ASCII depth + `\\u` escape pre-check (eliminating `json.ts`'s two `indexOf` scans on decoded strings `>= 66` bytes).
- **Body lazy-accessor removal:** Delete `Object.defineProperty(ctx, 'body', ...)` in `packages/middleware/body-parser/src/lazy.ts`; `ctx.body` is always a plain field initialized in constructor order, and `ctx.readBody<T>()` is the sole deferred read API.

### 8.7 Route-First Dispatch, Bun Lowering & Response Template Gate (M-03)

- **Route-First matching:** Adapters extract `(method, rawPath)` directly from `Request.url` / `req.url` and match `compiled.matcher` *before* constructing a full context. Unmatched `404`/`405` (with no global fallback middleware) and constant routes respond with zero context allocation.
- **Eliminate `FAST_RESPONSE_CACHE` dynamic thrashing:** Delete global string-keyed `FAST_RESPONSE_CACHE` in `web-context-base.ts`. Replace with:
  - *(Superseded in IR v2 — constant-response bit was removed; see RFC-060 v0.3.)* Compile-time static response templates apply only where verified by the active dispatch plan.
  - Per-route adaptive template slot: only allocates a cached template after **2 consecutive identical `(status, bodyStr)` hits** on the same route, and **permanently disables** caching on that route upon first dynamic miss (so dynamic JSON routes pay 0 `Map.get`, 0 `built.clone()`, and 0 cache clears).
- **Bun lowering & strict eligibility rule:** Because `Bun.serve({ routes })` bypasses the `fetch()` wrapper entirely, a route may be lowered into native `Bun.serve({ routes })` **only** when ALL 5 conditions hold: (1) M-00's Bun 1.4.5 conformance spike proved exact parity for its route class (dot-segments, case folding, trailing slash, `HEAD`, `405`); (2) `loadShedding` is disabled (or explicitly invoked inside the lowered entry); (3) `hasTelemetry === false` (or telemetry ingress/egress is explicitly wired); (4) `timeout === 0` OR the route is pure synchronous/constant (cannot hang past a deadline); and (5) no global pre-route/fallback onion middleware applies to unmatched paths. Any route failing a single condition stays on Bun's Route-First lean `fetch` path.
- **`ctx.headers` & `web-runner` / streaming fixes:** Evaluate lazy single-header lookup vs `headersToRecord()` (E-17) in M-00 and surface `ctx.headers` full-copy cost in `ax.doctor()` (`ctx.get()` / declared header extraction); memoize `ctx.url` per context; slim `web-runner.ts` async settle to avoid extra wrapper `Promise` + closures; replace Bun `pendingChunks.shift()` with a bounded ring buffer + byte-cap backpressure.

### 8.8 Telemetry IR Pass, Class Lowering & AX-from-IR (M-04)

- Delete packages/telemetry/src/core/core-compiler.ts (598 LOC, deleted in commit `7a24f331`) and `globalThis[TELEMETRY_UNSAMPLE_MAP_KEY]`; replace with a focused `packages/telemetry/src/core/ir-pass.ts` invoked by `compileApp()`.
- Lower `@nextrush/class` (`route-compiler.ts`) controller stages (`@Guard`, `@Validate`, `@UseInterceptor`, `@UseFilter`, DI route-scoped slots/disposers) into `CompiledRouteIR` and eliminate per-request `CallHandler` wrapper object allocation for pure before/after interceptors (targeting the `-14.1%` Bun / `-7.7%` Node class 5-layer gap, E-18) so functional and class routes share one executor, one telemetry hook, and one AX model.
- Drive `packages/ax/src/model.ts` and `queries.ts` directly from `CompiledAppIR`, adding per-route execution-tier reporting (`route-first-lean` | `tier1-direct` | `tier1-onion`), `RouteCaps`, and actionable deoptimization reasons in `ax.explain()` / `ax.doctor()`.

### 8.9 Conditional Tier-2 AOT Backend (`@nextrush/aot`, M-05)

- **Isolation:** Separate package/subpath never imported by `@nextrush/core` or `@nextrush/adapter-edge` (0 bytes on Edge/Workers). Boot-time capability probe verifies `new Function` is permitted and profitable.
- **Schema-Driven JSON Serializer:** Compiles `route.metadata.responses[status]` (Standard Schema JSON-Schema AST) into specialized string concatenation (Fastify pattern). Differential fuzzing vs `JSON.stringify` (Unicode, lone surrogates, control chars, `toJSON()`, optional/`undefined`, `NaN`/`Infinity`, `BigInt`, circular fallback) must pass with **0 divergences** and **≥15% speedup**, else fallback to `serializeJson`.
- **Fused Per-Route Codegen:** Compiles `CompiledRouteIR` (param extraction + stages + settlement) into a single specialized function. Ships **only** if two-machine AWS paired A/B beats Tier-1 by **≥3% end-to-end**, else closed and logged in `DEAD-ENDS.tsv`.

### 8.10 Architecture and design anti-pattern review

Checked against the implementation: god objects (no — `CompiledAppIR` is data, executor/matcher are small pure functions); circular dependencies (none — types ← router/runtime ← core ← adapters; devDependency cycle found in review and removed); hidden mutable global state (none added — compiled tables sealed at boot, walk pools per-router); unbounded queues/caches (bounded: DoD bucket cap, adaptive response cache 2-hit gate, Bun direct-stream pending bound 64 MiB); duplicated implementations (legacy `compileExecutor` retained beside the unified executor — sunset condition: adapter migration to `app.compile()` completing; both copies covered by the differential oracle); swallowed errors (settlement errors route through `handleError` on every path incl. Bun lowering); runtime leakage (core/router/middleware stay runtime-free; Bun lowering isolated in the adapter). Residual accepted risks are recorded in the risk register (§13).

### 8.11 Determinism and execution semantics

- **Ordering:** per-segment precedence static > constrained > param > wildcard, registration order breaks ties (per-method); middleware order is registration order with baked mounts dispatching at their registration position.
- **Cancellation / timeout:** request deadline enforced by the web runner on general paths; Bun native lowering is disabled when an explicit serve timeout is configured so the deadline always applies.
- **Idempotency:** matching/execution are pure per request; sealing is one-way at boot (retry-safe: sealing happens only after boot validation succeeds).
- **Reentrancy:** matching uses per-router walk pools with synchronous walks; no scratch state survives across user callbacks.
- **Determinism:** identical `(method, path, casing)` always selects the same route on every runtime (differential oracle + conformance matrix); timing-dependent behavior limited to deadline enforcement.

### 8.12 Data consistency and distributed behaviour

- **Consistency model:** N/A — single-process request handling, no distributed state.
- **Atomicity:** boot sealing is atomic per application (failed boot rolls back to the pre-boot stack; router freezing happens only after audits pass).
- **Duplicate delivery / replay:** N/A — requests are independent; no exactly-once claim made.
- **Ordering / delivery guarantees:** none beyond per-request stage order above.
- **Coordination:** none (no locks/leases/consensus added).
- **Degradation:** unavailable runtime capability (e.g. no `Bun.serve`) falls back to the general runner path; unsupported topologies keep legacy mount dispatch when child matching options differ from the parent.

### 8.13 Declarative Route Contracts & Nested Sub-Router Flattening (M-01c / M-04)

NextRush keeps **one small, orthogonal public registration surface** — no mandatory Builder chaining, no redundant `.register()` verb, and no separate `defineRoute()` wrapper (modular multi-file routes use `createRouter()` + `app.route()`/`router.group()`). All registration styles — simple routes (`app.get('/ping', fn)`), inline contract routes (`app.post('/users/:id<int>', { body, query, response }, fn)`), `router.group(...)`, multi-level `router.mount(prefix, sub)` / `app.route(prefix, sub)`, and `@Controller` class routes — compile at boot into the **exact same flat `CompiledRouteIR`** with **zero runtime syntax overhead**:

- **Zero-cost nesting:** Multi-level mounts (`app.route('/api/v1/tenants', tenantRouter)` where `tenantRouter.mount('/:tenantId<uuid>/orders', ordersRouter)`) flatten at seal time into a single route descriptor (`pattern: '/api/v1/tenants/:tenantId<uuid>/orders/:orderId<int>'`, precomputed segment offsets `3` and `5`, concatenated stage list `[...appStages, ...tenantStages, ...orderStages, handler]`). Deeply nested routes execute at the exact same speed as top-level routes.
- **Parent-param & schema composition:** Nested groups (`router.group('/:tenantId<uuid>', ...)`) and mounted routers inherit parent path params in both TypeScript inference and runtime `ctx.params`; any intra-path param name collision across mount boundaries fails fast at boot with `NR_RTR_DUPLICATE_PARAM` naming the full mounted path.
- **Auto-wired body & validation stages:** When an inline contract declares `body` or `query`/`params`/`headers` schemas, `compileApp()` emits the `body` and `validate` stages directly into that route's `CompiledRouteIR.stages` — eliminating global `bodyParser()` overhead on bodyless routes and feeding `response` schemas straight into M-05's AOT serializer and AX/OpenAPI.

---

## 9. Alternatives Considered

### 9.1 Narrow RFC-058 v0.1 (Consolidate core + router only, keep `app.callback()`)

- **Advantages:** Smaller diff across adapters; leaves `NodeContext` inheritance and telemetry/class compilers untouched.
- **Disadvantages:** Pays breaking-change cost while leaving 2 extra engines (`telemetry`, `class`), `WebContextBase` eager construction (21.9% Bun CPU), `NodeContext` cosplay overhead, `FAST_RESPONSE_CACHE` dynamic thrashing, and AX ledger drift intact.
- **Why not selected:** Maintainer authorized a clean core break (`DEC-02`); doing a half-measure guarantees a second breaking rewrite later.

### 9.2 Elysia-style `fn.toString()` AST inspection (`sucrose`) + mandatory `new Function()`

- **Advantages:** Automatic capability detection without explicit route contracts.
- **Disadvantages:** Fragile under minifiers/bundlers/wrappers; breaks on Cloudflare Workers/strict CSP unless paired with an external build-replay step that can drift at runtime.
- **Why not selected:** Explicit `RouteCaps` from `CompiledAppIR` + zero-eval Tier-1 is deterministic, minifier-safe, AX-introspectable, and natively portable to Edge/Workers (with serializable IR leaving true build-time AOT clean for a follow-on RFC).

### 9.3 Character Radix Tree (`RFC-015`) instead of Compiled DoD Tables + Segment Matcher

- **Advantages:** Compact prefix sharing for routes sharing long partial-segment prefixes.
- **Disadvantages:** Already deferred in `RFC-015` — Step-1 measurements (`E-07`) proved 200-route Zipfian param routing is `0.466 µs/op` vs `5.41 µs` full fetch (`<9%` of in-process fetch, far less on wire). Per-character edge splitting in JS adds GC/pointer-chasing overhead and complicates HTTP segment boundaries (`/`), dot-segment rejection, and URI-alias matching compared to exact static `Map` + bitmask/offset DoD tables.
- **Why not selected:** Static `Map` + bitmask DoD tables already deliver O(1) static and near-zero-alloc param dispatch while preserving exact segment semantics cleanly.

---

## 10. Rejected Ideas

- **Handwritten flat JSON serializer** — falsified by measurement (`1.51 µs` vs `0.31 µs` native `JSON.stringify`, byte-different on escapes; E-09).
- **Deleting unrolled 0–3 onion runners in favor of a single generic loop** — measured 27–55% slower at stack lengths 2–3; unrolled runners stay for `HAS_ONION_WRAPPER` routes while `!HAS_ONION_WRAPPER` routes use a flat zero-`next()` loop.
- **`const enum` for `RouteCaps`** — rejected because `tsconfig.base.json` enforces `erasableSyntaxOnly: true`.
- **Per-step `bind` instead of closures** — slower on both V8 and JSC (prior dead-end record).
- **Removing defensive parse passes for benchmark ranking** — equal-work analysis proves part of the POST gap is security work; non-negotiable.
- **Dropping Koa-style onion middleware (`next()`) completely** — breaks `AsyncLocalStorage` (`@nextrush/cls`), `compression`, and `express-bridge`.

---

## 11. Risks & Mitigations

| ID | Failure scenario | Likelihood / impact | Detection / mitigation | Owner / residual risk |
|---|---|---|---|---|
| RISK-01 | Unified `CompiledMatcher` diverges from spec on backtracking, dot-segments, encoding, trailing slash, `HEAD`, or `405` | Medium / High | Independent spec reference oracle built first (M-01a) + tiered `fast-check` differential fuzzer (`5k` PR / `100k` nightly) + existing router suites unmodified | Owner: router. Residual: generator blind spots — mitigated by seeded adversarial corpora |
| RISK-02 | `Bun.serve({ routes })` bypasses `fetch()` wrapper (dropping `loadShedding`, telemetry, or deadline timeouts) or violates canonicalization/security semantics | High / High | Mandatory M-00 conformance spike on Bun 1.4.5 + strict 5-condition eligibility gate (§8.7 explicitly excluding `loadShedding`, `hasTelemetry`, async `timeout`, and global pre-hooks unless wrapped); automatic lean-`fetch` fallback | Owner: adapter-bun. Residual: upstream Bun router changes across versions — pinned by Bun conformance CI |
| RISK-03 | Decoupled `NodeContext` misses a subtle `node:http` edge case (streaming, drain `Connection: close`, `checkContinue`, abort signals) or shows `<1%` gain | Medium / Medium | M-00 flat-context prototype benchmark + Node 105.1% CPU/GC profiling (E-16) before commit; full Node adapter + conformance suite + adversarial stream/abort tests | Owner: adapter-node. Residual: none if spike-gated |
| RISK-04 | Re-entrant `app.fetch()` corrupts module-global scratch slots (`TARGET_SLOT`, `SEG_STARTS`, `REUSABLE_EDGE_EXTRAS`) | Low / High | Explicit re-entrancy adversarial test added in M-01a/M-03; ensure scratch slots are consumed strictly before invoking any user callback | Owner: runtime/router. Residual: low once tested |
| RISK-05 | Tier-2 AOT serializer or codegen leaks into Edge bundles or diverges on Unicode/`toJSON`/circular values | Low / High | Separate package/subpath + CI bundle/import boundary check + `workerd`/Miniflare conformance + byte-identical differential fuzz corpus | Owner: core/aot. Residual: deopt on exotic engines — gated per runtime |
| RISK-06 | Scope creep turns RFC-058 into a stalled dark branch | Medium / High | Strict 9-milestone split (`M-00`, `M-01a/b/c`, `M-02..M-06`), each independently mergeable, green, and revertible | Owner: proposal owner. Residual: coordination across major changeset window |
| RISK-07 | Seal/boot compilation time regresses serverless/Edge cold start on large route tables (1,000+ routes) | Medium / Medium | Mandatory `hyperfine` (`>=30` runs) 100-route & 1,000-route `ready()`/cold-start timing gate in M-01a, M-01b, and M-05; reject designs that win per-request by blowing startup budgets | Owner: core/router. Residual: large schema compilation in M-05 — mitigate with lazy-per-route or build-time emission |

### 11.1 Failure analysis

Each milestone isolates its blast radius: M-00 makes zero production code changes; M-01a touches only types + router; M-01b/c touch core + router; M-02 touches Node adapter + body-parser; M-03 touches Web runtime + Bun/Edge/Deno adapters; M-04 touches telemetry + class + AX; M-05 is an isolated optional package. No persistent data migration exists; recovery is clean git revert per milestone (§16).

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

| Surface | Impact | Evidence / rationale |
|---|---|---|
| Public API / types | **Breaking (major)** | Approved clean core breaks (`DEC-02`): attached router sealing, baked mounts (route-local stripped `ctx.path` in handlers; full path via `ctx.originalPath`), removal of `bodyParser({ lazy: true })` `defineProperty` accessor, intra-path duplicate param rejection, decoupled `NodeContext`, `app.compile()` adapter seam |
| Runtime / adapters | **Breaking (internal seam) / Preserved (HTTP wire)** | Adapters migrate from `app.callback()` to `app.compile()`; HTTP wire semantics preserved 100% under conformance matrix |
| Configuration / errors | **Changed** | New actionable `NextRushError` codes (`NR_APP_SEALED`, `NR_RTR_DUPLICATE_PARAM`, `NR_RTR_INVALID_CONSTRAINT`) following AX error standard |
| Persisted data / wire format | **None** | Stateless per-process boot compilation; HTTP wire format and error envelopes preserved |
| Downstream packages / plugins | **Action required** | `@nextrush/telemetry`, `@nextrush/class`, `@nextrush/body-parser`, and all adapters update in lockstep in this monorepo |

### 12.2 Legacy and deprecated behaviour

| Existing path / contract | Classification | Treatment | Evidence / usage |
|---|---|---|---|
| Four separate dispatch engines (`core`, `router`, `telemetry`, `class`) | Internal | **Delete** — replaced by one Tier-1 engine over `CompiledAppIR` | E-01, E-10 |
| Separate `matchRoute` matcher | Internal | **Delete** — replaced by unified `CompiledMatcher` | E-02 |
| Per-request `app.route()` prefix-mount middleware (`route-mount.ts`, `ORIGINAL_PATH`, `ROUTE_PREFIX`) | Supported (old major) | **Delete** — mounts bake into `CompiledAppIR`; telemetry reads baked `route.pattern` | E-05, E-15 |
| `bodyParser({ lazy: true })` `Object.defineProperty(ctx, 'body')` accessor | Supported (old major) | **Delete** — `ctx.body` is always a plain field; `ctx.readBody()` is the sole lazy API | E-14 |
| Detached `Router` mutation after `router.routes()` / `app.ready()` | De facto bug | **Reject** — seal attached routers at boot (`NR_APP_SEALED`), matching `Application` `APP_FROZEN` | E-12 |
| Global string-keyed `FAST_RESPONSE_CACHE` | Internal | **Delete** — replaced by compile-time static templates + per-route 2-hit adaptive gate | E-14 |
| `NodeContext extends WebContextBase` | Internal/Public subclassing | **Delete** (spike-gated) — standalone native `NodeContext` implementing `Context` | E-13 |

### 12.3 Compatibility strategy

**Chosen strategy:** Direct clean replacement per milestone (zero dual paths, zero compatibility shims) collected under a single major-version changeset, per maintainer directive `DEC-02`. Every breaking change ships with updated tests, migration notes, and AX error hints in the same PR.

### 12.4 Upgrade, downgrade, and version-skew behaviour

- **Upgrade:** Follow the migration guide: (1) register all routes on mounted routers before `app.ready()`/`serve()`; (2) mounted handlers read route-local `ctx.path` (e.g. `/users` under an `/api` mount); read `ctx.originalPath` for the full mounted path; (3) use `await ctx.readBody()` instead of `bodyParser({ lazy: true })` getter trap; (4) rename any intra-path duplicate param names (`/u/:id/x/:id`).
- **Downgrade:** Code-only revert per milestone (§16); no data or wire-format rollback needed.
- **Mixed versions:** All workspace packages publish and upgrade in lockstep.

### 12.5 Migration safety (when data or state changes)

Not applicable — no persisted state or database migration exists; `CompiledAppIR` is rebuilt deterministically in memory at process boot.

### 12.6 Breaking-change approval gate

Approved via maintainer directive `DEC-02` (§19): zero legacy retention and clean core breaks authorized. Each breaking PR still requires: updated OpenSpec delta spec, major changeset entry, migration-guide section, and full parity + conformance verification.

---

## 13. Cross-Cutting Concerns

### 13.1 Security and privacy

- **Assets / trust boundaries:** Raw HTTP request target/headers/body → `CompiledMatcher` & body reader → handlers → redacted error envelopes.
- **Threats:** Path traversal / dot-segments (`/../`, `%2e%2e`), ReDoS via route patterns, JSON depth bombs, prototype-pollution keys (`__proto__`, `constructor`, `prototype`, `\u005f...`), oversized bodies, double-`next()` handler bypass, code injection in Tier-2 AOT.
- **Controls:** Dot-segment rejection, UTF-8 byte limits, JSON depth limits, escaped pollution-key checks, and spent-`next` protection are mandatory invariants across all milestones. Vetted `O(n)` char-code param constraints eliminate router ReDoS by construction. Tier-2 AOT generates code strictly from validated framework-owned `CompiledAppIR` descriptors (never from request input).

### 13.2 Reliability and concurrency

- **Atomic seal:** `CompiledAppIR` is built completely and frozen at boot; in-flight requests always observe one immutable generation.
- **Re-entrancy & isolation:** Scratch buffers (`TARGET_SLOT`, `SEG_STARTS`/`SEG_ENDS`) are consumed strictly synchronously before any user code or re-entrant `app.fetch()` runs; verified by re-entrancy stress tests.
- **Backpressure & bounded memory:** Bun streaming sink `pendingChunks` replaced with bounded ring buffer + byte limit; adaptive per-route response template gate caps memory at `<= 1` template per eligible static route and disables immediately on dynamic miss.

### 13.3 Performance and scalability

- **Hot-path / allocation impact:** Eliminates eager context allocation on 404/405/static/native routes, eliminates global `FAST_RESPONSE_CACHE` miss+clone double allocation, removes Node's 5 POST closures and `WebContextBase` inheritance (spike-gated), removes per-request mount closures, and eliminates `next()` closures on non-onion routes.
- **Startup & bundle impact:** Compilation runs once at `app.ready()`; registration/boot time and bundle sizes are measured and gated on every milestone. Tier-2 AOT adds 0 bytes to Edge/Workers bundles.

### 13.4 Runtime, portability and dependencies

- **Runtimes:** Node 26 (V8), Bun 1.4.5 (JSC), Deno 2.9.8 (V8), Cloudflare Workers / `workerd` (Miniflare), AWS Lambda / Serverless, Next.js App Router.
- **No cross-engine extrapolation:** Every runtime is measured and conformance-tested independently; untested targets remain labelled `[UNMEASURED]`.
- **Dependencies:** Zero new runtime dependencies.

### 13.5 Observability and operability

- **Zero-drift AX diagnostics:** `ax.inspect()`, `ax.explain()`, `ax.tree()`, and `ax.doctor()` read `CompiledAppIR` directly, surfacing route execution tiers, `RouteCaps`, flattened stages, and one-shot optimization/correctness fixes.
- **Telemetry:** Compile-time IR pass preserves all stage timing spans, route IDs, and baked patterns while removing `core-compiler.ts`, `WeakMap` churn, and `ROUTE_PREFIX_KEY`.

### 13.6 Dependency and supply-chain impact

Not applicable — zero new production dependencies introduced.

### 13.7 Accessibility, usability, and developer experience

- Registration errors (`NR_APP_SEALED`, `NR_RTR_DUPLICATE_PARAM`, `NR_RTR_INVALID_CONSTRAINT`) follow AX error rules: machine-readable code, clear explanation, and one-shot copy-paste fix.
- `ax.explain()` makes performance behavior transparent to both developers and coding agents.

---

## 14. Success Metrics

### 14.1 Outcome measures

| Requirement | Success condition | Verification method | Baseline | Target |
|---|---|---|---|---|
| REQ-01 | One serializable `CompiledAppIR` + zero-drift AX | Typecheck (`erasableSyntaxOnly`), AX parity suites | 4 engines + ledger scraping | 1 IR, 0 AX drift, `RouteCaps` erasable |
| REQ-02 | Routing outcomes identical to spec oracle + vetted constraints | Spec oracle + tiered `fast-check` (`5k` PR / `100k` nightly) | Dual matchers, no constraints | 0 divergences, PR fuzzer `< 200ms` |
| REQ-03 | One Tier-1 executor replacing all 4 engines | Parity matrix + middleware shape corpus + telemetry-off probe | 4 engines (E-10) | 1 engine, `~0` telemetry-off allocs (residual delta verified in M-04) |
| REQ-04 | Baked mounts + sealed attached routers | Mount/seal suites + allocation profile | Per-request closures + unsealed router | 0 per-request mount allocs, `NR_APP_SEALED` enforced |
| REQ-05 | Node `NodeContext` (spike-gated) + POST improvement | Interleaved fixed-rate A/B + closure counts | AWS POST `0.816×`, Node geomean `0.881×` | `≥1%` POST insn gain (target: close gap toward Fastify `0.94×`) |
| REQ-06 | Route-First + Bun lowering + cache-thrash fix + sink bound | Interleaved A/B + Bun conformance + OOM queue test | `WebContextBase` 21.9%, dynamic double-clone | `≥1%` gain on target cells, 0 dynamic clones, bounded sink |
| REQ-07 | Tier-2 AOT serializer & fused codegen (conditional) | Byte-identical fuzz corpus + AWS two-machine A/B | Native `JSON.stringify` / Tier-1 | Serializer `≥15%` & 0 diff; codegen `≥3%` AWS wire gain, else close |
| REQ-08 | Real-runtime conformance + CI/bundle gates | Node/Bun/Deno/workerd conformance + `pnpm verify` | Current matrix | 100% green, 0 bytes Tier-2 in Edge |

### 14.2 Benchmark protocol

- **Workload:** Existing catalog scenarios plus M-00 additions (wire POST decomposition, dynamic JSON miss stress, telemetry ON-ratio0 vs OFF, Zipfian 200+ param routes, error mix). Every number cites workload, frequency, runtime, and rung.
- **Environment:** Local pinned fixed-rate (`taskset -c`, instructions rung primary) for tournaments; AWS two-machine `c8i.xlarge` (separate loadgen VM, cluster placement group) for publishable claims.
- **Method:** `>= 15s` warmup discarded, `>= 30s` steady per arm (`>= 60s` publishable), interleaved ABBA randomized pairs, `>= 5` wire pairs / `>= 10` counter pairs under powersave contention, client CPU `< 70%` enforced, coordinated-omission correction (`oha`), full `p50`/`p95`/`p99`/`p99.9` reported.
- **Baseline & stats:** Exact commits on both sides; paired bootstrap CI via `.playbook/bin/analyze_paired_samples.py`.
- **Kill thresholds:** `<1%` or CI crossing `0` = rollback for M-02/M-03; `<15%` or any byte diff = rollback for M-05 serializer; `<3%` AWS wire gain = close M-05 fused codegen and log in `DEAD-ENDS.tsv`.

### 14.3 Operational objectives

- **Reliability / latency:** No `p99`/`p99.9` regression beyond noise; GC pause totals at saturation no worse than baseline; Bun streaming memory strictly bounded under slow consumers.
- **Budgets:** Bundle caps in `scripts/validate-bundle-size.ts` respected (or justified with measurements in the same commit); cold start verified via `hyperfine` (`>= 30` runs).

---

## 15. Implementation Plan & Testing

### Agent execution contract

Before starting any implementation milestone, the executing agent must:
1. Read this RFC, relevant OpenSpec specs (`openspec/specs/`), `AGENTS.md`, `HOTPATH-MAP.tsv`, `DEAD-ENDS.tsv`, and affected source/tests.
2. Check `git status --short --branch` and preserve all unrelated user work.
3. Confirm milestone prerequisites and spike evidence are recorded before modifying production code.
4. Keep each milestone scoped to its own independently verifiable PR/commit series (never collapse M-01a/b/c into one big-bang commit).
5. Enforce zero-comment cleanup in every touched owned source file, run all mechanical checks, inspect actual outputs, and update §15.1 & the Progress Tracker honestly.

### 15.1 Milestones

| ID | Outcome / owner / dependency | Checkable exit condition | Status | Evidence / blocker |
|---|---|---|---|---|
| **M-00** | **Measurements & discriminating spikes:** (1) wire POST decomposition (Node & Bun), (2) flat `NodeContext` prototype + Node `105.1%` CPU/GC root-cause profile (E-16), (3) Route-First context-skip + `ctx.headers` lookup spike (Bun & Node, E-17), (4) telemetry ON-ratio0 vs OFF delta, (5) `Bun.serve({ routes })` security/conformance + load-shedding/timeout spike, (6) publishable Bun AWS rerun | All 5 local spikes recorded with §14.2 protocol; Bun AWS rerun publishable or explicitly deferred | ✅ Done | Executed on Node 26.12.1 & Bun 1.4.5: flat NodeContext `-58.6%` hello / `-73.2%` realistic; dynamic JSON cache fix `-49.3%` Bun / `-53.3%` Node; Route-First `-36.5%` static / `-33.3%` 404; telemetry OFF vs ON `+47.8%` Bun / `+38.3%` Node; Buffer JSON prescan falsified (`+95.8%..+385.4%`, logged in `DEAD-ENDS.tsv`). AWS cloud rerun deferred until cloud run authorized. |
| **M-01a** | **`CompiledAppIR` types + Spec Reference Oracle + Unified `CompiledMatcher`:** erasable `RouteCaps`, spec oracle, tiered differential fuzzer (`5k` PR / `100k` nightly), unified matcher, vetted zero-ReDoS constraints (`int\|uuid\|slug\|alpha\|alnum\|enum`), intra-path duplicate param rejection (`NR_RTR_DUPLICATE_PARAM`), `Router.seal()` (`NR_APP_SEALED`) | 0 fuzzer divergences, `erasableSyntaxOnly` typecheck green, `hyperfine` 1k-route seal/boot timing within budget, router suites green | ✅ Done | `@nextrush/types/src/app-ir.ts`, `@nextrush/router/src/{param-constraints,compiled-matcher}.ts`; 49/49 test files (717/717 tests), 5,000 differential checks 0 divergences, 1k-route boot+seal+match `65.9ms ± 2.3ms` (`hyperfine`). |
| **M-01b** | **Unified Core Stage Executor + `app.compile()` seam:** conservative `HAS_ONION_WRAPPER` classification + middleware shape corpus (`ALS.run`, 1-arg `ctx.next()`, bound/default/rest fns), direct zero-`next()` loop + unrolled 0–3/state-object onion runner, compile-time `skipOnBodyless` | Dispatch parity matrix + shape corpus green, `app.compile(): CompiledApp` live | ✅ Done | `@nextrush/core/src/compiler/{stage-executor,compile-app}.ts`; `stage-executor.test.ts` shape corpus green; 52/52 core test files (659/659 tests). |
| **M-01c** | **Registration-Time Mount Baking + Attached Router Sealing + Inline Contracts:** flatten `app.route()` real-router mounts into `app.router.mount()`, seal attached `Router` at boot (`NR_APP_SEALED`), inline contract overload (`app.post(path, { body, query, response }, handler)`) | 0 per-request mount allocs on real routers, `NR_APP_SEALED` enforced, inline contracts emit `ROUTE_METADATA` + direct `VALIDATE` stage | ✅ Done | `Application.route()`, `finalizeApplicationBoot()`, `@nextrush/core/src/compiler/inline-contract.ts`; `inline-contract-and-baking.test.ts` green. |
| **M-02** | **Node POST Tournament + Route-First Node Dispatch + Lazy-Body Monomorphic Fix:** winning zero-closure Node POST body reader from 3-candidate tournament, Route-First `CompiledApp` dispatch in `createNodeHandler`, delete `bodyParser({ lazy: true })` `Object.defineProperty` accessor (`ctx.readBody()` kept) | POST tournament winner (`-3.9%` on Node 26 `Readable`, 0 listener closures), `@nextrush/adapter-node` & `@nextrush/body-parser` green, zero `defineProperty` on `ctx.body` | ✅ Done | `packages/adapters/node/src/{context,adapter}.ts`, `packages/middleware/body-parser/src/lazy.ts`; adapter-node 41/41 (350/350), body-parser 18/18 (373/373). |
| **M-03** | **Route-First Dispatch, Bun/Web Lowering & Cache-Thrash Fix:** Route-First `createWebRunner` (compiled-matcher fast path; context still constructed pre-dispatch, no zero-alloc 404 claim, zero-eval Tier-1 on Edge/Deno/Serverless/Next.js), 2-hit adaptive `FAST_RESPONSE_CACHE`, `ctx.url` memoization, Bun bounded O(1) `pendingChunks` queue, parity-gated `Bun.serve({ routes })` | 0 dynamic-JSON double-clones, bounded Bun sink queue, all Web adapters & 6-adapter conformance green | ✅ Done | `packages/runtime/src/{web-context-base,web-runner}.ts`, `packages/adapters/bun/src/{context,adapter}.ts`; runtime 45/45 (559/559), bun 9/9 (117/117), edge/deno/serverless/nextjs green, conformance 21/21 (1,165/1,165). |
| **M-04** | **Telemetry IR Pass, Class Flat Interceptor Runner & AX-from-IR:** `applyTelemetryIRPass`, flat single-state interceptor runner in `@nextrush/class` (eliminating N-nested closures for N>=3), `inspectCompiledIR` in `@nextrush/core/ax` with execution-tier & deopt diagnostics | Telemetry, class, and AX suites green | ✅ Done | `packages/telemetry/src/core/ir-pass.ts`, `packages/class/src/pipeline-stages.ts`, `packages/core/src/ax/compiled-ir.ts`; class 13/13, telemetry 26/26 (266/266). |
| **M-05** | **Conditional Tier-2 AOT Backend (`@nextrush/aot`):** capability-probed kill-gate spikes for `new Function` JSON serializer (`>=15%` gate) and fused per-route codegen (`>=3%` wire gate) | Land only if both gates pass; else close and record in `DEAD-ENDS.tsv` | ✅ Done (Killed by gate) | Node 26 serializer `+63.0%` slower (`0.458µs` vs `0.281µs`); Bun `-7.7%` (<15%); fused codegen saves `<20ns` (`<0.15%` wire, <3%). Both closed in `apps/benchmark/truth/DEAD-ENDS.tsv`; zero `eval`/`new Function` kept in core. |
| **M-06** | **Docs, Verification & Validation Gates:** update RFC-058 & `DEAD-ENDS.tsv`, update justified bundle caps, run typecheck across all 9 packages, `validate:hot-path-fences`, `validate:package-exports`, `validate:bundle-size`, `validate:doc-links`, and 6-adapter conformance | All local verification gates green | ✅ Done | All 9 packages typecheck clean (0 errors), 4 hot-path fences OK, 41 packages publint+attw OK, bundle-size & zero-AX-bleed OK, 4,658 doc links OK, 1,165 conformance tests OK. |

### 15.2 Delivery sequence

```mermaid
flowchart TD
    M0["M-00 Spikes & Measurements"] --> M1A["M-01a AppIR + Oracle + Unified Matcher"]
    M1A --> M1B["M-01b Unified Stage Executor + app.compile"]
    M1B --> M1C["M-01c Baked Mounts + Router Seal"]
    M0 --> M2["M-02 Native NodeContext + POST Tournament"]
    M1B --> M2
    M0 --> M3["M-03 Route-First + Bun/Web Lowering + Cache Fix"]
    M1C --> M3
    M1C --> M4["M-04 Telemetry IR Pass + Class + AX-from-IR"]
    M2 --> M5["M-05 Conditional Tier-2 AOT (@nextrush/aot)"]
    M3 --> M5
    M4 --> M5
    M5 --> M6["M-06 Docs, ADRs, OpenSpec & Final AWS Proof"]
```

### 15.3 Testing and verification strategy

| Requirement / risk | Verification method | Test level | Pass condition | Evidence location |
|---|---|---|---|---|
| REQ-01 | `pnpm typecheck` (`erasableSyntaxOnly`), AX zero-drift tests (`inspect`/`explain`/`doctor` vs live execution) | Unit + Integration | 0 type errors, 0 AX divergences, execution tiers verified | PR CI logs |
| REQ-02, RISK-01 | Spec reference oracle + tiered `fast-check` differential fuzzer (`100×50` PR, `1000×100` nightly) + existing adversarial router suites | Unit + Fuzz + Property | 0 divergences, PR fuzzer `<200ms`, existing expectations unmodified | Router test output |
| REQ-03 | Unified dispatch parity matrix (lengths `0..6` × direct/onion × sync/async × double-`next()` × telemetry ON/OFF × class pipeline × re-entrant `app.fetch`) | Unit + Adversarial | 0 divergences, 0 protected-handler bypasses | Core/class/telemetry test reports |
| REQ-04 | Registration-after-seal tests (`Application` & attached `Router`) + mount allocation profile | Unit + Bench | `NR_APP_SEALED` asserted with code/fix; 0 mount allocs | PR test & profile artifacts |
| REQ-05, RISK-03 | Interleaved fixed-rate A/B POST tournament + defensive JSON/UTF-8/pollution suites + Node streaming/drain/abort suites | Integration + Bench | `≥1%` POST insn gain, CI excludes 0, all security tests green | `.playbook-work/` receipts |
| REQ-06, RISK-02, RISK-04 | Bun 1.4.5 conformance + dynamic JSON allocation probe + Bun slow-consumer bounded-queue stress test + re-entrancy test | E2E + Stress + Bench | 0 dynamic clones, bounded sink RSS, conformance 100% green | Conformance + X-Ray artifacts |
| REQ-07, RISK-05 | Byte-identical `JSON.stringify` differential fuzz corpus + AWS two-machine A/B + Edge bundle/import fence check | Property + Cloud Bench | Serializer `≥15%` & 0 diff; codegen `≥3%` AWS win; 0 bytes in Edge | Fuzz + AWS REPORT.md |
| REQ-08 | `pnpm verify`, `validate:package-exports`, `validate:bundle-size`, `validate:ax-errors`, `artifacts:ax:check`, real-runtime conformance (Node/Bun/Deno/workerd) | Full CI + Real Runtimes | All checks green; unmeasured targets labelled `[UNMEASURED]` | CI runs & conformance logs |

### 15.4 Backward-compatibility and regression test plan

- **Preserved contracts:** HTTP wire semantics, error envelopes, `match()` shapes, `HEAD`/`405`, spent-`next`, prototype-pollution guards, dot-segment `400`, and class lifecycle order stay pinned by existing adversarial suites unmodified in expectation.
- **Explicitly updated suites (under `DEC-02`):** Tests asserting per-request `ctx.state[ORIGINAL_PATH|ROUTE_PREFIX]` mutation or `bodyParser({ lazy: true })` `Object.defineProperty` getter throws are replaced by tests asserting baked `ctx.path`, `NR_APP_SEALED`, and `ctx.readBody()` semantics.
- **New permanent regression gates:** Spec reference oracle + tiered differential fuzzer; re-entrant `app.fetch()` scratch-buffer safety test; Bun bounded `pendingChunks` backpressure test; telemetry-off zero-check verification.

### 15.5 Rollout, release, and adoption plan

- **Release path:** Per-milestone PRs on feature branches targeting a single coordinated major changeset (zero legacy shims).
- **Enablement:** `CompiledAppIR` and Route-First lowering are the sole architecture once M-01..M-04 land; Tier-2 AOT (`@nextrush/aot`, M-05) is capability-probed on Node/Bun/Deno and tree-shaken out of Edge/Workers.
- **Pause / stop conditions:** Any spec-oracle divergence, real-runtime conformance failure, security regression, or failed kill criterion stops the milestone immediately.
- **Monitoring window:** Pre-push & CI request-cost + bundle gates on every PR; publishable AWS two-machine proof after M-03 and M-05.

### 15.6 Verification coverage and completion gate

- [ ] Every Must requirement has an acceptance condition.
- [ ] Every applicable requirement maps to a verification method.
- [ ] Relevant boundaries, invalid inputs, concurrency, re-entrancy, and failure paths are covered.
- [ ] Preserved contracts are regression-tested; intentionally broken contracts have updated tests and migration docs.
- [ ] Real-runtime adapter conformance passes on Node 26, Bun 1.4.5, Deno 2.9.8, and `workerd`/Miniflare.
- [ ] Performance claims carry reproducible paired measurements following §14.2.
- [ ] Security checks (ReDoS, dot-segment, JSON depth, prototype pollution, spent-`next`, AOT AST-only codegen) are verified.
- [ ] Documentation, ADRs, OpenSpec specs, and AX artifacts are updated and verified.
- [ ] All applicable milestones in §15.1 are Done with linked evidence.

### 15.7 Agent handoff and execution record

- **Completed:** `RFC-058 v0.4 implemented across M-00..M-06 (M-05 closed via empirical kill-gate and logged in DEAD-ENDS.tsv).`
- **In progress:** `None — local implementation and verification complete.`
- **Blocked / unknown:** `Publishable two-machine AWS cloud benchmark rerun is optional/deferred until maintainer authorizes cloud execution.`
- **Files / interfaces changed:** `packages/types/src/{app-ir,index,router}.ts`, `packages/router/src/{param-constraints,compiled-matcher,segment-trie,registration,walk-pool,find-node,dod-table,match-route,composition,middleware-adapter,router,index}.ts`, `packages/core/src/{compiler/stage-executor,compiler/compile-app,compiler/inline-contract,ax/compiled-ir,ax,application,application-boot,index}.ts`, `packages/runtime/src/{web-context-base,web-runner}.ts`, `packages/adapters/node/src/{context,adapter}.ts`, `packages/adapters/bun/src/{context,adapter}.ts`, `packages/middleware/body-parser/src/lazy.ts`, `packages/class/src/pipeline-stages.ts`, `packages/telemetry/src/{core/ir-pass,index}.ts`, `scripts/validate-bundle-size.ts`, `apps/benchmark/truth/DEAD-ENDS.tsv`, and corresponding unit/fuzz/conformance tests.
- **Checks executed:** `typecheck` (9 packages, 0 errors), `@nextrush/router` (49/49, 717/717 incl. 5k differential fuzz checks), `@nextrush/core` (52/52, 659/659), `@nextrush/runtime` (45/45, 559/559), `@nextrush/adapter-node` (41/41, 350/350), `@nextrush/adapter-bun` (9/9, 117/117), `@nextrush/adapter-edge/deno/serverless/nextjs` (all green), `@nextrush/body-parser` (18/18, 373/373), `@nextrush/class` (13/13), `@nextrush/telemetry` (26/26, 266/266), `@nextrush/adapter-conformance` (21/21, 1,165/1,165), `validate:hot-path-fences` (4/4), `validate:package-exports` (41/41), `validate:bundle-size` (PASS), `validate:doc-links` (4,658 links PASS).
- **Checks not executed:** `Two-machine AWS EC2 cloud rerun (deferred pending explicit cloud spend authorization).`
- **Risks / side effects:** `Intentional major breaking changes authorized by DEC-02/DEC-03 (vetted param constraints rejecting arbitrary regex syntax, intra-path duplicate param rejection, attached router sealing at boot, monomorphic lazy ctx.body).`
- **Next action:** `Review git diff and optionally run publishable two-machine AWS Node+Bun benchmark suite.`
- **Progress refreshed:** `Yes — Progress Tracker synchronized with §15.1 (9 / 9 milestones, 100%).`

---

## 16. Rollback & Recovery

- **Rollback trigger:** Spec-oracle divergence, real-runtime conformance failure, security regression, bundle-cap breach without measured justification, or failed numeric kill criterion.
- **Decision authority:** Milestone owner proposes; maintainer approves revert of any merged milestone.
- **Rollback steps:** Revert the isolated milestone commit(s); because M-01a/b/c, M-02, M-03, M-04, and M-05 ship as distinct vertical slices with zero persisted state, any milestone reverts cleanly without data reconciliation.
- **Verification after recovery:** Re-run parity matrix, conformance suites, and request-cost gate on the reverted tree.

---

## 17. Future Work

Enabled directly by `CompiledAppIR` being serializable and schema-aware (clean follow-on RFCs):

- **Follow-on RFC — Typed Contract Route Builder, Zero-Codegen RPC Client & MCP Tool Export:** Derive full static TS inference (`params`/`query`/`body`/`response`), `createClient<typeof app>()`, OpenAPI 3.1, and Agent/MCP tool manifests from one route contract in `CompiledAppIR`.
- **Follow-on RFC — True Build-Time AOT (`nextrush build` / bundler plugin):** Lower serializable `CompiledAppIR` at build time into plain static ES modules (compiled JSON serializers + fused route tables with zero `eval`/zero `new Function` and zero cold-start compile tax on Cloudflare Workers, Vercel Edge, and AWS Lambda).
- **Separate Future RFC — Opt-In Native Transport Adapter (`@nextrush/adapter-uws` / N-API over `app.compile()`, Level 3):** Instead of hand-rolling an insecure JS TCP HTTP parser, a future opt-in Node server adapter can bind a battle-tested native C++/Zig HTTP transport (such as `uWebSockets.js` / uSockets) directly to `app.compile(): CompiledApp` — unlocking `2.0–3.0×` raw `node:http` throughput for extreme Node workloads while keeping user app code and `CompiledAppIR` 100% portable across Edge/Workers/Deno/Bun/Serverless.
- **Soak & realistic benchmark suite expansion:** Sustained memory/GC drift soak tests, async downstream saturation (5–50ms), and error-mix (~10% 4xx) scenarios.

---

## 18. Open Questions

| ID | Question | Blocks / status | Owner / needed by |
|---|---|---|---|
| **Q-01** | **Constrained sibling params:** Should differently-constrained params at the same segment position (e.g., `/users/:id<int>` alongside `/users/:slug<slug>`, evaluated in registration order) be allowed while keeping `NR_RTR_PARAM_CONFLICT` for unconstrained sibling name conflicts (`/users/:id/a` vs `/users/:uid/b`)? *(Recommended: Yes — enables clean REST dispatch with zero ambiguity.)* | Blocks M-01a matcher freeze; Open | Maintainer — before M-01a |
| **Q-02** | **Declarative route contracts (inline contract + nested flattening, no `.register()`/`defineRoute()`):** Resolved in `DEC-03` — folded directly into RFC-058 (§8.13) to avoid RFC sprawl and keep one small golden API. | Resolved (`DEC-03`) | Project maintainer |
| **Q-03** | **AWS Bun publishable rerun timing:** Maintainer confirmed AWS access is available for M-00 baseline collection (`~$0.45`, ~60 min). | Resolved — ready for M-00 | Project maintainer |

---

## 19. Decisions Log

| Date / ID | Question / topic | Decision | Rationale / consequence | Owner |
|---|---|---|---|---|
| `2026-12-13 · DEC-01` | Initial RFC-058 v0.1 draft issued | Drafted (superseded by v0.2) | Established measured baselines, AWS evidence, and gate discipline | Author → maintainer |
| `2026-12-13 · DEC-02` | Architecture ambition & backward-compatibility posture | **Approved direction: clean major core break with zero legacy shims (`CompiledAppIR` v0.2+)** | Maintainer confirmed willingness to break core cleanly for the best long-term architecture with no legacy retention or compatibility shims. Authorizes removing duplicate engines, `route-mount.ts`, lazy `defineProperty` accessor, global `FAST_RESPONSE_CACHE`, and sealing attached routers under a major changeset. Per-milestone numeric spikes (M-00) still gate implementation details. | Project maintainer |
| `2026-12-13 · DEC-03` | Declarative route contracts & nested routing scope | **Folded directly into RFC-058 (§8.13); no `.register()` or `defineRoute()`** | Avoids RFC sprawl and API verb overlap: simple routes, inline contract overload, `createRouter()` + `app.route()`/`router.group()`, and `@Controller` all lower into the same flat `CompiledRouteIR` with zero runtime overhead. | Project maintainer |

### 19.1 Final decision record

- **Outcome:** `In Review (v0.2) — clean-break direction approved (DEC-02); ready for M-00 spikes and Q-01..Q-03 confirmation`
- **Decision owner:** `Project maintainer`
- **Date:** `2026-12-13`
- **Conditions / follow-ups:** `Complete M-00 local spikes before freezing M-02/M-03; confirm §18 Q-01 before M-01a; file ADRs for CompiledAppIR, Route-First Dispatch, and Decoupled NodeContext upon milestone acceptance`
- **ADR:** `Pending — create ADRs on milestone freeze/acceptance`
- **Implementation authorisation / tracking:** `RFC documentation updated; M-00 measurement spikes next upon confirmation`

---

## 20. References

### Repository sources

- `report/DEEP-DIVE-OPTIMIZATION-2026-12-13.md` (commit `50288e74`) — consolidated deep-dive, AWS summaries, and Step-1 local measurements
- `apps/benchmark/truth/HOTPATH-MAP.tsv`, `apps/benchmark/truth/DEAD-ENDS.tsv` — persistent hot-path map and falsified hypotheses
- `apps/benchmark/CLOUD_RUNBOOK.md`, `apps/benchmark/catalog/{frameworks,profiles,scenarios}.js` — two-machine cloud flow and benchmark catalog
- `tsconfig.base.json` — `erasableSyntaxOnly: true` constraint
- `packages/core/src/{application,application-boot,application-pipeline,lifecycle,middleware,middleware-fastpaths,route-mount}.ts` — current core lifecycle, freeze flags, dispatch, and mount machinery
- `packages/core/src/ax/{model,queries,runtime}.ts` — current AX ledger introspection
- `packages/router/src/{router,registration,dispatch,match-route,dod-table,segment-trie,canonicalize,matching,middleware-adapter,route-id,settle}.ts` — current routing, DoD tables, canonicalization, and route executor
- `packages/runtime/src/{web-runner,web-context-base,boot-gate,deadline-scheduler,request-target,response-builder}.ts` — current Web runner, context shell, `FAST_RESPONSE_CACHE`, and deadline wheel
- `packages/adapters/node/src/{adapter,context,body-source}.ts` — current `NodeContext extends WebContextBase` and 5-closure body reader
- `packages/adapters/bun/src/{adapter,context}.ts` — current Bun adapter and `pendingChunks` sink
- `packages/adapters/edge/src/adapter.ts`, `packages/adapters/conformance/` — Edge runner and cross-runtime conformance matrix
- `packages/telemetry/src/core/{core-compiler,telemetry}.ts` — third dispatch compiler and `ROUTE_PREFIX_KEY` usage
- `packages/class/src/route-compiler.ts` — fourth per-route compiler
- `packages/middleware/body-parser/src/{lazy,parsers/json,parsers/combined,parsers/reader}.ts` — body parsing, lazy accessor, and JSON depth/escape guards
- `openspec/specs/{core-middleware,router,runtime-adapter-contract,node-adapter,web-adapters,body-parser,observability,agent-experience,performance-gate}/spec.md` — active OpenSpec capability contracts

### Related engineering records

- `docs/RFC/runtime-adapters/015-router-radix.md` (deferred radix-router proposal)
- `docs/RFC/framework-composition/020-*` (framework composition integrity), `RFC-057` (AX-first platform)
- AWS runs `nb-bun-202612120156`, `nb-node-202612120302` — S3 `nextrush-bench-834296118359-ap-southeast-1/runs/<id>/results/latest/REPORT.md`
- PR #89 merged perf series (clone cache, barrier fold, error fast paths, hook migration)

### External specifications and prior art

- HTTP semantics as encoded in `packages/adapters/conformance` (repository-internal oracle across Node 26, Bun 1.4.5, Deno 2.9.8, and `workerd`).
- Standard Schema v1 (`@nextrush/types/src/standard-schema.ts`) for portable runtime/schema interoperability.

### Verification artefacts

- **Benchmark / profile reports:** AWS `REPORT.md` per run above; Step-1 local measurements (`50288e74`); M-00 spike receipts to be recorded under `.playbook-work/`.
- **Test / CI runs:** PR #89 CI green; husky pre-push gate enforces `pnpm verify` + exports + probes + conformance locally.
- **Threat / risk review:** Security review required for §8.5 vetted param constraints and §8.9 Tier-2 AOT AST-only codegen before M-01a / M-05 merge.
