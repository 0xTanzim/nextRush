# dev-check

Fast NextRush-vs-Hono check straight from source: no `pnpm build`, no multi-hour benchmark profile.

```bash
node suites/dev-check/check.mjs                         # every stage except profile and edge
node suites/dev-check/check.mjs probe                   # one stage
node suites/dev-check/check.mjs cold inproc             # several stages
node suites/dev-check/check.mjs all --rt node           # run the runtime stages on Node
node suites/dev-check/check.mjs bundle inproc --built   # also measure the published dist/
node suites/dev-check/check.mjs profile --entry inproc-nextrush-mw
```

## Arguments

Anything not listed here is rejected with exit code 2.

| Argument | Meaning |
|---|---|
| `all`, `bundle`, `cold`, `inproc`, `wire`, `probe`, `bookkeeping`, `hygiene`, `edge`, `profile` | Stages to run. `all` or no stage runs every stage except `profile` and `edge`, which are opt-in. |
| `--rt bun\|node\|deno` | Runtime for the runtime stages. Default `bun`. |
| `--built` | Also measure the published `dist/` and prefix its rows with `built.`. Source remains the gate. A package whose source is newer than its `dist/` prints `WARN built.stale`. |
| `--entry <name>` | Entry to profile. Only valid with the `profile` stage. Default `inproc-nextrush`. |

Prerequisites: `bun` (bundler and default runtime), Node 24 or newer, `wrk` (only for `wire`), `taskset` optional.

## Shared code

`dev-check` imports the harness primitives it needs from `src/core/` (`args`, `binary`, `stats`), `src/exec/` (`process-supervisor`, `pinning`, `system`, `built-outputs`), `src/drivers/wrk.js`, and `src/measure/cpu-busy.js`. Import the concrete file; there are no barrels.

### Two-Speed Checks & Interference Detection
- Use `pnpm --filter nextrush-benchmark bench:dev:quick` (`bundle inproc probe`, ~15-20s) on every edit.
- `inproc` reports `spread=<pct>%` alongside `min` so GC/JIT jitter stays visible.
- `wire` randomizes arm order (`wire.order`), pins explicitly, and monitors both client CPUs (`<70%`, tagged `[SATURATED]` if exceeded) and client SMT siblings (`<15%`, tagged `[HOST_NOISY]` if background laptop apps interfere).
- `profile` supports `bun` (`--cpu-prof-md`), `node` (`--cpu-prof`), and `deno` (`--v8-flags=--cpu-prof`).

## Budgets

`budgets.json` holds every gate. A rule declares the stage it applies to and the runtimes it applies to, and the gate refuses to evaluate a rule on a runtime it does not list. `bookkeeping` fails a run when an applicable rule was never evaluated by a stage that ran, and when a rule has no `measured` evidence (median, max, at least 5 runs, date, commit) and a `reason`, has a `max` below its own measurements, or has a `max` more than 1.5x above them. `inproc` ratios are gated on Bun only: the Node stage compares arms with different request models and reports "not gated". `wire` reports a median and range as INFO rather than gating a noisy socket result.

`knownFailures` maps a defect id to the runtimes it affects. The probe still runs and reports what it saw, but its failure does not fail the gate. Delete the id in the same change that fixes the defect: an id whose probes all pass fails the gate.

## Results

Metrics are saved to `.out/last-run.<runtime>.json`. The next run prints the delta against the previous run, so a before/after comparison is the same command run twice.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | No failures. |
| 1 | A budget failed, a probe failed outside a declared exemption, an exemption no longer covers anything, or a source comment points at a planning artifact instead of explaining the code. |
| 2 | Usage error: unknown stage, unknown flag, bad runtime, or a flag missing its value. Nothing was measured. |
