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
| **Compare 2 frameworks quickly** | `node apps/benchmark/scripts/run.js --frameworks nextrush-node,hono --suite core --time 5s --runs 1 --connections 64` | `~1.5 min` | No |
| **Compare Bun frameworks (1 route)** | `node apps/benchmark/scripts/run.js --frameworks nextrush-bun,hono-bun,elysia-bun --scenario hello-world --time 3s --runs 3 --connections 64 --rotate` | `~2 min` | No (`1c`) |
| **Publishable core compare (Bun)** | `pnpm --filter nextrush-benchmark bench:modern:bun` | run `--plan` | Yes* |
| **Publishable core compare (Node)** | `pnpm --filter nextrush-benchmark bench:modern` | run `--plan` | Yes* |
| **Standard CI compare (Node)** | `pnpm --filter nextrush-benchmark bench:standard` | run `--plan` | Yes* |
| **Full release compare, core suite (Node)** | `pnpm --filter nextrush-benchmark bench:full` | run `--plan` (about 5 h) | Yes* |
| **Full release sweep, every scenario (Node)** | `pnpm --filter nextrush-benchmark bench:full:all` | run `--plan` (about 10.6 h) | Yes* |
| **Hardware PMU (`perf`) + `oha`** | `node apps/benchmark/scripts/run.js --framework nextrush-node --scenario hello-world --tool oha --perf --time 5s --runs 1 --connections 64` | `~15s` | Diagnostic |
| **5-layer X-Ray profile** | `node apps/benchmark/scripts/xray.mjs --scenario route-params --diag-duration 15s` | `~25s` | Diagnostic |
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

Comparison profiles (`modern`, `standard`, `full`, `stress`) use their fixed repetition counts (`3` or `5`) with rotated framework order across repeats (no forced rounding up to the framework count). Under `--publish`, only options tagged `publishSafe` in `--describe` are accepted.

`run.js --plan` and the run banner split the estimate into measuring, warmup, pauses and cooldown, and harness overhead (server start and stop, parity, and per-cell driver set-up). Measured against eight real runs from 5 s to 330 s, the estimate was within 5%. Measuring dominates: for `bench:full:all` it is 549 of 638 minutes, so the levers are suite, concurrency levels, `--time` and framework count.

All profile settings can be overridden cleanly via CLI or `NR_BENCH_*` environment variables (`src/cli/benchmark-config.js`), and `run.js --plan` prints the resolved configuration and an estimated runtime as JSON without starting anything.

---

## 3. Complete CLI Flags & Env Reference

| Flag | Env Variable | Description & Example |
|---|---|---|
| `--profile <name>` | — | Profile preset (`quick`, `verify`, `modern`, `standard`, `full`, `stress`) |
| `--suite <core\|all>` | — | `core` selects 8 key scenarios (`hello-world`, `json-serialize`, `route-params`, `query-string`, `post-json`, `realistic-api`, `middleware-stack`, `high-params`) |
| `--scenario <id>` | — | Single scenario id (e.g. `--scenario unicode-emoji`) |
| `--frameworks <csv>` | — | Comma-separated framework ids (e.g. `--frameworks nextrush-node,fastify,hono`) |
| `--framework <id>` | — | Single framework id (e.g. `--framework nextrush-bun`) |
| `--rt <node\|bun\|binary>` | — | Select runtime peer group (`--rt bun` selects `raw-bun`, `nextrush-bun`, `nextrush-bun-class`, `hono-bun`, `elysia-bun`) |
| `--tool <name>` | — | Load driver: `wrk` (default), `oha`, or `wrk2` (diagnostic-only) |
| `--port <n>` | `NR_BENCH_PORT` | Server listen/target port (`8080` default; `publishSafe`) |
| `--rate-sweep` / `--rates <csv>` | — | Isolated post-benchmark open-loop `oha` latency-vs-RPS sweep (`publishSafe`) |
| `--gc-pass` | — | Isolated post-benchmark GC/RSS saturation pass (Node `--trace-gc`, Bun RSS; `publishSafe`) |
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
| `--mode <developer\|controlled>` | — | Operating mode: `developer` (default, diagnostic, cooperative weights) or `controlled` (auto-enforced by `--publish`; cannot pass `--mode` with `--publish`) |
| `--cgroup <auto\|off>` | — | Wrap server/driver in systemd user scopes when available (default `auto`) |
| `--yield-timeout <dur>` | — | Maximum wait while yielding to desktop contention in `developer` mode (default `180s`) |
| `--max-cell-retries <n>` | — | Max retries per invalidated cell (default `0`; original attempts are always retained) |
| `--recover` | — | Run stale benchmark scope/lease recovery check and exit (works even without load drivers) |
| `--describe` | — | Output machine-readable JSON schema (`nextrush-benchmark/v4`) for AI agents and exit `0` |
| `--json` | — | Emit machine-readable JSON summary to stdout on completion |
| `--help` / `-h` | — | Print concise CLI cheatsheet and exit `0` |

---

## 4. Using Load Drivers & Linux `perf`

- **`wrk` (`4.2.0`):** Default high-throughput C `epoll` driver. Automatically generates run-scoped Lua scripts for `POST` scenarios from `catalog/scenarios.js`.
- **`oha` (`1.17.0`):** Rust HTTP generator using `--no-tui --output-format json --stats-success-breakdown` and `-t 10s` per-request timeout. Supports `--latency-correction` internally.
- **`wrk2` (`4.0.0`):** Constant-throughput C/HdrHistogram open-loop driver (replaces retired `k6`).
- **Linux `perf stat` (`7.3.9`):** `--perf` attaches `perf stat -p <serverPid> -x ,` during load only, reporting `ipc`, `cyclesPerReq`, `instructionsPerReq`, `cacheMissPct`, `branchMissPct`, `contextSwitches`, `cpuMigrations`, and `pageFaults`. Requires Linux with `perf_event_paranoid <= 2` for `:u` counting (`perf record` is probed independently via `src/exec/perf-capabilities.js`).

---

## 5. Plugin & Scaling Guide (Adding Targets, Drivers, Scenarios)

### A. Add a New Server Target (Node or Bun)
1. Implement the canonical routes from `catalog/servers/_shared/payloads.js` listening on `process.env.PORT` (`127.0.0.1`):
   - Node server -> `apps/benchmark/catalog/servers/node/<id>.js` (set `KEEP_ALIVE_TIMEOUT_MS = 5000`, `LISTEN_BACKLOG = 1024`)
   - Bun server -> `apps/benchmark/catalog/servers/bun/<id>.js`
2. Add 1 entry in `apps/benchmark/catalog/frameworks.js`, one in `catalog/work-manifest.js`, and a `catalog/deviations.js` entry for anything that departs from the framework defaults:
   ```js
   'my-framework': {
     name: 'My Framework',
     file: 'node/my-framework.js',
     runtime: 'node',
     description: 'My Framework on Node',
   }
   ```
3. Validate with:
   ```bash
   node apps/benchmark/scripts/smoke-test.js <id>
   node apps/benchmark/scripts/validate-parity.js <peer-id> <id>
   pnpm --filter nextrush-benchmark bench:catalog
   ```
   Parity also fails when the new server's response headers differ in size from its peers, unless the entry in `catalog/deviations.js` sets `affectsWire: true` and says why.

### B. Add a Custom Load Driver
1. Export one descriptor from a new `src/drivers/<name>.js` (see `ohaDriver` in `src/drivers/oha.js`):
   ```js
   export const bombardierDriver = Object.freeze({
     id: 'bombardier',
     binary: 'bombardier',
     capabilities: { publishable: true, openLoop: false, defaultRank: null },
     doctor: { role: 'optional', purpose: 'extra generator' },
     isAvailable: () => hasBinary('bombardier'),
     getVersion: readBombardierVersion,
     async run(opts) { /* return the normalized driver result */ },
   });
   ```
   `capabilities.publishable: false` bars the driver from `--publish` and from a publishable report; `openLoop: true` allows `--rate`; a number in `defaultRank` makes it eligible to be the default (lowest available rank wins; `wrk` is 10, `oha` is 20). `doctor.role` is `required`, `optional` or `none`.
2. Add it to the list in `src/drivers/index.js`. `--tool`, `--help`, the default driver, `doctor` and `--describe` read the descriptor; no other file changes. Run `pnpm --filter nextrush-benchmark test`.

### B2. Add a Runtime, a Suite or a Report Section
- **Runtime:** a descriptor in `src/exec/runtimes.js` (`id`, `launch(serverPath, options)`), servers under `catalog/servers/<id>/`, and `runtime: '<id>'` on the catalog entries (one must be `isBaseline`).
- **Suite:** add `suites: ['smoke']` to the scenarios that belong to it; `--suite smoke` works and an unknown name is rejected with the valid list.
- **Report section:** `registerReportSection({ id, build, when }, { after: 'winners' })` from `src/report/report-registry.js`.

### C. Add a New Scenario
1. Add the scenario definition to `SCENARIOS` in `catalog/scenarios.js`.
2. Add matching route handlers across `catalog/servers/{node,bun}/*.js`.
3. Verify parity with `pnpm --filter nextrush-benchmark bench:validate` and `:bun`, and the catalog with `bench:catalog`.
4. If its parser does less or more work than the others, set `equalWork: false` on the scenario; the report adds an equal-work-only ranking so a reader can see whether the order depends on it.

---

## 6. Source Layout & Tests (`src/`)

`src/` has no loose files. Each file lives in one of ten domain folders (including `src/ledger/`), and `src/__tests__/` mirrors the same folders. Scripts and suites import the concrete file (`../src/gates/publishable.js`); there are no `index.js` barrels, and `src/drivers/index.js` is the driver registry.

| I need to change... | Look in | Tests in |
|---|---|---|
| Arg parsing, error shape, exit codes, paths, time, stats, logging | `src/core/` | `src/__tests__/core/` |
| `--help`, `--describe`, `--plan`, run options, run configuration, profile args | `src/cli/` | `src/__tests__/cli/` |
| Server spawn, runtimes, process teardown, CPU pinning, host info, build freshness | `src/exec/` | `src/__tests__/exec/` |
| `wrk`, `oha`, `wrk2` drivers and the registry | `src/drivers/` | `src/__tests__/drivers/` |
| Measurement loop, `/proc` metrics, `perf stat`, scenario connection caps, parity checks, provenance | `src/measure/` | `src/__tests__/measure/` |
| Publishability, `--publish` blockers, regression gates, run comparison | `src/gates/` | `src/__tests__/gates/` |
| `doctor` diagnosis and live probes | `src/doctor/` | `src/__tests__/doctor/` |
| AWS runner plan, lifecycle, remote scripts | `src/cloud/` & [`CLOUD_RUNBOOK.md`](./CLOUD_RUNBOOK.md) | `src/__tests__/cloud/` |
| Report sections and artifacts, Markdown, CSV, charts, scoreboard, stored-report schema | `src/report/` | `src/__tests__/report/` |

```bash
pnpm --filter nextrush-benchmark test                          # every unit test (src/__tests__/** and dev-check)
cd apps/benchmark && node --test 'src/__tests__/gates/*.test.js'   # one domain
cd apps/benchmark && node --test src/__tests__/core/layout.test.js # layout and import-direction guard
```

**Import direction is enforced.** A domain may import only the domains in the table in [`ARCHITECTURE.md`](./ARCHITECTURE.md#source-domains) (`LAYERS` in `src/core/layout-check.js`). `layout.test.js` fails with the offending file and import when a file imports upward, when a new file lands at the `src/` root, or when a folder outside the nine appears.

**Adding a module:**
1. Put the file in the domain that owns its responsibility and put its test in the same-named folder under `src/__tests__/`.
2. Import only from domains that domain may import. If you need an upward import, move the shared piece down to a lower domain instead of widening `LAYERS`.
3. Run `pnpm --filter nextrush-benchmark test` and `pnpm --filter nextrush-benchmark lint`.

---

## 7. Fairness, CPU Pinning & Troubleshooting

- **SMT-Disjoint Pinning (`src/exec/system.js`):** On a 4C/8T CPU with sibling pairs `{0,4}`, `{1,5}`, `{2,6}`, `{3,7}`, `allocateDisjointPins()` places the server on `{3,7}`, the load generator on `{1,2}`, and leaves `{0,4}` for the OS so client and server never contend on L1/L2 caches or SMT siblings.
- **CPU Governor Warning:** If `powersave` + Turbo Boost are active, `run.js` emits a pre-flight warning. For lowest variance on publishable sweeps, set `cpupower frequency-set -g performance` when root access is available.
- **Port Busy / Zombie Protection:** `ProcessSupervisor` refuses to start if `127.0.0.1:PORT` is already accepting TCP connections, preventing silent zombie hijacking.
- **IDE Memory Safety (`dev-check`):** `dev-check` writes all ephemeral `.js` bundles to `os.tmpdir()` and deletes them on exit so IDE file watchers never index 70k+ lines of bundled artifacts.

## Two-Speed Trustworthy Workflow (2026-12-20)

| Tier | Command | Typical Time | What It Enforces |
| --- | --- | --- | --- |
| Inner edit loop | `pnpm --filter nextrush-benchmark bench:dev:quick` | ~15-20s | `bundle`, `inproc` (with `spread%`), `probe` |
| Daily dev check | `pnpm --filter nextrush-benchmark bench:dev` | ~35-60s | Above + `cold` + randomized 3s `wire` with HT-sibling noise guard (`HOST_NOISY` / `SATURATED`) |
| Tail-latency / verdict X-Ray | `pnpm --filter nextrush-benchmark bench:xray -- --tma --extended-pmu --strict` | ~3-5 min | `>=30s` steady / `>=15s` warmup, fresh `dist/`, `minMuxPct >= 90%`, `clientCpu < 70%`, `clientSiblingNoise < 15%`, auto-logged to `results/ledger.sqlite` |
| Paired A/B tournament | `pnpm --filter nextrush-benchmark bench:loop -- evaluate --metric p99` | ~5-8 min | Seeded randomized `n>=5` pairs, zero-dep JS bootstrap 95% CI (`src/core/paired-stats.js`), G4 cross-metric gate |
| Run history query | `pnpm --filter nextrush-benchmark bench:history -- --rt node --last 15` | <1s | Queries local `node:sqlite` ledger (`apps/benchmark/results/ledger.sqlite`) |
| Optional session host prep | `pnpm --filter nextrush-benchmark bench:host-prep` | <1s | Print-only by default; run `--apply` / `--revert` directly in your terminal |

- **Evidence tiers (`src/gates/evidence-contract.js`):** `INVALID` (stale `dist/`, `clientCpu >= 70%`, or HT-sibling noise `>= 15%`), `SMOKE_ONLY` (`< 30s` steady or `< 15s` warmup), `DIAGNOSTIC_ONLY` (no Pass 1 wire, `load > 1.0`, or `minMuxPct < 90%`), `VERDICT_ELIGIBLE`, and `PUBLISHABLE`.
- **Retired `k6`:** Replaced in the driver registry by `wrk2` (C / HdrHistogram open-loop tail-latency cross-check against Rust `oha`).
- **Tool inventory & empirical traps:** See `docs/engineering/tools-preference.md`.
- **Statistical & gate contract:** See `docs/engineering/agent-evidence-and-tooling-guideline.md`.
