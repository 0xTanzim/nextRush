# benchmark-harness-vnext: hardening evidence

Branch `perf/bench-phase4-scoreboard`, worktree `.worktrees/bench-phase1a`, host i5-8300H 4C/8T, Node v26.12.1, Bun 1.4.5, Deno 2.9.8, wrk 4.2.0.
Matrix run 2026-12-06 with `/tmp/matrix.sh` (commands below). Outcomes are exit codes of the real commands.

| Command (cwd `apps/benchmark`) | Result |
|---|---|
| `node --test scripts/lib/__tests__/*.test.js scripts/dev-check/lib/__tests__/*.test.mjs` | pass (583 tests) |
| `node --test --test-concurrency=1 scripts/integration/*.test.js` | pass |
| `oxlint -c .oxlintrc.json scripts config servers` | 0 findings |
| `check.mjs bundle cold inproc probe --rt bun` / `--rt node` | pass |
| `check.mjs bookkeeping` | pass |
| `validate-parity.js raw-bun nextrush-bun hono-bun elysia-bun` | pass |
| `check.mjs bundle cold inproc probe bookkeeping --rt deno` | 1 FAIL: `knownFailures.FB-03: no probe failed on this runtime` (pre-existing; the entry should be deleted in the change that owns it) |
| `validate-parity.js` (Node) and `smoke-test.js` | static-file 404 for `nextrush-v4*` only. Cause: `@nextrush/static` `createSendFile` applies `isDotfile` to the absolute path, so any root under a dot-directory (here `.worktrees`) 404s. Fixed afterwards in `@nextrush/static` (judge dotfiles relative to root); both checks pass again (parity OK, smoke 16/16). |
| `check-alloc-regression.js --harness native-hello-alloc` | refused on a Node v26.7.0 vs v26.12.1 mismatch. Re-baselined on v26.12.1; the gate passes. |

## After the layout move (`perf/bench-phase6-layout`)

Re-run from the new paths with `/tmp/matrix2.sh`: unit (626 tests), integration, lint, dev-check on Bun, Node and Deno, bookkeeping, smoke-test, parity on Node and Bun, alloc check, `describe`, `doctor`, `--plan` all exit 0. The Deno `FB-03` exemption was deleted because every FB-03 probe now passes on Deno.

## Not verified
- No publishable run: host load 1.2-2.6 exceeds the 1.0 ceiling, governor `powersave`, turbo on. Task 9.2 stays open.
- wrk2/oha open-loop calibration spike: needs a quiet host.
- `--perf` run not repeated.
- Published README/website numbers remain the stale run `2026-07-31T18-15-15`, marked stale.
