# NextRush optimization plan — consolidated (2026-12-13)

Status: CONSOLIDATED 2026-12-13. This file supersedes and replaces two earlier
notes, deleted in the same change:

- `apps/benchmark/DEEP-DIVE-OPTIMIZATION-2026-12-12.md` (bottlenecks, ceilings)
- `apps/benchmark/CLOUD-RUN-STATE-2026-12-12.md` (AWS run state, storage, pinning fix)

No legacy retention: maintainer directive is no backward-compatibility shims;
breaking changes go through changesets/OpenSpec, not dual paths.

Evidence labels: [MEASURED] executed, [SOURCE] read in current code,
[INFERRED] mechanism without direct counter proof, [UNMEASURED] not yet run.
Every number below names workload, frequency, runtime, and rung, or it is
labelled a hypothesis.

---

## 1. Executive verdict

NextRush is within ~6% of the Bun stringify floor and ~15% of the Node floor
on hello-world [MEASURED]. The remaining gap to Elysia (Bun geomean −4.8%)
and Fastify (Node geomean −6.6%) is structural: compiled hot paths and schema
serializers there, interpreted generic dispatch here; plus defensive parse
work we perform that benchmark baselines skip.

Two roads exist, and they must not be conflated:

- **Level A (stay on runtime HTTP APIs):** bounded wins — Bun hello ceiling
  1.06–1.14×, Node ~1.19×, larger on async/POST paths. Achievable by
  consolidation (one dispatch engine) and targeted surgery (POST executor,
  serializer codegen spike, static-route lane).
- **Level B (raw-socket HTTP):** prototype headroom 3.6–3.9× in instructions,
  realistic production value ~2–2.5× after full parser costs. It is a
  security-surface decision (own HTTP parser) and does not exist on
  Edge/Workers. RFC territory, not a patch.

Recommended sequence (Section 9): measure the unknowns → consolidate →
tournament the bounded optimizations → only then decide AOT vs raw-socket
from fresh data. AOT compilation is the recommended middle path if a
post-consolidation program is funded at all; raw-socket stays an RFC.

## 2. Evidence base

### 2.1 AWS two-machine runs (publishable-grade harness, separate loadgen VM)

Commit `9e83312e`, region ap-southeast-1, 2× `c8i.xlarge` per runtime
(server + client, cluster placement group), modern profile, 8 scenarios ×
2 concurrency levels × 3 rotated runs, open-loop rate sweep + isolated GC pass.

- Bun run `nb-bun-202612120156`: 62 min, ~$0.45. **Flagged NOT publishable**
  by the harness (client CPU >70% in 192 runs — single-core client pinning,
  fixed in `0a897633`, rerun pending, see Section 3).
- Node run `nb-node-202612120302`: 108 min, ~$0.78. **Publishable** profile.

Per-scenario ratios vs raw (256 connections) and vs Hono are tabulated in
Section 4. Storage: S3 `nextrush-bench-834296118359-ap-southeast-1/runs/<runId>/`
(durable) and local gitignored fetch copies under
`apps/benchmark/results/cloud-<runId>/`. All instances terminated and verified
(0 running) after each run; total estimated cost ≈ $1.23.

### 2.2 Local pinned floors (instructions/request, fixed-rate)

| Variant | Bun | Node |
|---|---|---|
| Bare TCP write | 3,309 | — |
| Manual HTTP-over-TCP (parse+route+write) | 4,236 | 12,570 |
| Runtime HTTP + prebuilt string | 14,586 | 37,961 |
| Runtime HTTP + stringify/req | 15,423 | 38,707 |
| Catalog raw | 17,493 | 39,346 |
| NextRush | 16,394 | 45,198 |

Framework JS over the stringify floor: ~971 insn (Bun), ~5,852 over catalog
raw (Node). Most of every total is runtime HTTP machinery, not framework code.

### 2.3 In-process prototype proofs (Node 26 / Bun 1.4.5, 200k iters + 20k warmup)

- AOT-style table dispatch returning a string: 0.076–0.098 µs/op.
  Adding `new Response`: ≈ raw `Response` alone. NextRush fetch over
  AOT+Response: **+1.9 µs/op Node, +0.34 µs/op Bun** [MEASURED].
- Allocations (Node only, `v8.getHeapStatistics`): raw `new Response`
  2,703 B/op; NextRush fetch 3,326 B/op; Hono fetch 3,594 B/op.
  Bun allocation bytes [UNMEASURED] (counter stubbed in harness;
  needs `bun:jsc`).
- Naive handwritten flat serializer: **falsified** — 1.51 µs/2,595 B/op vs
  native `JSON.stringify` 0.31 µs/132 B/op, and byte-different on escapes.
  Only codegen serializers can beat native stringify; unproven until spiked.
- Zipfian 200-route routing (150 static / 40 param / 10 wildcard):
  table dispatch 0.216 µs/op string-only. Routing at this mix is **not**
  the bottleneck feared. Param-heavy cold-cache worst case [UNMEASURED].

## 3. Benchmark state and the one pending rerun

Completed and verified (details in the superseded state note):

- Both AWS runs finished exit 0, results fetched from S3, instances
  terminated, tag sweep clean, no leftover billing resources.
- Node numbers are publishable as-is (profile flag in REPORT, per-cell
  percentiles, GC pass included).
- Bun numbers are diagnostic only (client saturation flag).

Pinning fix already implemented by the original session (OpenSpec change
`fix-two-machine-benchmark-pinning`, commit `0a897633`): two-machine runs pin
per VM (client uses all but its first CPU, threads follow the pin; remote
agent computes its own all-but-reserved server pin); publishability is now
per-cell with saturated runs excluded and counted; k6 driver removed.

Still pending before Bun numbers can be cited as publishable:

1. Re-login AWS SSO (`aws sso login --profile nextrush-dev`); token expired
   mid-session 2026-12-12, refresh failed.
2. Rerun Bun two-machine (`c8i.xlarge`, `--rate-sweep --gc-pass`, ~1 h,
   ~$0.45; pass `--price-per-hour 0.2161` if pricing API is down).
3. Accept only if the new REPORT shows multi-core client pinning and no
   client-saturation exclusion on scored hello cells.

## 4. Bottleneck map by scenario (AWS, 256 connections, ratios vs raw)

| Scenario | Bun NextRush | Bun Hono | Node NextRush | Node Hono | Reading |
|---|---|---|---|---|---|
| Hello | 1.046 | 0.946 | 0.901 | 0.902 | Bun at/above raw; Node tied with Hono |
| JSON serialize | 1.037 | 0.908 | 0.892 | 0.876 | No serializer bottleneck on Bun |
| Route params | 1.026 | 0.893 | 0.881 | 0.876 | Router competitive |
| Query strings | 1.070 | 0.976 | 0.915 | 0.891 | Above raw Bun (unequal-work flagged) |
| **POST JSON** | **0.822** | 0.871 | **0.816** | 0.773 | **Weakest cell both runtimes vs raw** |
| Realistic API | 0.955 | 0.833 | 0.919 | 0.668 | Strong vs Hono, tax vs raw |
| Middleware stack | 0.954 | 0.738 | 0.900 | 0.614 | Strong vs Hono (idiomatic) |
| High params (8) | 1.021 | 0.826 | 0.887 | 0.760 | No param bottleneck at 8 |

Conclusions that survive the numbers:

1. **POST body handling is the one universal weakness vs raw** (0.82× both
   runtimes). Vs Hono: Bun −5.6% (Hono rides native `req.json()`), Node +5.6%.
   Cost drivers: defensive passes (UTF-8 limit scan in the near-limit zone,
   bracket pre-scan, escaped-key walk, limit enforcement) plus Node's
   executor closures. Part is intentional security work raw baselines skip
   (equal-work sensitivity excludes POST for exactly this reason); part is
   addressable overhead (executor state, prescan tuning).
2. **Node carries a uniform ~10% adapter tax** (0.82–0.92 every scenario):
   `NodeContext` + dispatch + flush glue spread across the request.
   Fastify's 0.939 proves a leaner Node path exists.
3. **Bun hello/JSON/route/query are at or above raw** — clone cache and DoD
   dispatch work. Remaining Bun gap to Elysia (1.042) is compiled-vs-
   interpreted dispatch and serializer specialization, not a hot spot.
4. **Router scale is not the feared bottleneck** at the measured Zipfian mix.
   Param-heavy cold-cache behaviour is the only unmeasured router corner.
5. **GC at saturation is healthy on Node**: NextRush 914 scavenges / 120ms
   total pause / max 3.29ms vs Hono 1,083 / 133ms / 3.25ms. Bun figures are
   RSS-only by harness design; JSC pause data [UNMEASURED].

## 5. Overhead inventory by pipeline stage (source-confirmed)

- **Stage 4 — context construction.** Per-request target slices
  (`request-target.ts`); `ctx.url` getter re-parses on every read
  (Bun/Deno/Edge); `_cold` sparse tuple with three length populations
  split by features touched; `_routeMiss404` late property splitting
  object maps. [SOURCE]
- **Stage 6 — middleware dispatch.** Unrolled runners (len 0–3) allocate
  next closures lazily; any `async` middleware breaks resolved-promise
  identity for the chain and pays `Promise.resolve` wrap +
  `awaitSpentNext.then` (security-mandated, keep) per async step.
  Pipeline attach barrier is folded into the runner for runner-compiled
  handlers only (measured −3.1% async workload). [SOURCE + MEASURED]
- **Stage 7 — routing.** Static Map hit ~0 alloc; DoD param path near-zero;
  trie fallback pays per-segment slices + wrapper object; public `match()`
  is a second matching engine with different costs than `routes()`
  dispatch. Module-global segment buffers are safe only while consumption
  stays synchronous — latent fragility, not a current bug. [SOURCE]
- **Stage 7b — prefix mounts.** `app.route(prefix,…)` pays canonicalize +
  slice + restore closure per request and double-canonicalizes in the
  sub-router; router mounts bake prefixes at registration for free.
  Two mechanisms for one concept. [SOURCE]
- **Stage 8 — route executor.** Second dispatch engine re-implementing
  compose: 2 closures + possible `.then` seal per route-middleware
  request, even when the core stack pays 0. [SOURCE]
- **Body path.** Node: 5 closures + Promise per read capturing mutable
  lets (heap contexts). Web fast path: 2 closures + derived promise per
  POST. Lazy mode converts `ctx.body` data→accessor mid-request (shape
  transition at every later load). Chunked/no-CL: concat + decode = 2
  framework copies; CL-proven: 0 copies. [SOURCE]
- **Stage 10 — serialization.** Generic `JSON.stringify` + one string per
  response; bounded clone cache (JSON-kind, no-stream, fallback-safe
  after the workerd clone fix) reuses templates. Handwritten flat
  serializer falsified; codegen serializer unproven. [MEASURED]
- **Telemetry-on.** Unsampled still pays token pool + WeakMap + bank record
  per request; sampled adds per-stage tokens/spans. Disabled-path cost
  [UNMEASURED] — measure before optimizing.
- **Streaming correctness (not speed).** Bun sink `pendingChunks`
  unbounded items+bytes with O(n²) `shift()` drain; stream controller
  single `_pullResolve` slot overwritable by concurrent unawaited writes.
  Repro-first fixes, perf secondary. [SOURCE]

## 6. Remove list (delete work entirely — no legacy retention)

1. **Unify dispatch engines** — one compose core; route executor becomes
   adapters over it. Removes duplicated settlement/next-slot logic and
   the historical double-`next()` drift class. Parity matrix is the gate.
2. **Unify matching engines** — one router core behind `match()` and
   `routes()`, differentially tested where contracts overlap.
3. **Bake all mounts at registration** — delete per-request prefix-mount
   middleware path for direct routers. Requires the `ctx.state` mount-key
   contract decision (deferred M1); under the no-backward-compat directive
   this is a clean breaking change with changeset, not a shim.
4. **Lazy body accessor** — make `body` a stable field from construction
   or delete lazy mode after usage measurement. No half state.
5. **`_cold` tuple / late properties** — replace with declared fields in
   constructor order, only where a `%HasFastProperties` census proves
   shape-splitting costs anything. Census first, surgery second.
6. **Dead dual paths** — executor special-casing beyond measured unrolled
   runners goes when engines unify; serializer fallback stays (correctness).

## 7. Optimize list (keep the work, cut its cost)

Ordered by measured ceiling ÷ risk:

1. **Node POST executor state object** — expected few % on POST (worst
   cell). Three-candidate tournament already designed (state object /
   `for-await` / route-through-bodySource ceiling); Bun dead-ends do not
   transfer to Node. Falsifier: closure count + POST insn/req deltas.
2. **Static-route fast lane** — registration-time templates + clone for
   sync middleware-free routes (extends existing clone cache). Ceiling
   ~1k insn Bun hello; larger share on static-heavy APIs.
3. **Codegen serializer spike** — generated specialized string builders
   (Fastify pattern), not a handwritten interpreter (falsified in §2.3).
   Gate: byte-identical to `JSON.stringify` over a differential corpus
   (escapes, lone surrogates, `toJSON`, circular/BigInt fallback).
   Ceiling ~837 insn Bun hello, more on json-heavy scenarios.
4. **Async settlement elision** — measure `Promise.resolve` wraps when the
   result is already a native promise before changing anything;
   spent-next `.then` stays (security control, probe-proven).
5. **DI factory unroll 2 → 6** — removes args-array + spread for
   3–6-dependency factories. Gate: creation-cost profile shows >5% share.
6. **Telemetry unsampled slimming** — only after measuring ON-ratio0 vs OFF
   delta >2%. Shared frozen unsampled token, no WeakMap churn.

## 8. Beyond the current architecture (decision, not patch)

**AOT route compilation (recommended middle path).** Compile dispatch,
param extraction, and (where shapes are known) serialization into
generated per-route functions at registration — Elysia's structural
advantage, portable to every runtime including Edge because it still
returns standard `Response`s through adapters. Prototype evidence:
table dispatch costs 0.076–0.098 µs/op; the win is eliminating
context-shell + executor + settle layers per request, bounded by the
measured framework-JS share (~971 insn Bun hello, ~5.9k Node). Cost:
router/serializer re-architecture with the parity matrix as gate;
dynamic routes keep the interpreted path as fallback.

**Raw-socket HTTP adapter (Level B).** Prototype measured 4,236 insn/req
(Bun) / 12,570 (Node) for manual parse+route+write vs 16,394 / 45,198
today. Productionizing adds the full HTTP contract (pipelining, chunked,
trailers, upgrades, backpressure, slow-loris, smuggling defenses) — a
security surface currently owned by llhttp/USockets — and cannot exist
on Edge/Workers. Realistic production value ~2–2.5× on Bun. RFC + audit
decision about owning a parser, not an optimization commit.

**Data-oriented design, honestly scoped.** JS object layout is engine
managed; property order does not guarantee cache-line placement.
Where DOD genuinely applies here: flat typed-array route tables
(prototype Zipfian dispatch already Map-based at 0.2 µs), packed integer
route descriptors (bitwise flags already shipped), `Uint8Array` body
scanning instead of string ops on hot paths, SMI bitmasks for flag state
(measure before spreading). AoS→SoA context rewrites are [INFERRED]
low-value in a GC runtime until a census says otherwise.

**Heap/allocation posture.** Raw `Response` creation dominates allocations
(2,703 B/op Node); framework adds ~620 B/op. AWS GC pass: no
mark-compacts, max pause 3.3ms both frameworks on Node. Remaining targets
are the executor/mount closures and per-request slices in §5 — each
bounded, none existential. No pooling of JS objects (write-barrier
penalty, measured in playbook history); bounded binary slabs only where
already proven.

## 9. Execution plan (when implementation resumes)

Sequencing, each step behind its falsifier, keep-or-rollback at ≥1%
measured on the instructions rung, parity matrix green, per-engine rows
(Deno/Edge labelled [UNMEASURED] until run):

0. **Consolidate documentation**: execute the deletion/placement described
   in the header of this file (delete the two 2026-12-12 benchmark notes,
   land this file at `report/DEEP-DIVE-OPTIMIZATION-2026-12-13.md`).
   No code change in this step.
1. **Measure the unknowns** (local, instructions rung): Zipfian param-heavy
   cold mix, async-chain insn after the fold, POST wire insn decomposition,
   telemetry ON-ratio0 delta, `%HasFastProperties` census for ctx shapes.
   Build the three deferred scenarios only when this step is funded:
   Zipfian 200+ routes, async downstream (5–50ms at saturation), error mix
   (~10% thrown 4xx). Large-payload, streaming, and soak scenarios follow
   after, in that order.
2. **Bun publishable rerun**: AWS SSO re-login, Bun two-machine rerun with
   the implemented pinning fix (~1 h, ~$0.45), accept only with no
   client-saturation exclusion on scored hello cells. Node numbers stand.
3. **Remove-list execution**: dispatch-unification spike first (design +
   parity matrix), then baked mounts (contract decision recorded),
   then lazy-accessor resolution from usage data.
4. **Optimize-list tournament**: Node POST (3 candidates) → serializer
   codegen spike → static lane → DI unroll, each gated as in §7.
5. **Architecture decision**: AOT compilation program vs raw-socket RFC,
   decided from step-1/3 data — not before. AOT spike (compiled static/
   param dispatch prototype, measured) is the cheapest decisive evidence.

Process gates every step must pass (learned from this session's failures,
now mechanical via the husky pre-push gate): full `pnpm verify` chain,
package-exports validation, request-cost probes on Bun+Node+Deno,
real-runtime conformance (Bun/Deno/workerd) for anything touching
runtime/adapters, bundle-size within caps (or budget change with measured
justification in the same commit), changeset for every package change,
and reviewed-findings verification against source before acting.

## 10. What not to do

- Don't strip defensive parse work (UTF-8 limits, dot-segment rejection,
  pollution guards) for ranking points — the equal-work gap is partly that work.
- Don't chase sub-1% slices or hello-world-only wins; every claim carries
  workload + frequency + rung, or it doesn't ship.
- Don't keep dual engines/mounts/callpaths for compatibility — breaking
  changes go through OpenSpec/changesets, not shims.
- Don't announce numbers from single runs; interleaved pairs, controls,
  and retained counterexamples or it didn't happen.
- Don't build the realistic scenarios (§9 step 1) as a substitute for
  thinking — they exist to discriminate hypotheses, in the order listed.

## 11. Standing caveats for any publication

- Modern profile cells are 10s with 3s + 1s warmups (suite publishable
  definition, median of 3 rotated runs) — below the stricter local
  15s warmup + 30s steady discipline. State this beside any claim.
- Bun GC figures are JSC RSS only; pause breakdowns exist for Node only.
- Bun POST JSON trails Hono and raw significantly — do not generalize the
  hello-world/geomean lead to body-heavy paths without that number attached.
- Bun AWS numbers from the 2026-12-12 run are diagnostic only (client
  saturation flag) until the §3 rerun completes. (Update: pinning fix
  implemented in `0a897633` + `9f47f5ea`; rerun still pending SSO re-login.)

## 12. Step-1 measurements (2026-12-13, local)

In-process measurements (200k iterations + 20k warmup per variant unless
noted; Node bytes via `v8.getHeapStatistics`, Bun wall only — its heap
counters are stubbed in this harness):

- **Context shape census** (`node --allow-natives-syntax`, handler-captured
  ctx after touching query/headers/state/cookies): `%HasFastProperties`
  true in all five probes; `_cold` length varies by feature touched
  (undefined / 2 / 8 / 9) with packed elements. Verdict: shape splitting
  is **not** a measured cost — §6 item 5 deprioritized, census-first rule
  worked as intended (no surgery without evidence).
- **Async chain (2 passthrough middlewares, in-process fetch):** Node
  sync 3.94 µs/op vs async 3.69 µs/op (parity within noise; native-promise
  `Promise.resolve` elision is cheap on V8). Bun: sync 0.746 µs/op vs
  async 1.240 µs/op (+0.49 µs per 2-middleware chain). The remaining
  async tax is primarily a JSC-side cost; wire-level AWS middleware-stack
  ratios already favour NextRush strongly, so no new async work is
  justified from this data alone.
- **POST decomposition (Node in-process, fresh `Request` per iteration —
  construction cost common to all variants):** no-read 9.29 µs/op →
  parse-small-body 15.67 µs/op (+6.4 µs parse path incl. text read,
  defensive passes, parse, echo stringify) → 4KB body 19.73 µs/op.
  Allocation delta parse-over-noread is small (+691 B/op); the harness
  `Request` construction dominates bytes and confounds wire attribution.
  Verdict: POST wire-gap decomposition still needs wire-level segment
  experiments (raw handler variants) before the executor tournament —
  in-process numbers alone cannot split executor vs defensive-pass cost.
- **Zipfian param-heavy routing (200 param routes `/r{i}/:id/:sub`,
  power-law mix):** table-dispatch prototype 0.466 µs/op string-only vs
  NextRush fetch 5.41 µs/op (of which ~4.4 µs is `Response` construction,
  per §2.3). Router dispatch at scale is **not** a bottleneck in either
  mix measured (static-heavy or param-heavy hot ranks). Router work
  deprioritized below POST/async items.

Revised sequencing after these measurements: (a) wire-level POST segment
decomposition, then Node POST tournament; (b) telemetry ON/OFF delta
(still [UNMEASURED]); (c) dispatch-unification design spike — justified
by drift-risk reduction more than by measured per-request cost.
