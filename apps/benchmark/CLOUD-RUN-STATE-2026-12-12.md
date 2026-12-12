# Cloud benchmark state — 2026-12-12

Two-machine AWS runs for NextRush vs Hono (publishable-grade setup from
`CLOUD_RUNBOOK.md`), executed and torn down the same day. This file is the
handoff for the next run: what was measured, where it lives, what blocked
Bun publishability, and the exact fix before rerunning.

## Instances (closed)

- Type: `c8i.xlarge` (Intel Xeon 6, 4 vCPU), ap-southeast-1, $0.2161/hr each
- Topology: server VM + load-generator VM, cluster placement group, same AZ
- Bun run `nb-bun-202612120156`: server `i-06356e7013e7b1fe7`, client
  `i-0f7224dc391a1cf68`, 2026-12-12T01:57Z → completed 02:59Z, terminated
  verified (0 remaining)
- Node run `nb-node-202612120302`: server `i-018efd62547dc9aa4`, client
  `i-03d647770a72c0b99`, 03:03Z → completed 04:51Z, terminated verified
  (tag sweep: no running instances)
- Estimated total cost ≈ $1.23 (Bun ~$0.45 + Node ~$0.78 at plan pricing ×
  actual hours). No resources left running.

## Reports (stored)

Durable store is S3; local copies under `apps/benchmark/results/` are gitignored.

- `s3://nextrush-bench-834296118359-ap-southeast-1/runs/nb-bun-202612120156/results/latest/REPORT.md`
- `s3://nextrush-bench-834296118359-ap-southeast-1/runs/nb-node-202612120302/results/latest/REPORT.md`
- Local fetch dirs: `apps/benchmark/results/cloud-nb-bun-202612120156/`,
  `apps/benchmark/results/cloud-nb-node-202612120302/`
- Code under test: commit `9e83312e` (via merged PR #89 content)

## Headline numbers

Bun (like-for-like geomean vs Raw Bun): NextRush 0.994, Hono 0.895 (+11.1%).
Hello @256c: NextRush 204,152 rps (p99 2.37ms) vs Hono 184,714 (2.66ms).
POST @256c: NextRush 110,689 vs Hono 117,242 (Hono ahead).
Rate-sweep hello at ~152k achieved: NextRush p99 72.8ms vs Hono 907ms.
GC pass (JSC RSS peak): NextRush 60.1MB, Hono 58.7MB, Raw 55.0MB.

Node (like-for-like geomean vs Raw Node): NextRush 0.881 (rank 3),
Hono 0.802 (rank 5) (+9.9%). Fastify 0.939 sits ahead of NextRush.
Hello @256c tied: NextRush 109,334 vs Hono 109,445, p99 both 4.51ms.
POST @256c: NextRush 66,748 (p99 7.36ms) vs Hono 63,214 (7.87ms).
GC pass (`--trace-gc`, isolated): NextRush 914 scavenges / 120.1ms total /
max 3.29ms / RSS 114.1MB vs Hono 1,083 / 133.4ms / 3.25ms / 123.1MB.

## Open issue — Bun run is NOT publishable (fix before rerun)

The Bun REPORT flags itself: client CPU exceeded 70% of pinned cores in 192
runs. Cause: two-machine mode inherits the single-machine pinning split
(`allocateDisjointPins` in `apps/benchmark/src/exec/system.js`), so the
client VM pinned wrk to **1 core / 1 thread**. At 150–200k rps server rates
a single wrk core saturates and the client becomes the bottleneck being
measured, compressing ratios at high cells.

Fix for next run:

1. In two-machine mode the client VM should use all but one of **its own**
   cores for the load generator (server pinning applies only on the server
   VM). Adjust the client script built by `buildTwoMachineClientScript` in
   `apps/benchmark/src/cloud/cloud-remote.js` (and/or the pinning passed to
   `run.js`) so wrk threads ≥ 3 on the client VM.
2. Re-run Bun only:
   `bench:cloud up --runtime bun --two-machine --instance-type c8i.xlarge --region ap-southeast-1 --max-hours 2 --max-usd 2 --confirm`
   then `start --bench-args="--publish --profile modern --suite core --rt bun --rate-sweep --gc-pass"`,
   `fetch`, `down`, `sweep` (runbook §1).
3. Accept the rerun as publishable only if REPORT shows no client-CPU
   saturation flag. Expected cost ~$0.45, ~1 h.

## Next-level analysis (discussion record — scenarios NOT built yet)

Recorded 2026-12-12 at maintainer request. No new scenarios are built yet;
this section is the backlog and the reasoning, so the next session starts
from evidence instead of re-deriving it.

### Realistic-suite backlog (build later, in this order)

1. **Zipfian 200+ routes** — mixed static/param/wildcard with skewed
   popularity. Today the largest unknown: high-params(8) is one route.
   Exposes trie/DoD cache pressure and branch behaviour at real table sizes.
2. **Async downstream** — handler awaits 5–50ms simulated dependency at
   saturation concurrency. Framework CPU share under realistic wait
   (Little's law: matters only at CPU saturation, where throughput reveals it).
3. **Error mix** — ~10% validation/thrown 4xx inside an otherwise normal
   workload. Error-path cost at realistic frequency, not 100%.
4. **Large payloads** — 16–64KB POST body and response. Copy amplification
   and GC pressure invisible at hello sizes.
5. **Streaming** — 1MB up/down with a slow client. Backpressure behaviour
   (see also: Bun sink `pendingChunks` unbounded queue finding).
6. **Soak** — 5–10 min sustained. RSS slope and GC drift invisible in 10s cells.

Every scenario keeps the suite discipline: equal-work declaration,
p50/p95/p99 beside RPS, ratios vs raw and vs Hono with CIs.

### Where the remaining overhead lives (measured)

Hello-world insn/req decomposition (pinned, `instructions:u`):
Bun bare TCP write 3,309 → manual HTTP-over-TCP 4,236 → runtime HTTP +
prebuilt string 14,586 → NextRush 16,394. Node: manual TCP HTTP 12,570 →
runtime HTTP + prebuilt string 37,961 → NextRush 45,198.
Framework JS is ~971 insn over the Bun stringify floor and ~5,852 over
catalog raw on Node. Most of the total is runtime HTTP machinery, not
framework code.

Per-scenario AWS ratios vs raw (256c): POST is the weakest cell on both
runtimes (Bun 0.822, Node 0.816). Bun middleware/realistic ~0.95,
everything else ≥1.0 on Bun. Node sits at 0.82–0.92 uniformly — an
adapter-tax pattern, not one hot function.

### Remove (delete work entirely, before optimizing any of it)

- **Duplicate dispatch engines** — core compose vs router `compileExecutor`
  (route-middleware requests pay 2 closures + possible `.then` even when
  the core stack pays 0), and public `match()` vs `routes()` dispatch.
  One engine, differentially tested, removes a whole drift/bug class.
- **Per-request prefix mounts** — `app.route(prefix, …)` pays
  canonicalize + slice + restore closure per request; router mounts bake
  the prefix at registration for free. Bake wherever the router is direct
  (needs the `ctx.state` contract decision first — deferred item M1).
- **Lazy body reader accessor conversion** — `Object.defineProperty` turns
  `ctx.body` from data property to accessor mid-request (shape risk).
  Measure lazy-mode usage; if rare, delete or make the field stable.
- **`_cold` sparse tuple / late properties** — only if a shape census
  (`%HasFastProperties`) proves polymorphism cost. Measure before touching.

### Pipeline-optimize (keep the work, make it cheaper)

- **Node POST executor** — 5 closures + Promise per body read (source
  count). State-object candidate exists; wire impact unmeasured — measure
  POST insn/req first, tournament the three stage-1 candidates after.
- **Serializer fast path** — flat-object serializer with `JSON.stringify`
  fallback, differential-fuzzed. Bounded ceiling ~837 insn (Bun hello),
  larger on json-heavy scenarios. Fastify's advantage is this trick.
- **Static-route fast lane** — sync middleware-free routes skip the
  context shell (registration-time templates already exist via clone
  cache). Ceiling ~1k insn on Bun hello; free on static APIs.
- **Async settlement** — one barrier already folded into the runner.
  Remaining: `Promise.resolve` wraps and spent-next `.then` (the latter
  is a security control — keep). Micro-measure elision before touching.
- **DI factory thunks** — unroll 0–2 → 0–6 deps, removing args-array +
  spread for 3–6-dependency factories (stage-1 candidate D-1).

### Beyond the current architecture (decision, not patch)

- **AOT route compilation** (Elysia pattern): compile dispatch +
  serialization at registration, stay on fetch/Response APIs everywhere
  including Edge. Ceiling: eliminates most framework JS (~1.06–1.14× Bun
  hello, more on Node/async). Cost: router/serializer re-architecture
  with parity-matrix obligation.
- **Raw-socket HTTP adapter** (Bun/Node only): manual parser measured at
  4,236 insn/req (Bun) / 12,570 (Node) as a contract-subset prototype —
  2–4× headroom before production parser costs. Owns the full HTTP
  security surface (smuggling, pipelining, chunked, backpressure) and
  cannot exist on Edge/Workers. RFC + security audit required; not an
  optimization patch.
- **Do not chase:** hello-world micro-slices (<1% each, below noise),
  removing defensive parse work (UTF-8 scan, dot-segment rejection,
  pollution guards) for ranking — the equal-work sensitivity table shows
  part of our gap is protective work competitors skip.

### Sequencing when work resumes

1. Build Zipfian + async-downstream + error-mix scenarios; run locally on
   the instructions rung (fast, discriminating) before any AWS spend.
2. Fix Bun client pinning (above) and rerun Bun on AWS for a publishable pair.
3. Execute remove-list in order: dispatch unification spike → Node POST
   tournament → serializer fast path, each behind its falsifier and the
   parity matrix, keep-or-rollback at ≥1% measured.

## Standing caveats for any publication

- Modern profile cells are 10s with 3s + 1s warmups (suite publishable
  definition, median of 3 rotated runs) — below the stricter local
  15s warmup + 30s steady discipline. State this beside any claim.
- Bun GC figures are JSC RSS only; pause breakdowns exist for Node only.
- Bun POST JSON trails Hono and raw significantly — do not generalize the
  hello-world/geomean lead to body-heavy paths without that number attached.

## Update — pinning fix implemented, rerun pending (2026-12-12 later)

The client-pinning fix described above is **implemented** (OpenSpec change
`fix-two-machine-benchmark-pinning`, code commit `0a897633`): two-machine
runs now pin per VM — client VM uses all but its first CPU for the load
generator (threads follow the pin), and the remote agent computes its own
all-but-reserved-core server pin locally and returns it for the report
metadata. Publishability is now per-cell: client-saturated runs are
excluded from scoring with counts disclosed instead of failing the whole
profile (`apps/benchmark/src/gates/publishable.js`).

Still pending before the Bun numbers can be cited as publishable:

1. Re-login AWS SSO (`aws sso login --profile nextrush-dev`); the token
   expired mid-session on 2026-12-12 and refresh failed.
2. Rerun Bun two-machine (`c8i.xlarge`, `--rate-sweep --gc-pass`, ~1 h,
   ~$0.45; pass `--price-per-hour 0.2161` if the pricing API is down again).
3. Accept only if the new REPORT shows multi-core client pinning and no
   client-saturation exclusion on scored hello cells.

Scalability notes for larger instances (32/60 vCPU): publishable profiles
now request threads up to the machine's logical CPU count (bounded by the
pin at runtime), connection levels stay profile-defined with
`--connections` overrides for exploration, and JS servers under test remain
single-process event loops — on very large VMs the client, not the pin,
is the scaling constraint. The opt-in `k6` driver was removed in the same
change (wrk = closed-loop publishable default, oha = open-loop sweeps).
