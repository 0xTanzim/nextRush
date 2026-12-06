# Benchmark harness architecture

`apps/benchmark` measures NextRush against other frameworks across Node and Bun, and gates regressions in CI. This page describes the code as it is. The agent contract (flags, exit codes, JSON shapes) is printed by `node scripts/run.js --describe`; day-to-day usage is in [`GUIDE.md`](./GUIDE.md).

## Layers

```text
run.js ──► lib/run-cli.js      option table: parser spec, --help, --describe
       ──► lib/run-plan.js     resolveRunInvocation, buildRunPlan (--plan), pinning
       ──► lib/publish-mode.js --publish preconditions and blockers
       ──► bench-rotation.js / bench-exec-single.js   measurement loops
               └─► bench-exec.js ─► lib/drivers/*  (wrk, oha, k6, autocannon worker)
               └─► lib/server.js ─► lib/process-supervisor.js (spawn, readiness, teardown)
       ──► report-md.js        REPORT.md from results.json (lib/report/*)
       ──► lib/publishable.js  derivePublishable: the gate every report passes through
```

| Concern | Files | Notes |
|---|---|---|
| Command line | `lib/args.js`, `lib/run-cli.js`, `lib/cli-error.js`, `lib/exit-codes.js` | Strict parser. Errors carry `{code, message, fix, docs}`. Exit codes: 0 pass, 1 failure, 2 usage, 3 environment, 4 missing tool. |
| Run resolution | `lib/run-plan.js`, `lib/run-options.js`, `config/benchmark.config.js`, `config/profiles.js` | `--plan` prints the resolved run and starts nothing. |
| Publication | `lib/publishable.js`, `lib/publish-mode.js`, `lib/built-outputs.js`, `lib/system.js` | Missing evidence fails closed. `captureEnvironmentSnapshot` is taken before and after every run. |
| Fairness | `servers/*/*.js`, `servers/_shared/payloads.js`, `lib/parity.js`, `validate-parity.js`, `config/deviations.js`, `config/work-manifest.js` | Parity proves identical responses, not identical work; the manifest and deviations disclose the difference. |
| Measurement | `bench-exec.js`, `bench-exec-single.js`, `bench-rotation.js`, `lib/metrics.js`, `lib/cpu-busy.js`, `lib/perf-stat.js` | One warmup per measured cell. Client CPU is recorded for pinned clients. |
| Regression gates | `check-regression.js`, `alloc/check-alloc-regression.js`, `lib/regression-gate.js`, `lib/alloc-regression.js` | Refuse to compare runs with different environment fingerprints (exit 3). |
| CI source gates | `dev-check/` | Per-runtime budgets in `dev-check/budgets.json`, each with recorded measurements. |
| Reporting | `report-md.js`, `generate-report.js`, `lib/report/*` | Generated from `results.json` only. |

## Data flow of a run

1. `run.js` parses flags, resolves the invocation, and (for `--publish`) rejects measurement overrides.
2. It captures the start environment and build freshness, then runs the parity check for multi-framework runs.
3. For each framework (rotated across repeats when comparing), `lib/server.js` starts the server under CPU pinning, the loop warms and measures each scenario at each concurrency level through a driver, and `lib/metrics.js` samples the server's `/proc` data.
4. `derivePublishable` stamps the report; `report-md.js` writes `results.json`, `REPORT.md` and the tables.

## Scoring

`lib/report/scoreboard.js` ranks each cell by mean throughput and reports a ratio to the raw baseline of the framework's own runtime (`raw-node` for Node frameworks, `raw-bun` for Bun).

- Per cell: ratio of mean rps with a 95% percentile-bootstrap interval over the per-run values (`lib/report/ratio.js`, 2000 resamples, seed derived from the cell so a report regenerates identically).
- Overall: geometric mean of the per-cell ratios over the like-for-like scenarios at the headline concurrency levels, with a bootstrap interval from the same resamples.
- A tie is an interval that includes 1.0, or a cell with fewer than two runs. Ties share a rank; ranks compare against the group leader, so a chain of near-ties cannot lift a clearly slower framework.
- There is no points total and no medal. `scoreboard.json` carries a `scoring` block describing the method.

## CPU placement

`allocateDisjointPins` gives the server every sibling of one physical core, the client the first logical CPU of each middle core, and keeps the first core for the OS. On the 4C/8T host that is server `3,7`, client `1,2`, OS `0,4`.

## Extending

- **Server target:** add the file under `servers/node` or `servers/bun`, one entry in `config/frameworks.js`, an entry in `config/work-manifest.js` and, if it departs from the framework defaults, in `config/deviations.js`. `bench:validate` must pass.
- **Scenario:** add it to `config/scenarios.js`, give every server the route, and keep it out of `CORE_SCENARIOS` unless it should change the publishable sweep.
- **Load driver:** register it in `lib/drivers/index.js` and add its id to `KNOWN_TOOLS` in `lib/run-options.js`.

## Known limits

- `config/benchmark.config.js` imports `scripts/lib/{time,scenario-connections,perf-stat}.js`, so `config/` is not dependency-free. The OpenSpec design places that file in `config/`; moving it would change that design.
- `generate-report.js` still reads reports leniently.
- The in-process dev-check gates take the minimum of three runs, not the median: the budgets were calibrated on that noise floor. Medians elsewhere share one implementation (`scripts/lib/stats.js`).
- GC pauses are recorded only for Node with `--trace-gc`; Bun and Deno runs report none.
- Every driver is closed-loop; `--rate` with `--tool oha` gives an open-loop latency view that is never publishable throughput.
- Scripts import their dependencies directly from `scripts/lib/*`; there is no re-export barrel.
- Lint (`pnpm --filter nextrush-benchmark lint`) covers unused and undefined names only; there is no type checking of the JavaScript.
