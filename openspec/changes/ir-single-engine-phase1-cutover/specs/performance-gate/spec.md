## ADDED Requirements

### Requirement: Local development cutover performance gate completes within 10–15 minutes with honest tier labeling and single-cell escalation

Local development performance verification for Phase 1 cutover MUST complete within a `<= 10–15` minute wall-clock budget by combining response parity, `dev-check`, 5-repeat allocation medians, an A/A noise control, and short paired interleaved `ABAB` `xray.mjs` runs (`SMOKE_ONLY` tier, `clientCpuPct < 70%`, `errors === 0`), escalating ONLY a regressing cell to a targeted 30-second `VERDICT_ELIGIBLE` check without conflating tiers.

#### Scenario: Fast local dev cutover gate verifies default `nextrush-v4` and `nextrush-bun` servers within 10–15 minutes
- **GIVEN** built `dist/` artifacts for `origin/main` baseline and Phase 1 default servers (`apps/benchmark/catalog/servers/node/nextrush-v4.js` and `apps/benchmark/catalog/servers/bun/nextrush-bun.js`)
- **WHEN** response parity (`validate-parity.js`), `dev-check` (`bench:dev:node` and `bench:dev:bun`), 5-repeat GC allocation medians, an A/A noise check, and bounded interleaved `ABAB` `xray.mjs` (`--passes 1,2 --warmup 5s --duration 10s --diag-duration 6s`, CPU-pinned `server=3,7 client=1,2`, calibrated rates `< 65%` client CPU) run locally
- **THEN** total benchmark wall-clock stays within `<= 15` minutes, response parity passes, every run records `passes.wire.status === 'OK'` (`clientCpuPct < 70%`) and `passes.wire.oha.errors.total === 0`, the local gate is honestly labeled `SMOKE_ONLY` (never mislabeled `VERDICT_ELIGIBLE`), median `passes.pmu.instructionsPerReq` shows zero regression beyond A/A noise across all 6 cells, and GC allocation medians remain `<= baseline`

#### Scenario: Any local-gate cell exceeding the regression threshold triggers targeted single-cell 30s escalation instead of a 45-minute full sweep
- **GIVEN** a bounded local dev `ABAB` X-Ray run where one cell (e.g., Node `post-json`) shows `passes.pmu.instructionsPerReq > +1.5%` above baseline or exceeds the A/A noise floor
- **WHEN** the local cutover gate evaluates that cell
- **THEN** only the offending cell is escalated to a targeted `VERDICT_ELIGIBLE` (`--warmup 15s --duration 30s`, `>= 3` pairs) diagnostic run (or `perf-loop.mjs init/evaluate --entry serve-nextrush --pairs 5` in source mode) to confirm or fix the regression before Phase 1 completion
