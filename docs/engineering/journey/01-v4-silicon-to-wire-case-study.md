# Making NextRush Smaller, Faster, and Harder to Break: An Engineering Case Study

> **Draft status:** Internal engineering write-up covering the work on `perf/boot-compiled-di-class` above `main` (`5184f5eb`). Intended as source material for a future NextRush engineering post or architecture note.

Performance tuning in TypeScript frameworks usually fails for one of two reasons. Either teams chase micro-benchmarks while ignoring protocol security and shutdown behavior, or they add abstractions faster than their hot paths can shed them.

On `perf/boot-compiled-di-class`, we took the opposite route across 14 commits and a final four-wave hardening pass. We deleted legacy code when it stood in the way, moved cost from per-request execution to boot time, packed hot fields into predictable shapes, and wired automated CI gates so regressions fail builds before anyone opens a profiler. Across that branch, the diff touches 404 files: 23,012 insertions and 91,944 deletions (68,932 fewer lines overall).

This document walks through what changed, why the obvious fixes failed, where real bugs surfaced, and what our measurements show today.

---

## Starting Point: Deleting Before Tuning

Before tuning hot loops, we went after structural bloat. Every layer carried compatibility shims, multi-stage bootstrap pipelines, eager per-request allocations, and duplicate helper code that inflated both cold starts and V8/JSC parse cost.

Our rule was blunt: drop legacy aliases, merge duplicated paths, and enforce `"erasableSyntaxOnly": true` in TypeScript across all 12 non-decorator core packages (`@nextrush/types`, `errors`, `stream`, `runtime`, `router`, `core`, `body-parser`, `nextrush`, plus the `node`, `bun`, `edge`, and `deno` adapters). Only `@nextrush/class`, `@nextrush/di`, and `@nextrush/testing` keep `"erasableSyntaxOnly": false` for TypeScript decorator emission. That constraint keeps core JavaScript output free of hidden helper boilerplate and forces explicit runtime code.

---

## 1. Compiling DI and Class Controllers at Boot

Decorator-driven controllers and dependency containers often spend request time walking metadata, resolving token graphs, checking request scopes, and building parameter arrays on every call. Even fast routers lose their lead if the controller bridge re-runs container resolution per request.

In `d8ec6f08`, we rewrote `@nextrush/di` and `@nextrush/class` around a simple split: do graph analysis once at app boot, and emit direct execution closures for request time.

Inside `packages/di/src/`, `compiler.ts`, `graph-analyzer.ts`, `route-planner.ts`, and `thunk-compiler.ts` validate module visibility, check cycles, and compile resolved provider bindings into indexed slot thunks and disposal plans during startup. Next, inside `packages/class/src/`, `route-compiler.ts`, `param-invoker.ts`, `pipeline-stages.ts`, and `response-settler.ts` bypass the old six-stage bootstrap walker and registrar ceremony. Controllers without guards, interceptors, filters, or validation compile straight into fused plain handlers; controllers that need them get compiled pipeline wrappers.

The trade-off is front-loaded startup checks: misconfigured dependency graphs throw synchronously at boot instead of waiting for the first matching request. For production APIs, failing at boot is what you want.

---

## 2. Keeping Every Request Out of Slow Objects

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

## 3. Protocol Hardening, Parsing Shields, and Load Shedding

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

## 4. Benchmark Harness Discipline and Guardrails

Old benchmark runs lied subtly. Sometimes the server died silently under an unclosed process group, sometimes Node and Bun ran slightly different scenarios or unequal core counts, and sometimes first-run JIT warmup bias skewed whichever framework happened to go first.

Across `3117f4bf` through `c76f79dc`, we rebuilt `apps/benchmark`:

* Added `ProcessSupervisor` with PGID lifecycle cleanup so hung servers never leak across runs.
* Standardized parity validation (`validate-parity.js`) before measuring, added `oha`, `wrk`, and `k6` drivers, and enabled `--rotate` counterbalanced ordering plus disjoint core pinning (server pinned to core `0`, load generator pinned to cores `1,2,3` on our 4-physical-core test box).
* Moved temporary `dev-check` bundle builds into OS `tmpdir` so editor file watchers and RAM aren't bloated during repeated bundle audits.
* Locked core bundle budgets in `dev-check`: **75.7 KB** root (budget 80 KB), **80.3 KB** Bun (budget 85 KB), and **94.9 KB** Node (budget 95 KB). Leaving 100 B of headroom on Node is tight; any shared runtime cleanup has to pull its weight in bytes too.

---

## Where Things Stand Right Now (Verified Evidence)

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

## What Remains Open

Three boundaries sit on the checklist before this branch becomes a tagged release or public benchmark page. First, Node bundle headroom is down to 0.1 KB (`94.9 KB` against the `95 KB` cap), so any new feature in core, router, runtime, or `@nextrush/adapter-node` needs byte-neutral refactoring or trimming elsewhere first. Second, we still need a publishable `--profile full` sweep locked to the `performance` CPU governor (`cpupower frequency-set -g performance`) so variance across 3+ repeats is clean enough for public tables. Third, once reviewed, this draft can move into `apps/website/content/blog/` as an MDX engineering post paired with updated package docs.
