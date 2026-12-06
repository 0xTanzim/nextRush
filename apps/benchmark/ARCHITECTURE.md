# Benchmark harness architecture

`apps/benchmark` measures NextRush against other frameworks across Node and Bun, and gates regressions in CI. This page describes the code as it is. The agent contract (flags, exit codes, JSON shapes) is printed by `node scripts/run.js --describe`; day-to-day usage is in [`GUIDE.md`](./GUIDE.md).

## Directory layout

| Directory | Holds | Rule |
|---|---|---|
| `scripts/` | Command-line entry points (`run.js`, `doctor.js`, `compare-runs.js`, `check-regression.js`, `validate-parity.js`, `generate-report.js`) | Thin: parse flags, call `src/`. Script names in `package.json` do not change. |
| `src/` | The harness library, split into nine domain folders (see [Source domains](#source-domains)), and its unit tests in `src/__tests__/<domain>/` | No framework servers here. No loose files at the `src/` root. |
| `catalog/` | What is measured: `frameworks.js`, `scenarios.js`, `profiles.js`, `deviations.js`, `work-manifest.js`, constants, and `servers/` (one file per target) | Data about targets and scenarios; `servers/` files are the code under test. |
| `suites/` | Check suites that run on their own: `dev-check/` (CI source gates), `alloc/` (allocation gate), `integration/` (end-to-end CLI tests) | Each has its own entry point and README or header. |
| `results/baseline/` | Committed baselines | Everything else under `results/` is generated and ignored. |

## Layers

```text
scripts/run.js ──► src/cli/run-cli.js         option table: parser spec, --help, --describe
       ──► src/cli/run-plan.js        resolveRunInvocation, buildRunPlan (--plan), pinning
       ──► src/gates/publish-mode.js  --publish preconditions and blockers
       ──► bench-rotation.js / bench-exec-single.js   measurement loops
               └─► bench-exec.js ─► src/drivers/*  (wrk, oha, k6, autocannon worker)
               └─► src/exec/server.js ─► src/exec/process-supervisor.js (spawn, readiness, teardown)
       ──► report-md.js               REPORT.md from results.json (src/report/*)
       ──► src/gates/publishable.js   derivePublishable: the gate every report passes through
```

| Concern | Files | Notes |
|---|---|---|
| Command line | `src/core/args.js`, `src/cli/run-cli.js`, `src/core/cli-error.js`, `src/core/exit-codes.js` | Strict parser. Errors carry `{code, message, fix, docs}`. Exit codes: 0 pass, 1 failure, 2 usage, 3 environment, 4 missing tool. |
| Run resolution | `src/cli/run-plan.js`, `src/cli/run-options.js`, `catalog/benchmark.config.js`, `catalog/profiles.js` | `--plan` prints the resolved run and starts nothing. |
| Publication | `src/gates/publishable.js`, `src/gates/publish-mode.js`, `src/exec/built-outputs.js`, `src/exec/system.js` | Missing evidence fails closed. `captureEnvironmentSnapshot` is taken before and after every run. |
| Fairness | `catalog/servers/*/*.js`, `catalog/servers/_shared/payloads.js`, `src/measure/parity.js`, `validate-parity.js`, `catalog/deviations.js`, `catalog/work-manifest.js` | Parity proves identical responses, not identical work; the manifest and deviations disclose the difference. |
| Measurement | `bench-exec.js`, `bench-exec-single.js`, `bench-rotation.js`, `src/measure/metrics.js`, `src/measure/cpu-busy.js`, `src/measure/perf-stat.js` | One warmup per measured cell. Client CPU is recorded for pinned clients. |
| Regression gates | `check-regression.js`, `suites/alloc/check-alloc-regression.js`, `src/gates/regression-gate.js`, `src/gates/alloc-regression.js` | Refuse to compare runs with different environment fingerprints (exit 3). |
| CI source gates | `suites/dev-check/` | Per-runtime budgets in `suites/dev-check/budgets.json`, each with recorded measurements. |
| Reporting | `report-md.js`, `generate-report.js`, `src/report/*` | Generated from `results.json` only. |
| Cloud runner | `scripts/cloud-bench.js`, `src/cloud/*` | Budget-capped, tagged AWS instance for quiet-host runs. |
| Host diagnostics | `scripts/doctor.js`, `src/doctor/*` | `diagnose` is pure; `doctor-probes.js` reads the live host. |

## Source domains

Every file in `src/` lives in one domain folder, and `src/__tests__/` mirrors the same folders.

| Domain | Holds |
|---|---|
| `core/` | Leaf primitives: `args`, `cli-error`, `exit-codes`, `binary`, `fsx`, `logging`, `paths`, `stats`, `time`, `layout-check` |
| `report/` | Markdown, CSV, charts, scoreboard, ratio, versions, and `report-validation` |
| `exec/` | Processes and the host: `process-supervisor`, `server`, `pinning`, `system`, `http-probe`, `built-outputs`, `installed-versions`, `inspector-client` |
| `drivers/` | Load generators and the driver registry (`index.js`): `wrk`, `oha`, `k6`, `autocannon-worker`, `version` |
| `measure/` | Measurement session and telemetry: `measure-session`, `metrics`, `perf-stat`, `cpu-busy`, `gc-summary`, `load-model`, `parity`, `provenance`, `run-collision` |
| `gates/` | Publishability and regression: `publishable`, `publish-mode`, `regression-gate`, `alloc-regression`, `compare-runs` |
| `cli/` | Run resolution: `run-cli`, `run-plan`, `run-options`, `profile-args`, `framework-selection`, `scenario-connections` |
| `doctor/` | Host readiness: `doctor`, `doctor-probes` |
| `cloud/` | AWS runner: `cloud-lifecycle`, `cloud-plan`, `cloud-remote` |

A domain may import only the domains listed for it. The table is `LAYERS` in `src/core/layout-check.js`, and `src/__tests__/core/layout.test.js` fails on any other import, on a loose file at the `src/` root, and on a layer cycle.

| Domain | May import |
|---|---|
| `core` | none |
| `report` | `core`, `catalog` |
| `exec` | `core`, `report`, `catalog` |
| `drivers` | `core`, `exec` |
| `measure` | `core`, `exec`, `drivers`, `catalog` |
| `gates` | `core`, `report`, `exec`, `measure`, `catalog` |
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

- **Server target:** add the file under `catalog/servers/node` or `catalog/servers/bun`, one entry in `catalog/frameworks.js`, an entry in `catalog/work-manifest.js` and, if it departs from the framework defaults, in `catalog/deviations.js`. `bench:validate` must pass.
- **Scenario:** add it to `catalog/scenarios.js`, give every server the route, and keep it out of `CORE_SCENARIOS` unless it should change the publishable sweep.
- **Load driver:** register it in `src/drivers/index.js` and add its id to `KNOWN_TOOLS` in `src/cli/run-options.js`.

## Known limits

- `catalog/benchmark.config.js` imports `src/core/time.js`, `src/cli/scenario-connections.js` and `src/measure/perf-stat.js`, so `catalog/` is not dependency-free. The OpenSpec design places that file in `catalog/`; moving it would change that design.
- The in-process dev-check gates take the minimum of three runs, not the median: the budgets were calibrated on that noise floor. Medians elsewhere share one implementation (`src/core/stats.js`).
- GC pauses are recorded only for Node with `--trace-gc`; Bun and Deno runs report none.
- Every driver is closed-loop; `--rate` with `--tool oha` gives an open-loop latency view that is never publishable throughput.
- Scripts import their dependencies directly from `src/<domain>/<file>.js`; there is no re-export barrel.
- `src/measure/measure-session.js` imports `scripts/bench-exec.js`, an edge from `src/` to `scripts/`. The layer check covers `src/` domains and `catalog/` only, so it does not report this edge.
- Lint (`pnpm --filter nextrush-benchmark lint`) covers unused and undefined names only; there is no type checking of the JavaScript.
