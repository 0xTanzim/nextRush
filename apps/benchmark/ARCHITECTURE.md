# Benchmark harness architecture

`apps/benchmark` measures NextRush against other frameworks across Node and Bun, and gates regressions in CI. This page describes the code as it is. The agent contract (flags, exit codes, JSON shapes) is printed by `node scripts/run.js --describe`; day-to-day usage is in [`GUIDE.md`](./GUIDE.md).

## Directory layout

| Directory | Holds | Rule |
|---|---|---|
| `scripts/` | Command-line entry points (`run.js`, `doctor.js`, `compare-runs.js`, `check-regression.js`, `validate-parity.js`, `generate-report.js`, `xray.mjs`, `perf-loop.mjs`, `remote-server-agent.js`) | Thin: parse flags, call `src/`. |
| `src/` | The harness library, split into ten domain folders (see [Source domains](#source-domains)), and its unit tests in `src/__tests__/<domain>/` | No framework servers here. No loose files at the `src/` root. |
| `catalog/` | What is measured: `frameworks.js`, `scenarios.js`, `profiles.js`, `deviations.js`, `work-manifest.js`, constants, and `servers/` (one file per target) | Data about targets and scenarios; `servers/` files are the code under test. Imports nothing from `src/`, `scripts/` or `suites/` (checked). |
| `suites/` | Check suites that run on their own: `dev-check/` (CI source gates), `alloc/` (allocation gate), `integration/` (end-to-end CLI tests), `telemetry-overhead/` (isolated telemetry overhead) | Each has its own entry point and README or header. |
| `results/baseline/` | Committed baselines | Everything else under `results/` is generated and ignored. |

## Layers

```text
scripts/run.js ──► src/cli/run-cli.js         option table: parser spec, --help, --describe
       ──► src/cli/run-plan.js        resolveRunInvocation, buildRunPlan (--plan), pinning
       ──► src/gates/publish-mode.js  --publish preconditions and blockers
       ──► bench-rotation.js / bench-exec-single.js   measurement loops
               └─► src/measure/bench-exec.js ─► src/drivers/*  (wrk, oha, wrk2)
               └─► src/exec/server.js ─► src/exec/process-supervisor.js (spawn, readiness, teardown)
       ──► report-md.js               REPORT.md from results.json (src/report/*)
       ──► src/gates/publishable.js   derivePublishable: the gate every report passes through
```

| Concern | Files | Notes |
|---|---|---|
| Command line | `src/core/args.js`, `src/cli/run-cli.js`, `src/core/cli-error.js`, `src/core/exit-codes.js` | Strict parser. Errors carry `{code, message, fix, docs}`. Exit codes: 0 pass, 1 failure, 2 usage, 3 environment, 4 missing tool. |
| Run resolution | `src/cli/run-plan.js`, `src/cli/run-options.js`, `src/cli/benchmark-config.js`, `catalog/profiles.js` | `--plan` prints the resolved run and an `estimate` breakdown (measure, warmup, pauses, harness overhead), and starts nothing. `ESTIMATE_OVERHEAD_SEC` in `benchmark-config.js` holds the fitted per-pass (0.9 s), per-cell (0.2 s) and per-parity-framework (0.23 s) costs; `benchmark-config.test.js` pins the estimate to eight measured wall times within 6%. Re-measure and refit them when the driver, server start-up or probe path changes. |
| Publication | `src/gates/publishable.js`, `src/gates/publish-mode.js`, `src/exec/built-outputs.js`, `src/exec/system.js` | Missing evidence fails closed. `captureEnvironmentSnapshot` is taken before and after every run. |
| Fairness | `catalog/servers/*/*.js`, `catalog/servers/_shared/payloads.js`, `src/measure/parity.js`, `scripts/validate-parity.js`, `catalog/deviations.js`, `catalog/work-manifest.js` | Parity proves identical responses, not identical work; the manifest and deviations disclose the difference. |
| Parity gates | `src/measure/parity.js`, `src/exec/http-probe.js`, `scripts/validate-parity.js` | Before any timing: declared body, headers and status per scenario (`expectedBody`, `expectedHeaders`, `volatileFields`), multibyte UTF-8 fidelity on a chunked request, and response header byte equality. A header-size difference passes only when the framework discloses it with `affectsWire: true` in `catalog/deviations.js`. Probes reuse one keep-alive connection, like the load generators. |
| Catalog integrity | `src/measure/catalog-check.js`, `scripts/validate-catalog.js` | `bench:catalog` (`--json` for agents) returns `{code, subject, message, fix}` per violation: missing server files, unregistered runtimes, baselines, default sets, scenarios, deviations, profiles and the work manifest. |
| Measurement | `src/measure/bench-exec.js`, `bench-exec-single.js`, `bench-rotation.js`, `src/measure/metrics.js`, `src/measure/cpu-busy.js`, `src/measure/perf-stat.js` | One warmup per measured cell. Client CPU is recorded for pinned clients. |
| Regression gates | `check-regression.js`, `suites/alloc/check-alloc-regression.js`, `src/gates/regression-gate.js`, `src/gates/alloc-regression.js` | Refuse to compare runs with different environment fingerprints (exit 3). |
| CI source gates | `suites/dev-check/` | Per-runtime budgets in `suites/dev-check/budgets.json`, each with recorded measurements. |
| Reporting | `report-md.js`, `generate-report.js`, `src/report/*` | Generated from `results.json` only. |
| Cloud runner | `scripts/cloud-bench.js`, `src/cloud/*` | Budget-capped, tagged AWS instance for quiet-host runs. |
| Host diagnostics | `scripts/doctor.js`, `src/doctor/*` | `diagnose` is pure; `doctor-probes.js` reads the live host. |

## Source domains

Every file in `src/` lives in one domain folder, and `src/__tests__/` mirrors the same folders.

| Domain | Holds |
|---|---|
| `core/` | Leaf primitives: `args`, `cli-error`, `exit-codes`, `binary`, `fsx` (`atomicWriteFileSync`), `logging`, `paths`, `stats`, `time`, `layout-check`, `environment-fingerprint`, `policy`, `remote-protocol`, `metric-status` |
| `report/` | Markdown, CSV, charts, scoreboard, ratio, versions, `report-registry` (sections and artifacts), and `report-validation` (`nextrush-benchmark-results/v2`, explicit `v1` incomparability) |
| `exec/` | Processes and the host: `process-supervisor`, `crash-watchdog`, `cgroup-v2`, `host-telemetry` (PSI incl. `io`, `CLOCK_BOOTTIME`, mains-first power), `run-lease`, `server`, `runtimes` (runtime registry), `pinning`, `system`, `http-probe`, `built-outputs`, `installed-versions`, `inspector-client` |
| `drivers/` | Load generators and the driver registry (`index.js`, `contract.js`): `wrk`, `oha`, `wrk2`, `version` |
| `measure/` | Measurement session and telemetry: `bench-exec`, `measure-session`, `telemetry-coordinator`, `metrics`, `perf-stat`, `cpu-busy` (self-vs-foreign attribution), `gc-summary`, `load-model`, `scenario-connections`, `parity`, `provenance`, `run-collision` |
| `gates/` | Publishability and regression: `publishable`, `publish-mode`, `regression-gate`, `alloc-regression`, `compare-runs` |
| `cli/` | Run resolution: `run-cli`, `run-plan`, `run-options`, `benchmark-config`, `profile-args`, `framework-selection` |
| `doctor/` | Host readiness: `doctor`, `doctor-probes` |
| `cloud/` | AWS runner: `cloud-lifecycle`, `cloud-plan`, `cloud-remote` |

A domain may import only the domains listed for it. The table is `LAYERS` in `src/core/layout-check.js`, and `src/__tests__/core/layout.test.js` fails on any other import, on a loose file at the `src/` root, on a layer cycle, on any `src/` import of `scripts/` or `suites/`, and on any `catalog/` import of `src/`, `scripts/` or `suites/`.

| Domain | May import |
|---|---|
| `core` | none |
| `report` | `core`, `catalog` |
| `exec` | `core`, `report`, `catalog` |
| `drivers` | `core`, `exec` |
| `measure` | `core`, `exec`, `drivers`, `catalog` |
| `gates` | `core`, `report`, `exec`, `drivers`, `measure`, `catalog` |
| `cli` | `core`, `exec`, `drivers`, `measure`, `gates`, `catalog` |
| `doctor` | `core`, `cli`, `exec`, `drivers`, `gates`, `catalog` |
| `cloud` | `core`, `cli`, `exec` |

`args.js` and `cli-error.js` live in `core/` because `core/time.js`, `exec/http-probe.js`, `gates/*` and `cloud/*` throw `UsageError` or call the parser. Keeping them in `cli/` would make `cli` and `gates` import each other.

## Data flow of a run

1. `run.js` parses flags, resolves the invocation, and (for `--publish`) rejects measurement overrides.
2. It captures the start environment and build freshness, then runs the parity check for multi-framework runs.
3. For each framework (rotated across repeats when comparing), `src/exec/server.js` starts the server under CPU pinning, the loop warms and measures each scenario at each concurrency level through a driver, and `src/measure/metrics.js` samples the server's `/proc` data.
4. `derivePublishable` stamps the report; `report-md.js` writes `results.json`, `REPORT.md` and the tables.

## Scoring

`src/report/scoreboard.js` ranks each cell by mean throughput and reports a ratio to the raw baseline of the framework's own runtime (`raw-node` for Node frameworks, `raw-bun` for Bun).

- Per cell: ratio of mean rps with a 95% percentile-bootstrap interval over the per-run values (`src/report/ratio.js`, 2000 resamples, seed derived from the cell so a report regenerates identically).
- Overall: geometric mean of the per-cell ratios over the like-for-like scenarios at the headline concurrency levels, with a bootstrap interval from the same resamples.
- A tie is an interval that includes 1.0, or a cell with fewer than two runs. Ties share a rank; ranks compare against the group leader, so a chain of near-ties cannot lift a clearly slower framework.
- There is no points total and no medal. `scoreboard.json` carries a `scoring` block describing the method.

## CPU placement

`allocateDisjointPins` gives the server every sibling of one physical core, the client the first logical CPU of each middle core, and keeps the first core for the OS. On the 4C/8T host that is server `3,7`, client `1,2`, OS `0,4`.

## Extending

- **Server target:** add the file under `catalog/servers/node` or `catalog/servers/bun`, one entry in `catalog/frameworks.js`, an entry in `catalog/work-manifest.js` and, if it departs from the framework defaults, in `catalog/deviations.js`. `bench:validate` and `bench:catalog` must pass.
- **Scenario:** add it to `catalog/scenarios.js`, give every server the route, and keep it out of `CORE_SCENARIOS` unless it should change the publishable sweep. A like-for-like scenario whose parsers do unequal work sets `equalWork: false`; the report then adds a sensitivity table that ranks without it. An idiomatic scenario needs a description per framework in `catalog/work-manifest.js`.
- **Profile:** add it to `catalog/profiles.js`. `comparison: true` makes it default to the full comparison set; a `publishable` profile must set it, or it would measure one framework (`bench:catalog` fails otherwise).
- **CLI option:** add it to `RUN_OPTIONS` in `src/cli/run-cli.js`. Under `--publish` every option is rejected unless it carries `publishSafe: true`, so a new knob cannot change a published run by accident.
- **Load driver:** add a module in `src/drivers/` that exports one descriptor (`id`, `binary`, `isAvailable`, `getVersion`, `run`, `capabilities`, `doctor`) and add it to the list in `src/drivers/index.js`. Nothing else changes: `--tool` validation, `--help`, the default-driver choice, `--rate` and `--publish` rules, the doctor and `--describe` all read the descriptor. A plug-in can call `registerDriver(descriptor)` instead.
- **Runtime:** add a descriptor to `src/exec/runtimes.js` (`id`, `launch(serverPath, options)`, optional `capabilities`, `doctor`), put its servers under `catalog/servers/<runtime>/`, and give the catalog entries `runtime: '<id>'` plus one `isBaseline` target. `--rt`, `--help`, the doctor, profiling and server start-up follow.
- **Suite:** tag scenarios with `suites: ['name']` in `catalog/scenarios.js`. `--suite`, `--help` and `--describe` pick the new name up, and an unknown `--suite` is rejected.
- **Report section or artifact:** `registerReportSection({ id, build, when }, { after })` and `registerReportArtifact({ file, build })` in `src/report/report-registry.js`; the built-in sections are registered the same way.
- **Version source for a framework:** the catalog entry's `version` field (`{ package }`, `{ workspace: true }` or `{ runtime, label }`).

## Known limits

The measurement limits below are data in `catalog/limitations.js` and are printed in every report's methodology section: linear route matching in Express and Koa, the `Content-Type` charset byte skew, and unequal body parsers.

- Legacy `nextrush-benchmark-results/v1` reports lack canonical environment, placement, and attribution evidence and are explicitly refused as `INCOMPARABLE` (`exit 3`).
- On unprivileged Linux user slices where `cpuset` is not delegated (e.g., Fedora 44 / systemd 259), `placementStrength` caps honestly at `cgroup_contained` (never `isolated_verified`). `CPUAccounting=yes` and default `CPUQuota` / `systemd-inhibit` are never applied.
- `scripts/run.js` emits `nextrush-benchmark/v4` (`--describe`), `nextrush-benchmark-plan/v2` (`--plan`), and `nextrush-benchmark-doctor/v2` (`doctor --json`).
- Multi-hour unattended laptop safety, real HTTP paired observer ON/OFF calibration, non-Linux (macOS/Windows) and Bun/Deno target runs, and full SQLite `ledger.js` v4 table migration are outside the currently verified baseline.

- The OpenSpec design placed the run-configuration resolver in the catalog. It now lives at `src/cli/benchmark-config.js` so that `catalog/` stays data with no dependency on `src/`.
- The in-process dev-check gates take the minimum of three runs, not the median: the budgets were calibrated on that noise floor. Medians elsewhere share one implementation (`src/core/stats.js`).
- GC pause events are recorded only for Node with `--trace-gc`; Bun `--gc-pass` records peak RSS saturation (JSC exposes no `--trace-gc` stream).
- Every driver is closed-loop; `--rate` with `--tool oha` gives an open-loop latency view that is never publishable throughput.
- Scripts import their dependencies directly from `src/<domain>/<file>.js`; there is no re-export barrel.
- Lint (`pnpm --filter nextrush-benchmark lint`) covers unused and undefined names only; there is no type checking of the JavaScript.
