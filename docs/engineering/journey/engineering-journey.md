# The NextRush Engineering Journey

Frameworks rarely degrade because of one dramatic bug. They degrade one shortcut at a time: an extra allocation left on the hot path, a compatibility alias kept around after everyone forgot why, or a stale comment explaining code that was rewritten three versions ago.

This document is the single consolidated log of how NextRush changes from one version to the next—recording what we tore down, what we built, what broke in testing, and what the benchmarks measured on real runtimes.

---

## Chapters

| Chapter | Scope | Status |
|---|---|---|
| 01 — Making NextRush Smaller, Faster, and Harder to Break | `perf/boot-compiled-di-class` (14 commits + Waves 1–4): boot-compiled DI/Class, `WebContextBase`/`NodeContext` consolidation, DOD + Segment Trie router, `DeadlineScheduler` wheel, HTTP/1.1 & H2 hardening, CoDel load shedding, V8 `<= 100 B` gates, `oha` & `dev-check` measurements | Drafted (2026-12-03) |
| 02 — Silicon-to-Wire Hardening: Bit-Packed Paths, Timing Wheels, and the 95 KB Budget | Waves 1–3 silicon-to-wire audit on `@nextrush/runtime`, `@nextrush/router`, `@nextrush/core`: stride-4 `Int32Array` timing wheel, 256-byte header grammar LUT, bounded XFF walk, `depthMask` trie pruning, Unicode JSON smuggling shield, DoS & 45 s PMU soak verification | Verified (2026-12-03) |
| 03 — Cold Start, Dev Hot-Reload, and POST Wire Throughput | Lazy `Headers` & `@nextrush/stream` loading, in-thread `module.registerHooks` + stat-keyed SWC transform cache + `NODE_COMPILE_CACHE` in `@nextrush/dev`, monomorphic `NodeSettleState` & zero-copy `NodeBodySource` text decode, 95 KB Node bundle gate & cross-adapter parity | Verified (2026-12-03) |
| 04 — Runtime/Adapter Synchronization & Silicon-to-Wire Optimization | Shared runtime primitives (`graceful-shutdown`, `load-shedder`, `text-decoder`, `wait-until`), Cache Line 0 `WebContextBase`, zero-alloc Bun IP tuple, Edge bitflags, Node `utf8ByteLength`/`_readStream`, `body-parser` `indexOf('\\')` gate, PMU & `dev-check` verification | Verified (2026-12-04) |
| 05 — Tier 1 High-Frequency Middleware & Cross-Runtime L2 Header Batching | 4-wave optimization of `@nextrush/timer`, `@nextrush/request-id`, `@nextrush/cors`, `@nextrush/helmet`, `@nextrush/rate-limit` + `SET_TRUSTED_HEADERS` L2 batching (`NodeContext` flat `writeHead`, `BunContext` `Headers` clone, `DenoContext` tuple pairs), `20s` wire soak (`+59.6%` Node RPS, `+43.9%` Bun RPS), `1,049/1,049` conformance | Verified (2026-12-04) |
| 06 — Pre-GA Cleanup & Tier 4 Middleware / Extensions Optimization | Pre-GA cleanup (`cookies`, `csrf`, `security`, `static`), Tier 4 optimizations (`logger` `-87.8%` Node / `-95.7%` Bun, `events` `-92.0%` Node / `-88.5%` Bun, `template` `-28.8%` Node / `-62.1%` Bun, `health`/`openapi`/`websocket` sync pass-throughs, `express-bridge` `req.cookies`), `100%`-scaled PMU counters, `1,053/1,053` conformance | Verified (2026-12-05) |
| 07 — CLS Storage Engine (`@nextrush/cls`), Core Fastpath, and Class Param Fusion | Decoupled `@nextrush/di` runtime dep (`-91.88 kB`), `ClsNullRecord` + engine-aware cloning, `{ keys }` slotted mode (`UNSET` sentinel, `emptySlotsTemplate.slice()`, `SlottedScope`), `accessor()`, `current()`, `clsMiddleware.slotted`, `{ skip }`, `createClsDecorator`, core `terminalLast` skip, class single-param fusion & 4-key `validated` bag, `-76.4%` L1I misses & `-21..31%` cross-runtime dispatch | Verified (2026-12-06) |
| 08 — AX-First Platform, Milestone 1: Universal Entry Loader, Always-JSON CLI, and the Checkpoint | `feat/ax-first-platform` (`53a56c37..0edcf59c`): `nextrush.cli.v1` / `nextrush.error.v1` envelopes, port-free universal entry loader (functional, `@Module`, registered, factory), stdout-isolated bootstrap, `--plain` outline, `nextrush.project.v1` & `doctor --env`, lockfile-guarded `check`/`diff`, Milestone 1 checkpoint, `RegisteredApplication.application` | Verified (2026-12-10) |
| 09 — AX-First Platform Completion: Waves 7–10, Live OTLP Proof, and the Empirical Agent DX Lab | `feat/ax-first-platform` (Waves 7–10 + v3 parity): `validate:ax-errors`, `ax-sandbox` + 5 isolated `.tgz` tarball proofs, 30s live OTLP collector load proof (`256` conn, `22,488 RPS`), 4-runtime conformance (`Node/Bun/Deno/workerd`), 6-scenario × 6-profile Agent DX Lab (`180` runs, `anyNetDrag: false`), full `pnpm verify` + coverage gate | Verified (2026-12-10) |
| 10 — IR Single-Engine Phase 3: Legacy Dispatch Twin Deletion | `feat/phase3-legacy-deletion`: executor extracted to `@nextrush/types/executor` (core re-exports verbatim), standalone `Router.routes()`/`match()` unified onto `CompiledMatcher` with `RouterState.version` snapshot invalidation, legacy router executor/dispatch + core pipeline compiler deleted, leaf primitives centralized with per-site error contracts preserved; bundles edge/node shrink, router-leaf +3.9 kB measured, 4-runtime conformance + independent validation/security/contract review | Verified (2026-12-16) |
| 11 — IR Single-Engine Phase 4A: Native Pipeline Segment Model & Required Router Compile Contract | `feat/phase4a-native-pipeline`: RFC-059 authored; `structural-matcher.ts` (`405 L`), `compileUnbakedFallback()`, `ROUTER_DIRECT_DISPATCH`, `Application.syncDispatchSafe`, and boot mount-guard closures/symbols deleted; typed `PipelineSegment[]` + `mount-ownership.ts` + `NR_CORE_UNCOMPILABLE_ROUTER` fail-closed contract wired across `@nextrush/{types,router,core,runtime,adapter-node}`; `edge-core-router` & `node-root` shrink `-5,592 B` min (`0 B` `di-leaf` growth); full `pnpm verify`, 4-runtime conformance, 4 ATTACK mutations, CodeQL (`0` alerts) | Verified (2026-12-16) |
| 12 — IR Single-Engine Phase 5A: Pass Manager, IR Invariant Verifier, Single-Owner Telemetry, & AX IR Trace Pass | `feat/phase5a-pass-manager-ax-ir`: Unified `TelemetryObserver` in `@nextrush/types` & deleted `TELEMETRY_CONTEXT_KEY` + `nr.telemetry*` symbols; added `irSchemaVersion: 1`, `PASS_REGISTRY`, `runIrPasses()`, & `verifyIR()` (`IR-INV-01..06`); deleted `RouteDefinition`, `Router.getRoutes()`, `ax-ledger.ts` (router & core), `_mwLedger`, `_mountLedger`, & `middleware-trace.ts`; migrated `@nextrush/openapi` onto `CompiledRouteIR[]`; added `AppIntrospection` (`app.introspect()`), `createAxTracePass`, & pure `computeModelHash(ir)`; full `pnpm verify`, 4-runtime conformance, & parity/startup gates green | Verified (2026-12-16) |
| 16 — Foundation Zero-Legacy Hardening: Shutdown DAG, Telemetry Worker Purge, IR v2 Security & `ADR-0043` | `fix/redteam-remediation-129-141`: Component-local Kahn shutdown DAG with setup-bound `onClose` + `TeardownContext`; atomic purge of `@nextrush/telemetry/worker` & `@nextrush/observe/worker` + no-op transport types (preserving `@nextrush/otel` & `@nextrush/profiler`); IR v2 (`ENFORCES_REQUEST_SECURITY`, `0xff`/`0xdf`, 3-bit `RouteCaps`, 3-value `EXECUTION_TIERS`, `PassManager` clone fix, AX handler-effects fix, `@nextrush/dev` `StageEffects` import); `ADR-0043` execution boundary; removed `RuntimeCapabilities.workers`/`.sharedArrayBuffer`; reconciled RFCs `055`/`058`/`059`/`060`; wired `validate-foundation-legacy-purge.mjs` into `pnpm verify` | Verified (2026-12-22) |

---

### Making NextRush Smaller, Faster, and Harder to Break: An Engineering Case Study

> **Draft status:** Internal engineering write-up covering the work on `perf/boot-compiled-di-class` above `main` (`5184f5eb`). Intended as source material for a future NextRush engineering post or architecture note.

Performance tuning in TypeScript frameworks usually fails for one of two reasons. Either teams chase micro-benchmarks while ignoring protocol security and shutdown behavior, or they add abstractions faster than their hot paths can shed them.

On `perf/boot-compiled-di-class`, we took the opposite route across 14 commits and a final four-wave hardening pass. We deleted legacy code when it stood in the way, moved cost from per-request execution to boot time, packed hot fields into predictable shapes, and wired automated CI gates so regressions fail builds before anyone opens a profiler. Across that branch, the diff touches 404 files: 23,012 insertions and 91,944 deletions (68,932 fewer lines overall).

This document walks through what changed, why the obvious fixes failed, where real bugs surfaced, and what our measurements show today.

---

### Starting Point: Deleting Before Tuning

Before tuning hot loops, we went after structural bloat. Every layer carried compatibility shims, multi-stage bootstrap pipelines, eager per-request allocations, and duplicate helper code that inflated both cold starts and V8/JSC parse cost.

Our rule was blunt: drop legacy aliases, merge duplicated paths, and enforce `"erasableSyntaxOnly": true` in TypeScript across all 12 non-decorator core packages (`@nextrush/types`, `errors`, `stream`, `runtime`, `router`, `core`, `body-parser`, `nextrush`, plus the `node`, `bun`, `edge`, and `deno` adapters). Only `@nextrush/class`, `@nextrush/di`, and `@nextrush/testing` keep `"erasableSyntaxOnly": false` for TypeScript decorator emission. That constraint keeps core JavaScript output free of hidden helper boilerplate and forces explicit runtime code.

---

### 1. Compiling DI and Class Controllers at Boot

Decorator-driven controllers and dependency containers often spend request time walking metadata, resolving token graphs, checking request scopes, and building parameter arrays on every call. Even fast routers lose their lead if the controller bridge re-runs container resolution per request.

In `d8ec6f08`, we rewrote `@nextrush/di` and `@nextrush/class` around a simple split: do graph analysis once at app boot, and emit direct execution closures for request time.

Inside `packages/di/src/`, `compiler.ts`, `graph-analyzer.ts`, `route-planner.ts`, and `thunk-compiler.ts` validate module visibility, check cycles, and compile resolved provider bindings into indexed slot thunks and disposal plans during startup. Next, inside `packages/class/src/`, `route-compiler.ts`, `param-invoker.ts`, `pipeline-stages.ts`, and `response-settler.ts` bypass the old six-stage bootstrap walker and registrar ceremony. Controllers without guards, interceptors, filters, or validation compile straight into fused plain handlers; controllers that need them get compiled pipeline wrappers.

The trade-off is front-loaded startup checks: misconfigured dependency graphs throw synchronously at boot instead of waiting for the first matching request. For production APIs, failing at boot is what you want.

---

### 2. Keeping Every Request Out of Slow Objects

Once DI overhead dropped out of the picture, profiling pointed straight at per-request allocation and branch counts inside context creation, URL routing, and timeout scheduling.

### One Shared Context Core, Lazy Cold Tuple

Every HTTP framework carries request fields needed on almost every request (`method`, `path`, `params`, `status`, `_resFlags`, `_next`, `_resBody`) and cold fields touched only on some requests (`query`, `headers`, `ip`, `state`, `abort`, `raw`, cookies, recorded `OutgoingResponse`).

In `WebContextBase` (`packages/runtime/src/web-context-base.ts`), we kept the 11 hot slots inline on the instance and pushed everything else into a single lazy `_cold` tuple that stays `undefined` until read. Simple JSON handlers on Bun, Deno, Edge, and Node never allocate a `Headers` wrapper, query object, state bag, `BodySource`, or `AbortController`. When a middleware inspects headers or mutates state after a handler calls `ctx.json()`, `_ensureRecord()` replays any fast headers and materializes `OutgoingResponse` cleanly without breaking onion ordering.

We then made `NodeContext` (`packages/adapters/node/src/context.ts`) inherit directly from `WebContextBase<IncomingMessage, ServerResponse>` instead of duplicating state, query, header, and middleware pipeline mechanics separately. That consolidation pushed bundle size down under our 95 KB Node ceiling. It also taught us a real lesson about inheritance seams.

#### What broke when `NodeContext` inherited `WebContextBase`

Inheritance saved duplicate code, yet unit tests in `@nextrush/adapter-node` passed while two cross-package tests caught bugs we had introduced:

1. **`bodyParser()` + `compression` failed with HTTP 500 on Node POST routes.** `body-parser`'s `readBodyTextMapped()` checks whether a context exposes `_readTextFastWithin`. By extending `WebContextBase`, `NodeContext` inherited that Web-only method, which called `this._req.headers.get('content-length')` and `this._req.text()` on a Node `IncomingMessage`, throwing `TypeError: this._req.headers.get is not a function`.
2. **Returned `Response` headers disappeared on Node (`#49 return settlement`).** `router/src/settle.ts` checks `_adoptWebResponse()`. On Web contexts, `_adoptWebResponse` stores the returned `Response` in `_resBody` so `getResponse()` returns it verbatim. `NodeContext` inherited `_adoptWebResponse()` too, bypassing `settle.ts`'s header and body copy fallback when flushing to `ServerResponse`.

Both fixes took two surgical overrides on `NodeContext`: opt out of `_readTextFastWithin()` (`undefined`) so `body-parser` uses `NodeBodySource`, and opt out of `_adoptWebResponse()` (`false`) so `settle.ts` copies status, headers, `Set-Cookie`, and bytes into the Node response. We also switched `WebContextBase.bodyLength` to `this.get('content-length')`, which works on both Fetch `Request` and `IncomingMessage`.

```text
Web / Bun / Deno Request ──▶ WebContextBase._readTextFastWithin() ──▶ req.text() bounded read
Node IncomingMessage     ──▶ NodeContext._readTextFastWithin()    ──▶ undefined ──▶ NodeBodySource
```

Keeping shared context code in one parent class is still the right call for maintenance and bundle budgets, but every `_` fast-path hook between packages needs an explicit runtime contract.

### Prefix-Partitioned DOD Table + Segment Trie

Naive radix routers split strings or allocate per-hop node objects on every parameterized route lookup. On `@nextrush/router`, static routes resolve through an O(1) `Map`, while parameterized routes run through two layers:

1. A lazy, prefix-partitioned Data-Oriented Design (`DOD`) table (`packages/router/src/dod-table.ts` and `match-route.ts`) grouped by HTTP method, segment depth, and first segment (`byFirst` / `singleFirst` / `paramFirst`).
2. A Segment Trie fallback (`segment-trie.ts`) using cursor-based segment bounds (`SEG_STARTS` / `SEG_ENDS`) from `canonicalize.ts` and an object-free walker pool (`walk-pool.ts`).

When a route has one dynamic parameter, `createParam1` allocates a bare null-prototype holder (`ParamBox1`) instead of constructing a multi-key map. That keeps hidden classes stable and removes array slicing on normal requests.

### Replacing Timer Churn with a Hashed Timing Wheel

Spawning per-request `setTimeout` timers on async routes shows up clearly under load in both memory churn and libuv timer-tree overhead. In `@nextrush/runtime/src/deadline-scheduler.ts`, `DeadlineScheduler` packs request timeouts into a 1,024-slot hashed timing wheel ticking every 10 ms, stored in flat parallel arrays (`_f` free list, `_g` generations, `_h` packed handles, `_d` due timestamps, `_c` callbacks, `_a` arguments) with `registerId` and `cancelId` helpers. Canceling a finished request writes into those arrays directly instead of touching OS timer heaps.

### Keeping Hot Functions Under V8's 100-Byte Inlining Budget

Small functions inline cleanly in V8 TurboFan; slightly oversized dispatch wrappers stay out-of-line and block type feedback propagation. Earlier refactors pushed `dispatchParamRoute` and `flushResponse` past 100 bytes of V8 bytecode.

So we split `probeDodDispatch` and `dispatchTrieFallback` out of `dispatchParamRoute`, split slow header/record materialization out of `flushResponse`, and pinned an automated CI check (`packages/nextrush/src/__tests__/v8-bytecode-gate.test.ts`) running `node --print-bytecode` on every test run. Observed bytecode sizes today:

| Function | Package | Measured Bytecode | Budget |
|---|---|---|---|
| `createNodeContext` | `@nextrush/adapter-node` | 21 B | <= 100 B |
| `assertHeaderSafe` | `@nextrush/runtime` | 37 B | <= 100 B |
| `createRoutesMiddleware` | `@nextrush/core` | 65 B | <= 100 B |
| `flushResponse` | `@nextrush/adapter-node` | 83 B | <= 100 B |
| `dispatchParamRoute` | `@nextrush/router` | 100 B | <= 100 B |

This gate is strict enough that adding two careless branches inside any of these five functions fails CI immediately.

---

### 3. Protocol Hardening, Parsing Shields, and Load Shedding

Raw throughput means little if malformed inputs crash the event loop, exhaust memory, or hang shutdown. Across Waves 2–4 we closed a series of parser, framing, and saturation gaps:

### JSON Depth Shield and Smuggling Protection

`@nextrush/body-parser` (`packages/middleware/body-parser/src/parsers/json.ts`) uses a two-stage JSON nesting shield instead of recursively walking every parsed object by default. Stage 1 checks a byte floor first: payloads smaller than `2 * (maxDepth + 1)` bytes cannot physically reach `maxDepth`, so small JSON requests skip depth scanning altogether. When a payload clears that floor and contains brackets, Stage 2 runs a string-aware linear scan that skips `{`, `}`, `[`, and `]` characters inside string literals and rejects excessive nesting before `JSON.parse()` allocates deep V8 objects. A post-parse iterative fallback still runs whenever callers supply a custom `reviver`.

We paired that with UTF-8 multi-byte limit enforcement (`exceedsUtf8Limit` in `@nextrush/runtime/src/body-size-guard.ts`), sparse-array and field-depth fixes in `form-data`, and `fast-check` fuzz suites covering `\u005f_proto_\u005f` JSON smuggling (200 runs), router dot-segment normalization (400 runs), and X-Forwarded-For CIDR trust matching (500 runs).

### Node HTTP/1.1, HTTP/2, `reusePort`, and Adaptive Load Shedding

On `@nextrush/adapter-node` (`tls-server.ts` and `adapter.ts`) and `@nextrush/adapter-bun` (`adapter.ts`), hardening focused on avoiding cold-start tax when TLS is unused while closing socket and overload failure modes:

* Plain HTTP servers skip the ~11–23 ms native module load cost of `node:http2`; `tls-server.ts` imports `node:http2` only when `tls` options are passed.
* TLS servers default `maxSessionMemory` to 16 MiB, `maxOutstandingPings` to 10, and apply a per-session 1-second sliding-window cap (`maxRstStreamsPerSec`, default 50) on `RST_STREAM` and `frameError` bursts. Tracking live HTTP/2 sessions in a `WeakMap` also lets graceful shutdown send `GOAWAY` and drain cleanly instead of blocking until the shutdown deadline.
* Plain HTTP/1.1 listeners clamp `headersTimeout` safely above `keepAliveTimeout`, set an explicit `requestTimeout`, and wire `checkContinue` so `Expect: 100-continue` uploads larger than `maxBodySize` get `413` early, while valid uploads call the handler after `res.writeContinue()`.
* Both Node and Bun adapters accept `reusePort: true` for share-nothing per-core scaling, alongside opt-in CoDel-style adaptive `loadShedding` (`maxEventLoopDelayMs` defaulting to 50 ms over a 25 ms sampler, optional `maxRssRatio`, and health `bypassPaths` such as `/livez` and `/readyz`) to shed traffic with `503` before queues lock up.

---

### 4. Benchmark Harness Discipline and Guardrails

Old benchmark runs lied subtly. Sometimes the server died silently under an unclosed process group, sometimes Node and Bun ran slightly different scenarios or unequal core counts, and sometimes first-run JIT warmup bias skewed whichever framework happened to go first.

Across `3117f4bf` through `c76f79dc`, we rebuilt `apps/benchmark`:

* Added `ProcessSupervisor` with PGID lifecycle cleanup so hung servers never leak across runs.
* Standardized parity validation (`validate-parity.js`) before measuring, added `oha`, `wrk`, and `k6` drivers, and enabled `--rotate` counterbalanced ordering plus disjoint core pinning (server pinned to core `0`, load generator pinned to cores `1,2,3` on our 4-physical-core test box).
* Moved temporary `dev-check` bundle builds into OS `tmpdir` so editor file watchers and RAM aren't bloated during repeated bundle audits.
* Locked core bundle budgets in `dev-check`: **75.7 KB** root (budget 80 KB), **80.3 KB** Bun (budget 85 KB), and **94.9 KB** Node (budget 95 KB). Leaving 100 B of headroom on Node is tight; any shared runtime cleanup has to pull its weight in bytes too.

---

### Where Things Stand Right Now (Verified Evidence)

All tests, builds, lints, and dev benchmarks below ran after the final edit on `perf/boot-compiled-di-class`:

### Correctness, Leak & Security Gates

* `pnpm build`: **41/41** packages built (`10.232s`).
* `pnpm test`: **81/81** Vitest workspace tasks passed (`45.945s`), including Wave 3/4 unit, fuzz, leak, and stress suites:
  * `WeakRef` + `process.getActiveResourcesInfo()` leak gate (`resource-leak.test.ts`): 0 leaked `NodeContext`, `AbortSignal`, or timer handles after GC.
  * 2,000 concurrent connections across 500 Zipfian routes (`high-concurrency-zipf.test.ts`): passed.
  * Protocol hardening & load shedding (`protocol-hardening.test.ts`, Node & Bun `load-shedding.test.ts`): all passed.
  * `@nextrush/adapter-conformance`: 1,049/1,049 Vitest conformance checks passed; Bun-native runner (`conformance.bun.test.ts`) passed **76/76** tests (`72/72` real-runtime + real-socket assertions).
* `pnpm lint`: **0** errors (`oxlint`).
* `tsc --noEmit` with `erasableSyntaxOnly: true` across the 12 core packages: **0** errors.

### `dev-check --built` & Interleaved `oha -c 64` Snapshot

> **Measurement honesty:** The host ran on the `powersave` CPU governor with Intel Turbo Boost enabled (`dev-check` emits two governor warnings for this), and the `oha` sweep below used 2 rotated runs per framework instead of a 3+-run publishable suite. Treat the throughput figures as current development checkpoints, not final release-sheet numbers.

With `dev-check --rt bun --built` (`PASS 29, WARN 2, FAIL 0`) and `dev-check --rt node --built` (`PASS 25, WARN 2, FAIL 0`):

* Cold start with 1,000 routes runs in 14.6 ms (39.3 MB RSS) on Bun versus 23.0 ms (51.7 MB) for Hono (`0.64x`), and 80.5 ms (70.6 MB) on Node versus 112.5 ms (76.2 MB) for Hono (`0.72x`).
* In-process Bun GET dispatch measures `1.955 µs/req` (`0.95x` Hono at `2.06 µs/req`; built bundle `2.436` vs `2.67 µs/req`, `0.91x`).
* On `wrk -c 64` (`--built` dev-check), Bun NextRush delivers 58,652 RPS GET (unbuilt 67,613 RPS) versus Hono 57,014 RPS, and 32,949 RPS POST versus Hono 22,447 RPS (`1.47x`). On Node, NextRush delivers 29,123 RPS GET versus Hono 24,631 RPS, and 16,115 RPS POST versus Hono 14,710 RPS (`1.10x`).

And on interleaved, rotated `oha -c 64` runs (`--scenario hello-world --connections 64 --time 3 --runs 2 --rotate`, server on core 0, client on cores 1, 2, and 3):

| Runtime | NextRush | Hono | Raw Runtime Floor |
|---|---|---|---|
| **Bun 1.4.5** | **48,371 RPS** (54.3 MB) | 45,841 RPS (53.3 MB) | 45,576 RPS (50.1 MB) |
| **Node v26.12.1** | **29,493 RPS** (93.7 MB) | 24,077 RPS (97.2 MB) | 24,956 RPS (89.8 MB) |

---

### What Remains Open

Three boundaries sit on the checklist before this branch becomes a tagged release or public benchmark page. First, Node bundle headroom is down to 0.1 KB (`94.9 KB` against the `95 KB` cap), so any new feature in core, router, runtime, or `@nextrush/adapter-node` needs byte-neutral refactoring or trimming elsewhere first. Second, we still need a publishable `--profile full` sweep locked to the `performance` CPU governor (`cpupower frequency-set -g performance`) so variance across 3+ repeats is clean enough for public tables. Third, once reviewed, this draft can move into `apps/website/content/blog/` as an MDX engineering post paired with updated package docs.

---

### Silicon-to-Wire Hardening: Bit-Packed Paths, Timing Wheels, and the 95 KB Budget

> **Status:** Engineering log covering Waves 1–3 of silicon-to-wire optimization across `@nextrush/runtime`, `@nextrush/router`, and `@nextrush/core` on `perf/boot-compiled-di-class` (2026-12-03).

Once boot-compiled controllers and `WebContextBase` stripped out the obvious framework overhead, profiling shifted down to CPU cache lines, GC allocation churn under adverse inputs, and the binary cost of every added safety branch. Adding stronger DoS bounds and bit-packed hot structures works only if the framework stays portable across runtimes and still clears its 95 KB Node bundle limit.

---

### Why Naive Optimizations Broke Budgets

Every request-path safety improvement adds code, and `@nextrush/nextrush` sits tightly against `dev-check`'s `hello-nextrush-node` bundle ceiling (95 KB max). Early prototypes that expanded timing-wheel bitmaps, parallel frame arrays, or extra helper wrappers pushed `hello-nextrush-node` past 100 KB before compaction, even when each local change looked reasonable on its own.

Two rules governed what survived into the merged code:

1. **Every cold helper must earn its bytes or fuse into shared primitives.** Repeating UTF-8 length assertions, body-commit state writes, or duplicate segment tokenizers across modules inflated bundle size for zero hot-path gain.
2. **Hot-path wrappers must stay within V8's small-function inlining threshold (<= 100 B bytecode).** Moving slow-path initialization (`initMetaSlow`), cold record commits (`commitRecordBody`), and settlement transitions (`finishSettle`) out of hot methods kept `assertHeaderSafe` (37 B), `createRoutesMiddleware` (41 B), `dispatchParamRoute` (93 B), `finalizeWebResponse` (65 B), and `json` (30 B) inside TurboFan's inlining budget.

---

### Key Engineering Decisions Across Waves 1–3

### 1. Intrusive Stride-4 Timing Wheel in `@nextrush/runtime`

Per-request timeouts churned dynamically resized arrays in buckets whenever requests cancelled before expiry. We replaced per-bucket arrays in `DeadlineScheduler` (`packages/runtime/src/deadline-scheduler.ts`) with a stride-4 `Int32Array` (`[W_HANDLE, W_BUCKET, W_PREV, W_NEXT]`), a 1,024-slot bucket-head `Int32Array` (`_bh`), and a `Float64Array` due-timestamp table (`_d`).

* **Choice & encoding:** Cancelled slots unlink in O(1) via doubly-linked array indices and encode freed generations negatively in `W_HANDLE` (`-((handle >>> SLOT_BITS) & GEN_MASK)`), avoiding a separate generation `Uint16Array` and bitmap array (`_bm`) that added ~500 B to the Node bundle.
* **Rejected alternative:** Keeping a separate 128-byte occupancy bitmap and per-bucket `Uint16Array` generation table saved no measurable CPU over scanning `_bh[(start + k) & WHEEL_MASK] === -1` directly in L1 data cache while breaking our bundle budget.
* **Consequence:** Under 25,000 live register-and-cancel churn cycles while holding an active 30 s timer (`dos_audit_suite.mjs` `[D-06]`), `DeadlineScheduler` maintained `deadZombieEntriesInWheel = 0` and `maxSingleBucket = 1`.

### 2. Bounded Request Parsing and Proxy Trust Without Allocations

Unbounded string operations in header, query, JSON, and proxy parsing gave attackers direct amplification vectors:

* **256-Byte Header Grammar LUT (`packages/runtime/src/header-guards.ts`):** Replaced multi-range character branches inside `assertFieldName` and `assertValueGrammar` with one boot-populated `Uint8Array(256)` bitmask (`H_TOKEN`, `H_VALUE`), keeping `assertHeaderSafe` at 37 B of V8 bytecode.
* **Bounded Right-to-Left XFF Walk (`packages/runtime/src/proxy-trust.ts`):** `walkXffRightToLeft` scans `X-Forwarded-For` from the rightmost hop up to `MAX_XFF_HOPS = 128` without allocating a `split(',')` array, pairing with pre-compiled monomorphic `CompiledPeer` CIDR/IP entries cached in a `WeakMap`. Across 2,000 lookups against a 3,000-IP header (`[D-04]`), both Node and Bun completed in ~1.1 µs/req.
* **Unicode Prototype-Pollution Shield (`packages/runtime/src/body-source.ts`):** `parseJsonBodyText` runs an iterative `hasForbiddenKey` traversal (`__proto__`, `constructor`, `prototype`) only when the raw JSON payload contains `\\u`, adding zero cost to normal ASCII JSON traffic while blocking Unicode-escaped `\u005f` pollution (`[D-05]`).
* **Lazy Content-Length Cache & Shared UTF-8 Checks (`packages/runtime/src/web-context-base.ts`, `body-size-guard.ts`):** Packed request content length into `_contentLength` on `WebContextBase` and shared `assertTextWithinUtf8Limit` + `commitRecordBody` across Web contexts and `WebBodySource`.

### 3. Segment-Depth Bitmask Pruning & Single-Array Method Dispatch in `@nextrush/router`

Static and dynamic lookups balance fast DOD dispatch (`packages/router/src/dod-table.ts`, `match-route.ts`) with bounded backtracking (`packages/router/src/walk-pool.ts`, `segment-trie.ts`):

* **Choice:** Added a 30-bit remaining-depth bitmask (`depthMask` on `TrieNode`, with `BIT_WILDCARD` and `BIT_DEEP`) populated at route registration, allowing `matchNodeIndexedPooled` to skip non-matching static and param subtrees in one bitmask test per segment frame. Paired `methodToId` with an indexed method array (`byMethod`) in `DodRouteTable`, fast-pathing `GET` (`0`) and `POST` (`1`) in a single comparison.
* **Rejected alternatives:** Splitting `WalkPool` into six parallel typed/string arrays added bundle size without beating the pre-allocated `WalkFrame[]` pool; duplicating `parseSegments` inside `registration.ts` vs keeping the lightweight `normalized.split('/')` loop saved bundle space only when kept single-purpose; adjacent route-mount prefix coalescing in `route-mount.ts` cost ~700 B for a startup-only feature and was reverted.
* **Trade-off:** Leaving `parseSegments` exclusively as the public tooling helper kept `@nextrush/router` within bundle budget; changing route shapes at runtime still clears `dodTable` (`state.dodTable = undefined`), which assumes routes are registered at boot.

---

### Verified System Evidence

All verification runs below executed against built `dist/` outputs after the core, runtime, and router edits (note: host CPU governor was `powersave` with Turbo Boost active during benchmark and soak measurements):

### Correctness, Conformance & Bundle Gates

* **Bundle sizes (`dev-check bundle`):** `hello-nextrush-root = 75.9 KB` (cap 80 KB), `hello-nextrush-bun = 80.5 KB` (cap 85 KB), `hello-nextrush-node = 95.0 KB` (cap 95 KB).
* **Lint & Typecheck:** `pnpm lint` passed with 0 errors (`oxlint`); `turbo run typecheck --filter="./packages/**"` passed cleanly across all 27 typecheck tasks (`erasableSyntaxOnly: true` enforced on core packages); `turbo run build --filter="./packages/**"` built 40/40 packages. (Note: `apps/website#build` failed independently due to missing `tslib` inside `use-sidecar` / `fumadocs-ui`.)
* **Adapter Conformance:**
  * Node Vitest suite (`@nextrush/adapter-conformance`): **19/19 files, 1,049/1,049 checks** passed.
  * Bun real-runtime + socket runner (`conformance.bun.test.ts`): **76/76 tests** (181 assertions, 72/72 real-socket checks) passed.
  * Deno real-runtime + socket runner (`conformance.deno.test.ts`): **76/76 tests** (72/72 real-socket checks) passed.

### DoS Audit & Load Soak (`dos_audit_suite.mjs`, `workload_c_slow.mjs`, `soak_45s_monitor.mjs`)

| Workload / Probe | Node Result | Bun Result |
|---|---|---|
| **D-01** 500x 65-seg + 500x 2,000-seg miss | 37.87 ms (75.7 µs/pair) | 26.10 ms (52.2 µs/pair) |
| **D-02** 5k 16-branch 12-deep backtrack near-miss | 113.10 ms (22.62 µs/op) | 91.63 ms (18.33 µs/op) |
| **D-04** 2k XFF 3,000-IP chain (`proxy: 1`) | 2.22 ms (1.1 µs/req) | 2.19 ms (1.1 µs/req) |
| **D-05** Chunked 50 KB vs 1 KB limit | `BODY_TOO_LARGE` (`chunksPulled=5`, `streamCancelled=true`) | `BODY_TOO_LARGE` (`chunksPulled=5`, `streamCancelled=true`) |
| **D-06** 25k `DeadlineScheduler` churn w/ live 30 s timer | `_ac=0`, `deadZombieEntriesInWheel=0`, `maxSingleBucket=1` | `_ac=0`, `deadZombieEntriesInWheel=0`, `maxSingleBucket=1` |
| **Workload C** (15 s, `c=1500`, 50 ms I/O) | 24,142 RPS, 100.00% success, `p50=58.06 ms`, `p99=102.10 ms`, `heapUsed=32.87 MB`, 0 leaked resources | — |
| **45 s Zipf-200 Soak** (`c=64`, core `0` vs cores `2,3`) | 26,914 RPS (1,211,375 reqs), `p50=2.190 ms`, `p99=4.984 ms`, flat RSS `101.1 MB` / PSS `57.1 MB`, `IPC=0.75`, `BrMiss=1.11%` | 45,752 RPS (2,058,953 reqs), `p50=1.207 ms`, `p99=3.544 ms`, flat RSS `56.9->50.5 MB` / PSS `41.7->35.2 MB`, `IPC=0.75`, `BrMiss=1.33%` |

### `dev-check --built` Summary

* **Bun (`PASS 29  WARN 2  KNOWN 0  FAIL 0`):** 1,000-route cold start ratio `0.65` vs Hono; in-process GET `2.174 µs/req` vs Hono `2.67 µs/req` (`0.82`); `wrk -c 64` wire median `70,329 RPS` vs Hono `51,293 RPS` (source) / `71,128 RPS` vs `69,337 RPS` (`built`).
* **Node (`PASS 25  WARN 2  KNOWN 0  FAIL 0`):** in-process adapter-node GET `0.635 µs/req` (`built.inproc.nextrush.web.us = 7.72 µs/req` vs Hono `7.97 µs/req`); `wrk -c 64` wire median `31,486 RPS` vs Hono `28,820 RPS` (`built.wire.nextrush.no-timeout = 38,268 RPS`).

---

### 03 — Cold Start, Dev Hot-Reload, and POST Wire Throughput

**Date:** 2026-12-03  
**Scope:** `@nextrush/runtime`, `@nextrush/dev`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-node`, `@nextrush/body-parser`

---

### Root Causes Diagnosed

1. **Cold-start `undici` / `llhttp.wasm` load (~35 ms on Node):** `packages/runtime/src/response-builder.ts` evaluated `new Headers(...)` at module top level for static `ResponseInit` templates, forcing Node to load `undici` and `llhttp.wasm` even for pure Node HTTP apps that never construct a Web `Response`.
2. **Eager `@nextrush/stream` evaluation on Fetch adapters:** `bun`, `deno`, and `edge` adapters statically imported `@nextrush/stream` on startup even when routes never called `ctx.stream()`, `ctx.sse()`, or `ctx.ndjson()`.
3. **Off-thread loader & uncached SWC transforms in `@nextrush/dev`:** `swc-loader.mjs` used `module.register()` (spawning a loader worker thread + IPC serialization) and ran `transformSync` without an on-disk cache, taking **123.6 ms** to boot a 1-line TS file vs **65.4 ms** for native Node TS.
4. **Per-request `POST` allocations & closure overhead:**
   - `NodeBodySource._readStream` called `Buffer.concat([firstChunk])` even when `asText === true` only needed `firstChunk.toString('utf8')`.
   - `settleNodeAsyncResponse` in `@nextrush/adapter-node` allocated 6 closures per async request instead of a monomorphic `NodeSettleState`.
   - `readBodyTextMapped` in `@nextrush/body-parser` allocated duplicate `onReadError` closures, and `WebContextBase._readTextFastWithin` allocated a `rejectRead` closure per call.

---

### Changes Implemented

### Wave 1 — Cold Start & Bundle Gate
- **`packages/runtime/src/response-builder.ts`:** Replaced eager top-level `new Headers(...)` with lazy `getH(i)` allocation inside `staticJsonInit()` and `staticKindInit()`, keeping `STATIC_JSON_404_BODY` and `STATIC_204_INIT` plain objects.
- **`packages/runtime/src/web-context-base.ts` + `packages/adapters/{bun,deno,edge}/src/context.ts`:** Updated `WebContextBase` to accept `WebStreamRunners | (() => Promise<WebStreamRunners>)` (`_stream()`), and switched `BUN_STREAMS`, `DENO_STREAMS`, and `EDGE_STREAMS` to lazy `() => import('@nextrush/stream')`. (`@nextrush/adapter-node` keeps static `NODE_STREAMS` because `stream-pump.ts` already imports `StreamAbortedError` statically, avoiding mixed static+dynamic bundler wrapper bloat.)

### Wave 2 — `@nextrush/dev` Hot-Reload & Restart
- **`packages/dev/src/loaders/swc-loader.mjs` + `swc-hooks.mjs`:** Added synchronous `resolveSync` / `loadSync` hooks registered in-thread via `module.registerHooks()` on Node >= 22.15 (preserving `resolve` / `load` for `module.register` fallback and existing tests).
- **`packages/dev/src/loaders/swc-hooks.mjs`:** Added stat-keyed (`mtimeMs:size:format`) disk caching under `NEXTRUSH_SWC_CACHE_DIR` / `tmpdir()/nextrush-swc-cache-v1` and lazy `createRequire(import.meta.url)('@swc/core')` loading so warm restarts skip loading `@swc/core` on cache hits.
- **`packages/dev/src/commands/dev.ts`:** Enabled `NODE_COMPILE_CACHE` in the dev child environment (defaulting to `join(tmpdir(), 'nextrush-node-compile-cache')`).

### Wave 3 — `POST` Wire Path & Adapter Parity
- **`packages/adapters/node/src/body-source.ts`:** Skipped `Buffer.concat([firstChunk])` slab copying in `_readStream` when `asText === true` (decoding `buf.toString('utf8')` directly without caching the slab buffer).
- **`packages/adapters/node/src/adapter.ts`:** Refactored `settleNodeAsyncResponse` to a monomorphic `NodeSettleState` object with module-level `claimNodeSettle`, `answerNodeFallback`, and `onNodeTimeout`.
- **`packages/runtime/src/web-context-base.ts` & `packages/middleware/body-parser/src/parsers/reader.ts`:** Lifted `rejectMapped` out of `_readTextFastWithin` and deduplicated `onReadError` in `readBodyTextMapped`.

---

### Verified Measurements

- **Node `@nextrush/dev` SWC loader startup probe (`--import packages/dev/dist/loaders/swc-loader.mjs`):**
  - Before: `123.6 ms`
  - Cold cache: `85.3 ms` (`-31%`)
  - Warm cache: **`48.1 ms` median (`42.3 ms` min)** (`2.57x` faster, `-61%`)
- **Bundle Size Gates (`dev-check bundle`):**
  - `hello-nextrush-root`: **`75.8 KB`** (`max 80 KB`) — PASS
  - `hello-nextrush-bun`: **`81 KB`** (`max 85 KB`) — PASS
  - `hello-nextrush-node`: **`95 KB`** (`max 95 KB`) — PASS
- **Node `dev-check all --rt node --built` (`PASS 25 WARN 2 KNOWN 0 FAIL 0 INFO 61`):**
  - `cold.n25.nextrush`: `81.1 ms` (`1.05x` vs Hono `77.0 ms`)
  - `cold.n1000.nextrush`: `99.5 ms` (`0.69x` vs Hono `144.7 ms`)
  - `inproc.nextrush.us`: `0.581 µs/req` (`-23.2% vs last run`)
  - `built.wire.nextrush.rps`: `36,715 rps` (`+16.6% vs last run` vs Hono `32,238 rps`)
  - `built.wire.post.nextrush.rps`: **`20,923 rps`** (`+9.2% vs last run`, **`1.06x` vs Hono `19,706 rps`**)
- **Verification Suites:**
  - `pnpm lint`: 0 errors
  - `pnpm turbo run typecheck --filter="./packages/**"`: 44 packages passed
  - `@nextrush/runtime` (41 files, 546 tests), `@nextrush/adapter-node` (40 files), `@nextrush/adapter-bun` (9 files, 117 tests solo), `@nextrush/dev` (39 files, 316 tests), `nextrush` `v8-bytecode-gate.test.ts` (`<= 100 B`): all passed
  - `@nextrush/adapter-conformance`: Node (`19 files, 1049 tests`), Bun (`76/76`), Deno (`76/76`) all passed.

---

### 04 — Runtime/Adapter Synchronization & Silicon-to-Wire Optimization

**Branch:** `perf/runtime-adapters-post`
**Date:** `2026-12-04`
**Scope:** `@nextrush/runtime`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, `@nextrush/adapter-node`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-serverless`, `@nextrush/body-parser`

---

### 1. Objective & Findings

This push unified shared lifecycle/runtime primitives across all adapters (`graceful-shutdown`, `load-shedder`, `text-decoder`, `wait-until`, `body-source`) and targeted hardware-level bottlenecks (CPU L1D/L1I/LLC cache misses, iTLB pressure, branch misses, and per-request heap/closure allocations) while holding the `95 KB` Node hello-world bundle ceiling.

Key empirical findings that shaped what shipped and what was reverted:

1. **`Response.json` is engine-divergent (Bun vs Deno):** Removing `bunResponseJson` (`Response.json`) on Bun and using `_commitJsonFast()` improved Bun Wire GET `/` (`iTLBm 25.65 -> 13.74`, `brM 20.51 -> 18.85`, `cyc 16,678 -> 16,127`) and dropped `wire.nextrush.rps` cleanly ahead of Hono/Elysia. Conversely, paired `Deno.serve` A/B on Deno 2.9.7 measured `Response.json` at `85,649.9 rps` vs `80,775.4 rps` (`+6.0%`), so `_tryCommitEagerJson` was kept exclusively on `DenoContext`.
2. **Intrusive `SettleNode` + `RESOLVED_PROMISE.then` regressed on JSC:** Re-testing `SettleNode` vs `DeadlineScheduler` + `queueMicrotask` showed `SettleNode` increased Bun 1KB POST instructions (`32,266 -> 33,438 ins/req`), branch misses (`47 -> 82`), and Node bundle size (`+0.4 KB`); reverted to `DeadlineScheduler`.
3. **Router 256-byte `Uint8Array` LUT regressed vs range arithmetic:** Testing `CHAR_LUT` in `classifyAndSplit` measured `120.86 ms` vs `111.79 ms` (`8.1%` slower on Bun due to typed-array bounds checks and L1D loads vs register arithmetic); reverted.

---

### 2. Kept Optimizations

- **Shared Runtime Synchronization (`packages/runtime/src/`):** Extracted shared `graceful-shutdown.ts`, `load-shedder.ts`, `text-decoder.ts`, and `wait-until.ts`, removing duplicated adapter code and deleting obsolete `request-inputs.ts`.
- **Cache Line 0 Packing (`packages/runtime/src/web-context-base.ts`):** Reordered hot `WebContextBase` fields (`_resFlags`, `_req`, `_method`, `path`, `_resBody`, `_cold`) into Cache Line 0 slots `[0..5]` in declaration and constructor order.
- **Zero-Alloc Bun IP Tuple (`packages/adapters/bun/src/{adapter,context}.ts`):** Hoisted `[proxy, server]` per `Bun.serve` instance instead of allocating a 2-element array on every request.
- **Edge Bitflag Packing (`packages/adapters/edge/src/context.ts`):** Packed `_isProduction`, `_waitUntilWarned`, and `_ipWarned` into `_edgeFlags`.
- **Node Context & Stream Read (`packages/adapters/node/src/{context,body-source}.ts`):** Tuned `utf8ByteLength` inline ASCII cutoff to `18` (matching Node 26's native `Buffer.byteLength` crossover) and simplified `_readStream` cleanup/abort handling (`onAbort`, inline `resolveText`).
- **Body Parser (`packages/middleware/body-parser/src/`):** Added single-char `str.indexOf('\\')` gate before `\u`/prototype-pollution scans in `json.ts`, replaced `parseInt` with an ASCII digit accumulator in `parseContentLength`, and removed unused `STRING_DECODER_THRESHOLD`.

---

### 3. Measured Deltas (`taskset -c 0` + `perf stat` & `dev-check all --built`)

| Benchmark | Metric | Baseline | After | Delta |
|---|---|---:|---:|---|
| **Node Wire 1KB POST** | `instructions/req` | `85,346` | `75,620` | **`-9,726 (-11.4%)`** |
| **Node Wire 1KB POST** | `cycles/req` | `107,826` | `99,231` | **`-8,595 (-8.0%)`** |
| **Node Wire 1KB POST** | `LLC misses/req` | `18.25` | `13.58` | **`-4.67 (-25.6%)`** |
| **Node Wire 1KB POST** | `RPS` | `23,338` | `24,850` | **`+1,512 (+6.5%)`** |
| **Node Wire GET `/`** | `instructions/req` | `40,300` | `39,884` | **`-416 (-1.0%)`** |
| **Node Wire GET `/`** | `iTLB misses/req` | `49.10` | `36.32` | **`-12.78 (-26.0%)`** |
| **Bun Wire GET `/`** | `cycles/req` | `16,678` | `16,127` | **`-551 (-3.3%)`** |
| **Bun Wire GET `/`** | `iTLB misses/req` | `25.65` | `13.74` | **`-11.91 (-46.4%)`** |
| **Bun Wire 1KB POST** | `instructions/req` | `33,634` | `33,109` | **`-525 (-1.6%)`** |

- **`dev-check all --rt bun --built`:** `PASS 29, WARN 2, FAIL 0` (`hello-nextrush-node.kb = 95 KB`, `inproc.nextrush.us = 1.96 us` / `0.87x` Hono, `wire.nextrush.rps = 73,110`, `built.wire.post.nextrush.rps = 37,143` / `1.09x` Hono).
- **`dev-check all --rt node --built`:** `PASS 25, WARN 2, FAIL 0` (`inproc.post.nextrush.us = 9.99 us` / `0.64x` Hono, `built.wire.post.nextrush.rps = 22,942` / `1.10x` Hono).
- **Unit & Conformance Suites:** `@nextrush/runtime` (`541`), `@nextrush/router` (`578`), `@nextrush/body-parser` (`367`), `@nextrush/adapter-bun` (`117`), `@nextrush/adapter-node` (`345`), `@nextrush/adapter-deno`, `@nextrush/adapter-edge`, and `@nextrush/adapter-conformance` (`1,049`) all passed.

---

### 05 — Tier 1 High-Frequency Middleware & Cross-Runtime L2 Header Batching

**Branch:** `perf/runtime-adapters-post`  
**Commits:** `62cc2370` (Wave 1), `3b2fb122` (Wave 2), `14fa8715` (Wave 3), `57a3c0ca` (Wave 4)  
**Scope:** `@nextrush/timer`, `@nextrush/request-id`, `@nextrush/cors`, `@nextrush/helmet`, `@nextrush/rate-limit`, `@nextrush/runtime`, `@nextrush/adapter-node`, `@nextrush/adapter-bun`, `@nextrush/adapter-deno`  
**Date:** 2026-12-04

---

### Why This Work Mattered

Profiling the full Tier 1 middleware stack (`timer` + `request-id` + `cors` + `helmet` + `rate-limit`) under `PG-15` (`taskset -c 0`, differential hardware counters, V8/JSC CPU profiles) showed that per-request middleware overhead dominated even a minimal JSON route:

- **Baseline (`5bdfa1ec`):**
  - **Node:** `tier1_stack` = `17.403 µs/req` (`148,293 inst/req`); wire (`oha -z 3s -c 64`) = `13,894.1 RPS` (`p50 = 3.938 ms`, `p99 = 15.741 ms`, `srvCpu = 64.79 µs/req`).
  - **Bun:** `tier1_stack` = `19.903 µs/req` (`125,768 inst/req`); wire (`oha -z 3s -c 64`) = `22,470.1 RPS` (`p50 = 2.694 ms`, `p99 = 5.389 ms`, `srvCpu = 39.02 µs/req`).
  - **Deno:** `tier1_stack` = `59.607 µs/req`.

The dominant costs were:
1. Unnecessary `async`/`await` state-machine allocations on synchronous middleware (`request-id`, `rate-limit`).
2. Per-request regex/URL/number-to-string allocations (`timer.toFixed()`, `new URL()` on CORS origins, `String(n)` and `Date` epoch formatting in `rate-limit`).
3. Linear CIDR string scanning and redundant IP normalization in `rate-limit`.
4. 12+ sequential `ctx.set()` calls in `helmet` re-validating static headers on every request and materializing `OutgoingHttpHeaders` bags / `Headers` maps sub-optimally across Node, Bun, and Deno.

---

### Four-Wave Implementation

### Wave 1 — `@nextrush/timer` & `@nextrush/request-id` (`62cc2370`)
- **`@nextrush/timer`:** Precomputed 100-entry `FRAC2` lookup table for fractional millisecond formatting, `precision === 0` `String(Math.round(...))` fast path, single rounding pass, factory-specialized `exposeHeader` closure, shared `runTimed`, and lowercase `'server-timing'` read.
- **`@nextrush/request-id`:** Synchronous `next()/ctx.next()` dispatch (eliminating `async/await` promise frames on fast paths), factory-specialized `trustIncoming` and `exposeHeader`, 128-byte ASCII + hex lookup tables for incoming ID validation, and conditional skip when using native `crypto.randomUUID()`.
- **Measured Wave 1 deltas:** Node `request_id_trust` `3.658 -> 2.790 µs/req (-23.7%)`, `tier1_stack` `17.403 -> 16.538 µs/req (-5.0%)`; Bun `request_id_default` `3.735 -> 3.028 µs/req (-18.9%)`, `tier1_stack` `19.903 -> 18.601 µs/req (-6.5%)`; Deno `tier1_stack` `59.607 -> 56.142 µs/req (-5.8%)`.

### Wave 2 — `@nextrush/cors` & `@nextrush/helmet` (`3b2fb122`)
- **`@nextrush/cors`:** Two-generation bounded `verifiedOriginCache` (`256 + 256` entries) covering `'*'`, `true`, static origins, `Set`, and `RegExp`; single-pass `charCodeAt` `isOriginSecure`; zero-allocation ASCII `isValidOriginFormat` with `new URL()` fallback verified against 31 differential fuzz vectors; single-call `appendPreflightVary` batch; zero-allocation `intersectRequestedHeaders` with `n > 31` `Uint8Array` guard.
- **`@nextrush/helmet`:** Hoisted `deferredConfigError`, Structure-of-Arrays `staticNames`/`staticValues`, factory-specialized `hidePoweredBy`, cached `cachedDefaultCspHeader`, and `Uint8Array.prototype.toBase64` fast path for CSP nonces.
- **Measured Wave 2 deltas:** Node `cors_wildcard` `13,028 -> 9,503 inst/req (-27.1%)`, `cors_preflight` `65,424 -> 51,533 inst/req (-21.2%)` & `8.209 -> 6.133 µs/req (-25.3%)`; Bun `cors_preflight` `8.725 -> 7.364 µs/req (-15.6%)`, `tier1_stack` `18.601 -> 17.953 µs/req (-3.5%)`; Deno `cors_preflight` `17.427 -> 14.852 µs/req (-14.8%)`.

### Wave 3 — `@nextrush/rate-limit` (`14fa8715`)
- Precompiled `createRateLimitHeaderWriter` emitting strings directly (`0..4095` `INT_STR_CACHE` + 1-second `fastEpochStr` memoization) to avoid `Number -> String` fallback in `ctx.set()`.
- Added synchronous `consumeSync` on `SlidingWindowAlgorithm` and `FixedWindowAlgorithm` so in-memory stores execute without `async` promise overhead.
- Precompiled unsigned `uint32` (`>>> 0`) IPv4 CIDR bitmasks, IPv6 prefix masks, and exact-match `Set`s; clean IPv6 / `::ffff:` `normalizeIp`; two-generation `ipCache` (`1024`) and `infoCache` swaps.
- **Measured Wave 3 deltas:** Node `tier1_stack` `16.155 -> 10.024 µs/req (-38.0%)` & `142,384 -> 82,824 inst/req (-41.8%)`, `rate_limit_whitelist_cidr` `5.784 -> 2.143 µs/req (-62.9%)`; Bun `tier1_stack` `17.953 -> 9.040 µs/req (-49.6%)` & `118,723 -> 52,459 inst/req (-55.8%)`, `rate_limit_whitelist_cidr` `5.333 -> 1.925 µs/req (-63.9%)`; Deno `tier1_stack` `56.159 -> 34.347 µs/req (-38.8%)`, `rate_limit_whitelist_cidr` `7.916 -> 2.266 µs/req (-71.4%)`.

### Wave 4 — Cross-Runtime L1/L2 Trusted Header Batching (`57a3c0ca`)
- **`@nextrush/runtime` (`WebContextBase`):** Added internal `Symbol.for('nr.th')` (`SET_TRUSTED_HEADERS`), `_setFastBatch`, `_mergeFastHeaders`, and `_buildFastResponse` hooks; changed `_setFastHeader` to `void`.
- **`@nextrush/adapter-node` (`NodeContext`):** Stores fast headers in a flat alternating `string[]` (`_cold[13]`) guarded by a 31-bit `_fastHdrMask` Bloom filter and passes the flat array directly to native `res.writeHead(status, arr)` when `isNativeWriteHead(res)` holds (falling back to `createNullProtoBag()` when `writeHead` is wrapped/spied).
- **`@nextrush/adapter-bun` (`BunContext`):** Clones a lazily-built `Headers` template via `new Headers(tpl)` (`-59.8%` header materialization on Bun), only allocating the template on Bun so Node-only apps never trigger `undici` evaluation.
- **`@nextrush/adapter-deno` (`DenoContext`):** Accumulates `[string, string][]` tuple pairs with Bloom deduplication and passes them directly to `new Response(body, { status, headers })`, avoiding Deno's `+101.9%` `new Headers(tpl)` regression.
- **`@nextrush/helmet`:** Validates static header pairs once at factory creation against RFC 9110 token and control-character rules (`isTrustedStaticBatch`) and dispatches through `SET_TRUSTED_HEADERS` when available.
- **Bundle budget decision (`AGENTS.md` §6):** `hello-nextrush-node` increased from `95.0 KB` to `95.7 KB` (`+0.7 KB`) due to `NodeContext` flat-array `writeHead` batching and `WebContextBase` `SET_TRUSTED_HEADERS`. Rather than downgrading the verified optimization, `apps/benchmark/scripts/dev-check/budgets.json` was updated (`95 -> 96` KB) with measured justification.

---

### Final Verified Measurements (After Wave 4)

### Sustained 20s Wire Soak (`oha -z 20s -c 64`, `taskset -c 0` server, `-c 1,2,3` loadgen)
| Runtime | Scenario | Baseline RPS (`5bdfa1ec`, 3s) | Wave 4 RPS (20s soak) | RPS Delta | p99 Latency | Server CPU / req |
|---|---|---:|---:|---:|---:|---:|
| Node 26.12.1 | `bare` | — | `36,552.1` | — | `3.371 ms` | `21.99 µs` |
| Node 26.12.1 | `tier1_stack` | `13,894.1` | **`22,175.1`** | **`+59.6%`** | `15.741 -> 5.520 ms` (`-64.9%`) | `64.79 -> 39.26 µs` (`-39.4%`) |
| Bun 1.4.5 | `bare` | — | `69,069.0` | — | `1.872 ms` | `10.16 µs` |
| Bun 1.4.5 | `tier1_stack` | `22,470.1` | **`32,329.3`** | **`+43.9%`** | `5.389 -> 3.804 ms` (`-29.4%`) | `39.02 -> 25.67 µs` (`-34.2%`) |

All `443,475` Node `tier1_stack` requests and `646,644` Bun `tier1_stack` requests returned HTTP `200` with zero errors.

### In-Process `PG-15` (`tier1_stack`)
- **Node:** `17.403 -> 10.164 µs/req` (`148,293 -> 80,901 inst/req`, `-45.4%` instructions)
- **Bun:** `19.903 -> 7.387 µs/req` (`-62.9%` latency; `125,768 -> 35,945 inst/req`, `-71.4%` instructions)
- **Deno:** `59.607 -> 35.999 µs/req` (`-39.6%` latency)

### Verification Gates
- `pnpm build`, `pnpm typecheck`, `pnpm lint` (`oxlint`: 0 errors)
- Unit tests across `@nextrush/runtime`, `@nextrush/adapter-{node,bun,deno,edge}`, `@nextrush/helmet`, `@nextrush/cors`, `@nextrush/rate-limit`, `@nextrush/timer`, `@nextrush/request-id`
- `@nextrush/adapter-conformance`: `19/19` test files, `1,049/1,049` tests passed
- `dev-check all --rt bun --built`: `PASS 29, FAIL 0` (`inproc.nextrush.vs_hono.h12 = 0.87`)
- `dev-check all --rt node --built`: `PASS 25, FAIL 0` (`built.wire.nextrush.rps = 39,284`, `+16.5%`)

---

### 06 — Pre-GA Cleanup & Tier 4 Middleware / Extensions Optimization

**Branch:** `perf/runtime-adapters-post`  
**Commits:** `987a20a4` (Pre-GA cleanup), `a1db43c7` (Tier 4 optimization & hygiene gate)  
**Scope:** `@nextrush/cookies`, `@nextrush/csrf`, `@nextrush/security`, `@nextrush/static`, `@nextrush/logger`, `@nextrush/health`, `@nextrush/openapi`, `@nextrush/events`, `@nextrush/template`, `@nextrush/websocket`, `@nextrush/express-bridge`, `@nextrush/class`, `@nextrush/di`, `@nextrush/adapter-conformance`  
**Date:** 2026-12-05

---

### Why This Work Mattered

Before moving into Tier 4 optimization, the workspace still carried pre-GA compatibility shims (deprecated cookie aliases, redundant CSRF helpers, and stale/narration comments) alongside unoptimized middleware and extension hot paths:

- **`@nextrush/logger`** (`20k` calls, `disableLogging()` active): `126.38 ms` on Node `v26.12.1` (`217.77 ms` on Bun `1.4.5`) because every request eagerly called `baseLogger.withCorrelationId()` and allocated async wrappers even when logging was disabled or `ctx.log` was never read.
- **`@nextrush/events`** (`50k` emits, 2 sync listeners): `94.33 ms` on Node (`52.39 ms` on Bun) due to scanning pattern maps and allocating `{ eventKey, entry, payload }` wrapper objects and `promises[]`/`errors[]` arrays on every synchronous direct emit.
- **`@nextrush/template`** (`20k` `renderString` calls): `547.62 ms` on Node (`478.72 ms` on Bun) from recompiling repeated template strings and using `parseInt(part, 10)` + regex/dot-path overhead.
- **`@nextrush/health` & `@nextrush/openapi`**: `7.19 ms` / `8.23 ms` (`20k` pass-throughs) from `async` wrapper state machines and uncached OpenAPI serialization.

---

### What Changed

1. **Pre-GA Consumer AX Cleanup (`987a20a4`)**:
   - Removed deprecated cookie aliases and `deprecated-alias.test.ts`; minimized `@nextrush/csrf` surface and cleaned `@nextrush/security` and `@nextrush/static`.
2. **Tier 4 Hot-Path Optimizations (`a1db43c7`)**:
   - **`@nextrush/logger`**: Lazy `ctx.log` getter (`attachLazyLogger`), `ctx.get(lowerHeader)` correlation lookup, `hasQueryParams` fast path (`ctx.url.indexOf('?') === -1 && !Object.hasOwn(ctx, 'query')`), hoisted `lowerHeader`/level mapping, sync `return next()`.
   - **`@nextrush/events`**: Tracked `hasWildcard` and `patternCount` to route non-wildcard emits through `emitDirectSync` returning `RESOLVED_VOID` when sync, with a zero-allocation `size === 1` path and flat `Array.from(directHandlers)` snapshot for `size > 1` (preserving listener-addition-during-emit semantics).
   - **`@nextrush/template`**: Bounded `stringCache` (`MAX_STRING_CACHE = 256`, `<= 16384` chars) cleared by `clearCache()`, `path.indexOf('.') === -1` fast path, `+part` indexing, and hoisted `baseHelpers`/`basePartials`.
   - **`@nextrush/health`, `@nextrush/openapi`, `@nextrush/websocket`**: Sync `return next()` pass-throughs, cached OpenAPI JSON/HTML, and pre-compiled WebSocket origin matchers.
   - **`@nextrush/express-bridge`**: Bridged `req.cookies` to `ctx.cookies.all()` when `ctx.state.cookies` is unset.
   - **`@nextrush/adapter-conformance`**: Extended `COMMENT_HYGIENE_DIRS` to enforce zero decorative section banners across all Tier 4 `src/` directories.

---

### Measured Results (`5`-run medians, built `dist/index.js`)

| Workload | Node `v26.12.1` Before -> After | Bun `1.4.5` Before -> After |
| --- | --- | --- |
| `@nextrush/logger` (`20k`, `disableLogging()`) | `126.38 ms` -> **`15.40 ms`** (`-87.8%`, `8.2x`) | `217.77 ms` -> **`9.42 ms`** (`-95.7%`, `23.1x`) |
| `@nextrush/events` (`50k`, 2 sync listeners) | `94.33 ms` -> **`7.58 ms`** (`-92.0%`, `12.4x`) | `52.39 ms` -> **`6.04 ms`** (`-88.5%`, `8.7x`) |
| `@nextrush/template` (`20k` `renderString`) | `547.62 ms` -> **`389.83 ms`** (`-28.8%`) | `478.72 ms` -> **`181.60 ms`** (`-62.1%`, `2.64x`) |
| `@nextrush/health` (`20k` pass-through) | `7.19 ms` -> **`1.38 ms`** (`-80.8%`, `5.2x`) | **`0.95 ms`** |
| `@nextrush/openapi` (`20k` pass-through) | `8.23 ms` -> **`1.65 ms`** (`-80.0%`, `5.0x`) | **`0.96 ms`** |

### Node `v26.12.1` PMU (`perf stat`, `<= 4` events -> `100.00%` scaling)

- **`logger` (`20k`)**: `cycles:u` `1,212.7M -> 623.2M` (`-48.6%`), `instructions:u` `1,866.6M -> 877.1M` (`-53.0%`), `L1-icache-load-misses:u` `48.2M -> 18.45M` (`-61.7%`), `branch-misses:u` `6.44M -> 2.89M` (`-55.2%`).
- **`events` (`50k`)**: `cycles:u` `398.3M -> 245.5M` (`-38.4%`), `instructions:u` `768.3M -> 382.0M` (`-50.3%`), `L1-icache-load-misses:u` `5.67M -> 4.13M` (`-27.1%`), `branch-misses:u` `1.79M -> 1.63M` (`-8.8%`).

---

### Remaining Open Trade-Off

When logging is enabled or `ctx.log` is accessed, the remaining hot-path cost (`69.10 ms` baseline share in Wave 1) lives in the external `@nextrush/log` package (`withCorrelationId()`, global `isDisabled` fast path, and structured JSON/timestamp formatting).

---

### 07 — CLS Storage Engine (`@nextrush/cls`), Core Fastpath, and Class Param Fusion

**Branch:** `perf/runtime-adapters-post`  
**Scope:** `@nextrush/cls`, `nextrush/cls`, `@nextrush/core`, `@nextrush/class`, `docs/`, `apps/website/`  
**Date:** 2026-12-06

---

### Why This Work Mattered

Hardware PMU profiling on Node `v26.12.1` established that wrapping requests in `@nextrush/cls` with `new Map()`, `Reflect.ownKeys()`, repeated `als.getStore()` calls, and per-request `() => next()` closures inflated user-space L1 instruction-cache misses (`L1-icache-load-misses:u`) by **over 50×** over a non-CLS singleton baseline (`5.71M` -> `348.61M` misses in a 2 s steady-state window) and added unnecessary `@nextrush/di` runtime weight (`91.88 kB`) to functional `nextrush/cls` imports.

---

### What Changed

1. **`@nextrush/cls` Storage & Dependency Decoupling (`packages/cls/src/store.ts`, `packages/cls/package.json`):**
   - Moved `@nextrush/di` out of runtime `dependencies` into `devDependencies` + optional `peerDependencies`; `CLS_STORE` is now `Symbol('@nextrush/cls/CLS_STORE')` typed via `import type { Token }` (saving `91.88 kB` on functional `nextrush/cls` startup).
   - Replaced dynamic `Map` + `Reflect.ownKeys` with `ClsNullRecord` (`null`-prototype constructor) plus boot-time engine clone selection (`Object.assign` on V8 Node/Deno vs `Object.keys` + enumerable symbols on Bun JSC).
   - Added boot-time slotted storage via `createClsStore({ keys })` backed by `emptySlotsTemplate.slice()` dense `PACKED_ELEMENTS` arrays, an internal `UNSET` sentinel (preserving `has()` for explicit `undefined` across arbitrary key counts), and lazy `ClsNullRecord` overflow for undeclared dynamic keys.
   - Added zero-hash `store.accessor(key)` handles, single-`getStore()` `store.current()` scope views, `{ skip }` support, closure-free `clsMiddleware` & monomorphic-scope `clsMiddleware.slotted`, and optional `@nextrush/class` integration via `createClsDecorator(store)`.
2. **`@nextrush/core` Terminal Fastpath (`packages/core/src/middleware-fastpaths.ts`):**
   - Stopped passing `next0` / `next1` as `restoreNext` in `createTwoMiddlewareRunner` and `createThreeMiddlewareRunner` when `terminalLast` skips trailing middleware.
3. **`@nextrush/class` Single-Param Fusion & Validation Shape (`packages/class/src/param-invoker.ts`, `validation.ts`, `decorators.ts`):**
   - Extracted `buildSingleSyncArgReader` so single-param fused singleton handlers handle `@Validated('params' | 'query' | 'headers')`, `@Header(...)`, and custom decorators (`@Cls(...)`) identically alongside `body`/`ctx`/`param`/`query`.
   - Unified `ctx.state.validated` to `{ body, query, params, headers }` across all creation paths and replaced `Object.entries()` tuple allocations in `readHeadersObject` with a direct own-key scan.
   - Exported `createParamDecorator` lazily through `Symbol.for('@nextrush/class/createParamDecorator')`.

---

### What Stage 2 Experiments Ruled Out

- **30-bit Presence Bitmask vs `UNSET` Sentinel (`n=11` paired ablation):** Difference crossed zero on both Node (`-17.6 ns [-153.8, +34.7]`) and Bun (`+11.0 ns [-129.1, +16.6]`) while adding branch/write overhead and capping keys at `29`. Retained `UNSET` sentinel.
- **`RF_GUARDS | RF_VALIDATORS` Combinator in `route-compiler.ts` (`n=9` Node ablation):** Difference crossed zero (`+8.2 ns [-32.6, +23.1]`); V8 TurboFan already inlines the existing guard + validator path. Rejected to protect `@nextrush/class` L1I footprint and bundle size (`125.27 kB`).

---

### Measured Results (`dist/` Built Artifacts)

### 1. Steady-State PMU (`Node v26.12.1`, pinned core `0`, `2 s` window at `100%` mux)

| Variant | Throughput (`3.5 s`) | `L1-icache-load-misses:u` | `L1-dcache-load-misses:u` |
| --- | --- | --- | --- |
| `legacy_map` (pre-change `Map` + closure) | `3,908,000` | `339,211,143` | `93,444,069` |
| `built_dynamic` (`ClsNullRecord`, prior run window) | `4,883,000` (vs `3,360,000`, **`+45.3%`**) | `100,132,023` (vs `348,614,055`, **`-71.3%`**) | `62,213,217` (vs `87,132,942`, `-28.6%`) |
| `built_slotted` (`{ keys }` + `clsMiddleware.slotted` + `accessor()`) | **`5,346,000` (`+36.8%`)** | **`80,121,706` (`-76.4%`, `4.23×` fewer)** | **`68,607,824` (`-26.6%`)** |

### 2. Paired In-Process Full Dispatch (`n=11` pairs, `40,000` req/batch)

| Runtime | `legacy_map -> built_dynamic` (median / 95% CI) | `legacy_map -> built_slotted` (median / 95% CI) | Negative Control (`slotted -> slotted`) |
| --- | --- | --- | --- |
| Node `v26.12.1` | `1066.9 -> 884.5 ns` (**`-17.1%`**, `[-265.3, -156.5] ns`) | `1064.3 -> 809.1 ns` (**`-24.0%`**, `[-282.5, -239.1] ns`) | `-0.8%` (`[-13.5, +0.1] ns`) |
| Bun `1.4.5` | `395.7 -> 338.6 ns` (**`-14.4%`**, `[-77.7, -52.2] ns`) | `395.8 -> 311.0 ns` (**`-21.4%`**, `[-93.1, -79.1] ns`) | `+0.0%` (`[-3.6, +4.7] ns`) |
| Deno `2.9.8` | `1224.7 -> 858.1 ns` (**`-29.9%`**, `[-514.9, -222.3] ns`) | `1271.1 -> 873.7 ns` (**`-31.3%`**, `[-471.6, -255.4] ns`) | `-2.9%` (`[-93.4, +23.1] ns`) |

Pure CLS middleware isolation (`50k` dispatches on Bun `1.4.5`): `136.6 ns` (`legacy_map`) -> `114.7 ns` (`built_dyn`) -> `92.3 ns` (`built_slot_obj`) -> **`71.8 ns` (`clsMiddleware.slotted` + `accessor`, `-47.4%`)**.

### 3. Memory Retention & Bundle Footprint

- **Isolated 10k-Concurrent Async Heap (Node `--expose-gc`):** `931.7 B/req` (`33,840 KiB Private_Dirty`) -> **`795.8 B/req` dynamic (`-14.6%`, `-5,424 KiB Private_Dirty`)** / **`820.7 B/req` slotted (`-11.9%`, `-4,332 KiB Private_Dirty`)**.
- **Built Bundle Sizes:** `@nextrush/cls/dist/index.js` `14.80 kB` (`3.21 kB` gzip, zero runtime deps), `@nextrush/class/dist/index.js` `125.27 kB`, `@nextrush/core/dist/index.js` `26.32 kB`, `nextrush/dist/cls.js` `1.23 kB`.

### 4. Wire HTTP Caveat (`oha -q 8000`, `n=5` randomized pairs, `i5-8300H` `powersave`)

- On Linux `powersave` DVFS (`800–4000 MHz`), sub-microsecond framework CPU gains sit beneath socket + turbo-scaling variance (`Bun`: `-12.3% [-23.7%, +57.1%]` across 5s sustained runs, median `28.51 -> 28.26 µs`; `Node`: `-6.5% [-22.6%, +14.6%]` across 3s runs, `50.01 -> 48.34 µs`, `loadgen < 17%`). CPU-bound PMU counters and pinned paired dispatch isolate the true framework cost.

---

### 08 — AX-First Platform, Milestone 1: Universal Entry Loader, Always-JSON CLI, and the Checkpoint

**Branch:** `feat/ax-first-platform`  
**Scope:** `@nextrush/dev`, `@nextrush/class`, `@nextrush/core/ax`, `nextrush/ax`, `openspec/changes/ax-first-platform/`, `docs/engineering/journey/`  
**Range:** `53a56c37..0edcf59c` (32 commits)  
**Date:** 2026-12-10

---

### Why This Work Mattered

Agents interact with NextRush through the CLI, and the CLI was built for humans. It printed prose, let application code write to stdout, and needed a running port to answer simple questions such as "what routes exist?". That fails agents in three concrete ways: output cannot be parsed reliably, a stray `console.log` corrupts the result, and `serve(app, { port })` at the top level of an entry binds a real port during inspection.

Milestone 1 makes the CLI a machine contract. Every command answers with one JSON envelope on stdout, the entry loader never binds a port, and the CLI reports drift between the code and the lockfile as structured failures with a one-shot fix.

---

### What Changed

1. **Envelopes and errors.** Commands emit `nextrush.cli.v1` (`schema`, `ok`, `command`, `data` or `error`). Failures use a `nextrush.error.v1` object (`code`, `message`, `status`, `fix`, `details`). Projections are `nextrush.model.v1`, traces `nextrush.trace.v1`, and gates `nextrush.receipt.v1`.
2. **Port-free loading.** `serve()` and `listen()` in the Node, Bun, and Deno adapters hand the app to a capture slot (`Symbol.for('nextrush.ax.capture')`) and never listen. The `nextrush` meta-package re-exports those entry points.
3. **Universal entry loader (`packages/dev/src/commands/ax-target.ts`).** Four export styles resolve to one Core Application:
   - a functional `app` export,
   - a `@Module` class, bootstrapped through `registerModuleAsync`,
   - a registered-module export, which carries its original application as the new `RegisteredApplication.application` field,
   - a zero-arg factory, sync or async.

   Every target is disposed after the command runs. Bootstrap logs and shutdown errors go to captured logs or stderr, never raw stdout.
4. **`--plain` opt-out (`packages/dev/src/output/plain-text.ts`).** Plain output renders a key-value outline from the same data object. JSON is the default for every terminal, including PTY sessions.
5. **Project scanner and `doctor --env`.** `nextrush.project.v1` covers ESM/CJS, engine alignment, duplicate `@nextrush/core` copies, lockfile state, and parameter-decorator alignment (`TS1206`, with a bounded scan of at most 2,000 files and depth 8).
6. **Gates.** `diff --base <ref>` and `check` fail with `NR_LOCKFILE_DIVERGED` and `NR_CHECK_FAILED` when the lockfile drifts from the base.
7. **Commands.** `tree`, `routes`, `middleware`, `inspect`, `doctor`, `explain`, `context`, `request`, `batch`, `snapshot`, `diff`, `check`, `docs`, `search`, `schema`, `agent-init`. These are projected from the Core AX engine, not reimplemented.

### RegisteredApplication Decision

The first design dropped registered-module exports to inspect-only, because `RegisteredApplication` exposed the graph and container but not the application. The chosen fix keeps the original Core Application on the registration object. The loader reads `entry.application`. The loader does not build a second projector from `graph`, `container`, or `compiled`, which describe module state but cannot replace the application that `tree`, `routes`, and `request` need.

Type names follow the repository (`AppLike`, `ApplicationGraph`, `CompiledContainer`), not the placeholder names in the design sketch.

---

### Verification

| Check | Command or method | Result |
| --- | --- | --- |
| `@nextrush/dev` suite | `npx vitest run` in `packages/dev` | 432/432 (49 files) |
| `@nextrush/class` suite | `npx vitest run` in `packages/class` | 89/89 (13 files) |
| Type checks | `tsc --noEmit` in `packages/class` and `packages/dev` | clean |
| Lint | `oxlint` on the files changed in the final change set | 0 findings |
| Bundle gate | `pnpm validate:bundle-size` | passed (node-root 121.8 kB min / 41.2 kB gzip) |
| Node dev benchmark | `pnpm bench:dev:node` | PASS 24, WARN 2, FAIL 0 |
| Bun dev benchmark | `pnpm bench:dev:bun` | PASS 28, WARN 2, FAIL 0 |
| Spec (a): PTY `request /users --trace` | pty harness on the spec fixture | one valid `nextrush.cli.v1` line, logs captured |
| Spec (b): `inspect` / `routes` on `serve(app, { port: 8080 })` | real bin | exit 0 in about 0.15 s, empty stderr, port 8080 refused |
| Spec (c): duplicate `@nextrush/core` | `doctor --env` | exit 1, `NR_PROJECT_DUPLICATE_PACKAGE`, remediation |
| Spec (c): lockfile divergence | `diff --base HEAD`, `check` | exit 1, `NR_LOCKFILE_DIVERGED` / `NR_CHECK_FAILED` |

The WARN lines are host CPU-governor warnings (`powersave` with Turbo Boost active), which the benchmark reports as variance risk and does not count as failures.

### Bugs Caught by the Tests

- A `batch` steps file given as an absolute path was consumed as a request path. The `PATH_PATTERN` classifier fixed it.
- Module bootstrap and shutdown `console.log` calls leaked into stdout, invisible to in-process tests and visible only through the built bin. A `console.log` spy test now fails if it recurs.
- Shutdown errors were silently dropped. They now reach stderr, with a RED test proven to fail when forwarding is disabled.

---

### Known Gaps

- **Trace execution-order hops.** `@nextrush/ax` `trace()` still returns `hops: []` (`packages/ax/src/runtime.ts`). Logs are captured, but the middleware-to-handler order is not yet reported. This belongs to Wave 5 and is open.
- **`--help` text.** `--help` prints a plain-text usage block on every command. The always-JSON contract covers data output, not usage text. This is a deliberate choice that needs a maintainer decision.
- **`doctor --env` command label.** Its envelope `command` is `doctor --env`, while other commands use bare names. Tests assert the current label.
- **Module inspect loads twice.** `inspect` on a `@Module` entry loads it once for resolution and again for the legacy payload.
- **Checkpoint proxy.** The Milestone 1 checkpoint (Task 7.2) is a deterministic surface proxy, not agent runs. The "bare 9/9" result reflects a bare profile reading repository docs that contain the answers, so it does not prove the docs help. Task 11.1 covers the agent lift.
- **PTY evidence is ad hoc.** The PTY harness is a local script, not CI. It needs `required_permissions: ["all"]` in this sandbox.
- **Decorator scan is regex-based.** It can match comments or strings. It is bounded, and it reports truncation.

---

### Commits

- Wave 0–5 foundations: `53a56c37` through `ae76dd76`.
- CLI contract and loader: `bf36ec81`, `41e01eac`, `1b924ee0`, `eacd8bd4`, `e8dbecb1`, `24937daa`.
- Checkpoint: `fcc883bb`, `6e1703ff`.
- Wave 6 hardening: `94c5db10`, `82767e68`, `27bca1e5`, `8073888e`, `e6f55486`.
- RegisteredApplication: `59ccaea1` (`@nextrush/class`), `0edcf59c` (`@nextrush/dev`).

Nothing was pushed.

---

## Chapter 09 — AX-First Platform Completion: Waves 7–10, Live OTLP Proof, and the Empirical Agent DX Lab

**Branch:** `feat/ax-first-platform`  
**Scope:** Waves 7 through 10 of `RFC-057` / `ADR-0042` (`openspec/changes/ax-first-platform`), plus final v3 Master Plan parity hardening across `nextrush/ax` and `@nextrush/dev`.

---

### 1. What Waves 7–10 Delivered

Following Milestone 1 (Chapter 08), the second half of the AX-First Platform rollout locked mechanical guardrails across the entire monorepo, proved real-world standalone npm consumption outside the workspace, validated sustained OTLP telemetry under load, and quantified empirical agent lift across all 6 profiles:

- **Wave 7 — Repo-Wide Error Hardening & Mechanical CI Guardrail (`pnpm validate:ax-errors`):**
  - Replaced non-spec bare throws, empty `catch {}` blocks (`logger`, `websocket`, `template`), and raw `String(err)` coercions across all workspace packages while preserving Web-spec `TypeError`/`RangeError` throws via `// ax-allow: web-spec`.
  - Wired `scripts/validate-ax-errors.ts` directly into `pnpm verify` (`498` source files scanned, `0` violations).
- **Wave 8 — Complex Dogfooding Sandbox & 5 Isolated Tarball Proofs:**
  - Built `examples/ax-sandbox/` exercising nested mounts, SSE/NDJSON streams, `ROUTE_METADATA` schemas, hybrid functional + `@Module`/`@Controller`/DI, pure `src/app.ts` + legacy `AX_CAPTURE` entrypoints, stdout-poisoning defense, `withOverrides`, and prod `5xx` fail-closed + `agent-report.v2` `reproStub` round-trips.
  - Packed and verified all 5 isolated `pnpm pack` `.tgz` fixtures (`router-only`, `di-only`, `core+router`, `nextrush` zero-CLI, and `nextrush` + `@nextrush/dev` CLI) outside the monorepo.
- **Wave 9 — Live OTLP Collector Load Proof & 4-Runtime Conformance:**
  - Created `apps/benchmark/suites/telemetry-overhead/otlp-live-load.mjs` with a local loopback HTTP OTLP collector (`/v1/traces`, `/v1/metrics`, `/v1/logs`, `gzip`, `application/x-protobuf` & `application/json`, fault injection `429`/`503`/`200 partialSuccess`/`200 OK`) driven by `wrk`.
  - **30s sustained load (`256` connections, `http/protobuf`):** baseline `29,374 RPS` (p50 `8.62ms`, p99 `17.03ms`, heapDelta `+4.9 MB`) vs live OTLP `22,488 RPS` (p50 `11.16ms`, p99 `27.79ms`, heapDelta `+13.64 MB`, `23.44%` overhead), `14,256` exported spans, `713` gzipped protobuf requests (`8.40 MB -> 1.03 MB`), circuit-breaker open → partialSuccess → recovered (`closed`), `observe.doctor()` healthy, `nextrush.agent-report.v2` valid.
  - **Multi-runtime conformance:** Node (`1,165/1,165`), Bun `1.4.5` (`86/86`), Deno `2.9.8` (`86/86`), and Miniflare `workerd` (`19/19`) all passed with 0 failures.
- **Wave 10 — Public Empirical Agent DX Lab (`apps/benchmark/suites/ax-eval/lab-v1.mjs`):**
  - Expanded `ax-eval` to all 6 controlled scenarios × 5 runs × 6 profiles (`180` total runs) recorded in `apps/benchmark/suites/ax-eval/baselines/wave10-lab-v1.json`.
  - Measured progression: `0%` (`bare`) → `0%` (`package-manifests`, tokens `-83%`) → `16.67%` (`+AGENTS.md`) → `100%` (`+nextrush/ax`) → `100%` (`+CLI`) → `100%` (`+CLI+context`, `1,192` median tokens, `0%` regressions, `0` unsupported claims, `anyNetDrag: false`).
- **Final v3 Master Plan Parity Hardening:**
  - Extended `nextrush/ax`: `withOverrides(app, { headers, state, di })`, `context(app, { route, module, errorCode, pkg, maxTokens })`, `trace()` (`showSecrets`, `maxEvents`, `timeoutMs`, 400 `ROUTE_METADATA` schema attribution, 401/403 culprit hop + `origin`), and `snapshot()` mutating starter stubs.
  - Extended `@nextrush/dev` CLI: `-X`/`-H`/`-d @file`/`@-`, `--explain`, `--compact`, `--max-body-bytes`, `--max-events`, `--timeout`, `--show-secrets`, `--route`/`--module`/`--error-code`/`--max-tokens`, split-hash (`apiHash`/`topologyHash`/`securityHash`/`modelHash`) diffing, and offline `nextrush docs <CODE|topic>` lookup against `errors.json` & `llms.txt`.

---

### 2. Final Release Gate Verification

- `pnpm verify` (build, typecheck, tests, `oxlint`, all `validate:*` scripts, `artifacts:ax:check`, `bun scripts/check-coverage.ts` across 42 packages): **PASS** (`@nextrush/core`: `95.44%` lines / `85.14%` branches).
- `pnpm validate:package-exports`: **PASS** (`41` public packages verified with `publint` + `attw`).
- `pnpm validate:bundle-size`: **PASS** (`edge-core-router: 108.4 kB min / 36.8 kB gzip`, `node-root: 122.1 kB min / 41.3 kB gzip`, zero `./ax` bleed).
- `pnpm bench:dev:node` (`PASS 24 / FAIL 0`) & `pnpm bench:dev:bun` (`PASS 27 / FAIL 0`): **PASS**.
- `pnpm validate:changeset-baselines && pnpm verify:release-state`: **PASS** (`.changeset/ax-first-platform.md` covering all 41 modified public packages).

---

## Chapter 10 — IR Single-Engine Phase 3: Legacy Dispatch Twin Deletion

**Branch:** `feat/phase3-legacy-deletion`
**Scope:** OpenSpec change `ir-single-engine-phase3-legacy-deletion` (23/23 tasks), completing RFC-058's legacy deletion phase after Phase 1 (PR #116) and Phase 2 (PR #117).

---

### 1. What shipped

NextRush now has **one** route-execution engine. The duplicate standalone-router executor and dispatch twin are deleted; the unified executor lives in the leaf package so both `@nextrush/core` and `@nextrush/router` consume the identical code.

- **Executor leaf extraction:** `compose`/`composePipeline`, middleware fastpaths, the stage executor, and `resetRouteMiss404` moved from `@nextrush/core` into the new additive `@nextrush/types/executor` subpath. Core re-exports its public surface verbatim (`compose`, `flattenMiddleware`, `isMiddleware`, `classifyStageKind`, `compileStageExecutor`, `tagStage`, option types) — the core public-surface lock is unchanged and green. A tsdown multi-entry spike first proved shared chunks are not duplicated (`splitting: false` kept; `publint`/`attw` pass).
- **Leaf primitive centralization:** `isThenable`, canonical hostile-getter-safe `toError`/`describeThrown`, `isBodylessMethod`, `SKIP_ON_BODYLESS`, and the shared `Symbol.for` protocol keys (`TIMED_OUT_KEY`, `CAUGHT_ERROR_KEY`, `TRY_SKIP_UNCOMPRESSED`, `ROUTER_DIRECT_DISPATCH`, remaining `TELEMETRY_CARRIER_KEY` copies) now live in `@nextrush/types` root. Per-site domain error semantics are preserved exactly: telemetry keeps `wrapped.name`/`statusCode`/nested `cause`, Node body reads keep `'Request body read failed'`, stream writes keep `'Stream write failed'`, and `@nextrush/di` stays excluded from the coercion chain (its leaf bundle is byte-identical).
- **Standalone unification:** `Router.routes()` dispatches through `CompiledMatcher` slots compiled by the shared executor, cached in a version-stamped snapshot (`RouterState.version` incremented in every mutation funnel: `addRoute`, `use`, `mount`, `reset`; redirects/groups/`all()` ride `addRoute`). Optional `matchRouteId` omission falls back to `match()` with params bound. `Router.match()` compiles its executor lazily (version-stamped `WeakMap` cache, derived HEAD sharing the GET executor identity) — registration compiles **no** closure anymore (the eager `compileExecutor` call per `addRoute` is gone). `allowedMethods()` behavior is byte-identical.
- **Deleted:** router `compileExecutor` family (~255 lines), legacy dispatch (`dispatchNonStatic`/`dispatchSlowCanonical`), `dispatchMatchedRoute`, `dispatchParamRoute`, `middleware-adapter.ts` sealing, `HandlerEntry.executor`/`directSyncHandler`, and core's `compileApplicationCallback` family — replaced by a minimal `compileUnbakedFallback` inside `compile-app.ts` (direct-router fast path, terminal-last detection, bodyless stack split, runner-managed error delegation, telemetry envelope retained).

### 2. Intentional behavior alignments (standalone now matches compiled dispatch)

- Standalone routes skip `SKIP_ON_BODYLESS`-marked middleware on GET/HEAD/OPTIONS/TRACE (compiled dispatch already did; the standalone twin executed it).
- A settled handler's `ctx.next()` now rejects `next() called multiple times` in standalone dispatch too (the len-0 legacy path left a resolving NOOP slot).
- Direct `match().executor(ctx)` calls now behave exactly like `routes()` dispatch for that route: mount-prefixed stripping and current router middleware included, invalidated on any version bump.
- Independent security review later in the cycle also restored the legacy throwing-`then` semantics in canonical `isThenable` (hostile getters surface into each site's existing error handling instead of being swallowed as sync success), re-sealed direct-stage `next` slots, and made the fallback dot-segment scan query-aware.

### 3. Measured evidence (same machine, Node v26.12.1 / Bun 1.4.5)

- **Bundles (min/gzip):** router-leaf 53,929 B / 18,467 B (cap raised to 54,500/18,800 from 49,500/17,150 — the leaf now carries the shared executor and its canonical `toStageIR` naming logic it previously duplicated in smaller form), di-leaf 40,197 / 12,783 (unchanged, zero executor bleed), edge-core-router 160,079 / 53,995 and node-root 180,070 / 60,427 — both **smaller** than the pre-change baseline because the duplicated engine is gone. Caps carry deliberate measured headroom.
- **Registration:** class/DI path N=1000: 44.3 ms vs 40.7 ms pristine (within noise, cv ~12%) — the eager-compile hypothesis showed no measurable drag at these scales; trie insertion dominates. Recorded honestly rather than claimed as a win.
- **Standalone cold first hit (1000 routes):** legacy paid ~6.8 ms on first request (registration prepaid executor closures); unified snapshot pays matcher+route-walk on first hit. Making slot compilation lazy per route first cut an initially measured 29.4 ms eager-slot build to ~13 ms; that ad-hoc comparison is superseded by the committed harness `apps/benchmark/scripts/standalone-first-hit.js` (`pnpm --filter nextrush-benchmark bench:standalone-first-hit`, cold process per run). At HEAD on Node v26.12.1 it measures 4.3–5.2 ms first hit at N=1000 (5 runs, ±0.2–0.7 ms) and ~1.0 µs/req steady-state.
- **Correctness gates:** full `pnpm verify` exit 0 (incl. coverage gate — `@nextrush/types` now measures `src/executor/**` directly at 96.22% lines / 88.96% branches with dedicated stage-executor unit tests, and core branch coverage was restored with targeted AX/stats tests after executor branches moved packages); conformance Node 772/772, Bun 101/101, Deno 93/93, workerd 25/25; `bench:dev:node` PASS 24/FAIL 0, `bench:dev:bun` PASS 28/FAIL 0; parity OK (9 servers agree); xray smoke 261k requests, 0 errors, client CPU 32.2% (SMOKE_ONLY; Deno/workerd throughput UNMEASURED); local CodeQL 0 alerts on 759 JS/TS + 6 Actions files.
- **Independent review:** fresh-context validator PASS on all six delta requirements; contract review confirmed zero in-repo consumer breaks (three LOW intentional alignments above, disclosed in the changeset); security review confirmed no dot-segment/overflow/mount/next-slot/invalidation bypass across 65k-route overflow probes and 4-runtime attacks, with the `isThenable` findings fixed in-cycle.

### 4. Remaining trade-offs

- Router-leaf standalone bundle carries the shared executor (~+3.9 kB min vs old leaf); combined core+router bundles shrink. Splitting fastpath runners out of the executor graph remains a possible future optimization if a leaf consumer needs less than `compileStageExecutor`.
- Boot mount guards, AX live-stack tracing, RFC-059 IR pass manager, OpenAPI `PATH_PARAM_RE`, class response-settler, and broader utility dedup (`serializeCookie`, `escapeHtml`, clock helpers, `describeThrown` copies) are Phase 4 scope, deliberately untouched here. The executor subpath is pass-agnostic by design as their foundation.

---

## Chapter 11 — IR Single-Engine Phase 4A: Native Pipeline Segment Model & Required Router Compile Contract

**Branch:** `feat/phase4a-native-pipeline` (cut from `origin/main` `88794f36`)
**Scope:** OpenSpec change `ir-single-engine-phase4a-native-pipeline`, implementing the first half of RFC-059 (`docs/RFC/framework-composition/059-ir-pipeline-and-pass-manager.md`) under the Phase 4A–4D `v5.0.0` release freeze.

---

### 1. What shipped

NextRush `Application` registration, boot, and compilation now use a single typed pipeline segment IR (`PipelineSegment[]`) instead of splicing synthetic guard middlewares or keeping duplicate fallback matchers.

- **RFC-059 (`059-ir-pipeline-and-pass-manager.md`):** Authored the unified Phase 4 RFC defining `PipelineSegment[]`, the required `Router` compile contract, and the upcoming Phase 4B Pass Manager & `verifyIR`, linked from `docs/RFC/INDEX.md`.
- **Required `Router` compile contract & fail-closed guard (`NR_CORE_UNCOMPILABLE_ROUTER`):** Promoted `Router.compileRoutes()` and `Router.compileMatcher()` to required interface members in `@nextrush/types`, centralized `hasUnsafeDotSeg` / `matchingOptionsOf` / `assertCompilableRouter` into internal `packages/core/src/compiler/router-options.ts` (69 LOC), and enforced fail-closed `NR_CORE_UNCOMPILABLE_ROUTER` validation at `createApp({ router })`, `app.route()`, `app.ready()`, and `app.compile()`. Deleted the 405-line `packages/core/src/compiler/structural-matcher.ts` duplicate, `compileUnbakedFallback()`, and `isDirectRouterMiddleware()`, while keeping standard `optionsDiffer` child routers working as typed `unbaked-mount` segments.
- **Native `PipelineSegment[]` model & boot guard deletion:** Created internal `packages/core/src/compiler/pipeline-segments.ts` (`stage | baked-mount | unbaked-mount | root | error-marker`, 115 LOC) and `packages/core/src/compiler/mount-ownership.ts` (167 LOC). Updated `Application`, `application-boot.ts`, `route-mount.ts`, and `compile-app.ts` to record segments directly and truncate `_segments` cleanly in `rollbackFailedBoot()`. Deleted `createMountGuard()`, `_mountGuardMiddlewareS`, `_rootRoutesMiddleware`, `dropRootIfUnmounted()`, `MOUNT_GUARD_OWNERSHIP_KEY`, `nr.mountGuardPrefix`, `_rm = 1`, `buildGlobalStackModel()`, `ROUTER_DIRECT_DISPATCH`, and the `Application.syncDispatchSafe` getter (zero compatibility shims). `Application.middlewareCount` now reflects registered middleware stages without synthetic guards or boot `root` entries.
- **Plan-derived `CompiledApp.syncDispatchSafe` & AX bridge:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now derive synchronous fast-path eligibility strictly from `CompiledApp.syncDispatchSafe` (`!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Removed the dead `_rm === 1` fallback from `packages/core/src/ax/model.ts` and updated `packages/core/src/ax/runtime.ts` to read `_segments` (fixing traced-runner proxy handling so `trace()` disables `syncDispatchSafe` when tracing pure compiled apps).

---

### 2. Subtle interactions caught during verification

1. **Pre-existing downstream & test doubles without compile capabilities:** Enforcing `NR_CORE_UNCOMPILABLE_ROUTER` caught custom stub routers across `@nextrush/core`, `@nextrush/logger` (`createParamRouter`), and `@nextrush/dev` (`EXT-19` / `EXT-22b` temp entry apps), all reconciled cleanly onto conforming router contracts.
2. **Trace runner proxy & pure `syncDispatchSafe` apps:** When `trace(app, '/other/path')` executed against a zero-middleware pure-router app (`compiled.syncDispatchSafe === true`), `composeTracedPipeline` marked `DISPATCH_SETTLED_SYNC` on terminal exit before its `.then()` hop finalizers ran, causing `createWebRunner` to short-circuit synchronously with empty `hops`. Overriding `compile: () => ({ syncDispatchSafe: false })` on the `ax/runtime.ts` trace target closed this race cleanly.
3. **V8 bytecode gate alignment:** Because `finalizeApplicationBoot()` no longer calls `router.routes()` at boot on compiled apps, `v8-bytecode-gate.test.ts` needed an explicit `r.routes()` call to exercise `createDispatchMiddleware` (measured at **25 B** bytecode, well inside the 100 B inlining ceiling).
4. **Scoped `unbaked-mount` context restoration:** Independent security review identified three gaps in `route-mount.ts`: `ctx.originalPath` and `ctx.params` were not restored across sync/async failures or `next()`, `optionsDiffer` mounts at `'/'` bypassed `createPrefixMount()`, and custom routers lacking `matchesMountPrefix` lacked a `hasUnsafeDotSeg` check before prefix stripping. All three were fixed in `route-mount.ts` (`restoreMountedContext`, `normalizedPrefix === '/'` scope preservation, and `hasUnsafeDotSeg` fallback) with regression coverage in `mount-state-scope.test.ts`.

---

### 3. Measured evidence (same machine: Node v26.12.1, Bun 1.4.5, Deno 2.9.8)

| Bundle target | Baseline 4.0a (`88794f36`) | Post-4A | Delta |
|---|---:|---:|---:|
| `router-leaf` | 53,929 B min / 18,467 B gzip | 53,868 B min / 18,439 B gzip | -61 B / -28 B |
| `di-leaf` | 40,197 B min / 12,783 B gzip | 40,197 B min / 12,788 B gzip | 0 B min / +5 B gzip |
| `edge-core-router` | 160,079 B min / 53,995 B gzip | **154,487 B** min / **52,326 B** gzip | **-5,592 B** min / **-1,669 B** gzip |
| `node-root` | 180,070 B min / 60,427 B gzip | **174,478 B** min / **58,785 B** gzip | **-5,592 B** min / **-1,642 B** gzip |

- **Monorepo verification (`pnpm verify`):** exit `0` across all 51 workspace projects (`160/160` turbo tasks), oxlint (`0` errors, `0` root warnings), `validate:package-exports`, `validate:hot-path-fences`, `validate:bundle-size`, `validate:security-hygiene`, `validate:ax-errors`, `validate:doc-links` (4,662 links / 638 Markdown files), `validate:changeset-baselines`, `sync-docs.ts --check`, `openspec validate --specs` (`23/23`), and `pnpm check:coverage` (`@nextrush/core`: **60/60** test files, **740/740** tests).
- **4-runtime conformance:** Node (`@nextrush/adapter-conformance`) **772/772** (`15/15` files), Bun (`bun-runner`) **101/101**, Deno (`deno-runner`) **93/93**, Cloudflare `workerd` (`workerd-runner`) **25/25**.
- **Security:** Local CodeQL `javascript-security-extended` scanned **761/761** JS/TS files and **6/6** GitHub Actions files — **0 alerts**. Four deliberate ATTACK mutations (mis-ordered auth guard segment, skipped `unbaked-mount` prefix restore on throw, omitted `_segments` rollback truncation, flipped `syncDispatchSafe` under telemetry) each triggered RED (`exit=1`) before restoration.
- **Parity, startup & directional dev-check:** `validate-parity.js` PASS (9 servers agree); `startup-hyperfine.mjs` (`--warmup 5 --runs 25`): `nextrush-bun-n1000` **21.6 ms** (vs Hono 13.2 ms, Elysia 29.6 ms), `nextrush-node-n25` **95.1 ms**; `bench:dev:node` **PASS 24 / FAIL 0** (`cold.n25` **85.3 ms**, `-5.7%`; directional 3s `wire.nextrush.rps` **36,093 rps** under `powersave`); `bench:dev:bun` **PASS 28 / FAIL 0** (`cold.n25` **16.2 ms**, `-3.9%`; directional 3s `wire.nextrush.rps` **68,597 rps** under `powersave`). Deno and `workerd` throughput remain `UNMEASURED`.

---

### 4. Next phase

- Phase 4A leaves the Pass Manager (`PASS_REGISTRY`), `verifyIR` invariants (`INV-01`..`INV-06`), IR AX Trace Pass (deleting `middleware-trace.ts`), OpenAPI `PATH_PARAM_RE`, `@nextrush/class` StageIR, and residual cleanup for sequential Phase 4B, 4C, and 4D changes under the `v5.0.0` release freeze.

---

## 12 — IR Single-Engine Phase 5A: Pass Manager, IR Invariant Verifier, Single-Owner Telemetry, & AX IR Trace Pass

**Branch:** `feat/phase5a-pass-manager-ax-ir`  
**Scope:** OpenSpec change `ir-single-engine-phase5a-pass-manager-ax-ir`, completing Wave 5A of RFC-059 (`docs/RFC/framework-composition/059-ir-pipeline-and-pass-manager.md`) with zero legacy shims.

---

### 1. What shipped

1. **Single-owner `TelemetryObserver` (`@nextrush/types`):** Consolidated `TelemetryObserver`, `TELEMETRY_CARRIER_KEY`, `CLASS_OBSERVED_KEY`, and `MiddlewareMeta` into `@nextrush/types`, adding typed optional hooks (`irPass`, `shutdown`, `flush`, `mountEndpoints`, `runInContext`, `emitLog`, `onMetricSnapshot`, `onProfile`). Deleted `TELEMETRY_CONTEXT_KEY` and all `nr.telemetry*` symbol backdoors across `telemetry`, `errors`, `class`, `logger`, `router`, `core`, `otel`, `runtime`, and adapters.
2. **Pass Manager & Structural Verification (`@nextrush/core/compiler`):** Added `irSchemaVersion: 1` and `IrPass`/`IrPassContext`/`IrPassResult` to `@nextrush/types`, implemented `PASS_REGISTRY` and deterministic `runIrPasses()` (`NR_IR_SCHEMA_MISMATCH`, `NR_IR_PASS_FAILED`), and added dev/test `verifyIR()` (`IR-INV-01`..`IR-INV-06`, throwing `NR_IR_INVARIANT_VIOLATION` when `!app.isProduction`). Removed eager FNV hashing and `CompiledAppIR.modelHash`.
3. **Zero-ledger Route & Boot Introspection (`@nextrush/router`, `@nextrush/core`, `@nextrush/openapi`):** Populated `origin`, `groupPrefix`, and `isAnyMethod` directly on `HandlerEntry` and `CompiledRouteIR`; embedded `meta`/`state` on `PipelineSegment[]`. Deleted `RouteDefinition`, `Router.getRoutes()`, `packages/router/src/ax-ledger.ts`, `packages/core/src/ax-ledger.ts`, `_mwLedger`, and `_mountLedger`. Migrated `@nextrush/openapi` and `apps/website/scripts/generate-openapi.ts` onto `CompiledRouteIR[]` / `compileRoutes()`.
4. **AX IR Trace Pass & `AppIntrospection` (`@nextrush/core/ax`):** Added `AppIntrospection` and `app.introspect()`, implemented `createAxTracePass(sink)` (`order: 200`) and lazy `computeModelHash(ir)`, updated `executeTracedRequest` to compile via `compileApp(app, { runnerManagedErrors: true, extraPasses: [createAxTracePass(sink)] })` without mutating `app._compiledApp`, and deleted `packages/core/src/middleware-trace.ts`.

---

### 2. Measured evidence (Node v26.12.1, Bun 1.4.5, Deno 2.9.8)

- **Monorepo verification (`pnpm verify`):** exit `0` across all 51 workspace packages (`validate:package-exports`, `validate:hot-path-fences`, `validate:bundle-size` [`router-leaf: 51.9 kB min`, `di-leaf: 39.3 kB min`, `edge-core-router: 156.3 kB min`, `node-root: 175.7 kB min`], `validate:security-hygiene`, `validate:ax-errors`, `validate:doc-links` 4,647 links / 629 files, `artifacts:ax:check`, `openspec validate --specs` 23/23, `check:coverage` pass; `@nextrush/core` 61/61 files, 739/739 tests).
- **4-runtime conformance:** Node `772/772` (`15/15` files), Bun `101/101`, Deno `93/93`, Cloudflare `workerd` `25/25`.
- **Parity, startup & directional dev-check:** `validate-parity.js` PASS (9 servers agree); `startup-hyperfine.mjs`: `nextrush-bun-n1000` **18.5 ms** (vs Hono `10.1 ms`, Elysia `21.0 ms`); `bench:dev:node` **PASS 24 / FAIL 0** (`cold.n25` **81.7 ms**, `cold.n1000` **105.2 ms**, directional 3s `wire.nextrush.rps` **40,820 rps** under `powersave`); `bench:dev:bun` **PASS 28 / FAIL 0** (directional 3s `wire.nextrush.rps` **77,140 rps** under `powersave`). Deno and `workerd` throughput remain `UNMEASURED`.


---

## 13 — Waves 5B–5E: Enterprise OpenAPI, `@nextrush/class` IR Unification, Router `static+DOD` Wildcards, Repo-Wide Deduplication & Zero-Legacy v5 Locks

**Branch:** `feat/phase5b-openapi-class-router`  
**Scope:** Waves **5B → 5C → 5D → 5E** (Wave **5F** v5 beta/release held).

### 1. What shipped

1. **Wave 5B (Enterprise OpenAPI, `@nextrush/class` IR & Router Cleanup):**
   - Fixed `inline-contract.ts` metadata projection, upgraded `@nextrush/openapi` (zero core/router deps, IR-first paths, `ParamConstraintIR`, `$ref` schema deduplication, `QUERY` 3.2.0, Scalar/Swagger CSP + self-hosted `assetsBaseUrl`, zero-overhead `mountOpenApi`).
   - Removed `box.handler` indirection and `buildFusedPlainHandler` in `@nextrush/class`, lowered slot-free stages to `StageIR`, fixed observed-vs-unobserved telemetry parity, and wired `CLASS_OBSERVE_PASS_KEY`.
   - Deleted `RouteMatch.executor` and `MatchState.matchExecutorCache` in `@nextrush/router`, precomputed `PrecedenceKey`, eliminated `PARAM_NAME_PATTERN` ZWJ/ZWNJ ReDoS, and locked `staticRoutes` + `dod-table.ts` via Node/Bun micro-spike.
2. **Wave 5C (Router Wildcard DOD, `Symbol.for` Consolidation & 10 Cross-Pkg Dedups):**
   - Added precedence-safe unambiguous prefix-wildcard fast-path in `dod-table.ts` + eliminated `walk-pool.ts` per-call closure/object allocations and double constraint validation.
   - Consolidated duplicated `Symbol.for(...)` keys into `@nextrush/types` / `@nextrush/types/symbols`, created `@nextrush/types/utils` for 10 cross-package Web-pure deduplications (dot-segment guard, strict `parseSizeLimit`/`formatBytes`, `createHmacKeyCache`, `Uint8Array` Base64/Base64URL, IP/CIDR, Standard Schema issue mapping, `escapeHtml`, `hasControlChar`), and deleted 6 dead constants in `@nextrush/cookies`.
3. **Wave 5D & 5E (Zero-`@deprecated`, Zero-Legacy Shims, 42/42 Lint & Mechanical Gates):**
   - Deleted all 7 `@deprecated` symbols, all 4 `no-deprecated` suppressions, and legacy shims (`createHandler`, flat Deno `cert`/`key`, `ServerAddress.hostname`, `legacyDevCli`, `isBunRuntime`/`isDenoRuntime`, `LEGACY_RATE_LIMIT_HEADERS`, `@nextrush/di` global `container` & `readLegacyDesignParamTypes`).
   - Wired `oxlint` across all 42 packages, added `scripts/validate-v5-invariants.ts` into `pnpm verify`, added `@nextrush/adapter-edge` and `@nextrush/class` bundle caps, graduated `@nextrush/cookies` out of coverage exclusions (`97.65%` lines / `94.73%` branches), and fixed Bun Brotli capability probing in `@nextrush/compression`.

### 2. Measured evidence

- **Build, lint & mechanical gates:** `pnpm build` (51 packages), `pnpm lint` (`oxlint` across all packages + `website`), `pnpm validate:package-exports` (41 public packages via `publint` + `attw`), `pnpm validate:hot-path-fences`, `pnpm validate:v5-invariants`, `pnpm validate:bundle-size`, `pnpm validate:security-hygiene`, `pnpm docs:sync:check`, and `pnpm test:scripts` (`82 pass, 0 fail`) all exited `0`.
- **Targeted package suites & typechecks:** `@nextrush/types` (`13/13` files, `101/101` tests), `@nextrush/router` (`50/50` files, `505/505` tests), `@nextrush/core` (`61/61` files, `741/741` tests), `@nextrush/helmet`, `@nextrush/rate-limit`, and `@nextrush/request-id` tests + typechecks all passed.
- **4-runtime conformance:** Node (`@nextrush/adapter-conformance`, `15/15` files), Bun (`101/101`), Deno (`93/93`), and Cloudflare `workerd` (`25/25`) all passed.
- **Security & contracts:** Local `pnpm security:codeql` (`javascript-security-extended`) scanned `765/765` JS/TS files and `6/6` GitHub Actions files with **0 alerts**. Independent `se-security-reviewer` (`SEC-001` `%2f` dot-segment & `SEC-002` empty/invalid CIDR suffix fixes) and `se-contract-checker` both returned `VERDICT: PASS`.
- **Directional `dev-check`:** Node (`inproc.nextrush.us` `0.536 us/req`, `cold.n1000.vs_hono` `0.92`, `PASS 5 / FAIL 0`); Bun (`inproc.nextrush.us` `2.008 us/req`, `inproc.nextrush.vs_hono` `0.95`, `inproc.nextrush.vs_hono.h12` `0.87`, `FAIL 0`).

---

## 14 — Shared Extraction & Architecture Cleanup (`@nextrush/shared`, `@nextrush/observe`, `@nextrush/ax`)

**Branch:** `feat/phase5b-openapi-class-router`  
**Scope:** Waves **W0 → W6** (local commits only; no push).

### 1. What shipped

1. **`@nextrush/shared`:** Tree-shakeable domain subpaths (`executor`, `settle`, `error`, `http`, `time`, `encoding`, `net`, `text`, `schema`) extracted from `@nextrush/types`; types package locked to tokens + symbols only with permanent `validate:architecture-boundaries` gates.
2. **Helper dedupe:** CORS/helmet HTAB path via `hasCtlChar(..., true)`; AX helpers renamed to avoid false-duplicate collisions; unused workspace dependency edges removed.
3. **`@nextrush/observe`:** Meta-package owns `observe()` / `ObserveModule`, wraps telemetry + otel + profiler; deleted `nextrush/observe` shim; acyclic DAG (`telemetry` ← `otel` ← `observe`).
4. **`@nextrush/ax`:** Agent Experience engine extracted from `@nextrush/core` (~4.9k LOC); `nextrush/ax` remains an optional peer re-export; core ships request-pipeline only.
5. **Conformance:** `suite.ts` split into `scenarios/{request,response,streaming,security,query,telemetry}.ts`; architecture-boundaries registered in `pnpm verify`.

### 2. Measured evidence (this session)

- Architecture boundaries: GREEN (`types-purity`, unused deps, duplicates, layer direction).
- Bundle gate: GREEN (router-leaf / di-leaf / edge-core-router / node-root / edge-adapter / class-di within budgets; core leaf lighter after AX extraction).
- Package suites: `@nextrush/telemetry` 177 tests, `@nextrush/observe` 101, `@nextrush/otel` 76, `@nextrush/ax` 101, `@nextrush/core` 641 — all passing after extraction.
- Deferred: internal modular split of `telemetry.ts` (~1.7k LOC) kept bounded after observe move.

### 3. Commits

- W0–W3: shared extraction + helper dedupe (`9fa843a7` … `c4da784e`)
- W4: `@nextrush/observe` (`361e0c80`)
- W5: `@nextrush/ax` (`cb275837`)
- W6: conformance split + permanent gates + this journey entry

---

## 15 — Profiling Platform Upgrade, Deduplication & Algorithmic Hardening

**Branch:** `fix/redteam-remediation-129-141` (`41a1ffdc` … `9dd5f1c1`)  
**Runtimes Verified:** Node `v26.15.1` · Bun `1.5.0` · Deno `2.9.9` (`i5-8300H`)

### 1. What shipped

1. **Two-speed benchmark & hardware telemetry platform (`aaffea5b`, `706a6b5c`):** Added Coffee Lake Intel TMA L1 (`--tma`), extended PMU counters, HT-sibling interference guard (`MAX_CLIENT_SIBLING_NOISE_PCT=15`), `wrk2` open-loop driver, `perf-loop.mjs` (`pairedBootstrapCI`), `bench:history` (`node:sqlite` ledger), `bench:host-prep`, and unblocked `deno/nextrush-deno.js` via workspace `dist/` import map.
2. **Router, Runtime & Security hardening (`41a1ffdc`, `6dcbd796`, `8ef85cad`, `6a26ba88`):**
   - Strict RFC 6265 OWS trimming (`0x20`/`0x09` only) across `@nextrush/cookies` + `@nextrush/csrf` and seeded `fast-check` fuzz tests for `url-decode.ts`.
   - `DeadlineScheduler._minDueMs` idle wheel skip (`@nextrush/runtime`), single-pass `validMask` constraint backtracking (`@nextrush/router/walk-pool.ts`), lazy `constrainedParamMap` (`@nextrush/router/registration.ts`), and preserved `/prefix/*` DOD fast path alongside root `/*` (`@nextrush/router/dod-table.ts`).
   - Zero-RegExp single-wildcard origin matcher (`@nextrush/websocket`), single-pass `getAllExemplars()` (`@nextrush/telemetry`), single-pass OpenAPI path parser (`@nextrush/openapi`), and `> 8` header index promotion (`@nextrush/adapter-deno`).
3. **Cross-package deduplication & cycle removal (`1fea683c`, `78b309ae`, `d4bd5fcb`, `9c1178cd`, `9dd5f1c1`):** Consolidated `isCookieOws`, `isHttpToken`, `safeDecodeURIComponent`, `safeReadString`/`safeReadNumber`, `firstHeaderValue`, `waitWithSignal`, `decodeSpanRecord`, `aggregateHistogramSlot`, `toBase64`, `describeMissingPeerError`, `joinPaths`, `probeDodSlice`, and `finishFieldAsync`; eliminated `walkNull ↔ walk` mutual recursion cycle (`cycles_total: 14 → 13`).

### 2. Measured evidence

- **Security & Conformance:** `pnpm security:codeql` (`0` alerts across `827/827` JS/TS files + `6/6` GitHub Actions files); `@nextrush/adapter-conformance` (`15/15` files, `816/816` tests across Node, Bun, Deno, Edge, Next.js); all 6 `validate:*` gates + `pnpm test:scripts` exited `0`.
- **Sequential isolated X-Ray (`HEAD 9dd5f1c1`, `8s`, `clientSiblingNoisePct: 8.0%–13.8%`):**
  - Node `v26.15.1` (`SMOKE_ONLY`): `50,612 cyc/req` (`-229`), `43,136 insn/req` (`-630`), `0.40%` branchMiss, `41,624` `wrk` rps.
  - Bun `1.5.0` (`INVALID` — Pass 2 client CPU `77.1%`): `12,781 cyc/req` (`-260` vs Cut #1), `1.06 IPC`, `53.24%` TMA Frontend, `80,241` `wrk` rps.
  - Deno `2.9.9` (`INVALID` — Pass 2 client CPU `73.1%`): `19,634 cyc/req` (`-1,444` / `-6.85%`), `1.04 IPC`, `65.45%` TMA Frontend, `65,972` `wrk` rps.

---

## 16 — Foundation Zero-Legacy Hardening: Shutdown DAG, Telemetry Worker Purge, IR v2 Security & `ADR-0043`

**Branch:** `fix/redteam-remediation-129-141`
**Runtimes Verified:** Node `v26.15.1` · Bun `1.5.0` · Deno `2.9.9` (`workerd`: `UNMEASURED`)

1. **Lifecycle shutdown DAG:** Replaced reverse `Promise.all` shutdown with a dense typed-array Kahn DAG spanning all registered extensions (transitive collapse over `destroy`-less nodes, deduplicated `needs`, cycle detection), setup-bound `onClose` ownership, shared monotonic `TeardownContext` (also passed on `rollbackFailedBoot`), and `@nextrush/class` remaining-budget forwarding.
2. **Atomic telemetry worker & capability purge:** Removed broken `@nextrush/telemetry/worker`, `@nextrush/observe/worker`, `TransportOptions`, `TelemetryOptions.transport`, `SelfTelemetrySnapshot.workerStats`, and unreferenced `RuntimeCapabilities.workers` / `.sharedArrayBuffer` (leaving `@nextrush/otel`, `@nextrush/profiler`, and `@nextrush/telemetry/cls` intact).
3. **IR v2 security hardening & `ADR-0043`:** Added `StageEffects.ENFORCES_REQUEST_SECURITY = 1 << 7` (`0xff` / `0xdf`), compacted `RouteCaps` to 3 contiguous bits (`0x07`), trimmed `EXECUTION_TIERS` to 3 active literals, bumped `irSchemaVersion` to `2`, fixed `PassManager.snapshotStructuralIr()` metadata cloning and `@nextrush/ax` handler-stage effects, wired `@nextrush/dev` to canonical `@nextrush/types`, and locked the future off-thread boundary in `ADR-0043`.
4. **Zero-legacy RFC sweep & mechanical gate:** Reconciled `RFC-055`, `RFC-058`, `RFC-059`, `RFC-060`, and website `runtime.mdx` / `types.mdx`; expanded and wired `scripts/validate-foundation-legacy-purge.mjs` into `pnpm verify`; cleared 26 `oxlint` errors, 6 stale conformance options, and `@nextrush/profiler` branch coverage (`96.40% lines / 89.32% branches`).

---

## 17 — Domain Decongestion: Foundation Leaf Packages, `@nextrush/shared` Retirement & Monotone Plan Builder

**Branch:** `feat/architecture-refoundation-wave2` (commits `248ae800` … `63245eef`, plus the sign-off commits that follow)
**Runtimes Verified:** Node (monorepo build, typecheck, Vitest suites) · `workerd` (`25/25` real-isolate conformance via Miniflare) · Bun `1.5.0` (`105/105` conformance) · Deno `2.9.9` (`97/97` conformance)

### 1. What shipped

1. **Acyclic foundation packages:** `@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/schema`, and `@nextrush/stage` added as L0/L1 leaves; `@nextrush/errors` expanded with structured and capability subpaths.
2. **Migration off the shared bucket:** all L1 leaf and middleware packages, `@nextrush/runtime`, all six adapters, `@nextrush/adapter-conformance`, `@nextrush/express-bridge`, and the L2–L5 packages now import from canonical owners.
3. **`@nextrush/shared` deleted** and `@nextrush/types` reduced to types plus `unique symbol` declarations (`dist/index.js` is `export {};`). The 57 canonical `Symbol.for` declarations are consolidated across the 9 domain symbol files (retiring obsolete `nextrush.context.cold` and `nextrush.context.responseHeaders` and adding `nextrush.stage.descriptor.v1`).
4. **Monotone `PlanBuilder`** replaces the pass manager: linear `O(R·S)` seal, `Application.addPlanObserver`, and a frozen `@nextrush/core/manifest` subpath. The snapshot IR API was removed.
5. **Mechanical boundary gates:** `validate:architecture-boundaries` (empty types allowlist, forbidden `@nextrush/shared`, middleware `@nextrush/stage` ban, LOC caps) and `validate:v5-invariants` (canonical `Symbol.for` owner allowlist, alias and bracket detection).

### 2. Defects fixed during final sign-off

- **Dangling `else` in cycle detection:** in `hasCycle` (`packages/core/src/compiler/plan-builder.ts`), the `else if` branches for `Map` and `Set` bound to an inner `if`, so those cycle checks were dead code. Braces restore them; `IR-INV-11` now covers cyclic Map keys, Map values, and Set members while continuing to accept shared acyclic DAG references.
- **Exact class-lowered stage-identity binding in `wrapHandler` & `verifyIR`:** `wrapHandler` previously accepted a numeric `subsumedPreStageCount` and trusted `CLASS_OBSERVED_KEY` alone, which allowed either an observer-injected security `ONION` stage to be shifted into the splice window or a forged `CLASS_OBSERVED_KEY` wrapper to subsume non-class security stages. Replaced `subsumedPreStageCount` with `subsumedPreStages`, bound route-level class-lowered pre-stages one-shot via a private `WeakMap` snapshot (`registerClassLoweredPreStages` / `readClassLoweredPreStages`) in `@nextrush/stage-meta`, rejected observer-injected stages and `BODY`/`READS_BODY`/`>= HANDLER` stages in `wrapHandler`, and mirrored the same ownership check and own-data-descriptor `CLASS_OBSERVED_KEY` validation in `verify-ir.ts`'s `fusedMatch`.
- **Scaling test stability:** the linear-seal assertion now compares `R=1200` against `R=4800` with an 8× ceiling (linear ≈ 4×, quadratic ≈ 16×), since the earlier 2.4× ceiling flaked under parallel Turbo load.

### 3. Measured evidence

- `pnpm build`: `50/50` tasks successful. `pnpm typecheck`: `51/51`. `pnpm lint`: exit `0`.
- `turbo run test` excluding `nextrush-benchmark`: `100/100` tasks successful.
- `pnpm check:coverage`: every non-excluded package passes. Lines / branches / statements for the new work: `@nextrush/core` `93.25% / 87.36% / 92.06%`, `@nextrush/http-codec` `95.83% / 87.13% / 92.68%`, `@nextrush/stage-meta` `100% / 98.05% / 99.72%`, `@nextrush/schema` `100% / 100% / 100%`, `@nextrush/stage` `96.64% / 91.87% / 96.87%`.
- All 18 `pnpm verify` repository gates (`validate:bins`, `validate:esm-only`, `validate:manifest-composition`, `validate:package-registry`, `validate:lint-rules`, `validate:build-plugins`, `validate:doc-links`, `validate:bundle-size`, `validate:hot-path-fences`, `validate:v5-invariants`, `validate:architecture-boundaries`, `validate:ax-errors`, `validate:security-hygiene`, `validate:foundation-legacy-purge`, `docs:sync:check`, `validate:clean-checkout`, `test:scripts`, `artifacts:ax:check`) plus standalone `validate:package-exports`: all exit `0`.
- `pnpm security:codeql` (`javascript-security-extended`): `0` alerts.
- **Known pre-existing failure, not introduced here:** the `apps/benchmark` `node --test` suite reports `21` failing of `1029` tests on this branch and on its base `6ff91e74` with an identical failing set (publishable-evidence and sampling-gate tests). It is excluded from the workspace test gate above and remains open.

---

## 18 — Wave 0–1 Hardening, 8-Family SSOT Consolidation & Core/Compiler Slimming (`Option 1`)

**Branch:** `feat/architecture-refoundation-wave2` (`v5-wave0-1-hardening-ssot-and-core-slimming`)
**Runtimes Verified:** Node `v26.15.1` (`819/819` conformance) · Bun `1.5.0` (`105/105` conformance) · Deno `2.9.9` (`97/97` conformance) · `workerd` (`UNMEASURED`, binary not installed locally)

### 1. What shipped

1. **Locked `Option 1` Package Topology:** Kept all 47 public npm packages (`ADR-0046`) and left `.changeset/config.json` `"fixed"` at its 8-package Core Fixed Train so the other 39 packages stay strictly independent.
2. **8-Family Monorepo SSOT Consolidation (`-5,464` lines deleted across core/foundation):** Consolidated lazy ALS, prototype-key guards, `TextDecoder` + bounded LRU, header guards, IP/CIDR validation, path decoding/joining, 2xx–5xx `HTTP_STATUS_MESSAGES`, and single-pass `scanJsonDepthAndEscape()` into `@nextrush/http-codec` and `@nextrush/errors`, locked by `DUPLICATE_HELPER_NAMES` in `scripts/validate-architecture-boundaries.ts`. Deleted dead `pass-manager.ts`, `verify-ir.ts`, and legacy `observer.irPass` / `optionsClosedIrPass`.
3. **Runtime, Adapter, Serverless & Quadratic Cold-Start Hardening:**
   - Hardened `WebBodySource` (per-call limit enforcement across cached buffers, concurrent `buffer()`/`text()`/`json()` coalescing with `_inFlightLimit` isolation, `_cachedText` memoization, `415` on decoded non-`identity` `Content-Encoding` while keeping raw `buffer()` bytes, strict `trustedContentLength <= effectiveLimit` gating for `req.text()`).
   - Fixed Bun native lowered routes (`O(R)` table freezing dropping `N=1000` cold build from `102.4 ms` → `7.01 ms` / `2.94 ms` warm on Bun and `78.2 ms` → `5.47 ms` / `3.66 ms` warm on Node; truthful auto-`HEAD` `ctx.method`; WS `excludePaths` opt-out; `SEC-001` dot-segment `400` preservation through `fallbackFetch` with `#fragment` boundary fix).
   - Added default `1 MiB` `stream-bounded` limit on `@nextrush/adapter-deno`, removed `deferMicrotasks(SETTLE_TURNS + 1)` on `@nextrush/adapter-node`, added `duplex: 'half'` in `@nextrush/testing`, hardened Azure/GCF/Vercel peer IP & bounded stream reading, and fixed SSE abort stream closing in `@nextrush/observe`.
   - Added O(1) `router.matchingOptions`, `router.childRouters`, and `MountDelta`, dropping `M=50` `compileRoutes()` calls from `253` → `0` (`route`/`ready`) / `1` (`compile`, `2.87 ms` median).
4. **Core Safety Floor, `HostInspectionPort` & Leaf Slimming:**
   - Added compile-time `HostInspectionPort` (`@nextrush/types`) + `HOST_INSPECTION_PORT`/`ROUTER_LEDGER` (`@nextrush/http-codec/symbols`), removing private `_segments`/`_compiledApp`/`_telemetryObserver` casts across `@nextrush/class`, `@nextrush/ax`, `@nextrush/telemetry`, and `@nextrush/openapi`.
   - Exposed `@nextrush/core/compiler`, skipped `PlanBuilder` at runtime for 0-observer/0-telemetry apps while running shared always-on `verifyCompiledAppFast()` with full 17/17 seal parity, enabled bodyless-aware `directStaticGet` (including non-canonical `GET /ping/`), and slimmed `@nextrush/errors` (`./http`, `./operator`, `./validation`), `@nextrush/stage` (unified `CursorDispatch` + `./policy`), `@nextrush/stage-meta` (`./ext`), and `@nextrush/router` (`./ax` + decoupled `accept-query.ts`).

### 2. Measured evidence

- **Cold-start & in-process JSON:** `N=1000` `buildNativeRouteTable()` `5.47 ms` cold / `3.66 ms` warm (Node `v26.15.1`, `21×`), `7.01 ms` cold / `2.94 ms` warm (Bun `1.5.0`, `35×`); `M=50` mounts `compileRoutes()` `253 → 1` (`2.87 ms` median); `inproc POST JSON` (`bodyParser()`) `38,171 req/s` Node / `107,227 req/s` Bun (`0` errors, `directStaticGet: true`).
- **Bundle sizes (`validate:bundle-size`):** `router-leaf` `64.6 kB` (`-3.9 kB`), `cookies-leaf` `21.5 kB` (`-4.0 kB`), `di-leaf` `42.4 kB`, `edge-core-router` `239.6 kB / 79.1 kB gz`, `node-root` `264.2 kB / 86.7 kB gz`, `edge-adapter` `243.7 kB / 80.7 kB gz`, `class-di` `346.8 kB / 112.4 kB gz` (`0` leaked AX markers).
- **Conformance & gates:** Node `819/819`, Bun `105/105`, Deno `97/97`; `pnpm build` (`50/50`), `pnpm typecheck` (`51/51`), `pnpm lint`, `pnpm test:scripts`, `pnpm artifacts:ax:check`, `pnpm security:codeql` (`0` alerts), and all repository `validate:*` gates green.




---

## 19 — Decoupled `@nextrush/auth` & `@nextrush/class` Guard/AX Parity (`RFC-063` / `ADR-0049`)

**Branch:** `feat/architecture-refoundation-wave2` (`4176dea4` .. `a714a48d`, plus Wave 4 docs/skill commit)
**Scope:** `@nextrush/stage-meta`, `@nextrush/errors`, `@nextrush/class`, `@nextrush/auth` (new, 48th public package / 40th independent), `nextrush/auth` (optional peer subpath), `skills/nextrush-auth/SKILL.md`

### 1. What shipped

1. **Foundation (`M-00`, `4176dea4`):** Registered `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` in `@nextrush/stage-meta`, added opt-in `errorHandler({ logMinStatus })` in `@nextrush/errors`, and landed `RFC-063` + `ADR-0049`.
2. **`@nextrush/class` guard and AX parity (`M-01`, `8ac343c4`, `dfdaf481`):** Added `@AuthPolicy()`, `@Public()` (with inheritance precedence and fail-closed `CLASS_CONFLICTING_AUTH_POLICY` on same-target conflicts), `GuardUnauthorizedError`, compile-time `StageEffects` + `SecurityCapabilities` forwarding (including telemetry-observed routes), per-guard named lowered stages, and shared `401`/`403` `denyGuardResponse()` across all four mirrored guard denial sites.
3. **Pure L1 `@nextrush/auth` core (`M-02`, `3aafe4a9`, `b9826c33`):** Shipped progressive-disclosure `createAuth()` (`auth.optional()`, `auth.protect()`) alongside the four separated contracts (`authenticate`/`composeProviders`, `resolveAuthority`/`validateImpersonation`, `authorize`/`validateScopeConstraints`/`buildScopedFilter`, and fail-closed `onDecision`/`mandatoryAudit`), immutable frozen `AuthContext` (never freezing vendor `raw`), built-in `requireRole`/`requirePermission`/`requireScope`/`forbidImpersonation`, and `./testing`.
4. **Track symmetry & adapters (`M-03`, `M-04`, `55241e12`, `4581eef7`, `a714a48d`):** Added `@nextrush/auth/class` (`createClassAuthGuard`, `@CurrentAuth`, `@CurrentScope`), `@nextrush/auth/cls` (slotted `AsyncLocalStorage` isolation), `./better-auth` (`betterAuthProvider` separated from `mountBetterAuth` with `trustProxy: false` default and URL hygiene), `./jwks` (Web Crypto `RS256`/`ES256`/`EdDSA`, `minRefreshIntervalMs` cooldown, `expectedTokenUse` ID-token confusion guard, `crit` validation, Keycloak/Okta/Auth0/Clerk claim mappers), `./webhook` (constant-time HMAC, secret rotation, atomic `ReplayStore.claim()`, non-user `WebhookVerificationContext`), and optional `nextrush/auth` peer subpath (`AUTH_PEER_MISSING`).
5. **Docs, Agent Skill & counts (`M-05`):** Published ASCII-only `packages/identity/auth/README.md`, Mermaid `packages/identity/auth/ARCHITECTURE.md`, standalone `skills/nextrush-auth/SKILL.md` (cross-linked from `skills/nextrush`, `nextrush-functional`, and `nextrush-class`), updated `packages/class/README.md`, updated public-package counts (`47` -> `48`, `39` -> `40`), reconciled `RFC-063` and `ADR-0049` statuses, and added the minor changeset.

### 2. Documentation notes

- `RFC-063` recorded an early proposed type sketch (`AuthSubject` / `activeScope`), while shipped docs and `skills/nextrush-auth/SKILL.md` document the exact source-verified exports (`AuthenticatedAuth` / `AuthenticatedAuthContext`, `TenantScope`, `PolicyEvaluatorFn(ctx, auth, signal)`, `ScopeConstraint` `{ field, op, value? }`).
