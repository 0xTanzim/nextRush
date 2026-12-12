# Tasks

## 1. Two-machine-aware pinning

- [x] 1.1 Add `allocateServerOnlyPin()` in `apps/benchmark/src/exec/system.js` returning all-but-first-core-group pins (logical-CPU fallback when topology groups are degenerate); verify with new cases in `src/__tests__/exec/pinning.test.js` covering 2-group SMT topology, single-group hypervisor topology, and single-CPU degradation, all passing under `pnpm --filter nextrush-benchmark test`
- [x] 1.2 Make `resolvePinning` in `apps/benchmark/src/cli/run-plan.js` remote-aware: when `REMOTE_AGENT_URL` is set, compute the client pin from the client VM's own topology (all but first logical CPU) and do not derive a server pin from client topology; verify with unit tests in `src/__tests__/exec/pinning.test.js` or `src/__tests__/cli/` covering remote mode, single-host mode regression, and explicit `--pin`/`--client-pin` override precedence
- [x] 1.3 Make `remote-server-agent.js` apply its locally computed server pin when the start request carries no explicit `pinCores`, keeping explicit pins authoritative; verify with agent/pinning tests passing and the recorded pin in a local two-process smoke run matching the server VM allocation
- [x] 1.4 Audit two-machine script builders in `apps/benchmark/src/cloud/cloud-remote.js` for pinning flags that would override the remote-mode default (resolving the design Open Question); verify by grep evidence in the task record and a `--plan` run whose recorded pins match the spec scenarios

## 2. Per-cell client-saturation publishability

- [x] 2.1 Add the failing unit fixture first: a results set with some client-saturated runs and some clean runs per cell, asserting current behavior fails the whole profile; verify the new test in publishable-derivation tests fails on current code for that reason
- [x] 2.2 Implement single shared saturated-run filtering (used by both `derivePublishable` in `apps/benchmark/src/gates/publishable.js` and scoreboard computation) that excludes runs above the client busy ceiling, counts exclusions per cell, and requires ≥1 unsaturated run per scored cell for publishability; verify GREEN on the 2.1 fixture plus all-unsaturated and all-saturated fixtures
- [x] 2.3 Surface excluded-saturated-run counts in report metadata (load configuration / methodology section) from recorded run state; verify by rendering a fixture report and asserting the counts appear and the saturated runs contribute to no ratio

## 3. Report correctness and dead-code removal

- [x] 3.1 Omit p95/p99.9 columns from wrk main tables when wrk did not measure them, keeping oha rate-sweep percentile columns; verify with report-section unit tests (`src/__tests__/report*`) asserting column absence for wrk fixtures and presence for oha fixtures
- [x] 3.2 Make raw Bun/Node hello handlers prebuilt-response minimal (no per-request header-object spread or re-stringify) and update their deviation-table entries in `catalog/deviations.js`; verify parity pre-flight still passes (`pnpm --filter nextrush-benchmark bench:validate`) and hello response bodies are byte-identical to before
- [x] 3.3 Remove now-dead benchmark code proven unreachable after 1.1–1.3 and 3.1 (remote-mode uses of the single-host split, dead column-rendering branches), each removal justified by a grep usage audit recorded in the commit/PR description; verify `node --test` benchmark suite and lint pass with no remaining references

## 4. End-to-end verification

- [x] 4.1 Run affected suites: `pnpm --filter nextrush-benchmark test`, typecheck for `@nextrush/runtime` and `@nextrush/core` if interfaces changed, and dev-check probes on Bun and Node (`node apps/benchmark/suites/dev-check/check.mjs probe --rt bun` and `--rt node`); verify all pass
- [ ] 4.2 Rerun the Bun two-machine cloud benchmark (runbook golden path, `c8i.xlarge`, `--rate-sweep --gc-pass`); verify the fetched REPORT shows multi-core server and client pins, no client-saturation flag on scored cells, and a publishable verdict — attach the evidence paths in the PR
- [ ] 4.3 Update `apps/benchmark/CLOUD-RUN-STATE-2026-12-12.md` (or its successor state note) with the rerun result and corrected pinning record; verify the note's numbers match the fetched REPORT exactly

## Workflow follow-up

- Archive the change after the project's review requirements are satisfied.
- Verify the archived result.
