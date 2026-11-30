# Benchmark Harness vNext — Architecture & Modernization Plan

> **Canonical OpenSpec Record:** [`openspec/changes/benchmark-harness-vnext/`](file:///home/tanzim/project/framework/nextrush/openspec/changes/benchmark-harness-vnext/proposal.md) (`proposal.md`, `specs/performance-gate/spec.md`, `design.md`, `tasks.md`).

---

## 1. HLD Overview

```text
+-----------------------------------------------------------------------------------+
| CLI & Developer Config (`scripts/run.js`, `config/benchmark.config.js`)           |
|  - Flags: --profile, --suite, --tool, --rt, --perf, --time, --describe, --json    |
+-----------------------------------------------------------------------------------+
         |                             |                             |
         v                             v                             v
+-----------------------+   +-----------------------+   +---------------------------+
| ProcessSupervisor     |   | DriverRegistry        |   | Telemetry & Perf (Linux)  |
| - Pre-spawn port probe|   | - wrk.js   (C epoll)  |   | - metrics.js (async /proc)|
| - Detached PGID pool  |   | - oha.js   (Rust JSON)|   | - perf-stat.js (PMU CSV)  |
| - Crash-fast race     |   | - k6.js    (Go JSON)  |   | - inspector-client.js     |
| - 800ms PGID teardown |   | - autocannon-worker   |   +---------------------------+
| - SMT-disjoint pin    |   | - native.js (bin CLI) |
+-----------------------+   +-----------------------+
         |
         v
+-----------------------------------------------------------------------------------+
| Target Registry (`config/frameworks.js` + `servers/{node,bun,native}/`)           |
|  - Node (backlog=1024): raw-node, nextrush-v4, nextrush-v4-class, fastify, ...    |
|  - Bun  (backlog=512):  nextrush-bun, hono-bun, elysia-bun (2.0.0-rc.6)           |
|  - Native (future):     Rust (axum/actix) / C++ (uWebSockets/drogon)              |
+-----------------------------------------------------------------------------------+
```

---

## 2. Implemented Modernization & Bug Fixes

1. **Deadlock, Hang & Memory-Bloat Fixes:**
   - Replaced ad-hoc server spawn/kill with `scripts/lib/process-supervisor.js` (detached PGID reaping on `SIGINT`/`SIGTERM`/`exit`, pre-spawn TCP occupancy check, `Promise.race` crash-fast readiness, `64 KB` log cap, `800 ms` `SIGTERM -> SIGKILL`).
   - Added bounded timeouts to every `spawnSync` call in `dev-check/lib/stages/measure.mjs` and moved `dev-check` bundle output out of workspace `.out/` into `os.tmpdir()` (reducing workspace `cloc` from `82,753` lines to `11,250` lines and preventing IDE/language-server memory spikes).
   - Isolated `autocannon` into a pinned child process (`autocannon-worker.js`) so `/proc` async sampling (`metrics.js`) is never starved.
2. **Multi-Engine Drivers & Hardware PMU Telemetry:**
   - Implemented `wrk`, `oha` (`1.17.0`), `k6` (`v2.4.0`), isolated `autocannon`, and `native.js` under `scripts/lib/drivers/`.
   - Implemented `scripts/lib/perf-stat.js` (`perf 7.3.6` CSV attachment on `--perf`).
3. **Fairness & Legacy Cleanup:**
   - Gated NextRush `/__elu-sample` behind `ENABLE_ELU_SAMPLE=1` (zero trie overhead during wire runs).
   - Removed legacy `nextrush-v3*`, RFC-035 `express-bridge*` experiments (`morgan`, `response-time`), `cookie-stub-alloc*`, and historical `2026-07-31` dumps while preserving `dev-check`, active `scripts/alloc/*`, `check-regression.js`, `generate-report.js`, `profile.js`, and `registration-cost.js`.

---

## 3. Future Scale-Up Roadmap

- Add native compiled reference targets under `servers/native/` (`rust-axum`, `cpp-uwebsockets`) using `runtime: 'binary'`.
- Wire additional native Rust/C++ load drivers via `scripts/lib/drivers/native.js` as needed.
- Archive `openspec/changes/benchmark-harness-vnext/` via `/opsx-archive` when ready to sync living specs.
