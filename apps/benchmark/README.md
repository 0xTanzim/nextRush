# NextRush Benchmark Suite (`nextrush-benchmark`)

Process-isolated, deadlock-free, multi-runtime benchmark & telemetry suite for NextRush v4 across **Node.js**, **Bun**, **Deno** (`dev-check`), and extensible **native binaries** (Rust / C++).

> **Verified Host Baseline (Nov 30, 2026):** `Intel(R) Core(TM) i5-8300H` (4 physical cores / 8 threads, SMT pairs `{0,4}`, `{1,5}`, `{2,6}`, `{3,7}`), `15 GiB` RAM, Node `v26.12.1`, Bun `1.4.5`, `wrk 4.2.0`, `oha 1.17.0`, `k6 v2.4.0`, `perf 7.3.6-200.fc44.x86_64`, `autocannon 8.0.0`, `cargo/rustc 1.99.1`, `g++ 16.2.1`.

---

## 1. Which Command Should I Run? (DX & AX Decision Matrix)

| Goal | Command | Typical Time | Publishable? |
|---|---|---:|---|
| **Agent / Tool Discovery (AX)** | `pnpm --filter nextrush-benchmark describe` | `< 0.2s` | — |
| **CLI Quick Reference** | `node apps/benchmark/scripts/run.js --help` | `< 0.1s` | — |
| **Dev Fast Source Gate (Bun)** | `pnpm --filter nextrush-benchmark bench:dev:bun` | `~16s` | CI Gate |
| **Dev Fast Source Gate (Node)** | `pnpm --filter nextrush-benchmark bench:dev:node` | `~25s` | CI Gate |
| **Check All Endpoints (Node + Bun)** | `pnpm --filter nextrush-benchmark smoke-test` | `~15s` | Sanity |
| **Verify Response/Backlog Parity** | `pnpm --filter nextrush-benchmark bench:validate` (or `:bun`) | `~12s` | Gate |
| **Quick 2-Framework Dev Check** | `node apps/benchmark/scripts/run.js --frameworks nextrush-v4,hono --suite core --time 5s --runs 1 --connections 64` | `~1.5 min` | No |
| **Quick 3-Run Rotated Compare (Bun)** | `node apps/benchmark/scripts/run.js --frameworks nextrush-bun,hono-bun,elysia-bun --scenario hello-world --time 3s --runs 3 --connections 64 --rotate` | `~2 min` | No (1c) |
| **Publishable Core Compare (Bun)** | `pnpm --filter nextrush-benchmark bench:modern:bun` | `~22.8 min` | Yes* |
| **Publishable Core Compare (Node)** | `pnpm --filter nextrush-benchmark bench:modern` | `~45.6 min` | Yes* |
| **Standard Multi-Concurrency (Node)** | `pnpm --filter nextrush-benchmark bench:standard` | `~2.26 hrs` | Yes* |
| **Full Release Sweep (Node)** | `pnpm --filter nextrush-benchmark bench:full` | `~7.49 hrs` | Yes* |
| **Hardware PMU (`perf`) + `oha`** | `node apps/benchmark/scripts/run.js --framework nextrush-v4 --scenario hello-world --tool oha --perf --time 5s --runs 1 --connections 64` | `~15s` | Diagnostic |
| **V8 CPU/Heap/ELU Profile** | `node apps/benchmark/scripts/profile.js --scenario route-params --duration 15s` | `~25s` | Diagnostic |

*\*Publishable requires: `--rotate`, `runs >= 3`, `connections >= 2`, `duration >= 10s`, parity validated, zero socket timeouts, and host 1m load average `< 1.0` at start.*

---

## 2. Profiles & Timing Overrides

| Profile | Duration | Connections | Runs | Framework / Scenario Warmup | Cooldown / Pause | Publishable |
|---|---:|---|---:|---|---|---|
| `quick` | `10s` | `64, 128` | `1` | `5s` / `2s` | `2000ms` / `1000ms` | No |
| `verify` | `10s` | `64, 256` | `3` | `5s` / `2s` | `2000ms` / `1000ms` | No |
| `modern` | `10s` | `64, 256` | `3` | `3s` / `1s` | `500ms` / `200ms` | Yes |
| `standard` | `10s` | `1, 64, 256` | `3` | `3s` / `1s` | `1000ms` / `250ms` | Yes |
| `full` | `15s` | `1, 64, 256, 512` | `5` | `5s` / `2s` | `1500ms` / `500ms` | Yes |
| `stress` | `20s` | `256, 512, 1024` | `3` | `5s` / `2s` | `1500ms` / `500ms` | No |

---

## 3. Complete CLI Flags & Env Variables (`config/benchmark.config.js`)

| Flag | Env Override | Purpose |
|---|---|---|
| `--profile <name>` | — | Select profile (`quick`, `verify`, `modern`, `standard`, `full`, `stress`) |
| `--suite <core\|all>` | — | `core` selects 7 representative scenarios (`hello-world`, `json-serialize`, `route-params`, `query-string`, `post-json`, `middleware-stack`, `high-params`) |
| `--scenario <id>` | — | Run a single scenario id |
| `--frameworks <csv>` / `--framework <id>` | — | Target specific servers (e.g. `--frameworks nextrush-v4,fastify`) |
| `--rt <node\|bun\|binary>` | — | Select runtime peer group (`--rt bun` runs `nextrush-bun`, `hono-bun`, `elysia-bun`) |
| `--tool <wrk\|oha\|k6\|autocannon>` | — | Choose out-of-process load driver |
| `--time <dur>` / `--duration <dur>` | `NR_BENCH_TIME` | Override per-cell test duration (`3s`, `10s`, `5`) |
| `--warmup <dur>` | `NR_BENCH_WARMUP` | Override framework warmup duration (`1s`, `3s`) |
| `--scenario-warmup <dur>` | `NR_BENCH_SCENARIO_WARMUP` | Override per-scenario warmup (`0s`, `1s`) |
| `--cooldown <ms>` | `NR_BENCH_COOLDOWN_MS` | Cooldown between framework passes |
| `--pause <ms>` | `NR_BENCH_PAUSE_MS` | Pause between scenarios |
| `--runs <n>` | — | Override repeat count per framework |
| `--connections <csv>` | — | Override concurrency ladder (e.g. `64,256`) |
| `--rotate` | — | Counterbalance framework measurement order across repeats |
| `--perf` | `NR_BENCH_PERF=1` | Attach `perf stat -p <pid>` during load windows (`cycles`, `instructions`, `IPC`, `cache-misses`, `branch-misses`, `context-switches`, `page-faults`) |
| `--perf-events <csv>` | `NR_BENCH_PERF_EVENTS` | Custom `perf stat` event list |
| `--pin <cpus>` / `--client-pin <cpus>` / `--no-pin` | — | Override auto SMT-disjoint CPU pinning (default on Linux: `server=0`, `client=1,2,3`) |
| `--no-validate` | — | Skip parity pre-flight (marks run non-comparable) |
| `--describe` | — | Print machine-readable JSON capability schema and exit `0` |
| `--json` | — | Print machine-readable run summary JSON at completion |
| `--help` / `-h` | — | Print quick CLI usage and exit `0` |

---

## 4. Extensibility & Plugin Guide (Adding Targets, Drivers, Scenarios)

1. **Add a New Server Target (Node, Bun, or Rust/C++ Binary):**
   - Put the server entry in `servers/node/`, `servers/bun/`, or `servers/native/` (for compiled Rust/C++ binaries), implementing the canonical routes from `servers/_shared/payloads.js` on `process.env.PORT`.
   - Register 1 entry in `config/frameworks.js` (or call `registerTarget(id, spec)`):
     ```js
     'rust-axum': {
       name: 'Axum (Rust)',
       file: 'native/rust-axum/target/release/bench-server',
       runtime: 'binary',
       description: 'Rust Axum release binary',
     }
     ```
   - Verify with `node scripts/smoke-test.js <id>` and `node scripts/validate-parity.js <peer...>`.

2. **Add a New Load Driver (e.g. custom Rust/C++ generator):**
   - Use `createNativeDriver({ id, binary, buildArgs })` from `scripts/lib/drivers/native.js` and register it via `registerDriver(driver)` in `scripts/lib/drivers/index.js`.
   - Add its `id` to `KNOWN_TOOLS` in `scripts/lib/run-options.js`.

3. **Add a New Scenario:**
   - Add 1 object to `SCENARIOS` in `config/scenarios.js` and implement its handler in `servers/{node,bun}/*.js`, then verify with `pnpm --filter nextrush-benchmark bench:validate`.

---

## 5. Architecture & Fairness Guarantees

- **`scripts/lib/process-supervisor.js`:** Pre-spawn TCP port check (prevents zombie port hijacking), `detached: true` PGID tracking, `SIGINT`/`SIGTERM` global reaping, crash-fast readiness race, `64 KB` bounded log tails, and `800 ms` `SIGTERM -> SIGKILL` shutdown.
- **`scripts/lib/system.js`:** Reads Linux `thread_siblings_list` to assign **SMT-disjoint physical cores** (`server=0`, `client=1,2,3` on 4C/8T) plus `powersave`/Turbo pre-flight warnings.
- **`scripts/dev-check/`:** Writes ephemeral build bundles to `os.tmpdir()` and cleans up on exit (keeping workspace `cloc` fast and IDE watchers light).
- **Retained V8 & Regression Tooling:** `scripts/alloc/*` (`bench:alloc:*`, `bench:mount-scaling`), `scripts/check-regression.js` (`bench:check`), `scripts/generate-report.js` (`report:generate`), and `scripts/registration-cost.js`.
