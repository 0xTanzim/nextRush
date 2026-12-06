# NextRush Benchmark Operational Guide (DX & AX)

Complete usage manual for developers and AI agents: choosing the right command, configuring timings/drivers/`perf`, interpreting publishability & fairness gates, and plugging in new targets or load generators.

---

## 1. Decision Matrix — Which Command Should I Run?

| Scenario | Command | Est. Time | Publishable? |
|---|---|---:|---|
| **Agent discovers schema (AX)** | `pnpm --filter nextrush-benchmark describe` | `< 0.2s` | — |
| **Print CLI cheatsheet** | `node apps/benchmark/scripts/run.js --help` | `< 0.1s` | — |
| **Preview a run without starting it** | `node apps/benchmark/scripts/run.js --plan --profile modern --suite core` | `< 1s` | — |
| **Publication run (strict)** | `node apps/benchmark/scripts/run.js --publish --suite core --rotate` | run `--plan` | Yes* |
| **Fast dev sanity (Bun)** | `pnpm --filter nextrush-benchmark bench:dev:bun` | `~16s` | CI Gate |
| **Fast dev sanity (Node)** | `pnpm --filter nextrush-benchmark bench:dev:node` | `~25s` | CI Gate |
| **Verify every scenario route works** | `pnpm --dir apps/benchmark smoke-test` | `~1.5s` | Sanity |
| **Check parity before timing** | `pnpm --dir apps/benchmark bench:validate` (or `:bun`, `--frameworks all`) | `~2.3s` | Gate |
| **Compare 2 frameworks quickly** | `node apps/benchmark/scripts/run.js --frameworks nextrush-v4,hono --suite core --time 5s --runs 1 --connections 64` | `~1.5 min` | No |
| **Compare Bun frameworks (1 route)** | `node apps/benchmark/scripts/run.js --frameworks nextrush-bun,hono-bun,elysia-bun --scenario hello-world --time 3s --runs 3 --connections 64 --rotate` | `~2 min` | No (`1c`) |
| **Publishable core compare (Bun)** | `pnpm --filter nextrush-benchmark bench:modern:bun` | run `--plan` | Yes* |
| **Publishable core compare (Node)** | `pnpm --filter nextrush-benchmark bench:modern` | run `--plan` | Yes* |
| **Standard CI compare (Node)** | `pnpm --filter nextrush-benchmark bench:standard` | run `--plan` | Yes* |
| **Full release compare (Node)** | `pnpm --filter nextrush-benchmark bench:full` | run `--plan` | Yes* |
| **Hardware PMU (`perf`) + `oha`** | `node apps/benchmark/scripts/run.js --framework nextrush-v4 --scenario hello-world --tool oha --perf --time 5s --runs 1 --connections 64` | `~15s` | Diagnostic |
| **V8 CPU/Heap/ELU profile** | `node apps/benchmark/scripts/profile.js --scenario route-params --duration 15s` | `~25s` | Diagnostic |
| **Check V8 allocations** | `pnpm --filter nextrush-benchmark bench:alloc:native-hello` | seconds | Micro-gate |

*\*A run is stamped `publishable: true` only when `runs >= 3`, `connections.length >= 2`, `duration >= 10s`, `positionControl === 'rotated'` (for multi-framework runs), parity validated, zero socket timeouts, and 1m host load average `< 1.0` at start.*

---

## 2. Profiles & Timing Architecture

| Profile | Duration | Connections | Runs | Warmup (FW / Scenario) | Cooldown / Pause | Publishable |
|---|---:|---|---:|---|---|---|
| `quick` | `10s` | `64, 128` | `1` | `5s` / `2s` | `2000ms` / `1000ms` | No |
| `verify` | `10s` | `64, 256` | `3` | `5s` / `2s` | `2000ms` / `1000ms` | No |
| `modern` | `10s` | `64, 256` | `3` | `3s` / `1s` | `500ms` / `200ms` | Yes |
| `standard` | `10s` | `1, 64, 256` | `3` | `3s` / `1s` | `1000ms` / `250ms` | Yes |
| `full` | `15s` | `1, 64, 256, 512` | `5` | `5s` / `2s` | `1500ms` / `500ms` | Yes |
| `stress` | `20s` | `256, 512, 1024` | `3` | `5s` / `2s` | `1500ms` / `500ms` | No |

All profile settings can be overridden cleanly via CLI or `NR_BENCH_*` environment variables (`config/benchmark.config.js`), and `run.js --plan` prints the resolved configuration and an estimated runtime as JSON without starting anything.

---

## 3. Complete CLI Flags & Env Reference

| Flag | Env Variable | Description & Example |
|---|---|---|
| `--profile <name>` | — | Profile preset (`quick`, `verify`, `modern`, `standard`, `full`, `stress`) |
| `--suite <core\|all>` | — | `core` selects 7 key scenarios (`hello-world`, `json-serialize`, `route-params`, `query-string`, `post-json`, `middleware-stack`, `high-params`) |
| `--scenario <id>` | — | Single scenario id (e.g. `--scenario unicode-emoji`) |
| `--frameworks <csv>` | — | Comma-separated framework ids (e.g. `--frameworks nextrush-v4,fastify,hono`) |
| `--framework <id>` | — | Single framework id (e.g. `--framework nextrush-bun`) |
| `--rt <node\|bun\|binary>` | — | Select runtime peer group (`--rt bun` selects `raw-bun`, `nextrush-bun`, `hono-bun`, `elysia-bun`) |
| `--tool <name>` | — | Load driver: `wrk` (default), `oha`, `k6`, `autocannon` |
| `--time <dur>` | `NR_BENCH_TIME` | Per-cell duration (`3s`, `10s`, or integer seconds `5`) |
| `--warmup <dur>` | `NR_BENCH_WARMUP` | Framework warmup duration (`1s`, `3s`) |
| `--scenario-warmup <dur>` | `NR_BENCH_SCENARIO_WARMUP` | Per-scenario warmup duration (`0s`, `1s`) |
| `--cooldown <ms>` | `NR_BENCH_COOLDOWN_MS` | Cooldown between frameworks in ms (`500`) |
| `--pause <ms>` | `NR_BENCH_PAUSE_MS` | Pause between scenarios in ms (`200`) |
| `--runs <n>` | — | Number of repeats per framework |
| `--connections <csv>` | — | Concurrency levels (`--connections 64` or `--connections 64,256`) |
| `--rotate` | — | Counterbalance measurement position across repeats |
| `--perf` | `NR_BENCH_PERF=1` | Attach `perf stat -p <pid>` strictly during timed load windows |
| `--perf-events <csv>` | `NR_BENCH_PERF_EVENTS` | Custom `perf stat` event list |
| `--pin <cpus>` / `--client-pin <cpus>` | — | Manual `taskset` CPU lists (auto SMT-disjoint on Linux by default) |
| `--no-pin` | — | Disable automatic CPU pinning |
| `--no-validate` | — | Skip parity pre-flight (marks run unvalidated) |
| `--describe` | — | Output machine-readable JSON schema for AI agents and exit `0` |
| `--json` | — | Emit machine-readable JSON summary to stdout on completion |
| `--help` / `-h` | — | Print concise CLI cheatsheet and exit `0` |

---

## 4. Using Load Drivers & Linux `perf`

- **`wrk` (`4.2.0`):** Default high-throughput C `epoll` driver. Automatically generates run-scoped Lua scripts for `POST` scenarios from `config/scenarios.js`.
- **`oha` (`1.17.0`):** Rust HTTP generator using `--no-tui --output-format json` and `-t 10s` per-request timeout. Supports `--latency-correction` internally.
- **`k6` (`v2.4.0`):** Scriptable Go load engine generating ephemeral run scripts with `--summary-export` percentile telemetry (`avg`, `p50`, `p90`, `p95`, `p99`, `max`).
- **`autocannon` (`8.0.0`):** Executes in a separate `taskset`-pinned Node child process (`scripts/lib/drivers/autocannon-worker.js`) with hard abort deadlines so it never blocks `/proc` sampling or hangs the orchestrator.
- **Linux `perf stat` (`7.3.6`):** `--perf` attaches `perf stat -p <serverPid> -x ,` during load only, reporting `ipc`, `cyclesPerReq`, `instructionsPerReq`, `cacheMissPct`, `branchMissPct`, `contextSwitches`, and `pageFaults`. Requires Linux with `perf_event_paranoid <= 2` (or degrades gracefully with a warning).

---

## 5. Plugin & Scaling Guide (Adding Targets, Drivers, Scenarios)

### A. Add a New Server Target (Node, Bun, or Rust/C++ Binary)
1. Implement the canonical routes from `servers/_shared/payloads.js` listening on `process.env.PORT` (`127.0.0.1`):
   - Node server -> `apps/benchmark/servers/node/<id>.js` (set `KEEP_ALIVE_TIMEOUT_MS = 5000`, `LISTEN_BACKLOG = 1024`)
   - Bun server -> `apps/benchmark/servers/bun/<id>.js`
   - Native binary (Rust/C++) -> `apps/benchmark/servers/native/<id>/...`
2. Add 1 entry in `apps/benchmark/config/frameworks.js` (or call `registerTarget(id, spec)`):
   ```js
   'rust-axum': {
     name: 'Axum (Rust)',
     file: 'native/rust-axum/target/release/bench-server',
     runtime: 'binary',
     description: 'Rust Axum release binary',
   }
   ```
3. Validate with:
   ```bash
   node apps/benchmark/scripts/smoke-test.js <id>
   node apps/benchmark/scripts/validate-parity.js <peer-id> <id>
   ```

### B. Add a Custom Load Driver (e.g., Rust/C++ Generator)
1. Use `createNativeDriver({ id, binary, buildArgs })` from `scripts/lib/drivers/native.js` where your binary outputs `NormalizedDriverResult` JSON to stdout.
2. Register it in `scripts/lib/drivers/index.js` (`registerDriver(...)`) and add its `id` to `KNOWN_TOOLS` in `scripts/lib/run-options.js`.

### C. Add a New Scenario
1. Add the scenario definition to `SCENARIOS` in `config/scenarios.js`.
2. Add matching route handlers across `servers/{node,bun}/*.js`.
3. Verify parity with `pnpm --filter nextrush-benchmark bench:validate` and `:bun`.

---

## 6. Fairness, CPU Pinning & Troubleshooting

- **SMT-Disjoint Pinning (`scripts/lib/system.js`):** On this 4C/8T CPU, pairs `{0,4}`, `{1,5}`, `{2,6}`, `{3,7}` share physical cores. Auto-pinning places the server on `CPU 0` and the load generator on `CPUs 1,2,3` so client and server never contend on L1/L2 caches or SMT siblings.
- **CPU Governor Warning:** If `powersave` + Turbo Boost are active, `run.js` emits a pre-flight warning. For lowest variance on publishable sweeps, set `cpupower frequency-set -g performance` when root access is available.
- **Port Busy / Zombie Protection:** `ProcessSupervisor` refuses to start if `127.0.0.1:PORT` is already accepting TCP connections, preventing silent zombie hijacking.
- **IDE Memory Safety (`dev-check`):** `dev-check` writes all ephemeral `.js` bundles to `os.tmpdir()` and deletes them on exit so IDE file watchers never index 70k+ lines of bundled artifacts.
