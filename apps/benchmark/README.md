# NextRush Benchmark Suite (`nextrush-benchmark`)

A deterministic, process-isolated, multi-runtime HTTP benchmarking, profiling, and fairness-validation suite for **NextRush v4** across **Node.js**, **Bun**, **Deno** (`dev-check`), and extensible **native compiled binaries** (Rust / C++).

> **Verified Host Baseline (Nov 30, 2026):** `Intel(R) Core(TM) i5-8300H` (4 physical cores / 8 threads, SMT `{0,4}`, `{1,5}`, `{2,6}`, `{3,7}`), `15 GiB` RAM, Node `v26.12.1`, Bun `1.4.5`, `wrk 4.2.0`, `oha 1.17.0`, `k6 v2.4.0`, `perf 7.3.6-200.fc44.x86_64`, `autocannon 8.0.0`, `rustc/cargo 1.99.1`, `g++ 16.2.1`.

---

## Core Capabilities

- **Multi-Runtime Benchmarking:** Side-by-side comparisons on **Node.js** (`raw-node`, `nextrush-v4`, `nextrush-v4-class`, `fastify`, `hono`, `koa`, `express`), **Bun** (`raw-bun`, `nextrush-bun`, `hono-bun`, `elysia-bun`), **Deno** (`dev-check`), and extensible **native binaries** (`servers/native/`).
- **Pluggable Out-of-Process Load Drivers (`--tool`):** Unified driver contract across **`wrk`** (C `epoll`), **`oha`** (Rust JSON + `--latency-correction`), **`k6`** (Go summary JSON), child-process-isolated **`autocannon`**, and custom native CLI binaries.
- **Linux `perf stat` Hardware Telemetry (`--perf`):** Attaches `perf stat -p <serverPid>` strictly during active load windows (zero code changes, no `sudo` needed when `perf_event_paranoid <= 2`) to capture `cycles`, `instructions`, `IPC`, `cache-misses`, `branch-misses`, `context-switches`, and `page-faults`.
- **Deadlock-Free `ProcessSupervisor`:** Pre-spawn TCP port checks (prevents zombie hijack), `detached: true` PGID tracking, `SIGINT`/`SIGTERM` reaping, crash-fast readiness racing, `64 KB` bounded log tails, and `800 ms` `SIGTERM -> SIGKILL` teardown.
- **SMT-Disjoint CPU Pinning:** Automatically reads Linux `thread_siblings_list` (`allocateDisjointPins()`) to isolate the server (`cores 0`) from the load generator (`cores 1,2,3`), avoiding hyper-threading sibling contention.
- **Strict Fairness & Statistical Rigor:** Intra-runtime parity gates (status, `HEAD`, body bytes, `Content-Type`, framing, TCP backlog), counterbalanced rotation (`--rotate`), Bessel stddev/CV%, host-load checks, and `derivePublishable`.
- **AX-First CLI & CI Gates:** Machine-readable `--describe` capability schema, `--json` output, V8 transient allocation suites (`scripts/alloc/`), regression checks (`check-regression.js`), and fast CI source gates (`dev-check`).

---

## Quick Start

```bash
# 1. Inspect available profiles, targets, scenarios, and drivers (AX JSON)
pnpm --filter nextrush-benchmark describe

# 2. Validate response, header, framing, and backlog parity
pnpm --filter nextrush-benchmark bench:validate
pnpm --filter nextrush-benchmark bench:validate:bun

# 3. Run fast CI source gates (~16s Bun / ~25s Node)
pnpm --filter nextrush-benchmark bench:dev:bun
pnpm --filter nextrush-benchmark bench:dev:node

# 4. Run a fast publishable core comparison (rotated, SMT-pinned)
pnpm --filter nextrush-benchmark bench:modern:bun   # ~22.8 min (Bun)
pnpm --filter nextrush-benchmark bench:modern       # ~45.6 min (Node)
```

---

## Package Scripts Summary

| Script | Purpose |
|---|---|
| `describe` | Print machine-readable JSON capability schema (`--describe`) |
| `smoke-test` | Verify all 15 scenarios across Node + Bun servers |
| `bench:validate` / `bench:validate:bun` | Run fairness parity gate (Node / Bun) |
| `bench:modern` / `bench:modern:bun` | Fast publishable core-suite comparison (`--profile modern --rotate --suite core`) |
| `bench:quick` / `bench:standard` / `bench:full` | Run `quick` (~10m), `standard` (~2.26h), or `full` (~7.49h) sweeps |
| `bench:wrk` / `bench:oha` / `bench:k6` / `bench:autocannon` | Run with a specific load-generator driver |
| `bench:perf` | Run verification sweep with Linux `perf stat` PMU counters attached |
| `bench:dev:node` / `bench:dev:bun` | Deterministic CI source gates (`bundle`, `cold`, `inproc`, `wire`, `probe`) |
| `bench:alloc:*` / `bench:alloc:check` / `bench:gate:shape` | Deterministic V8 allocation, regression, and fast-property shape gates |
| `bench:check` | Check latest run against `results/baseline` for regressions |
| `report:generate` / `report:history` | Regenerate Markdown/CSV/Mermaid reports from `results.json` |
| `test` | Run the benchmark harness, parity, and supervisor test suite |

---

## Documentation Map

- **[GUIDE.md](file:///home/tanzim/project/framework/nextrush/apps/benchmark/GUIDE.md)** — Complete human (DX) & agent (AX) operational manual: decision matrix, every CLI flag & env var, `perf`/profiling workflows, and step-by-step plugin guides (adding Rust/C++/Node/Bun targets, custom drivers, and scenarios).
- **[PLAN.md](file:///home/tanzim/project/framework/nextrush/apps/benchmark/PLAN.md)** — Harness vNext HLD/LLD architecture, deadlock/memory fixes, and OpenSpec reference (`openspec/changes/benchmark-harness-vnext/`).
