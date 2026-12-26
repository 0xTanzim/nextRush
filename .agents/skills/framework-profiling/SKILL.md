---
name: framework-profiling
description: >-
  Profile, benchmark, and audit NextRush against Hono, Fastify, Express, Koa, Elysia, NestJS,
  and raw-runtime baselines (Node and Bun) using source-mode dev-check, the sequential 5-layer
  X-Ray harness (xray.mjs, xray-diff.mjs), and the closed-loop perf-loop.mjs tournament. Use
  when benchmarking, profiling hot paths, running parity/catalog/regression gates, checking bundle
  size, cold start, or memory soak, or recording verdict-backed evidence in .playbook-work/.
compatibility: Repository file access and shell execution (node 26.15.1 / >=24.0.0, bun 1.5.0, deno 2.9.9, workerd 1.20261217.1, oha 1.17.0, wrk 4.2.0, flame 1.7.0, hyperfine 1.20.0, perf 7.3.9).
metadata:
  author: nextrush-toolkit
  version: "2.3.0"
  playbook_sync: "9.0.0"
---

# Framework Profiling & Harness (`NextRush`)

Operational runner card for NextRush's live `apps/benchmark` harness, paired with **Playbook `9.0.0`** (`.playbook/tools.yaml`, `.playbook/schemas/verdict.v1.json`) and `systems-performance-engineering` (`4.2.0`).

> Keep the two `check.mjs` scripts distinct:
> - **Benchmark dev-check:** `apps/benchmark/suites/dev-check/check.mjs` (source-mode checks)
> - **Playbook gate CLI:** `.playbook/bin/check.mjs` (`init`, `report`, `verdict`, `work status|prune`)

## 1. End-to-End Closed-Loop Workflow (`G0 -> G5`)

1. **Triage & baseline (`G0`):** `node apps/benchmark/suites/dev-check/check.mjs probe` (parity) + `node apps/benchmark/scripts/bench-isolation-check.mjs` + `node .playbook/bin/check.mjs work status`.
2. **Initialize locked experiment:** `node apps/benchmark/scripts/perf-loop.mjs init --task <id> --rt <node|bun|deno> --scenario <id> --owned <csv> [--pkg @nextrush/<pkg>]` (snapshots baseline `owned_paths`, locks oracle executed test counts, records baseline X-Ray).
3. **Edit owned scope:** Apply the smallest structural change inside `--owned` paths (never touch unrelated work).
4. **Evaluate & auto-rollback:** `node apps/benchmark/scripts/perf-loop.mjs evaluate --task <id> --candidate <name> --hypothesis "<1-sentence + falsifier>" --auto-rollback` (runs locked oracle + interleaved A/B pairs + X-Ray diff; keeps winner or restores `snapshots/best` and logs rejected mechanisms to `truth/DEAD-ENDS.tsv`).
5. **Inspect diff & validate verdict:** `node apps/benchmark/scripts/xray-diff.mjs <base.json> <cand.json>` → `node .playbook/bin/check.mjs verdict .playbook-work/<id>/verdict.json`.
6. **Report & clean up:** `node .playbook/bin/check.mjs report .playbook-work/<id>` and `work prune --apply` when finished dirs accumulate.

## 2. Live Tooling Inventory

| Tool / Script | Purpose | Exact Command / Entry |
| --- | --- | --- |
| **Dev-check (source mode)** | Fast parity/inproc/profile/wire/bundle/cold/mem checks on **Node & Bun** without `pnpm build` | `node apps/benchmark/suites/dev-check/check.mjs [stages] [--rt bun\|node]` |
| **5-Layer X-Ray** | Sequential zero-observer-effect profiling on **Node & Bun** (`1..5` or `wire,pmu,cpu,mem,os`) | `node apps/benchmark/scripts/xray.mjs --framework <id>\|--entry <id> [--rt node\|bun\|deno] --scenario <id> --warmup 15s --duration 30s` |
| **X-Ray Diff** | Red/blue differential flamegraph and PMU comparison | `node apps/benchmark/scripts/xray-diff.mjs <base.json> <cand.json>` |
| **Perf Loop** | Closed-loop `init\|evaluate\|status\|rollback` (`METRIC_REGISTRY`: `rps`, `p99`, `p999`, `cyc`, `insn`; default `--pair-duration 6s`, `--pairs 5`, `--threshold 2.0%`) | `node apps/benchmark/scripts/perf-loop.mjs <cmd> --task <id> ...` |
| **Isolation / PMU / Calibration** | Live cgroup check (`cgroup_contained` cap), PMU mux audit, observer overhead | `node apps/benchmark/scripts/bench-{isolation-check,pmu-audit,calibrate,observer-overhead}.mjs` |
| **Regression & Parity Gates** | Fail-closed regression (`E_INCOMPARABLE_SCHEMA_V1`), catalog & parity checks | `node apps/benchmark/scripts/{check-regression,validate-catalog,validate-parity}.js` |
| **V8 Shape / Alloc Probes** | Hidden-class shape gate & telemetry/router alloc probes | `pnpm --filter nextrush-benchmark bench:gate:shape` · `bench:alloc:check` |
| **Ledger Store** | Normalized `node:sqlite` v3 ledger (WAL, FK, `busy_timeout=5000`) | `apps/benchmark/src/ledger/ledger.js` |
| **Load Generators** | Publishable HTTP wire load & open-loop tail latency (`p50/p95/p99/p99.9`) | `oha --latency-correction` (CO-corrected), `wrk` |
| **CPU / Mem / Startup** | Isolated Pass 3/4/cold-start tools for **Node (V8)** & **Bun (JSC)** | `@platformatic/flame`, `node --cpu-prof --trace-deopt`, `bun --cpu-prof-md`, `bun:jsc` (`heapStats()`), `/proc/<pid>/smaps_rollup`, `hyperfine` |

**Verified `catalog/scenarios.js` IDs (13):** `hello-world`, `json-serialize`, `route-params`, `query-string`, `post-json`, `realistic-api`, `header-heavy`, `middleware-stack`, `error-handling`, `large-json`, `static-file`, `high-params`, `unicode-emoji`.

**Excluded legacy tools (do not use):** `Clinic.js`, `autocannon`, `0x`, and `gc-profile.mjs`. *(Note: `wrk2` is an active optional open-loop diagnostic cross-check, `publishable: false` — never use it for publishable headline verdicts.)*

## 3. Verified Commands (Run from Repo Root with `timeout`)

```bash
# Fast source-mode dev checks on Bun & Node (no pnpm build)
timeout 120 pnpm --filter nextrush-benchmark bench:dev:bun
timeout 120 pnpm --filter nextrush-benchmark bench:dev:node
timeout 90  node apps/benchmark/suites/dev-check/check.mjs probe
timeout 120 node apps/benchmark/suites/dev-check/check.mjs inproc profile

# 5-layer X-Ray — Bun (JSC)
timeout 240 node apps/benchmark/scripts/xray.mjs --framework nextrush-bun --scenario realistic-api --warmup 15s --duration 30s
timeout 240 node apps/benchmark/scripts/xray.mjs --framework nextrush-bun-class --scenario realistic-api --warmup 15s --duration 30s --mode ci --strict
timeout 240 node apps/benchmark/scripts/xray.mjs --framework nextrush-bun --passes 4 --soak 120s

# 5-layer X-Ray — Node (V8)
timeout 180 node apps/benchmark/scripts/xray.mjs --entry serve-nextrush --warmup 15s --duration 30s
timeout 240 node apps/benchmark/scripts/xray.mjs --framework nextrush-v4 --scenario realistic-api --warmup 15s --duration 30s --extended-pmu --tma --frontend-pmu
timeout 240 node apps/benchmark/scripts/xray.mjs --framework nextrush-v4-class --scenario realistic-api --warmup 15s --duration 30s --mode ci --strict
timeout 240 node apps/benchmark/scripts/xray.mjs --framework nextrush-v4 --passes 4 --soak 120s

# Closed-loop tournament (init -> edit -> evaluate -> status/rollback)
timeout 300 node apps/benchmark/scripts/perf-loop.mjs init --task my-opt --rt node --scenario realistic-api --owned packages/router/src/index.ts --pkg @nextrush/router
timeout 300 node apps/benchmark/scripts/perf-loop.mjs evaluate --task my-opt --candidate cand-a --hypothesis "Eliminate allocation; falsifier: cyc/req flat" --auto-rollback
node apps/benchmark/scripts/perf-loop.mjs status --task my-opt
node apps/benchmark/scripts/perf-loop.mjs rollback --task my-opt

# Matrix, parity, alloc & regression gates (catalog IDs match apps/benchmark/catalog/frameworks.js)
timeout 180 pnpm --filter nextrush-benchmark bench:modern:bun    # raw-bun, nextrush-bun, nextrush-bun-class, hono-bun, elysia-bun
timeout 120 pnpm --filter nextrush-benchmark bench:validate:bun
timeout 120 pnpm --filter nextrush-benchmark bench:alloc:telemetry:bun
timeout 180 pnpm --filter nextrush-benchmark bench:class         # raw-node, nextrush-v4, nextrush-v4-class, nestjs-node
timeout 120 pnpm --filter nextrush-benchmark bench:validate
timeout 120 pnpm --filter nextrush-benchmark bench:check

# Playbook verdict & work-directory hygiene
node .playbook/bin/check.mjs verdict .playbook-work/{task}/verdict.json
node .playbook/bin/check.mjs work status
```

Use `--smoke` only for short `<30s` wiring/parity checks; omit `--smoke` for evidence runs (shorter runs fail with `E_DURATION_TOO_SHORT`, exit `2`).

## 4. `evidence-contract.js` Tier Hierarchy & Hard Gates

| Tier | Trigger Conditions |
| --- | --- |
| `INVALID` | `stale dist/`, `clientPeak1s >= 70%` (`INVALID_CLIENT_SATURATED`), client/server HT-sibling `>= 15%` (`ci` mode), foreign CPU cores over policy limit, `SUSPEND_RESUME_CROSSED`, `POWER_AC_TO_BATTERY` (`ci` mode), or `wireResponseIssues` |
| `SMOKE_ONLY` | `duration < 30s` or `warmup < 15s` (never proof) |
| `DIAGNOSTIC_ONLY` | Pass 1 wire omitted, missing client CPU/host load telemetry (`ci`), `pairs < 5`, `hostLoad > 0.35 * logicalCpus`, missing/invalid PMU mux (`CORE`/`TMA` `95%`, `CACHE` `90%`, `FRONTEND` `80%`), or incomplete requested pass |
| `VERDICT_ELIGIBLE` / `PUBLISHABLE` | Zero invalid/smoke/diagnostic triggers; publish proof uses `>= 60s` steady-state, `ci` mode (`>= 8` pairs + Wilcoxon `p < 0.05`) |

1. **Modes (`dev` vs `ci`):** `dev` is the default laptop mode (quietest-core pin, non-blocking sibling/load warnings). `ci` (`--mode ci --strict`) fails closed on stale `dist/`, `clientPeak1s >= 70%`, HT-sibling `>= 15%`, and `POWER_AC_TO_BATTERY`.
2. **PMU privileges:** Unprivileged `:u` `perf stat` works at `perf_event_paranoid=2`; sampling requires live probe or session-only `CAP_PERFMON`/`sudo` (never persistent `sudoers.d`/`sysctl.d`). Clear derived counters on `INVALID_MUX`.
3. **Memory & symbols:** Profile `--no-minify` entries (`--entry serve-nextrush`) so symbols survive; keep minified builds for throughput. Use `PSS`/`USS` from `/proc/<pid>/smaps_rollup` (never naive RSS sums), treat `VmHWM` as approximate (includes warm-up), and require `>=120s` for soak plateaus.
4. **Dual-runtime evidence (Bun JSC vs Node V8):** Tag claims `OBSERVED`, `SOURCE`, `EXTERNAL`, `HYPOTHESIS`, or `UNMEASURED`. Never extrapolate Node V8 results to Bun JSC (or Deno / `workerd`); on Bun use `bun --cpu-prof-md` and `bun:jsc` (`heapStats()`), keeping JSC `Structure ID`/`Butterfly`/`DFG`/`FTL`/`B3` distinct from V8.

## 5. Failure → Exact Recovery & Outputs

| Signal / Error | Meaning | Exact Fix / Next Action |
| --- | --- | --- |
| `E_DURATION_TOO_SHORT` (exit `2`) | Steady window `< 30s` without `--smoke` | Re-run with `--warmup 15s --duration 30s` (`60s` for publish proof); use `--smoke` only for wiring/parity |
| `INVALID_CLIENT_SATURATED` | `peak1s` or `clientPeak1s >= 70%` | Lower concurrency or move load generator to a separate physical core; never accept the run |
| `INVALID_MUX` | PMU mux below `tools.yaml` threshold (`95/90/80%`) | Split into smaller event groups, clear derived `frontendCounters`, and re-run Pass 2 |
| `stale dist/` | Built package older than source | Run `pnpm build` (or profile `--entry serve-nextrush` with `--no-minify`) and re-run |
| `E_INCOMPARABLE_SCHEMA_V1` | Regression baseline uses legacy schema v1 | Re-capture a current v3 ledger baseline; never mix schemas |
| `REJECT_REGRESSION` | Candidate failed guardrails or regressed | Run `perf-loop.mjs rollback --task <id>` (or `--auto-rollback`) and record reason in `truth/DEAD-ENDS.tsv` |
| `HYGIENE_WARN` | `.playbook-work/` > `3` dirs or `10 MB` | Run `node .playbook/bin/check.mjs work prune --apply` after finishing the task |
| Missing `perf` / `oha` / `CAP_PERFMON` | Host capability unavailable | Record `UNMEASURED` / `limitations` in `verdict.json` — never fabricate counters or install persistent `sudoers.d`/`sysctl.d` |

**Primary outputs:** `.playbook-work/<id>/verdict.json`, `.playbook-work/<id>/report.json`, `apps/benchmark/results/<run>/` (`xray-diff.md`), and `apps/benchmark/truth/DEAD-ENDS.tsv`.
**Stop rule:** Stop and report the smallest real blocker after `3` failed attempts on the same gate, or whenever `INVALID` persists across two consecutive isolated reruns.
