# NextRush deep dive — bottlenecks, overhead, and the road past the current ceiling

Date: 2026-12-12. Scope: where time, instructions, cycles, and bytes actually go;
what can be removed, what can only be optimized, and what the honest ceiling is
on each runtime. Evidence labels: [MEASURED] executed this session or in the
AWS runs, [SOURCE] read in current code, [INFERRED] mechanism without direct
counter proof, [UNMEASURED] not yet executed. Maintainer directive honored
throughout: **no legacy retention, no backward-compatibility shims** — this is
an early-stage framework and dead weight gets deleted, not preserved.

## 1. Executive verdict

NextRush is already within ~6% of the Bun stringify floor and ~15% of the
Node floor on hello-world. The remaining gap to Elysia (Bun, −4.8% geomean)
and Fastify (Node, −6.6% geomean) is structural: compiled hot paths and
schema serializers there, interpreted generic dispatch here; plus defensive
parse work we perform that benchmark baselines skip. Two roads exist:

- **Level A (stay on runtime HTTP APIs):** bounded wins — Bun hello ceiling
  1.06–1.14×, Node ~1.19×, larger on async/POST paths. Achievable by
  consolidation (one dispatch engine) and targeted surgery (POST executor,
  serializer codegen spike, static-route lane).
- **Level B (raw-socket HTTP):** measured prototype headroom 3.6–3.9× in
  instructions, realistic production value ~2–2.5× after full parser costs.
  It is a security-surface decision (own HTTP parser) and does not exist on
  Edge/Workers. RFC territory, not a patch.

Everything below is the evidence for those sentences.

## 2. Evidence base

AWS two-machine runs (c8i.xlarge pairs, ap-southeast-1, separate loadgen VM,
commit `9e83312e`): Bun run `nb-bun-202612120156` (62 min), Node run
`nb-node-202612120302` (108 min, publishable profile). Full reports in
`CLOUD-RUN-STATE-2026-12-12.md` storage locations. Local pinned floors
(instructions/request, fixed-rate): Bun bare TCP write 3,309; manual
HTTP-over-TCP 4,236; Bun HTTP prestring 14,586; Bun stringify 15,423;
NextRush Bun 16,394. Node manual TCP HTTP 12,570; Node prestring 37,961;
catalog raw 39,346; NextRush 45,198. In-process proofs (this investigation,
`/tmp/opencode/deepdive/bench.mjs`, Node 26 / Bun 1.4.5, 200k iterations +
20k warmup per variant):

- Dispatch: AOT-style table dispatch returning a string costs 0.098 µs/op
  (Node) / 0.076 µs/op (Bun); adding `new Response` (AOT result) 4.36 µs Node
  / 0.65 µs Bun — statistically the raw `Response` alone (4.39 µs Node).
  NextRush fetch measures 6.29 µs Node / 0.99 µs Bun; Hono fetch 5.82–7.15 µs
  Node / 1.21 µs Bun. Framework JS over AOT+Response ≈ +1.9 µs Node, +0.34 µs Bun.
- Allocations (Node `v8.getHeapStatistics`, bytes/op): raw `new Response`
  2,703; NextRush fetch 3,326; Hono fetch 3,594. Framework adds ~620 B/op
  (Node). Bun allocation counters are stubbed in this harness — Bun heap
  claims are [UNMEASURED] until measured via `bun:jsc`.
- Naive flat serializer: **falsified**. Handwritten flat serializer 1.51 µs/op
  and 2,595 B/op vs native `JSON.stringify` 0.31 µs/op and 132 B/op on the
  same realistic payload, and byte-different on escape-heavy strings
  (missing shorthand escapes). Native stringify is C++-optimized;
  a JS replacement only wins as generated code with prebuilt literal chunks,
  which remains unproven until spiked.
- Zipfian routing (200 routes, 150 static / 40 param / 10 wildcard,
  power-law mix, 8,192 prebuilt requests): table-dispatch prototype
  0.216 µs/op string-only; NextRush fetch 5.93 µs/op of which ~4.4 µs is
  `Response` construction. Routing at 200 routes is **not** the bottleneck
  feared — dispatch itself is ~0.1–0.2 µs when table-driven. Param-heavy
  worst case (all-param tables, cache-cold) remains [UNMEASURED].

## 3. Bottleneck map by scenario (AWS, 256 connections, ratios vs raw)

| Scenario | Bun NextRush | Bun Hono | Node NextRush | Node Hono | Reading |
|---|---|---|---|---|---|
| Hello | 1.046 | 0.946 | 0.901 | 0.902 | Bun at/above raw; Node tied with Hono |
| JSON serialize | 1.037 | 0.908 | 0.892 | 0.876 | No serializer bottleneck on Bun |
| Route params | 1.026 | 0.893 | 0.881 | 0.876 | Router competitive |
| Query strings | 1.070 | 0.976 | 0.915 | 0.891 | Above raw on Bun (unequal-work flagged) |
| **POST JSON** | **0.822** | 0.871 | **0.816** | 0.773 | **Weakest cell both runtimes vs raw** |
| Realistic API | 0.955 | 0.833 | 0.919 | 0.668 | Strong vs Hono, tax vs raw |
| Middleware stack | 0.954 | 0.738 | 0.900 | 0.614 | Strong vs Hono (idiomatic scenario) |
| High params (8) | 1.021 | 0.826 | 0.887 | 0.760 | No param bottleneck at 8 |

Conclusions that survive the numbers:

1. **POST body handling is the one universal weakness vs raw** (0.82× both
   runtimes). Vs Hono: Bun −5.6% (Hono rides native `req.json()`), Node +5.6%.
   The cost is our defensive passes (UTF-8 limit scan in the near-limit zone,
   bracket pre-scan, escaped-key walk, limit enforcement) plus Node's
   executor closures. Part is intentional security work raw baselines skip
   (the suite's equal-work sensitivity excludes POST for exactly this reason);
   part is addressable overhead (executor state, prescan tuning).
2. **Node carries a uniform ~10% adapter tax** (0.82–0.92 every scenario).
   No single hot function explains it; it is `NodeContext` + dispatch +
   flush glue spread across the request. Fastify's 0.939 shows a leaner
   Node path exists.
3. **Bun hello/JSON/route/query are at or above raw** — clone cache and DoD
   dispatch work. Remaining Bun gap to Elysia (1.042) is compiled-vs-interpreted
   dispatch and serializer specialization, not a hot spot.
4. **Router scale is not the feared bottleneck** at 200-route Zipfian mix
   (prototype proof above). Param-heavy cold-cache behaviour is the only
   unmeasured router corner.
5. **GC at saturation is healthy on Node**: NextRush 914 scavenges / 120ms
   total pause / max 3.29ms vs Hono 1,083 / 133ms / 3.25ms (AWS gc-pass).
   Bun figures are RSS-only by harness design; JSC pause data [UNMEASURED].

## 4. Overhead inventory (pipeline stages, source-confirmed sites)

- **Stage 4 — context construction.** Per-request string slices of the
  target (`request-target.ts`), `ctx.url` getter re-parses on every read
  (Bun/Deno/Edge), `_cold` sparse tuple with three length populations
  (0 / 12-holey / 18-holey) split by which features were touched,
  `_routeMiss404` late property splitting object maps. [SOURCE]
- **Stage 6 — middleware dispatch.** Unrolled runners allocate next
  closures lazily (good); any `async` middleware breaks the resolved-promise
  identity for the whole chain and pays `Promise.resolve` wrap +
  `awaitSpentNext.then` (security-mandated) per async step. The pipeline
  attach barrier is now folded into the runner for runner-compiled
  handlers only. [SOURCE + MEASURED fold −3.1% async workload]
- **Stage 7 — routing.** Static Map hit ~0 alloc; DoD param path near-zero;
  trie fallback pays per-segment slices + wrapper object; `match()` public
  API is a second matching engine with different costs than `routes()`
  dispatch. Module-global segment buffers are safe only while consumption
  stays synchronous — a latent fragility, not a current bug. [SOURCE]
- **Stage 7b — prefix mounts.** `app.route(prefix,…)` pays canonicalize +
  slice + restore closure per request and double-canonicalizes in the
  sub-router; router mounts bake prefixes at registration for zero
  per-request cost. Two mechanisms for one concept. [SOURCE]
- **Stage 8 — route executor.** A second dispatch engine re-implementing
  compose: 2 closures + possible `.then` seal per route-middleware request,
  even when the core stack pays 0. [SOURCE]
- **Body path.** Node: 5 closures + Promise per read capturing mutable
  lets (heap contexts). Web fast path: 2 closures + derived promise per
  POST (acceptable). Lazy mode converts `ctx.body` to an accessor pair
  mid-request (shape transition at every later load). Chunked/no-CL:
  concat copy + decode = 2 framework copies; CL-proven: 0 copies. [SOURCE]
- **Stage 10 — serialization.** Generic `JSON.stringify` + one string per
  response; clone cache (bounded, JSON-kind, fallback-safe after workerd
  fix) reuses templates. Naive JS serializer falsified (above); codegen
  serializer unproven. [MEASURED]
- **Telemetry-on.** Unsampled still pays token pool + WeakMap + bank record
  per request; sampled adds per-stage tokens/spans. Disabled-path cost
  [UNMEASURED] — measure before optimizing (stage-2 T-1).
- **Streaming correctness (not speed):** Bun sink `pendingChunks`
  unbounded items+bytes with O(n²) `shift()` drain; stream controller
  single `_pullResolve` slot overwritable by concurrent unawaited writes.
  Both need repro-first fixes, perf secondary. [SOURCE]

## 5. Remove list (delete, no legacy retention)

1. **Unify dispatch engines** — one compose core; route executor becomes
   adapters over it. Removes duplicated settlement/next-slot logic and
   the historical double-`next()` drift class. Parity matrix is the gate.
2. **Unify matching engines** — one router core behind `match()` and
   `routes()`, differentially tested where contracts overlap.
3. **Bake all mounts at registration** — delete per-request prefix-mount
   middleware path for direct routers. Requires the `ctx.state` mount-key
   contract decision (deferred M1); with no-backward-compat directive this
   becomes a clean breaking change with changeset major note, not a shim.
4. **Lazy body accessor** — either make `body` a stable field from
   construction or delete lazy mode after usage measurement. No half state.
5. **`_cold` tuple and late properties** — replace with declared fields in
   constructor order, only where a `%HasFastProperties` census proves
   shape splitting costs anything. Census first, surgery second.
6. **Dead fallbacks** — serializer fallback stays (correctness), but
   prototype-level dual paths (e.g. executor special-casing by stack
   length beyond the measured unrolled runners) go when unified.

## 6. Optimize list (keep the work, cut its cost)

Ordered by measured ceiling ÷ risk:

1. **Node POST executor state object** — expected few % on POST (worst
   cell). Tournament of three candidates already designed (state object /
   `for-await` / route-through-bodySource ceiling), Bun dead-ends do not
   transfer to Node. Falsifier: closure count and POST insn/req deltas.
2. **Static-route fast lane** — registration-time templates + clone for
   sync middleware-free routes (extends existing clone cache). Ceiling
   ~1k insn Bun hello, larger share on static-heavy APIs.
3. **Codegen serializer spike** — generated specialized string builders
   (Fastify pattern), *not* a handwritten interpreter (falsified above).
   Gate: generated output byte-identical to `JSON.stringify` over a
   differential corpus including escapes, lone surrogates, `toJSON`,
   circular/BigInt fallback. Ceiling ~837 insn Bun hello, more on
   json-heavy scenarios.
4. **Async settlement elision** — measure `Promise.resolve(result)` wraps
   when result is already a native promise before changing anything;
   spent-next `.then` stays (security control, proven by probe).
5. **DI factory unroll 2 → 6** — removes args-array + spread for 3–6-dep
   factories. Gate: creation-cost profile shows >5% thunk share.
6. **Telemetry unsampled slimming** — only after measuring ON-ratio0 vs OFF
   delta >2%. Shared frozen unsampled token, no WeakMap churn.

## 7. Beyond the current architecture

**AOT route compilation (recommended middle path).** Compile dispatch,
param extraction, and (where shapes are known) serialization into
generated per-route functions at registration — Elysia's structural
advantage, portable to every runtime including Edge because it still
returns standard `Response`s through adapters. Prototype evidence:
table dispatch itself costs 0.076–0.098 µs/op; the win is eliminating
context-shell + executor + settle layers per request, bounded by the
measured framework-JS share (~971 insn Bun hello, ~5.9k Node). Cost:
router/serializer re-architecture with the parity matrix as gate;
dynamic routes keep the interpreted path as fallback.

**Raw-socket HTTP adapter (Level B).** Prototype measured 4,236 insn/req
(Bun) / 12,570 (Node) for manual parse+route+write vs 16,394 / 45,198
today. Productionizing adds the full HTTP contract (pipelining, chunked,
trailers, upgrades, backpressure, slow-loris, smuggling defenses) — a
security surface currently owned by llhttp/USockets — and cannot exist
on Edge/Workers. Realistic production value ~2–2.5× on Bun. This is an
RFC + audit decision about owning a parser, not an optimization commit.

**Data-oriented design, honestly scoped.** JS object layout is engine
managed; property order does not guarantee cache-line placement
(verified principle, playbook KN-09). Where DOD genuinely applies here:
flat typed-array route tables (prototype Zipfian dispatch already
Map-based at 0.2 µs), packed integer route descriptors (already shipped
bitwise flags), `Uint8Array` body scanning instead of string ops on hot
paths, and SMI bitmasks for flag state (measure before spreading).
AoS→SoA rewrites of context objects are [INFERRED] low-value in a GC
runtime until a census says otherwise.

**Heap/allocation posture.** Measured Node in-process: raw `Response`
creation dominates (2,703 B/op); NextRush fetch adds ~620 B/op over it.
AWS GC pass: no mark-compacts, max pause 3.3ms both frameworks on Node.
Remaining allocation targets are the executor/mount closures and
per-request slices enumerated in §4 — each bounded, none existential.
No pooling of JS objects (write-barrier penalty, measured in playbook
history); bounded binary slabs only where already proven.

## 8. Sequencing (when work resumes)

1. **Measure the unknowns** (local, instructions rung): Zipfian param-heavy
   cold mix, async-chain insn after fold, POST wire insn decomposition,
   telemetry ON-ratio0 delta, `%HasFastProperties` census for ctx shapes.
2. **Remove-list execution** in order: dispatch unification spike →
   baked mounts (contract decision) → lazy-accessor resolution.
3. **Optimize-list tournament**: Node POST (3 candidates) → serializer
   codegen spike → static lane. Keep-or-rollback at ≥1% measured,
   parity matrix green, per-engine rows (Deno/Edge labelled honestly).
4. **Publishable rerun**: Bun AWS with client-pinning fix (state note),
   then decide AOT vs raw-socket RFC from the fresh numbers.

## 9. What not to do

- Don't strip defensive parse work (UTF-8 limits, dot-segment rejection,
  pollution guards) for ranking points — equal-work gap is partly that work.
- Don't chase sub-1% slices or hello-world-only wins; every claim carries
  workload + frequency + rung, or it doesn't ship.
- Don't keep dual engines/mounts/callpaths for compatibility — this
  framework is early and personal; breaking changes go through changesets,
  not shims.
- Don't announce numbers from single runs; interleaved pairs and retained
  counterexamples or it didn't happen.
