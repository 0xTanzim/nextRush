# NextRush Benchmark Suite (`nextrush-benchmark`)

A deterministic, process-isolated, multi-runtime HTTP benchmarking, profiling, and fairness-validation suite for **NextRush v4** across **Node.js**, **Bun**, and **Deno** (`dev-check`).

> **Verified Host Baseline (Nov 30, 2026):** `Intel(R) Core(TM) i5-8300H` (4 physical cores / 8 threads, SMT `{0,4}`, `{1,5}`, `{2,6}`, `{3,7}`), `15 GiB` RAM, Node `v26.12.1`, Bun `1.4.5`, `wrk 4.2.0`, `oha 1.17.0`, `k6 v2.4.0`, `perf 7.3.6-200.fc44.x86_64`, `autocannon 8.0.0`, `rustc/cargo 1.99.1`, `g++ 16.2.1`.

---

## Core Capabilities

- **Multi-Runtime Benchmarking:** Side-by-side comparisons on **Node.js** (`raw-node`, `nextrush-v4`, `nextrush-v4-class`, `fastify`, `hono`, `koa`, `express`), **Bun** (`raw-bun`, `nextrush-bun`, `hono-bun`, `elysia-bun`), and **Deno** (`dev-check`).
- **Pluggable Out-of-Process Load Drivers (`--tool`):** Unified driver contract across **`wrk`** (C `epoll`), **`oha`** (Rust JSON + `--latency-correction`), **`k6`** (Go summary JSON), and child-process-isolated **`autocannon`**.
- **Linux `perf stat` Hardware Telemetry (`--perf`):** Attaches `perf stat -p <serverPid>` strictly during active load windows (zero code changes, no `sudo` needed when `perf_event_paranoid <= 2`) to capture `cycles`, `instructions`, `IPC`, `cache-misses`, `branch-misses`, `context-switches`, and `page-faults`.
- **Deadlock-Free `ProcessSupervisor`:** Pre-spawn TCP port checks (prevents zombie hijack), `detached: true` PGID tracking, `SIGINT`/`SIGTERM` reaping, crash-fast readiness racing, `64 KB` bounded log tails, and `800 ms` `SIGTERM -> SIGKILL` teardown.
- **SMT-Disjoint CPU Pinning:** Automatically reads Linux `thread_siblings_list` (`allocateDisjointPins()`) to isolate the server (`cores 0`) from the load generator (`cores 1,2,3`), avoiding hyper-threading sibling contention.
- **Strict Fairness & Statistical Rigor:** Intra-runtime parity gates (status, `HEAD`, body bytes, `Content-Type`, framing, TCP backlog), counterbalanced rotation (`--rotate`), Bessel stddev/CV%, host-load checks, and `derivePublishable`.
- **AX-First CLI & CI Gates:** Machine-readable `--describe` capability schema, `--json` output, V8 transient allocation suites (`suites/alloc/`), regression checks (`check-regression.js`), and fast CI source gates (`dev-check`).

---

## Quick Start

```bash
# 1. Inspect available profiles, targets, scenarios, and drivers (AX JSON)
pnpm --filter nextrush-benchmark describe

# 1b. Check this host and setup, read-only (add --json for agents, --publish to gate)
pnpm --filter nextrush-benchmark doctor

# 2. Validate response, header, framing, and backlog parity
pnpm --filter nextrush-benchmark bench:validate
pnpm --filter nextrush-benchmark bench:validate:bun

# 3. Run fast CI source gates (~16s Bun / ~25s Node)
pnpm --filter nextrush-benchmark bench:dev:bun
pnpm --filter nextrush-benchmark bench:dev:node

# 4. Run a fast publishable core comparison (rotated, SMT-pinned)
pnpm --filter nextrush-benchmark bench:modern:bun   # Bun
pnpm --filter nextrush-benchmark bench:modern       # Node (preview first: node apps/benchmark/scripts/run.js --plan --profile modern --suite core)
```

---

## Source Layout

`apps/benchmark/src/` is organised into nine domain folders so any concern is one directory listing away. `src/__tests__/` mirrors them.

| Folder | What lives there |
|---|---|
| `src/core/` | Leaf primitives: argument parser, `CliError`/`UsageError`, exit codes, paths, time, stats, logging, `layout-check` |
| `src/cli/` | `--help`/`--describe`/`--plan`, run options, run configuration, profile args, framework selection |
| `src/exec/` | `ProcessSupervisor`, server start/stop, runtime registry, CPU pinning, host info, build freshness, HTTP probe |
| `src/drivers/` | `wrk`, `oha`, `k6` and `autocannon` drivers plus the driver registry and its contract |
| `src/measure/` | Measurement loop and session, `/proc` metrics, `perf stat`, scenario connection caps, parity, provenance, load model |
| `src/gates/` | `derivePublishable`, `--publish` blockers, regression gates, run comparison |
| `src/doctor/` | Read-only host diagnosis and live probes |
| `src/cloud/` | Budget-capped AWS runner: plan, lifecycle, remote scripts |
| `src/report/` | Section and artifact registry, Markdown, CSV, Mermaid charts, scoreboard, stored-report schema |

Outside `src/`: `scripts/` (CLI entry points), `catalog/` (frameworks, scenarios, profiles, servers), `suites/` (`dev-check`, `alloc`, `integration`). Import direction between the `src/` folders is checked by `src/__tests__/core/layout.test.js`.

---

## Package Scripts Summary

| Script | Purpose |
|---|---|
| `describe` | Print machine-readable JSON capability schema (`--describe`) |
| `bench:compare:runs` | Compare two stored runs per cell: ratio B/A, 95% bootstrap interval, verdict (`--a <run> --b <run>`, `--fail-on-slower`, `--json`) |
| `bench:cloud` | Run on a short-lived tagged AWS instance: `plan`, `up --confirm`, `start`, `status`, `fetch`, `down`, `sweep`. Capped at 30 USD, default 10 |
| `doctor` | Read-only host and setup check; `--json` for agents, `--publish` to gate on publish readiness |
| `smoke-test` | Verify every scenario across Node + Bun servers |
| `bench:validate` / `bench:validate:bun` | Run fairness parity gate (Node / Bun): bodies, headers, multibyte UTF-8, wire size |
| `bench:catalog` | Check the catalog (frameworks, scenarios, deviations, profiles, work manifest); `--json` for agents |
| `bench:modern` / `bench:modern:bun` | Fast publishable core-suite comparison (`--profile modern --rotate --suite core`) |
| `bench:quick` / `bench:standard` / `bench:full` | Run the `quick`, `standard` or `full` profile sweeps (`bench:full` runs the core suite; preview the estimate with `run.js --plan`) |
| `bench:full:all` | The `full` profile over every scenario (about 10.6 h; prefer `bench:cloud` or an overnight host) |
| `bench:wrk` / `bench:oha` / `bench:k6` / `bench:autocannon` | Run with a specific load-generator driver |
| `bench:perf` | Run verification sweep with Linux `perf stat` PMU counters attached |
| `bench:dev:node` / `bench:dev:bun` | Deterministic CI source gates (`bundle`, `cold`, `inproc`, `wire`, `probe`) |
| `bench:alloc:*` / `bench:alloc:check` / `bench:gate:shape` | Deterministic V8 allocation, regression, and fast-property shape gates |
| `bench:check` | Check latest run against `results/baseline` for regressions |
| `report:generate` / `report:history` | Regenerate Markdown/CSV/Mermaid reports from `results.json` |
| `test` | Run every unit test: `src/__tests__/<domain>/*.test.js` and the `dev-check` tests. One domain: `node --test 'src/__tests__/gates/*.test.js'` from `apps/benchmark` |
| `test:integration` | End-to-end CLI runs in `suites/integration/` |
| `lint` | `oxlint` over `scripts`, `src`, `suites`, `catalog` |

---

## Documentation Map

- **[GUIDE.md](./GUIDE.md)** — Complete human (DX) & agent (AX) operational manual: decision matrix, every CLI flag & env var, `perf`/profiling workflows, and step-by-step plugin guides (adding Rust/C++/Node/Bun targets, custom drivers, and scenarios).
- **[ARCHITECTURE.md](./ARCHITECTURE.md)** — layers, source domains and the enforced import direction, data flow, CPU placement, ownership, and known limits of the harness as it is today.
- **[suites/dev-check/README.md](./suites/dev-check/README.md)** — the fast CI source gates: stages, arguments, budgets, exit codes.
