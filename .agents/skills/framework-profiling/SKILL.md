---
name: framework-profiling
description: >-
  Profile, benchmark, and audit NextRush against Hono, Fastify, and raw-runtime baselines
  (Bun and Node) using dev-check (source-mode, 30-60s) and sequential 5-layer X-Ray
  (xray.mjs, perf-loop.mjs). Use when benchmarking, profiling hot paths, comparing frameworks,
  checking bundle size / cold start / memory, reproducing FB-01..FB-07 bugs, or recording
  reproducible evidence in .audit/ or .playbook-work/.
compatibility: Repository file access and shell execution (bun, node, oha, wrk, perf, hyperfine, @platformatic/flame).
metadata:
  author: nextrush-toolkit
  version: "2.0.0"
  playbook_sync: "8.2.0"
---

# Framework Profiling & Audit (`NextRush`)

Unified profiling, framework-comparison, and audit skill—merging fast dev-mode checks (`check.mjs`) with the sequential 5-layer X-Ray harness (`xray.mjs`) and **Playbook `8.2.0`** / **`systems-performance-engineering` `4.1.0`**.

## 1. Real Tooling Inventory (Never Use Legacy `Clinic.js` or `autocannon`)

| Tool / Script | Purpose | Exact Command / Entry |
| --- | --- | --- |
| **Dev-check (source mode)** | Fast 30–60s check vs Hono, Fastify & raw floor (no `pnpm build`) | `node apps/benchmark/suites/dev-check/check.mjs` (`probe`, `inproc`, `profile`, `wire`, `bundle`, `cold`, `mem`) |
| **5-Layer X-Ray** | Zero-observer-effect sequential profiling (`>=15s` warmup, `>=30s` steady state) | `node apps/benchmark/scripts/xray.mjs --warmup 15s --duration 30s` |
| **X-Ray Diff** | Red/Blue differential flamegraph & PMU comparison | `node apps/benchmark/scripts/xray-diff.mjs <base.json> <cand.json>` |
| **Perf Loop** | Interleaved `A/B/A/B` candidate tournament with auto-rollback | `node apps/benchmark/scripts/perf-loop.mjs` |
| **Load Generators** | HTTP wire & open-loop tail latency (`p50/p95/p99/p99.9`) | `oha` (CO-corrected), `wrk` |
| **CPU Profilers** | Isolated Pass-3 flamegraphs (never mixed into headline RPS runs) | `@platformatic/flame`, `node --cpu-prof --trace-deopt`, `bun --cpu-prof-md` |
| **PMU / Memory / Startup** | Hardware counters, Linux RSS/Private_Dirty, GC, cold start | `perf stat`, `/proc/<pid>/smaps_rollup`, `--trace-gc --trace-gc-nvp`, `monitorEventLoopDelay()`, `hyperfine` |
| **Correctness Oracles** | Property-based fuzzing & mutation audits | `fast-check` (`>=200` PR / `5,000` nightly seeds), `StrykerJS` |

## 2. Quick Start (Run from Repo Root)

```bash
node apps/benchmark/suites/dev-check/check.mjs            # all dev stages (~30-40s on Bun)
node apps/benchmark/suites/dev-check/check.mjs probe      # behaviour parity only (~2s Bun / ~8s Node)
node apps/benchmark/suites/dev-check/check.mjs inproc     # per-request cost (~15s)
node apps/benchmark/suites/dev-check/check.mjs profile    # hot-path breakdown (~2s)
node apps/benchmark/scripts/xray.mjs --framework nextrush-v4 --warmup 15s --duration 30s
node apps/benchmark/scripts/xray.mjs --framework nextrush-v4-class --warmup 15s --duration 30s
pnpm --filter nextrush-benchmark bench:class              # NextRush Class vs NestJS 12 NodeAdapter
pnpm --filter nextrush-benchmark bench:modern:bun         # Bun native matrix (Functional + Class + Elysia + Hono)
pnpm --filter nextrush-benchmark bench:telemetry-overhead # Isolated @nextrush/telemetry overhead check
```

## 3. Hard Rules

1. **No 5–10s toy claims:** `2–10s` checks (`SMOKE_ONLY`) validate wiring/parity only—never report them as performance proof. Require `>=15s` warm-up + `>=30s` steady state (`>=60s` for publish proof).
2. **Evidence separation:** Tag claims `OBSERVED`, `SOURCE`, `EXTERNAL`, `HYPOTHESIS`, or `UNMEASURED` (never extrapolate Node V8 results to Bun JSC or Deno).
3. **Fair comparisons:** Same host, `taskset -c` core pinning, runtime versions, payload, headers, and warm-up. A raw runtime is a lower-bound floor, not a feature-equivalent framework.
4. **Sequential profiling:** Never run CPU sampling, `--trace-gc`, `strace`, or `perf` on the headline throughput/tail run.
5. **Audit trail:** Record persistent audit evidence in `.playbook-work/{task}/` (via `node .playbook/bin/check.mjs`) or `.audit/` when auditing RFCs/PRs.
