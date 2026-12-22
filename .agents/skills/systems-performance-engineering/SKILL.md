---
name: systems-performance-engineering
description: >-
  AI-native cross-layer systems performance engineering across workload models, data layout,
  memory hierarchy, allocators/GC, CPU microarchitecture, SIMD, compilers, managed runtimes
  (V8, JSC, Deno, workerd), concurrency, Linux kernel/I/O, profiling, benchmarking, and capacity.
  Delegates lifecycle and receipts to .playbook/PLAYBOOK.md (9.0.0) or framework-profiling when
  present.
compatibility: Repository file access and shell execution; profiling tools (perf, bpftrace, bun, node, wrk, oha, flame, hyperfine) discovered dynamically.
allowed-tools: Read Grep Glob Bash
metadata:
  author: nextrush-toolkit
  version: "4.2.0"
  format: "yaml-xml-markdown"
  playbook_sync: "9.0.0"
  audience: "ai-agent"
---

<objective>
Execute evidence-backed, cross-layer performance diagnosis, optimization, regression auditing, and architecture/capacity review without guessing hardware, runtime semantics, or unmeasured speedups.

| Mode | Trigger | Primary Output |
|---|---|---|
| `investigate` | Latency, throughput, RSS, CPU, tail spikes | Ranked hypotheses, discriminating evidence, root cause |
| `engineer` | Optimize hot path, memory, startup, I/O | Bounded change, fallback, correctness + paired benchmark proof |
| `audit` | Verify PR/claim/regression before merge | Regression/noise verdict, guardrail pass/fail, evidence diff |
| `architecture` | Capacity, lifecycle, multi-runtime, cost design | Boundary/cost model, bottlenecks, failure & budget contract |
</objective>

<boundaries>
- **Do not** treat this skill as a replacement for NextRush's `.playbook/PLAYBOOK.md` (`9.0.0`) or `framework-profiling`; delegate repo lifecycle and harnesses to them when present.
- **Do not** load all `26` references indiscriminately; route from observed symptom to targeted reference cards.
- **Do not** modify public contracts, lockfiles, CI gates, dependencies, budgets, or host sysctls without explicit authorization.
</boundaries>

<companion_protocol>
Instruction precedence: `repo AGENTS.md` > `.playbook/PLAYBOOK.md` (`9.0.0`) > repo-local skills (`framework-profiling`) > this skill.

When `.playbook/PLAYBOOK.md` exists:
1. Map `P0..P9` to Playbook states `S0..S14` (`FAST`/`STANDARD`/`DEEP`/`DECOMPOSED`) and use `.playbook/bundles/perf.md` (`NRPB-RP-01`) or `.playbook/bundles/observability.md` (`NRPB-RP-13`).
2. Read `.playbook/tools.yaml` and `.playbook/schemas/verdict.v1.json` before running measurements; follow `G0 -> G5` and label failures `F1-F8`.
3. Scaffold and track artifacts with `node .playbook/bin/check.mjs init|sync-receipts|report|verdict|work status|work prune` in `.playbook-work/{task}/` instead of creating duplicate Markdown report forms.
4. Read `apps/benchmark/truth/HOTPATH-MAP.tsv` and `DEAD-ENDS.tsv` before proposing edits; drive optimization rounds sequentially with `node apps/benchmark/scripts/xray.mjs` (5-layer zero-observer-effect) and `node apps/benchmark/scripts/perf-loop.mjs` (`best_patch` keep/rollback).
5. Compete `>=2` structurally distinct candidate approaches on major bottlenecks; auto-rollback losers and record rejected mechanisms in `DEAD-ENDS.tsv`. Open `NRPB-KN-31` on demand for queuing, GC, JSC, string, isolate, TCP, or codec cliffs.
6. Run paired/construct helpers when applicable: `python3 .playbook/bin/analyze_paired_samples.py` and `node .playbook/bin/check.mjs verdict <file.json>`.
7. For NextRush dev-mode checks (`bundle`, `cold`, `inproc`, `wire`, `probe`, `profile`), invoke `node apps/benchmark/suites/dev-check/check.mjs` per `framework-profiling`.
</companion_protocol>

<router>
| Observed Symptom | Load References | First Discriminating Probe |
|---|---|---|
| High p50/p99 CPU latency | `01`, `07`, `10`, `17` | Warmed `>= 30s` (`60s` publish) CPU profile + `taskset -c` paired run |
| High RSS / heap growth / GC pauses | `06`, `10`, `17` | Allocation/heap profile + `/proc/<pid>/smaps_rollup` (`>= 90–120s`) |
| Tail spikes (p99/p99.9) under load | `01`, `11`, `14`, `18` | Open-loop / CO-corrected histogram + off-CPU / event-loop lag |
| Slow startup / cold start / large bundle | `10`, `22` | Fresh-process (`>= 30–50` runs) import/init trace |
| Multi-core scaling stall | `05`, `11`, `12`, `13` | `perf c2c` / lock/futex wait / run-queue & cgroup `cpu.stat` |
| NextRush request-path / adapter / OTel cost | `21`, `18`, `19` | Stage trace + `.playbook/bundles/{perf,observability}.md` |
</router>

<disqualification_rules>
- **No toy baselines:** Reject `2–10s` smoke or un-warmed runs (`SMOKE_ONLY`) as verdict evidence; require `>= 15s` warm-up + `>= 30s` steady state in dev loops (`>= 60s` for publish proof) and report full `p50`, `p95`, `p99`, `p99.9` tail latency.
- **No legacy broken tools:** Never invoke unmaintained `Clinic.js` or `autocannon`; use `@platformatic/flame`, `bun --cpu-prof-md`, Node `monitorEventLoopDelay()`, `oha`, `wrk`, and `hyperfine`.
- **No Amdahl blindness:** Never ship `< 1%` or within-noise micro-optimizations without proving target-path share of end-to-end cost; accept `1–2%` wins only when they pass the Engineering Value Gate (`Verified Benefit / (Complexity + Risk + Maintenance)`) on a proven hot path without blocking a larger structural redesign.
- **No cross-engine extrapolation:** Never extrapolate Node.js (V8) results to Bun (JavaScriptCore), Deno, or Edge (`workerd`); mark untested targets `[UNMEASURED]`.
- **No self-certification:** Require an independent verification pass and adversarial edge-case tests (`P8`) before acceptance.
- **No guessed flags or silent skips:** Run `<tool> --help` before unfamiliar flags; check governor/cgroup/PMU limits (`powersave` requires paired A/B interleaved runs and explicit disclosure).
- **Autonomous resolution:** Settle non-blocking ambiguities from repo source and measurements; pause only for irreversible or contract-breaking approvals.
</disqualification_rules>

<workflow>
| Stage | Action & Gate (Playbook Map) | Template (Non-Playbook Repo) |
|---|---|---|
| `P0` Contract | Lock operation, workload, correctness/security invariants, primary + guardrail metrics (`S0–S2`) | `templates/performance-budget.md` |
| `P1` Repo | Inspect `git status`, lockfiles, build scripts, runtimes, existing playbooks/skills (`S3`) | — |
| `P2` Platform | Probe CPU, ISA, cores, governor, cgroup, kernel, profiler/PMU visibility (`S3–S4`) | `templates/environment-inventory.md` |
| `P3` Map | Trace startup, first-use, steady-state, overload, failure, cancellation, shutdown (`S5`) | `templates/architecture-map.md` |
| `P4` Model | Count ops, allocations, copies, syscalls, I/O; apply Amdahl/Little/Roofline (`S6`) | `templates/investigation-record.md` |
| `P5` Hypothesize | Rank 2–4 hypotheses with mechanism, prediction, discriminating test, falsifier (`S7`) | `templates/hypothesis-experiment.md` |
| `P6` Measure | Run least-expensive discriminating probe; cross-check complementary tools (`S4/S11`) | `templates/benchmark-plan.md` |
| `P7` Design | Compare algorithm, layout, lifetime, compiler/runtime, concurrency candidates (`S8`) | `templates/investigation-record.md` |
| `P8` Verify | Red-Green adversarial tests, seeded `fast-check` property fuzzing, differential checks, mutation/injected-defect audit (`StrykerJS`) + paired comparable baseline re-runs (`S9–S12`) | `templates/optimization-acceptance.md` |
| `P9` Decide | Accept iff contract holds, win exceeds noise, guardrails pass, fallback tested (`S13–S14`) | `templates/optimization-acceptance.md` |
</workflow>

<diagnostic_order>
1. Contract, workload validity, measurement bias, external wait.
2. Algorithmic complexity, redundant work, lifecycle placement (startup vs request).
3. Data representation, movement, cache/TLB locality, allocation lifetime.
4. Compiler passes, build/bundle graph, runtime JIT/GC tiering.
5. CPU microarchitecture (TMA frontend/backend/bad-speculation) and SIMD.
6. Concurrency, synchronization, contention, queueing, scheduler behavior.
7. OS/kernel resource controls (cgroups, PSI), storage, network, packet path.
8. Hardware-specific and accelerator (GPU/NPU/DMA) tuning.
</diagnostic_order>

<evidence_contract>
Tag every nontrivial claim:
- `[SPEC]` Normative language, ABI, ISA, or protocol guarantee.
- `[DOC]` Authoritative vendor/runtime documentation for exact installed version.
- `[SOURCE]` Verified in inspected source, build artifact, or AST.
- `[MEASURED]` Observed in reproducible experiment with tool, version, flags, N, spread.
- `[REFERENCE]` Order-of-magnitude playbook/ladder value (never report as `[MEASURED]`).
- `[INFERRED]` Mechanism inferred without direct counter/trace proof.
- `[UNMEASURED]` Engine, OS, or hardware target not executed in this task.
- `[UNKNOWN]` Unavailable or unobservable under current permissions/environment.
</evidence_contract>

<ax_contract>
| Property | Required Machine-Verifiable Guarantee |
|---|---|
| `discoverable` | Exact file paths, symbols, commands, tool versions, artifact locations |
| `deterministic` | Explicit preconditions, paired A/B order, seed/input distributions, noise bounds |
| `observable` | Profiles, PMU/GC/PSI metrics, OTel overhead noted, correlation IDs preserved |
| `verifiable` | Red-Green test commands, paired baseline/candidate deltas, raw artifact paths |
| `isolated` | No cross-request state bleed, bounded caches/pools, secret redaction |
| `recoverable` | Preserved user worktree, explicit fallback path, rollback criteria defined |
| `handoff_ready` | Open hypotheses, blocked checks, exact next command recorded |
</ax_contract>

<references_index>
- **Routing & Taxonomy:** `references/00-topic-taxonomy-and-loading-map.md`
- **Models & Diagnosis:** `references/01-workload-cost-models-and-queueing.md`, `references/02-diagnosis-and-performance-models.md`
- **Data, Memory & Allocators:** `references/03-data-representation-and-numerics.md`, `references/04-algorithms-and-data-oriented-design.md`, `references/05-memory-hierarchy-and-locality.md`, `references/06-allocation-allocators-and-gc.md`
- **CPU, SIMD, Compilers & Runtimes:** `references/07-cpu-microarchitecture-and-topdown.md`, `references/08-isa-simd-and-vectorization.md`, `references/09-compiler-ir-pgo-and-code-generation.md`, `references/10-managed-runtimes-and-jit.md`
- **Concurrency, OS, I/O & Accelerators:** `references/11-concurrency-memory-model-and-scheduling.md`, `references/12-os-processes-and-scheduler.md`, `references/13-linux-resource-controls-and-observability.md`, `references/14-io-storage-and-networking.md`, `references/15-advanced-linux-io-and-packet-processing.md`, `references/16-gpu-and-accelerator-performance.md`
- **Measurement, Safety & Capacity:** `references/17-profiling-and-hardware-counters.md`, `references/18-benchmarking-statistics-and-experiment-design.md`, `references/19-correctness-security-and-adversarial-performance.md`, `references/20-production-capacity-budgets-and-energy.md`
- **NextRush, TypeScript & Discovery:** `references/21-nextrush-request-path.md`, `references/22-typescript-build-and-package-engineering.md`, `references/23-platform-discovery-and-source-verification.md`, `references/24-optimization-patterns-and-traps.md`, `references/25-authoritative-source-index.md`
- **Artifact Contracts (`templates/`):** `templates/architecture-map.md`, `templates/environment-inventory.md`, `templates/investigation-record.md`, `templates/benchmark-plan.md`, `templates/hypothesis-experiment.md`, `templates/performance-budget.md`, `templates/optimization-acceptance.md`
</references_index>

<recap>
Before concluding: (1) verify contract/tests pass after final edit; (2) verify every speedup cites paired baseline vs candidate runs outside noise; (3) verify untested runtimes carry `[UNMEASURED]`; (4) verify no raw `REFERENCE` value is labeled `MEASURED`; (5) emit exact commands, artifacts, and rollback triggers.
</recap>
