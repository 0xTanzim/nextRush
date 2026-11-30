# Design: Benchmark Harness vNext Modernization, Multi-Driver & Linux Perf LLD

## Context

Inspection of `apps/benchmark/` revealed ~226k raw lines (~139k lines of `.out/` build artifacts + ~68k lines in historical `results/2026-07-31T18-15-15/`, plus ~15.6k lines of scripts/tests/servers) where active systems co-exist alongside dead experiments, blocking child calls, and non-extensible server wiring. At the same time, the benchmark already owns high-value engineering assets that MUST be preserved intact: CI `dev-check`, all active V8 allocation/scaling gates under `scripts/alloc/` (including `web-context-alloc.js`, `param-match-alloc*.js`, `params-shape-gate.mjs`, `mount-scaling.js`, `check-alloc-regression.js`), `check-regression.js`, `generate-report.js` + `scripts/lib/report/` (10 tested reporting/honesty/chart/history modules), `provenance.js`, `run-collision.js`, `installed-versions.js`, `nextrush-v4-class.js`, `registration-cost*.js`, and `results/baseline/native-hello-alloc.json`.

Verified host toolchains ready for direct integration:
- Load generators: `wrk 4.2.0` (`/usr/local/bin/wrk`), `oha 1.17.0` (`~/.cargo/bin/oha`), `k6 v2.4.0` (`/usr/bin/k6`), `autocannon 8.0.0`.
- Kernel/CPU profiler: **`perf version 7.3.6-200.fc44.x86_64`** (`perf_event_paranoid = 2`, `yama/ptrace_scope = 0`) — empirically verified to attach via `perf stat -p <childPid> -x , -e task-clock:u,cycles:u,instructions:u,cache-misses:u,branch-misses:u,context-switches:u,page-faults:u` without `sudo`.
- Runtimes & compilers: `node v26.12.1`, `bun 1.4.5`, `cargo/rustc 1.99.1`, `g++ 16.2.1`, `clang++ 22.1.8`.

## Goals / Non-Goals

**Goals:**
- Deliver an extensible, easy-to-configure HLD/LLD (`config/benchmark.config.js` + clean registries) where developers can toggle timings/warmup/cooldown/drivers/`perf` from CLI or config and trivially add/remove Node, Bun, or compiled Rust/C++ server targets and load generators.
- Fix all confirmed deadlock, hang, orphan-child, and zombie-port-hijack bugs via a centralized `ProcessSupervisor` and timeout-bounded `dev-check` calls.
- Integrate `oha`, `k6`, worker-isolated `autocannon`, and `wrk` behind one `DriverAdapter` contract plus Linux `perf stat` (`7.3.6`) telemetry behind one `PerfCollector`.
- Purge ONLY verified obsolete files (`nextrush-v3*`, `express-bridge*`, `morgan`/`response-time`, `cookie-stub-alloc*`, stale `2026-07-*` dumps/generated scripts, bloated stale READMEs and prose-coupled tests) while preserving 100% of CI, reporting, regression, and active `scripts/alloc/*` tooling.

**Non-Goals:**
- Do not modify core NextRush runtime libraries (`packages/*`) or CI budget thresholds (`dev-check/budgets.json`).
- Do not remove any active `scripts/alloc/*` gates (only `cookie-stub-alloc*` + empty `cookie-stub-alloc/` root dir are dead).

---

## High-Level Architecture (HLD)

```text
+-----------------------------------------------------------------------------------+
| CLI & Developer Config Layer                                                      |
| scripts/run.js | profile.js | validate-parity.js | smoke-test.js | dev-check      |
|  └── resolves config/benchmark.config.js + profile + CLI (--time/--warmup/        |
|      --cooldown/--pause/--suite/--tool/--perf/--rt/--pin/--client-pin)            |
+-----------------------------------------------------------------------------------+
         |                             |                             |
         v                             v                             v
+-----------------------+   +-----------------------+   +---------------------------+
| Core Lifecycle & Pin  |   | Pluggable Drivers     |   | Telemetry & Perf (Linux)  |
| lib/process-sup.js    |   | lib/drivers/          |   | lib/metrics.js (/proc)    |
| - assertPortFree()    |   | - wrk.js (C epoll)    |   | lib/perf-stat.js          |
| - detached PGID pool  |   | - oha.js (Rust JSON)  |   | - perf stat -p <pid> -x , |
| - crash-fast race     |   | - k6.js (Go summary)  |   | - cycles/IPC/cache/branch |
| - <1s SIGTERM->SIGKILL|   | - autocannon-worker   |   | lib/inspector-client.js   |
| lib/system.js (SMT)   |   | - native-bin.js       |   +---------------------------+
+-----------------------+   +-----------------------+
         |
         v
+-----------------------------------------------------------------------------------+
| Declarative Target Registry (`config/frameworks.js` + `servers/{node,bun,native}/`)|
| - node   (backlog=1024): raw-node, nextrush-v4, nextrush-v4-class, fastify, hono,  |
|                          koa, express                                             |
| - bun    (backlog=512):  nextrush-bun, hono-bun, elysia-bun (2.0.0-rc.6)          |
| - binary (future):       Rust (axum/actix), C++ (uWebSockets/drogon)              |
+-----------------------------------------------------------------------------------+
         |
         v
+-----------------------------------------------------------------------------------+
| Parity, Publishability, Regression & Report Stack                                 |
| - scripts/validate-parity.js & lib/parity.js (intra-runtime backlog/headers/body) |
| - lib/publishable.js + scripts/check-regression.js                                |
| - scripts/report-md.js + generate-report.js + lib/report/* (CSV/MD/Charts/History)|
+-----------------------------------------------------------------------------------+
```

---

## Low-Level Design (LLD): Exact Problems, File Locations & Target Contracts

### 1. Audit Map — Exact Defects & Fixes (Preserving Existing Paths)

| Existing File & Exact Location | Problem Observed | Target Fix / File Destination |
|---|---|---|
| `apps/benchmark/package.json` (`24-82`) | Unused `morgan`, `response-time`, `@nextrush/express-bridge`; missing `@nextrush/adapter-bun`; legacy `bench:express-bridge*` scripts; 45 cluttered scripts | Delete unused 3 deps, add `"@nextrush/adapter-bun": "workspace:*"`, keep `workerd`, `zod`, `autocannon`, `elysia@2.0.0-rc.6`; remove `bench:express-bridge*`; add `bench:oha`, `bench:k6`, `bench:perf`, `bench:smoke`; keep `bench:alloc*`, `bench:mount-scaling`, `bench:check`, `report:*`, `bench:dev*` |
| `apps/benchmark/cookie-stub-alloc/`, `scripts/alloc/cookie-stub-alloc*.js`, `wrk/.generated/2026-07-29*`, `results/2026-07-31*` | Empty directory, dead cookie stub experiment, stale July dumps (65k lines) | Delete completely (`results/baseline/native-hello-alloc.json` and active `wrk/mixed.lua` stay intact) |
| `apps/benchmark/servers/nextrush-v3*.js` (3 files), `servers/express-morgan.js`, `servers/express-bridge-*.js` (3 files), `scripts/express-bridge-*.js` (2 files) | Obsolete v3 servers and RFC-035 one-off experiments | Delete completely; move remaining active servers cleanly into `servers/node/`, `servers/bun/`, `servers/native/` (updating `config/frameworks.js` paths + `nextrush-bun.js` import to `@nextrush/adapter-bun`); strip stale `nextrush-v3*` strings from `config/deviations.js`, `lib/report/versions.js`, `profile.js`, tests |
| `apps/benchmark/README.md` (719L), `scripts/dev-check/README.md` (376L), `scripts/lib/__tests__/readme-scenario-accuracy.test.js`, `scripts/dev-check/lib/__tests__/profile-entries.test.mjs` (`56-60`) | Bloated stale prose coupled to unit tests | Delete both legacy READMEs + `readme-scenario-accuracy.test.js`; remove the README string assertion from `profile-entries.test.mjs` while keeping all functional bundle/run assertions (`tests 41-54` etc.) intact |
| `apps/benchmark/scripts/lib/server.js` (`46-141`), `scripts/smoke-test.js` (`57-96`) | Hardcoded `8080` with no port-free check (`EADDRINUSE` zombie hijack), `waitForServer` misses fast child crashes (`20s` stall), 5s keep-alive `SIGTERM` stall, no `detached` PGID reap on `SIGINT`/`SIGTERM`, unbounded `stderr += line`; `smoke-test.js` hardcodes `'node'` | Replace with `scripts/lib/process-supervisor.js` (PGID pool + pre-spawn TCP busy probe + `Promise.race` early-exit fail + `64 KB` tail ring buffer + `800ms` SIGTERM->SIGKILL escalation); wire `smoke-test.js` to runtime-aware `ProcessSupervisor` |
| `apps/benchmark/scripts/dev-check/lib/harness.mjs` (`108-114`) & `stages/measure.mjs` (`46, 81, 171`) | `spawnSync` has ZERO `timeout`; `withServer` uses plain `child.kill('SIGKILL')` without PGID or port hygiene | Add finite timeouts (`60_000 ms` cold/inproc, `(dur + 20) * 1000 ms` `wrk`) + `detached: true` PGID reap in `harness.mjs` |
| `apps/benchmark/scripts/bench-exec.js` (`80`), `scripts/lib/tools/autocannon.js` (`8-45`) | `autocannon` blocks orchestrator thread (starving `/proc` sampling), warmup lacks timeout/reject | Move `autocannon` execution into `scripts/lib/drivers/autocannon-worker.js` (`worker_threads` + abort timer `durationMs + 10_000 ms`) and route `warmupUrl()` through the same uniform driver layer |
| `apps/benchmark/scripts/profile.js` (`70-86`), `servers/node/nextrush-v4.js` (`/__elu-sample`) | `profile.js` duplicates unpinned `spawn('wrk')` (stale `execSync` comment); `nextrush-v4.js` always mounts `/__elu-sample` in wire trie | Use `DriverRegistry` + `allocateDisjointPins()` in `profile.js`; pass `ENABLE_ELU_SAMPLE=1` ONLY in `profile.js`; gate `/__elu-sample` registration behind `process.env.ENABLE_ELU_SAMPLE === '1'` |
| `apps/benchmark/scripts/lib/metrics.js` (`23-38`) | Uses synchronous `readFileSync('/proc/...')` on timer tick | Switch to `fs/promises.readFile` with `inFlight` re-entrancy guard |

---

### 2. Developer Configuration & Extensibility Model (`apps/benchmark/config/benchmark.config.js`)

Single resolved config resolver consumed by `scripts/run.js`, `scripts/profile.js`, `scripts/smoke-test.js`, and `scripts/validate-parity.js`:

```js
// Precedence: CLI flags > ENV vars (NR_BENCH_*) > PROFILES[profile] > defaults
export function resolveBenchmarkConfig({ args, env, profiles, scenarios, frameworks }) {
  // Returns frozen effective config:
  // {
  //   profile, profileName, tool, suite, rt,
  //   duration, warmupDuration, scenarioWarmupDuration, cooldownMs, pauseBetweenTestsMs,
  //   runs, connections, pinCores, clientPinCores,
  //   perf: { enabled, events, sampleMode: 'attached-pid' },
  //   selectedScenarios, selectedFrameworks, estRuntimeMinutes
  // }
}
```
Supported developer knobs (CLI or `NR_BENCH_*` env):
- Timing ergonomics: `--profile quick|modern|standard|full|stress|verify`, `--time 5s`, `--warmup 2s`, `--scenario-warmup 1s`, `--cooldown 500`, `--pause 200`, `--runs 3`, `--connections 64,256`, `--suite core|all`, `--scenario <id>`.
- Engine & runtime selection: `--tool wrk|oha|k6|autocannon|<custom-driver>`, `--rt node|bun|binary`, `--frameworks <csv>`.
- Hardware telemetry: `--perf` (enables `perf stat` PMU counters during load window), `--perf-events <csv>`.

Target extensibility (`config/frameworks.js`):
```js
// Adding Rust/C++/Bun/Node target is 1 declarative entry:
'rust-axum': {
  name: 'Axum (Rust)',
  runtime: 'binary',
  bin: 'servers/native/rust-axum/target/release/bench-server',
  args: [],               // PORT & HOST passed via env
  buildCmd: 'cargo build --release --manifest-path servers/native/rust-axum/Cargo.toml',
  backlog: 1024,
}
```

---

### 3. Pluggable Load-Generator Drivers (`apps/benchmark/scripts/lib/drivers/`)

Each file exports `{ id, binary, isAvailable(), getVersion(), run(opts) }` returning the canonical `NormalizedDriverResult` shape (`{ rps, requests, transferPerSec, latency: { avg, p50, p75, p90, p99, p999, max }, errors: { total, timeout, timeouts, nonOk }, raw }`):

1. **`wrk.js` (`wrk 4.2.0`):** Wraps `wrk` via `taskset -c <pin>`, `-s <generatedLua>` for POST bodies, hard `execFile` timeout `(durSec + 20) * 1000 ms`.
2. **`oha.js` (`oha 1.17.0`):** Wraps `oha -c <c> -z <dur>s -t 10s -m <METHOD> --no-tui --output-format json --latency-correction [-H ...] [-d ...] <url>` under `taskset -c <pin>`. Parses JSON `summary.requestsPerSec`, `latencyPercentiles`, `errorDistribution` (mapping `"timed out"` / timeout keys into `errors.timeout`), and status code histogram into `errors.nonOk`. Never passes `-t` as thread count (`-t` in `oha` is per-request timeout!).
3. **`k6.js` (`k6 v2.4.0`):** Writes an ephemeral k6 module per scenario under `.generated/<runId>/k6-<scenario>.js`, spawns `taskset -c <pin> k6 run --vus <c> --duration <dur>s --summary-export <summaryJson> <script>`, reads structured summary JSON (`metrics.http_reqs.values.rate`, `http_req_duration.values['p(50)']/['p(90)']/['p(99)']`, failed counts).
4. **`autocannon-worker.js` (`autocannon 8.0.0`):** Spawns a `worker_threads` `Worker` running `autocannon` with a hard `clearTimeout` + `instance.stop()` + `worker.terminate()` deadline (`durSec * 1000 + 10_000 ms`) so orchestrator `/proc` sampling and timers stay completely unblocked.
5. **`native.js`:** Allows registering custom compiled Rust/C++ load-driver binaries emitting the same `NormalizedDriverResult` JSON payload on stdout.

---

### 4. Linux `perf stat` Collector (`apps/benchmark/scripts/lib/perf-stat.js`)

```text
  [Server Ready on PID S]
         |
         | (--perf enabled & perf binary available)
         v
  spawn('perf', ['stat', '-p', String(S), '-x', ',', '-e', eventsCsv])
         |  <-- ONLY spans measured load window (excludes boot + idle cooldown)
         |
  [Load Driver Completes]
         |
         v
  perfChild.kill('SIGINT') ---> Wait <= 1000ms (else SIGKILL) ---> Parse CSV stderr
         |
         v
  Attach { ipc, cycles, instructions, cacheMisses, branchMisses, contextSwitches, pageFaults,
           cyclesPerReq, instructionsPerReq } to concurrency cell / profile summary
```
Default event set (verified working without `sudo` under `perf 7.3.6` with `perf_event_paranoid = 2` on Fedora 44):
`task-clock:u,cycles:u,instructions:u,cache-references:u,cache-misses:u,branches:u,branch-misses:u,context-switches:u,page-faults:u`
Falls back gracefully with a warning row if off Linux or if PMU events fail (`<not supported>` handled safely in CSV parser).

---

### 5. `ProcessSupervisor` Lifecycle State Machine (`apps/benchmark/scripts/lib/process-supervisor.js`)

- Pre-spawn TCP port check on `127.0.0.1:<port>`: if connection succeeds -> abort immediately (`Error: Port <port> already in use by another process`). Supports ephemeral `port = 0` resolution for isolated runs (`smoke-test`, `profile`, `dev-check`).
- Spawns target via `detached: true`, registers PGID in `activeProcessGroups` global `Set` with one-time `SIGINT`/`SIGTERM`/`exit` reaper calling `process.kill(-pgid, 'SIGKILL')`.
- `raceReady(child, url, timeoutMs)` races HTTP polling (`150 ms` interval) against `child.once('exit')` & `child.once('error')`.
- `stop()` sends `process.kill(-pgid, 'SIGTERM')` and escalates to `SIGKILL` after `800 ms` (never waiting `5,000 ms` on keep-alive sockets).
- Captures bounded `stdout`/`stderr` tail (`64 KB` max).

---

### 6. High-Signal Test Suite Upgrades (`apps/benchmark/scripts/lib/__tests__/`)

Retire brittle `readme-scenario-accuracy.test.js` & v3 string fixtures (`nextrush-v3` mock ids where obsolete, keeping backward-compatibility parsing tests cleanly named). Add high-signal unit + real-process integration tests:
1. `process-supervisor.test.js`: verifies zombie-port rejection, crash-fast exit in `< 300 ms`, detached PGID kill on keep-alive-heavy children (`<= 1 s`), and zero zombie survivors.
2. `drivers-normalization.test.js`: verifies `oha` JSON parser, `k6` summary JSON parser, `wrk` parser, and `autocannon-worker` timeout enforcement return uniform `NormalizedDriverResult` shapes and consistent `errors.timeout`.
3. `perf-stat.test.js`: verifies `perf stat -x ,` CSV parser (including `<not counted>`/`<not supported>` counters, IPC calculation, per-request normalization) + graceful skip off Linux.
4. `cpu-topology.test.js`: verifies `allocateDisjointPins` & `pinsSharePhysicalCore` against synthetic 4C/8T and 1C/2T sysfs topologies plus `powersave` governor warning detection.
5. `benchmark-config.test.js`: verifies CLI/env overrides (`--time`, `--warmup`, `--cooldown`, `--suite core`, `--perf`, `--tool`) and dynamic extensibility of target/scenario/driver registries.

---

## Risks / Trade-offs

1. **Test Refactoring Scope:** Consolidating/removing dead `readme-scenario-accuracy.test.js` and `cookie-stub-alloc*` must keep all existing `report-*.test.js`, `publishable.test.js`, `parity.test.js`, `dev-check/lib/__tests__/*.test.mjs`, and package adapter microtrim tests (`web-context-alloc`, `params-shape-gate.mjs`) passing cleanly.
2. **Linux `perf` Permissions in CI / Other Hosts:** Shared GitHub runners or containers frequently restrict PMU access (`perf_event_paranoid >= 3`); gating `perf` cleanly behind opt-in `--perf` with automatic graceful degradation ensures CI never breaks while local Fedora/Linux dev benchmarking captures full hardware IPC and cache metrics.
3. **`oha` vs `wrk` Absolute RPS Differences:** Because `oha` (async Tokio/hyper/HTTP2-capable Rust client) and `wrk` (multi-threaded C epoll) have different client scheduling characteristics, reports MUST record `driver` & `driverVersion` prominently and never mix numbers across two drivers inside one regression baseline comparison (`check-regression.js` should warn/guard on mismatched `configuration.tool`).
