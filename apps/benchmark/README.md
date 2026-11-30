# NextRush Benchmark Suite (`nextrush-benchmark`)

Process-isolated, deadlock-free, multi-runtime benchmark & telemetry suite for NextRush v4 across **Node.js**, **Bun**, **Deno** (`dev-check`), and extensible **native binaries** (Rust/C++).

## Quick Start

```bash
# Machine-readable capability schema (AX discovery for AI agents & tooling)
pnpm --filter nextrush-benchmark describe

# Validate fairness parity (status, HEAD, body, Content-Type, framing, backlog)
pnpm --filter nextrush-benchmark bench:validate
pnpm --filter nextrush-benchmark bench:validate:bun

# Smoke-test every scenario across all Node + Bun servers
pnpm --filter nextrush-benchmark smoke-test

# Fast publishable core comparison (rotated, SMT-disjoint pinned)
pnpm --filter nextrush-benchmark bench:modern
pnpm --filter nextrush-benchmark bench:modern:bun

# CI deterministic source gates (bundle, cold start, in-proc, probes)
pnpm --filter nextrush-benchmark bench:dev:node
pnpm --filter nextrush-benchmark bench:dev:bun
```

## Load Drivers (`--tool`)

Every driver runs out-of-process with bounded timeouts and CPU pinning (`taskset` on Linux):

| Driver | Flag | Notes |
|---|---|---|
| `wrk` (`4.2.0`) | `--tool wrk` | Default C `epoll` generator; dynamic Lua script for `POST` bodies |
| `oha` (`1.17.0`) | `--tool oha` | Rust HTTP generator with `--output-format json` & `--latency-correction` |
| `k6` (`v2.4.0`) | `--tool k6` | Scriptable Go engine with `--summary-export` percentile telemetry |
| `autocannon` (`8.0.0`) | `--tool autocannon` | Runs in a `taskset`-pinned child Node process (never blocks orchestrator) |
| Native CLI | `registerDriver(...)` | Drop-in adapter (`scripts/lib/drivers/native.js`) for custom Rust/C++ drivers |

## Linux `perf` Hardware Telemetry (`--perf`)

Attach `perf stat -p <serverPid>` strictly during timed load windows (no `sudo` required when `perf_event_paranoid <= 2` and `ptrace_scope = 0`):

```bash
node apps/benchmark/scripts/run.js --framework nextrush-v4 --scenario hello-world --tool oha --perf --time 5s --runs 1 --connections 64
```

Captures `cycles:u`, `instructions:u`, `IPC`, `cache-misses:u`, `branch-misses:u`, `context-switches:u`, `page-faults:u`, plus `cycles/req` and `instructions/req` (degrades gracefully off Linux or when restricted).

## Profiles & Developer Timing Overrides

| Profile | Duration | Connections | Runs | Publishable |
|---|---:|---|---:|---|
| `quick` | `10s` | `64, 128` | `1` | No |
| `verify` | `10s` | `64, 256` | `3` | No |
| `modern` | `10s` | `64, 256` | `3` | Yes (with `--rotate` + parity + `load < 1.0`) |
| `standard` | `10s` | `1, 64, 256` | `3` | Yes |
| `full` | `15s` | `1, 64, 256, 512` | `5` | Yes |
| `stress` | `20s` | `256, 512, 1024` | `3` | No |

Override any setting via CLI or `NR_BENCH_*` env (`config/benchmark.config.js`):
`--suite core|all`, `--time 5s`, `--warmup 2s`, `--scenario-warmup 1s`, `--cooldown 500`, `--pause 200`, `--runs 3`, `--connections 64,256`, `--rt node|bun|binary`, `--json`.

## Directory Layout

- `config/` — `benchmark.config.js`, `profiles.js`, `scenarios.js`, `frameworks.js` (target registry), `constants.js`, `deviations.js`
- `servers/{node,bun,native}/` — parity-checked HTTP servers + `_shared/payloads.js`
- `scripts/run.js`, `profile.js`, `smoke-test.js`, `validate-parity.js`, `check-regression.js`, `generate-report.js`
- `scripts/lib/` — `process-supervisor.js` (PGID reaping, port-busy check, crash-fast race), `perf-stat.js`, `system.js` (SMT-disjoint pinning), `drivers/*`, `report/*`, `__tests__/*`
- `scripts/alloc/` — deterministic V8 transient-allocation & mount-scaling gates
- `scripts/dev-check/` — CI budget & conformance gate (`check.mjs`)
