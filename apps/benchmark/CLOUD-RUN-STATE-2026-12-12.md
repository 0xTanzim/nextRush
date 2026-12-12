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

## Standing caveats for any publication

- Modern profile cells are 10s with 3s + 1s warmups (suite publishable
  definition, median of 3 rotated runs) — below the stricter local
  15s warmup + 30s steady discipline. State this beside any claim.
- Bun GC figures are JSC RSS only; pause breakdowns exist for Node only.
- Bun POST JSON trails Hono and raw significantly — do not generalize the
  hello-world/geomean lead to body-heavy paths without that number attached.
