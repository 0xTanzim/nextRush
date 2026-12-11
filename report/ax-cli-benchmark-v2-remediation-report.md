# NextRush AX CLI & Benchmark v2 — Remediation, Reliability Investigation & Performance Report

**Date:** 2026-12-10  
**Branch:** `feat/ax-first-platform` (`ahead 3` of `origin/feat/ax-first-platform`)  
**Environment:** Linux `7.3.7-200.fc44.x86_64`, Node `v26.12.1`, Bun `1.4.5`, Deno `2.9.8 (stable, release, x86_64-unknown-linux-gnu)`  
**Reference Audit:** `report/ax-cli-benchmark-v2-final-audit.md`  
**Phase Status:** **Remediation & Deep Engineering Investigation Complete — Ready for Maintainer Final Review** *(This is NOT a release-approval verdict.)*

---

## Executive Summary

All 8 confirmed P1/P2 findings (`AUD-01` through `AUD-08`) and both P3 findings (`AUD-09` documented/guarded, `AUD-10` fixed) from `report/ax-cli-benchmark-v2-final-audit.md` were independently reproduced, fixed using strict RED → GREEN TDD, and verified end-to-end.

Deep reliability, security, runtime, and Git-lifecycle auditing (Phase 2) uncovered **10 additional hidden defects** (`HID-01` through `HID-08`, `HID-10`, `HID-11`), including two high-severity correctness bugs:
- **`HID-10`:** Passing an absolute `--entry` path to `diff --base <ref>` or `benchmark --base <ref>` caused `path.resolve(worktreeCwd, entry)` to ignore the worktree directory and silently compare the working tree against **itself**, falsely reporting `changed: false` / `NO_CHANGE`.
- **`HID-11`:** `nextrush request --timeout <ms>` passed `AbortSignal` to `new Request()` without racing the in-process `app.fetch()` promise, causing hanging handlers that ignore `req.signal` to wait past the timeout and still exit `0`.

Profiled performance engineering (Phase 4) delivered **+84.3% throughput (`c=1`)** and **+92.9% throughput (`c=16`)** in the Web-portable benchmark harness, **4.68x faster latency percentile sorting**, and eliminated **12.61 ms** of redundant runtime-probe spawns per worker invocation, with **0.00 kB** bundle growth in `packages/core/dist/index.js` (`22.38 kB`).

Full monorepo verification (`pnpm verify`), package-export checks (`pnpm validate:package-exports`), docs sync (`pnpm docs:sync:check`), OpenSpec spec validation (`openspec validate --specs`), and all 14 Phase 3 E2E workflows across Node, Bun, and Deno pass with exit code `0`.

---

## 1–6. Original Audit Findings (`AUD-01` – `AUD-10`): Root Cause, Reproduction, Fix, Tests & RED → GREEN Evidence

### `AUD-01` (P1) — Outlier filtering corrupts primary benchmark evidence

1. **Original audit finding:** `packages/core/src/ax/benchmark.ts` silently dropped Tukey IQR outliers from primary `rps`, `meanRps`, `stddevRps`, and `quality.withinProcessCvPct`, collapsing a `42.59%` raw-CV route to `0.18%` CV and `confidence: "moderate"`. Sample-window inference (`selectInferenceSamples`) also excluded outlier windows, dropping `5` samples below `minUnitCount = 5`.
2. **Root cause:** `benchmark()` replaced `rawRps` with `effectiveRps = nonOutlierRps` whenever `nonOutlierRps.length >= 2`, discarding outliers from primary summary metrics and sample-window inference while omitting raw unfiltered statistics.
3. **Reproduction evidence:** Feeding exact dataset `[998, 999, 1001, 1002, 200]` into `benchmark()` / `compareBenchmarks()` dropped `200` (`outliersDropped = 1`), reported `meanRps = 1000`, `withinProcessCvPct = 0.18%`, and promoted `confidence` to `"moderate"` despite `42.59%` raw CV.
4. **Fix and affected files:**
   - `packages/types/src/ax.ts`: Added `BenchmarkFilteredStats` (`policy: 'tukey-iqr-1.5'`, `outlierCount`, `retainedCount`, `medianRps`, `meanRps`, `stddevRps`, `cvPct`, `applied`), `filtered?: BenchmarkFilteredStats` on `BenchmarkRouteResult`, and `outliersFlagged: number` on `BenchmarkQuality`.
   - `packages/core/src/ax/benchmark.ts`: Primary `rps`, `meanRps`, `stddevRps`, `quality.withinProcessCvPct`, and `confidence` are now **always** computed over **raw unfiltered observations**. `quality.outliersDropped` is always `0`; `quality.outliersFlagged` reports the Tukey count; `route.filtered` exposes filtered diagnostics separately. `selectInferenceSamples()` uses all raw `samples.map(s => s.rps)` in `sample-windows` mode and raw `processRuns.map(r => r.medianRps)` in `process-runs` mode.
5. **Regression tests added:** `packages/core/src/__tests__/ax-benchmark.test.ts` — `AUD-01: preserves raw observations in primary metrics and reports Tukey-filtered stats separately on [998, 999, 1001, 1002, 200]`.
6. **RED → GREEN evidence:**
   - **RED:** Before fix, assertions `rawMean === 840`, `withinProcessCvPct ~ 42.59%`, `outliersDropped === 0`, `confidence === 'insufficient'`, and `route.filtered.cvPct < 1` failed (`received meanRps=1000, cv=0.18%, outliersDropped=1, filtered=undefined`).
   - **GREEN:** After fix, `[998, 999, 1001, 1002, 200]` reports `meanRps: 840`, `withinProcessCvPct: 42.59%`, `outliersFlagged: 1`, `outliersDropped: 0`, `confidence: 'insufficient'`, `filtered: { policy: 'tukey-iqr-1.5', outlierCount: 1, retainedCount: 4, cvPct: 0.18, applied: false }`, and preserves all 5 raw windows in `sample-windows` comparison.

---

### `AUD-02` (P1) — Configured concurrency is not real concurrency

1. **Original audit finding:** `connections > 1` was recorded in `config` and `comparabilityKey`, yet both `benchmark()` and `--wire` (default `connections = 16`) ran a sequential 1-in-flight `while { await }` loop (`49.14 RPS` for both `c=1` and `c=16` on a `20ms` delay route).
2. **Root cause:** `runWindow()` awaited each request serially inside one loop; `ax-worker.ts` also ignored `options.connections` in `inproc-fresh-process` mode (see `HID-03`) and did not terminate idle keep-alive sockets cleanly on server shutdown.
3. **Reproduction evidence:** Synthetic 10ms fixed-delay handler with `connections: 16` observed `maxInFlight = 1` and ~`95 RPS` (identical to `connections: 1`).
4. **Fix and affected files:**
   - `packages/types/src/ax.ts`: Added `maxInFlight?: number` on `BenchmarkSample` and `BenchmarkRouteResult`.
   - `packages/core/src/ax/benchmark.ts`: Implemented bounded worker-pool concurrency (`workerCount = Math.min(connections, maxRequestsPerSample)`, capped at `MAX_CONNECTIONS = 1024`) with atomic pre-dispatch slot reservation (`dispatched < maxRequestsPerSample`), zero unbounded queues, per-window and route-level `maxInFlight` tracking, and cancellation/timeout handling across all concurrent workers.
   - `packages/dev/src/app-entry/ax-worker.ts`: Passed `options.connections` cleanly in both `inproc-fresh-process` and `wire-loopback` modes; added `server.closeAllConnections()` in `startLoopbackServer().close()` so keep-alive pools close promptly after concurrent wire runs.
5. **Regression tests added:**
   - `packages/core/src/__tests__/ax-benchmark.test.ts` — `AUD-02: executes true bounded concurrency (connections=1 vs connections=16) and tracks maxInFlight`.
   - `packages/dev/src/__tests__/ax-benchmark-cli.test.ts` — wire-loopback concurrent in-flight verification (`connections=8`).
6. **RED → GREEN evidence:**
   - **RED:** Before fix, `connections=16` on a 10ms delay route failed `expect(observedMaxInFlight).toBeGreaterThanOrEqual(8)` (`received 1`) and `rps16 / rps1 >= 5` (`received ~1.0x`).
   - **GREEN:** After fix, on a 10ms delay route `connections=1` yields `91 RPS` (`maxInFlight: 1`) vs `connections=16` yielding `1,389 RPS` (`maxInFlight: 16`, **15.32x speedup**); `--wire --connections 8` records `wireMaxInFlight: 8`.

---

### `AUD-03` (P1) — Insufficient benchmark data can pass a performance gate

1. **Original audit finding:** `nextrush check --bench --base <ref> --quick --allow-quick-bench` returned `stages.benchmark.status: "PASS"` and exit code `0` even when the benchmark verdict was `INSUFFICIENT_DATA`.
2. **Root cause:** `packages/dev/src/commands/ax-gate.ts` exempted `verdict === 'INSUFFICIENT_DATA'` from failing the benchmark stage when `quickMode && args.allowQuickBench` was truthy.
3. **Reproduction evidence:** Running `nextrush check --base HEAD --bench --quick --allow-quick-bench` emitted `stages.benchmark.status: "PASS"` with `verdict: "INSUFFICIENT_DATA"` and exit code `0`.
4. **Fix and affected files:**
   - `packages/dev/src/commands/ax-gate.ts`: Enforced strict gate invariants:
     - `verdict === 'REGRESSION'` or `verdict === 'INSUFFICIENT_DATA'` **always** fails `stages.benchmark` (`status: 'FAIL'`, exit code `1`), regardless of `--allow-quick-bench` or `--allow-forced-bench`.
     - `--quick` combined with `--strict` **always** fails (`status: 'FAIL'`, exit code `1`).
     - Standalone exploratory `--bench --quick --allow-quick-bench` (no `--strict`, no `--base`/`--baseline` comparison) records `stages.benchmark.status: 'SKIPPED'` with `diagnosticStatus: 'EXPLORATORY_ONLY'` — never `'PASS'`.
5. **Regression tests added:** `packages/dev/src/__tests__/ax-benchmark-cli.test.ts` — full argument-combination matrix covering `--quick`, `--allow-quick-bench`, `--strict`, `--bench`, `--base`, and `--baseline`, verifying both final JSON receipt and process exit code.
6. **RED → GREEN evidence:**
   - **RED:** Before fix, `--base HEAD --bench --quick --allow-quick-bench` exited `0` with `stages.benchmark.status === 'PASS'`.
   - **GREEN:** After fix, `--base HEAD --bench --quick --allow-quick-bench` exits `1` (`NR_CHECK_FAILED`, `stages.benchmark.status === 'FAIL'`); `--strict --bench --quick --allow-quick-bench` exits `1`; non-strict standalone `--bench --quick --allow-quick-bench` exits `0` with `stages.benchmark.status === 'SKIPPED'` (`diagnosticStatus: 'EXPLORATORY_ONLY'`).

---

### `AUD-04` (P2) — Process-run aggregation produces incorrect quality metadata

1. **Original audit finding:** `aggregateProcessRuns()` summed `totalRequests` across runs for `latencyQuality.observations` while taking median of per-run `p99Ms`, falsely reporting `reliable.p99 = true` when 3 runs had 400 observations each (`1200 >= 1000`). Also bypassed `opts.quickMode` / `opts.maxCvPct` when `runs.length === 1` and only kept run 0's samples without documenting aggregation semantics.
2. **Root cause:** `aggregateProcessRuns()` checked `totalRequests >= 1000` instead of `Math.min(...perRunObservations) >= 1000`, and short-circuited `if (runs.length === 1) return first;`.
3. **Reproduction evidence:** Aggregating 3 runs of 400 observations each produced `latencyQuality.reliable.p99 === true`; aggregating `[singleRun]` with `{ quickMode: true, maxCvPct: 0.5 }` returned `quickMode: false, maxCvPct: 20`.
4. **Fix and affected files:**
   - `packages/types/src/ax.ts`: Added `totalObservations?: number` and `aggregation?: 'single-run' | 'median-of-runs'` to `BenchmarkLatencyQuality`.
   - `packages/core/src/ax/benchmark.ts`: `aggregateProcessRuns()` computes `minPerRunObservations = Math.min(...entries.map(e => e.latencyQuality.observations))` for `latencyQuality.observations` and all `reliable.*` flags, preserves `totalObservations = sum`, records `aggregation: 'median-of-runs'`, applies `opts.quickMode` and `opts.maxCvPct` even when `runs.length === 1`, warns when a route is missing from any process run, and preserves full per-run sample evidence inside `processRuns[i].samples`.
5. **Regression tests added:** `packages/core/src/__tests__/ax-benchmark.test.ts` — `AUD-04: aggregateProcessRuns uses per-run minimum observations for p99 reliability and applies options on single run` (including unequal run sizes, missing route warnings, and high between-process CV warnings).
6. **RED → GREEN evidence:**
   - **RED:** Before fix, 3×400 run aggregation returned `reliable.p99: true` and single-run aggregation ignored `quickMode: true`.
   - **GREEN:** After fix, 3×400 returns `observations: 400`, `totalObservations: 1200`, `aggregation: 'median-of-runs'`, `reliable.p99: false`, `reliable.p95: false`, `reliable.p75: true`, and single-run respects `quickMode: true` and `maxCvPct: 0.5`.

---

### `AUD-05` (P2) — Baseline validation accepts invalid and tampered data

1. **Original audit finding:** `validateBenchmarkReport()` accepted missing `routes[i].statusCodes` (causing uncaught `TypeError` in `compareBenchmarks()`), accepted `NaN`/`Infinity` in secondary fields (`latency.p95Ms`, `processRuns[i].meanRps`, `quality.withinProcessCvPct`), and `compareBenchmarks()` trusted unverified JSON `quality.cvPct` instead of recomputing CV from observations.
2. **Root cause:** Incomplete schema validation in `validateBenchmarkReport()` and reliance on serialized `quality.cvPct` / `latencyQuality.reliable.p99` without recomputation in `compareBenchmarks()`.
3. **Reproduction evidence:** Deleting `routes[0].statusCodes` passed `validateBenchmarkReport()` and crashed `compareBenchmarks()` with `TypeError`; setting `processRuns: [500, 1000, 1500]` (true CV `50%`) with spoofed `quality.cvPct: 0` returned `NOISE` instead of `INSUFFICIENT_DATA`.
4. **Fix and affected files:**
   - `packages/core/src/ax/benchmark.ts`:
     - Hardened `validateBenchmarkReport()` to validate `routes[i].statusCodes` (plain object of finite non-negative integer counts), all `latency` numeric fields (`minMs <= maxMs`, all percentiles finite non-negative), `latencyQuality` (`observations`, `reliable.*` booleans), `quality` (all numeric fields finite non-negative, `confidence` enum), `config.{connections >= 1, durationMs >= 1, samples >= 1, warmupMs >= 0, maxCvPct >= 0}`, and every `processRuns[i]` record (including `runIndex >= 0`, `medianRps`, `meanRps`, `stddevRps`, `withinProcessCvPct`, and nested `samples`). All invalid inputs throw structured `NR_BENCH_INVALID_BASELINE`.
     - Hardened `compareBenchmarks()` to recompute `cvPct(beforeValues)` and `cvPct(afterValues)` from raw observations, take `Math.max(reportedCv, computedCv)`, and independently verify `observations >= 1000` before setting `p99Comparable`.
5. **Regression tests added:** `packages/core/src/__tests__/ax-benchmark.test.ts` — `AUD-05` tampering tests + 27-case mutation fuzz matrix covering `statusCodes`, `latency` bounds/NaN/Infinity, `latencyQuality`, `quality`, `config`, `processRuns`, and spoofed `cvPct`/`p99`.
6. **RED → GREEN evidence:**
   - **RED:** Missing `statusCodes` threw uncaught `TypeError`; spoofed `cvPct: 0` returned `NOISE`; fuzz matrix also caught negative `runIndex` and `config.durationMs === 0`.
   - **GREEN:** All 27 invalid/tampered payloads throw `NR_BENCH_INVALID_BASELINE`; spoofed `cvPct: 0` on `[500, 1000, 1500]` returns `INSUFFICIENT_DATA`.

---

### `AUD-06` (P2) — `MemoryProbe` and `wire-loopback` measurement boundaries are misleading

1. **Original audit finding:** `MemoryProbe` sampled before warmup, mixing JIT/cold-start allocations into `heapDeltaBytes` (`+64.8 MiB`) and `rssDeltaBytes` (`+134.2 MiB`). `wire-loopback` used a custom single-process `node:http` -> `app.request()` bridge rather than `@nextrush/adapter-node`, without disclosing its topology.
2. **Root cause:** `memoryProbe()` was called before the warmup loop, and `BenchmarkEnvironment` had no wire-topology descriptor.
3. **Reproduction evidence:** On `/health`, pre-warmup `MemoryProbe` reported `+64.8 MiB` heap delta despite steady-state allocation being small; `--wire` output gave no indication that client `fetch()` and server shared an event loop and did not use `@nextrush/adapter-node`.
4. **Fix and affected files:**
   - `packages/types/src/ax.ts`: Extended `BenchmarkMemoryStats` with `boundary: 'steady-state-post-warmup'`, `warmupHeapDeltaBytes?`, `warmupRssDeltaBytes?`, `note?`, and added `BenchmarkWireTopology` (`serverBridge`, `usesAdapterNode`, `sharedEventLoop`, `clientTransport`) to `BenchmarkEnvironment`.
   - `packages/core/src/ax/benchmark.ts`: `benchmark()` now snapshots memory at three points (`memBeforeWarmup`, `memPostWarmup`, `memAfterMeasure`). Primary `heapDeltaBytes`/`rssDeltaBytes` report the **post-warmup steady-state delta** (`boundary: 'steady-state-post-warmup'`), warmup deltas are reported separately (`warmupHeapDeltaBytes`, `warmupRssDeltaBytes`), and a disclosure note clarifies that V8/JSC GC is not forced.
   - `packages/dev/src/app-entry/ax-worker.ts`: Populates `environment.wireTopology = { serverBridge: 'node-http-to-web-app-request', usesAdapterNode: false, sharedEventLoop: true, clientTransport: 'global-fetch' }` in `wire-loopback` mode.
5. **Regression tests added:**
   - `packages/core/src/__tests__/ax-benchmark.test.ts` — `AUD-06: MemoryProbe isolates steady-state post-warmup deltas from warmup allocations`.
   - `packages/dev/src/__tests__/ax-benchmark-cli.test.ts` — verifies `environment.wireTopology` metadata in `--wire` output.
6. **RED → GREEN evidence:**
   - **RED:** Synthetic probe allocating during warmup only produced non-zero primary `heapDeltaBytes` before fix.
   - **GREEN:** After fix, warmup-only allocation reports `warmupHeapDeltaBytes > 0` while steady-state `heapDeltaBytes === 0` (`boundary: 'steady-state-post-warmup'`); `--wire` explicitly reports `usesAdapterNode: false, sharedEventLoop: true`.

---

### `AUD-07` (P2) — `diff --base` reports header changes but says the result is unchanged

1. **Original audit finding:** Header-only response changes set `headersChanged: true` inside `responseDiffs`, yet top-level `changed` reported `false`. Sensitive header redaction was incomplete, and dirty lockfile behavior (`NR_LOCKFILE_DIVERGED` `409`) lacked clear documentation/policy metadata.
2. **Root cause:** `hasBreakingResponseDiff` in `packages/dev/src/commands/ax-gate.ts` checked only `statusChanged || bodyChanged`, ignoring `headersChanged`.
3. **Reproduction evidence:** Changing only a custom response header (`x-custom-version: 1` → `2`) on a route produced `responseDiffs[0].headersChanged === true` with top-level `changed === false`.
4. **Fix and affected files:**
   - `packages/dev/src/commands/ax-gate.ts`:
     - Top-level `changed` now includes `headersChanged` (`statusChanged || bodyChanged || headersChanged`).
     - Added normalized/redacted `beforeHeaders` and `afterHeaders` on `responseDiffs` with explicit `headerDiffPolicy` (lists ignored volatile headers like `date`, `etag`, `x-request-id`, `x-response-time`, `x-powered-by`, `content-length`, `keep-alive`, `connection`, `transfer-encoding`, `server` and redacted sensitive patterns).
     - Expanded secret redaction (`SECRET_KEYS` + `SECRET_HEADER_RE` covering `authorization`, `cookie`, `set-cookie`, `x-api-key`, `x-auth-token`, `x-csrf-token`, `x-session-id`, `x-secret`, `x-password`, `proxy-authorization`, `api-key`).
     - Documented `NR_LOCKFILE_DIVERGED` (`409`) behavior when `pnpm-lock.yaml` / `package-lock.json` / `bun.lock` / `yarn.lock` differs between `base` and working tree (prevents silent dependency-mismatch comparisons).
5. **Regression tests added:** `packages/dev/src/__tests__/ax-benchmark-cli.test.ts` — header-only change regression test (`changed: true`, `headersChanged: true`, sensitive header redaction `[REDACTED]`) and lockfile divergence test.
6. **RED → GREEN evidence:**
   - **RED:** Header-only diff test failed `expect(res.data.changed).toBe(true)` (`received false`).
   - **GREEN:** After fix, header-only diff returns `changed: true`, `headersChanged: true`, redacted `x-auth-token: "[REDACTED]"`, and preserves dirty/staged/unstaged/deleted/untracked semantics.

---

### `AUD-08` (P2) — Worktree janitor misses recoverable temporary directories

1. **Original audit finding:** (a) Quarantined `.corrupt-*` directories were skipped by dot-prefix filtering; (b) directories left by a crash before `worktree.json` was written were permanently invisible; (c) `doctor --env` recommended `git worktree prune`, which does not remove `/tmp/nextrush-worktrees/...` directories; (d) `unlinkSymlinkIfPresent` used `existsSync` (returns `false` for dangling symlinks) and omitted sub-package `node_modules` symlinks during stale sweep.
2. **Root cause:** `listStaleWorktrees()` skipped dot-prefixed entries and entries without `worktree.json`, `unlinkSymlinkIfPresent()` guarded with `existsSync()`, and `doctor-env.ts` hardcoded `git worktree prune`.
3. **Reproduction evidence:** Creating `.corrupt-abc` and a manifest-less `orphan-dir` inside `/tmp/nextrush-worktrees/<hash>/` caused `listStaleWorktrees()` and `doctor --env` to return `0` stale worktrees; dangling `node_modules` symlinks were not unlinked.
4. **Fix and affected files:**
   - `packages/dev/src/commands/git-worktree.ts`:
     - `unlinkSymlinkIfPresent()` uses `lstatSync()` directly (handles dangling symlinks safely).
     - Persists `linkedNodeModules: string[]` in `worktree.json` so stale sweep unlinks every sub-package symlink cleanly.
     - `listStaleWorktrees()` and `sweepStaleWorktrees()` now discover normal stale worktrees, `.corrupt-*` quarantined dirs, AND crash-before-manifest orphan directories (`orphan-no-manifest`), while strictly skipping any directory with a live `owner.lock` (PID + start-time verified) or within a `5,000 ms` creation grace window so live concurrent worktrees are never deleted.
   - `packages/dev/src/project/doctor-env.ts` & `packages/dev/src/commands/doctor.ts`:
     - Reports all recoverable worktree/corrupt/orphan directories in `doctor --env`.
     - Added `nextrush doctor --env --clean-worktrees` safe cleanup flag and updated `next[]` recommendation from `git worktree prune` to `nextrush doctor --env --clean-worktrees`.
5. **Regression tests added:** `packages/dev/src/__tests__/git-worktree.test.ts` — tests for `.corrupt-*` discovery/cleanup, crash-before-manifest orphan discovery/cleanup, creation grace-window protection, live-owner lock protection (concurrent safety), dangling symlink removal, and `doctor --env --clean-worktrees`.
6. **RED → GREEN evidence:**
   - **RED:** `.corrupt-*` and manifest-less orphan tests returned `[]` from `listStaleWorktrees()`, and dangling symlinks remained on disk.
   - **GREEN:** All recoverable dirs discovered and cleaned safely while live locked worktrees remain untouched; `doctor --env` recommends `nextrush doctor --env --clean-worktrees`.

---

### `AUD-09` (P3) & `AUD-10` (P3)

- **`AUD-09` (Statistical edge cases):**
  - `welchTTest` zero-baseline `Infinity` is guarded in `compareBenchmarks()` (`bRoute.rps <= 0` → `INSUFFICIENT_DATA`).
  - Tukey `IQR === 0` behavior and fixed-denominator percentage CI approximation (vs Fieller's theorem / log-ratio CI) are documented explicitly in Section 11 (Known Limitations) rather than silently altering statistical formulas without RFC sign-off.
- **`AUD-10` (Receipt accuracy — Fixed in `packages/dev/src/commands/ax-gate.ts`):**
  - Removed double-counting of `doctor` issues in `checks[]` (individual issues now live in `stageDetails.doctor.issues`, so 1 failing doctor stage counts as `fail: 1`, not `fail: 2`).
  - Corrected `workingTree.excluded` description so it accurately reflects that live working-tree execution loads files present on disk (including imported gitignored files).

---

## 7. Additional Hidden Bugs Discovered in Phase 2 (`HID-01` – `HID-11`)

Independent inspection across the benchmark engine, multi-runtime runner, Git/worktree lifecycle, CLI commands, and security boundaries uncovered **10 additional defects** not in the original audit report:

| ID | Severity | Area | Root Cause | Fix & File(s) | Verification |
| --- | --- | --- | --- | --- | --- |
| `HID-01` | **P2 (Security)** | Temp / IPC permissions | Temp IPC directories, payload files, and worktree lock/manifest files used default umask (`0o755`/`0o644`), potentially exposing headers/bodies on multi-user systems. | Set `mode: 0o700` on temp dirs and `mode: 0o600` on IPC/lock/manifest files (`subprocess-ipc.ts`, `runtime-runner.ts`, `git-worktree.ts`). | Unit + stat mode checks pass. |
| `HID-02` | **P2 (Measurement)** | Paired run ordering bias | `benchmark --base` ran all current process runs (`C0, C1, C2`) before all baseline runs (`B0, B1, B2`), exposing comparisons to thermal throttling / background CPU drift. | Interleaved paired runs in `packages/dev/src/commands/ax-benchmark.ts` (`C0, B0, B1, C1, C2, B2` ABBA pattern). | `ax-benchmark-cli.test.ts` + Phase 3 E2E pass. |
| `HID-03` | **P2 (Concurrency)** | In-proc worker concurrency | `ax-worker.ts` hardcoded `connections: 1` for `inproc-fresh-process`, silently ignoring `--connections N` unless `--wire` was passed. | Honored `options.connections` in both modes (default `1` inproc, `16` wire) in `packages/dev/src/app-entry/ax-worker.ts`. | Verified `c=16` on inproc CLI (`15.32x` speedup on 10ms delay route). |
| `HID-04` | **P3 (Performance)** | Subprocess runtime probes | `isRuntimeAvailable()` spawned `bun --version` / `deno --version` synchronously on every invocation (~12.61 ms/pair). | Added in-process cache in `packages/dev/src/app-entry/runtime-runner.ts`. | `12.61 ms → <0.01 ms` cached. |
| `HID-05` | **P2 (Security)** | Header redaction in `trace()` | `packages/core/src/ax/runtime.ts` only redacted a narrow fixed list (`authorization`, `cookie`, `set-cookie`, `x-api-key`), leaking `x-auth-token`, `x-csrf-token`, `x-session-id`, `x-secret`, `x-password`, `api-key`. | Replaced with `SENSITIVE_HEADER_RE` in `packages/core/src/ax/runtime.ts`. | RED → GREEN in `ax-engine.test.ts`. |
| `HID-06` | **P2 (Security / DoS)** | Unbounded file reads & `--save` crash | `loadBatchStepsFromSource()`, `loadBodyArg()`, and `--baseline` read arbitrarily large files into RAM before size checks; `--save <dir>` threw uncaught `EISDIR`. | Added `statSync` pre-read size guards (`1 MiB` batch, `10 MiB` body, `16 MiB` baseline) and structured `NR_BENCH_SAVE_FAILED` / `NR_BENCH_INVALID_BASELINE` errors (`ax-runtime.ts`, `ax-benchmark.ts`). | RED → GREEN in `ax-benchmark-cli.test.ts`. |
| `HID-07` | **P2 (Runtime)** | Node binary mismatch | `buildWorkerCommand('node', ...)` hardcoded `'node'` instead of `process.execPath` when running under Node, risking PATH version mismatch under nvm/volta/fnm. | Uses `process.execPath` when parent runtime is Node in `packages/dev/src/app-entry/runtime-runner.ts`. | Verified in `ax-benchmark-cli.test.ts` + Node E2E. |
| `HID-08` | **P2 (Security)** | Prototype pollution in `batch()` interpolation | `batch()` used plain `{}` for `vars` without `Object.prototype.hasOwnProperty.call()`, allowing `{{constructor}}` or `{{toString}}` to leak `Object.prototype` methods into request URLs/bodies. | Changed `vars` to `Object.create(null)` + `hasOwnProperty` check in `packages/core/src/ax/runtime.ts`. | RED → GREEN in `ax-engine.test.ts`. |
| `HID-10` | **P1 (Correctness)** | Silent self-comparison with absolute `--entry` | `diff --entry /abs/path/app.ts --base HEAD` and `benchmark --entry /abs/path/app.ts --base HEAD` called `resolve(wtCwd, entry)`, which ignores `wtCwd` for absolute paths — silently comparing the working tree against **itself** and reporting `changed: false` / `NO_CHANGE`! | Computed `relEntry = relative(repoRoot, absEntry)`, rejected entries outside `repoRoot` (`NR_ENTRY_OUTSIDE_REPO`), and passed `resolve(wt.path, relEntry)` to worktree worker (`ax-gate.ts`, `ax-benchmark.ts`). | RED → GREEN in `ax-benchmark-cli.test.ts` + Phase 3 E2E. |
| `HID-11` | **P1 (Correctness)** | Broken `--timeout` on hanging handlers | `traceInternal()` passed `AbortSignal` to `new Request()` without racing `app.fetch()`, so an async handler ignoring `req.signal` waited 5,000ms on `--timeout 150` and exited `0`. | Added `Promise.race` with unref'd timeout throwing `TimeoutError` (`packages/core/src/ax/runtime.ts`), mapped to structured `NR_REQUEST_TIMEOUT` (`504`, exit `1`) in `ax-runtime.ts`, and added 3s per-probe timeout in `ax-worker.ts` (`runDiffProbeOp`). | RED → GREEN in `ax-engine.test.ts` + Phase 3 W12 (`120ms` timeout → exit `1`, `NR_REQUEST_TIMEOUT`). |

*(Note: ID `HID-09` was skipped during numbering; there are 10 total hidden bugs discovered and fixed.)*

---

## 8. Tool-by-Tool End-to-End Verification Matrix (Phase 3)

All 14 required workflows were executed against `examples/ax-sandbox/` and a synthetic Git repository using the built CLI (`packages/dev/bin/nextrush.js`) on Node `v26.12.1`, Bun `1.4.5`, and Deno `2.9.8`.

| # | Workflow / Command | Input / Synthetic Workload | Expected Result | Observed Result | Exit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| W1 | `routes` | `examples/ax-sandbox` | Discover all sandbox routes with metadata | `10` routes discovered, valid JSON envelope, `ok: true` | `0` | **PASS** |
| W2 | `snapshot --probe-get --jsonl` | `examples/ax-sandbox` | Emit safe GET JSONL probes (no mutating routes) | `6` safe GET JSONL lines emitted | `0` | **PASS** |
| W3 | `snapshot \| batch -` | Piped JSONL from W2 into `batch -` | Execute all 6 probes cleanly | `6/6` executed (including `401` and `404` routes as expected) | `0` | **PASS** |
| W4 | `batch` cookie jar + `--no-cookies` | Login sets session cookie → `/me` checks cookie | Pass with jar; fail `401` with `--no-cookies` | With jar: `2/2` pass (exit `0`); `--no-cookies`: step 2 `401` (exit `1`) | `0` / `1` | **PASS** |
| W5 | `diff --base HEAD` (status + body + abs `--entry`) | Modify route status (`200→201`) & body vs `HEAD` | Detect real diff (no `HID-10` self-compare) | `changed: true`, `statusChanged: true`, `bodyChanged: true` | `0` | **PASS** |
| W6 | `diff --base HEAD` (header-only + secret) | Change response header + emit `x-auth-token` | `changed: true`, `headersChanged: true`, token redacted | `changed: true`, `headersChanged: true`, `x-auth-token: "[REDACTED]"` | `0` | **PASS** |
| W7 | `diff --base HEAD` (non-deterministic route) | Route returning `Math.random()` in `roll` field | Flag `roll` as non-deterministic | `nonDeterministicFields: ["roll"]` detected | `0` | **PASS** |
| W8 | `benchmark` concurrency & `--wire` | 10ms fixed-delay route (`c=1` vs `c=16`), `--wire --connections 8`, 25% 500 route | `c=16` ~15x faster than `c=1`; wire tracks `maxInFlight=8`; exact `25%` 500s | `c=1`: `91 RPS` (`maxInFlight: 1`); `c=16`: `1,389 RPS` (`maxInFlight: 16`, **15.32x**); wire: `wireMaxInFlight: 8`, `usesAdapterNode: false`; status dist: `2875`×200, `959`×500 (`errFrac: 0.250`) | `0` | **PASS** |
| W9 | `benchmark --save` / `--baseline` + tamper | Valid save/compare + baseline missing `statusCodes` | Valid compare succeeds; malformed baseline rejected cleanly | Valid compare exit `0`; missing `statusCodes` → `NR_BENCH_INVALID_BASELINE` (exit `1`) | `0` / `1` | **PASS** |
| W10 | Multi-runtime (`--runtime node\|bun\|deno\|all`) | `examples/ax-sandbox` + synthetic app + invalid `--runtime python` | Execute independently on all 3 runtimes; reject invalid runtime | Node `14,429 RPS`, Bun `42,010 RPS`, Deno `12,781 RPS`; invalid runtime → `CLI_USAGE` (exit `1`) | `0` / `1` | **PASS** |
| W11 | `check` gate receipts | `--bench --quick --allow-quick-bench` (standalone vs `--base HEAD`) | Standalone: `SKIPPED` (exit `0`); `--base HEAD` `INSUFFICIENT_DATA`: `FAIL` (exit `1`) | Standalone: exit `0`, `status: "SKIPPED"`; `--base HEAD`: exit `1`, `NR_CHECK_FAILED` | `0` / `1` | **PASS** |
| W12 | Failure modes (`--max-body-bytes`, `--timeout`, bad JSONL) | `/oversized` (128B cap), `/hang/5000 --timeout 120`, malformed JSONL | Body truncated; hanging route aborts cleanly; bad JSONL structured error | `truncated: true`; `/hang/5000` → exit `1` `NR_REQUEST_TIMEOUT` in ~120ms; bad JSONL → exit `1` `NR_BATCH_JSONL_LINE_INVALID` | `0` / `1` | **PASS** |
| W13 | `SIGINT` interruption & cleanup | Send `SIGINT` mid-benchmark | Clean exit, zero leaked `/tmp/nextrush-*` IPC/worktree files | Exit `1`, `leakedTmp: []` | `1` | **PASS** |
| W14 | Concurrent `diff --base HEAD` + `benchmark --base HEAD` | Run both concurrently on same Git repo | Isolated worktrees, both succeed, zero leaked worktrees | Both exit `0`, `git worktree list` = `1` (main repo only) | `0` | **PASS** |

---

## 9. Runtime Compatibility Results

| Runtime | Version | `request` | `batch` | `benchmark` (`ax-sandbox /health`) | Subprocess Exit/IPC Cleanup | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| **Node.js** | `v26.12.1` | PASS | PASS | `14,429 RPS` | PASS | Uses `process.execPath` (`HID-07`) to prevent nvm/volta PATH drift. |
| **Bun** | `1.4.5` | PASS | PASS | `42,010 RPS` | PASS | Native TS loader; availability cached (`HID-04`). |
| **Deno** | `2.9.8` | PASS | PASS | `12,781 RPS` | PASS | Scoped permissions + temp-file IPC verified; availability cached (`HID-04`). |
| **Web Core (`packages/core/src/ax/`)** | Runtime-agnostic | — | — | — | — | Verified `0` matches for `node:*`, `process.`, `Buffer.`, `Bun.`, `Deno.` via ripgrep. |

---

## 10. Performance Baseline & Optimization Results (Phase 4)

All measurements were taken on the same host (Linux `7.3.7-200.fc44.x86_64`, Node `v26.12.1`), using identical workloads (`200ms × 3` samples on `/health`, 5-run median) before and after each isolated optimization.

| Area | Baseline | Bottleneck (Profiled) | Proposed Change | Measured Result | Trade-off |
| --- | --- | --- | --- | --- | --- |
| **Benchmark request hot-loop (`packages/core/src/ax/benchmark.ts`)** | `c=1`: **49,858 RPS**; `c=16`: **67,370 RPS**; CPU: `8,963 ms` user / `230 ms` sys | Micro-profile (15k reqs): per-request `new AbortController()` (+69.3%) + `setTimeout`/`clearTimeout`/`Promise.race` (+34.5%) = **+103.8% overhead** (`131.4 ms` plain vs `267.8 ms` full). | Shared `createWindowWatchdog()` (1 unref'd `setInterval` + 1 `outerSignal` listener per sample window + pre-allocated per-worker slots) + static prebuilt `RequestInit`. | `c=1`: **91,886 RPS (+84.3%)**; `c=16`: **129,956 RPS (+92.9%)**; CPU: `7,038 ms` user (**-21.5%**) / `73 ms` sys (**-68.3%**) at ~2× total requests; `c=64` bounded memory check: `83,409 RPS` (`maxInFlight: 64`); `packages/core/dist/index.js`: **22.38 kB → 22.38 kB (0.00 kB delta)**. | Per-request timeout resolution is quantized to watchdog tick (`min(50ms, max(10ms, timeoutMs/4))`); `AbortController` still created lazily only when `timeoutMs < Infinity` or `outerSignal` aborts. |
| **Latency percentile sorting (`packages/core/src/ax/benchmark-stats.ts`)** | `17.91 ms` (50,000 samples, 20 iters) | `[...latencies].sort((a, b) => a - b)` invoked JS comparator callback on boxed array. | Fused `Float64Array` fill + native numeric `Float64Array.prototype.sort()`. | **3.83 ms (4.68x faster)**; exact R-7 percentile parity verified. | Allocates one contiguous typed array (`8 B × N`, max `800 kB` at 100k cap) instead of a JS Array copy. |
| **Runtime binary availability check (`packages/dev/src/app-entry/runtime-runner.ts`)** | `12.61 ms` per Bun+Deno probe pair | Synchronous `spawnSync('bun', ['--version'])` & `spawnSync('deno', ['--version'])` on every worker run. | In-process Map cache in `isRuntimeAvailable()`. | **`<0.01 ms`** on repeat calls (**12.61 ms saved** per multi-runtime invocation). | Assumes runtime binaries are not installed/uninstalled mid-CLI invocation. |
| **Response body draining (`packages/core/src/ax/benchmark.ts`)** | `123.2 ms` (`getReader()` loop) | Hypothesis tested: `res.arrayBuffer()` might beat `getReader()`. | **REJECTED (not applied).** | `res.arrayBuffer()` measured `127.5 ms` (**3.5% slower**) and retains full body buffer in RAM. | Kept streaming `getReader()` drain (faster + lower peak memory on large bodies). |

---

## 11. Verification Suite Outcomes (Exact Commands & Exit Codes)

| Command | Result Summary | Exit Code |
| --- | --- | --- |
| `pnpm --filter @nextrush/core exec vitest run --coverage` | `47/47` test files, `615/615` tests passed; Stmts `93.82%`, Branches `85.20%` (`>= 85%`), Funcs `93.96%`, Lines `95.25%` | `0` |
| `pnpm --filter @nextrush/dev exec vitest run` | `56/56` test files, `474/474` tests passed | `0` |
| `pnpm verify` | Full 51-package monorepo build + typecheck + tests + `check:coverage` + `pnpm lint` (0 errors) + `validate:bins` + `validate:esm-only` + `validate:manifest-composition` + `validate:package-registry` + `validate:lint-rules` + `validate:build-plugins` + `validate:doc-links` + `validate:bundle-size` + `validate:ax-errors` + `artifacts:ax:check` | `0` |
| `pnpm validate:package-exports` | `41` public packages verified with `publint` + `attw` | `0` |
| `pnpm docs:sync:check` | All targets up to date | `0` |
| `openspec validate --specs` | `23 passed, 0 failed` (historical unrelated warnings in `body-parser` / `core-middleware` untouched per scope) | `0` |

---

## 12. Remaining Defects, Known Limitations & Unverified Areas

1. **Statistical approximations (`AUD-09`, P3 — documented):**
   - `detectTukeyOutliers` returns all `false` when `IQR === 0` (e.g., `[1000, 1000, 1000, 1000, 200]`), whereas jittered `[998, 999, 1001, 1002, 200]` flags `200`. Because `AUD-01` preserves all raw observations in primary metrics and inference, this cannot corrupt verdicts, but `outliersFlagged` can differ between zero-IQR and near-zero-IQR datasets.
   - `welchTTest` computes percentage CI with a fixed baseline denominator `(tCrit * se / |meanA|) * 100` rather than Fieller's theorem / log-ratio CI; accuracy degrades at elevated baseline CV (mitigated by `maxCvPct = 20%` gate).
2. **`wire-loopback` topology (`AUD-06` — disclosed, not replaced):**
   - `wire-loopback` measures a single-process `node:http` ↔ `app.request()` loopback bridge sharing the event loop with client `fetch()`, NOT production `@nextrush/adapter-node` or a separate-process load generator. This is now explicitly disclosed in `environment.wireTopology`, but production HTTP profiling still requires the external load-generator benchmark harness (`packages/benchmarks` / `xray.mjs`).
3. **OS-specific worktree PID start-time checks:**
   - Worktree lock ownership verification was executed on Linux (`/proc/<pid>/stat`). macOS (`ps`) and Windows fallbacks in `git-worktree.ts` were not executed natively on macOS/Windows hosts.
4. **Watchdog timeout granularity:**
   - The shared window watchdog in `benchmark.ts` checks per-request timeouts on a coarse interval (`min(50ms, max(10ms, timeoutMs / 4))`) to achieve the +84–93% throughput win; sub-10ms per-request benchmark timeouts will trigger on the ~10ms boundary.

---

## 13. Changed Public Contracts & Documentation

All type changes in `@nextrush/types` (`packages/types/src/ax.ts`) are **strictly additive** (backward-compatible for existing consumers):
- `BenchmarkFilteredStats` interface + `BenchmarkRouteResult.filtered?: BenchmarkFilteredStats` (`AUD-01`).
- `BenchmarkQuality.outliersFlagged: number` (`AUD-01`).
- `BenchmarkSample.maxInFlight?: number` and `BenchmarkRouteResult.maxInFlight?: number` (`AUD-02`).
- `BenchmarkLatencyQuality.totalObservations?: number` and `aggregation?: 'single-run' | 'median-of-runs'` (`AUD-04`).
- `BenchmarkMemoryStats.boundary`, `warmupHeapDeltaBytes?`, `warmupRssDeltaBytes?`, `note?` and `BenchmarkWireTopology` on `BenchmarkEnvironment.wireTopology?` (`AUD-06`).
- CLI additions: `nextrush doctor --env --clean-worktrees` (`AUD-08`), structured error codes `NR_REQUEST_TIMEOUT` (`504`, `HID-11`), `NR_BENCH_SAVE_FAILED` (`HID-06`), and `NR_ENTRY_OUTSIDE_REPO` (`HID-10`).
- OpenSpec specs `openspec/specs/agent-experience/spec.md` and `openspec/specs/dev-tooling/spec.md` validate cleanly (`openspec validate --specs`: `23 passed, 0 failed`).

---

## 14. Exact Git Working-Tree Status & Recommended Next Actions

### Git Working-Tree Status (`git status --short --branch`)

Pre-existing user changes (`D .agents/skills/nextrush` and `?? .agents/nextrush`) were preserved untouched. Zero commits, pushes, tags, or publishes were performed.

```text
## feat/ax-first-platform...origin/feat/ax-first-platform [ahead 3]
 D .agents/skills/nextrush
 M AGENTS.md
 M openspec/specs/agent-experience/spec.md
 M openspec/specs/dev-tooling/spec.md
 M packages/core/src/__tests__/ax-engine.test.ts
 M packages/core/src/ax.ts
 M packages/core/src/ax/capabilities.ts
 M packages/core/src/ax/runtime.ts
 M packages/dev/src/app-entry/load-app-entry.ts
 M packages/dev/src/cli.ts
 M packages/dev/src/commands/app-ax.ts
 M packages/dev/src/commands/ax-args.ts
 M packages/dev/src/commands/ax-catalog.ts
 M packages/dev/src/commands/ax-commands.ts
 M packages/dev/src/commands/ax-gate.ts
 M packages/dev/src/commands/ax-result.ts
 M packages/dev/src/commands/ax-runtime.ts
 M packages/dev/src/commands/ax-target.ts
 M packages/dev/src/commands/doctor.ts
 M packages/dev/src/output/cli-output.ts
 M packages/dev/src/output/plain-text.ts
 M packages/dev/src/project/doctor-env.ts
 M packages/dev/tsdown.config.ts
 M packages/types/src/ax.ts
 M packages/types/src/index.ts
?? .agents/nextrush
?? .changeset/ax-cli-benchmark-v2.md
?? packages/core/src/__tests__/ax-benchmark.test.ts
?? packages/core/src/ax/benchmark-stats.ts
?? packages/core/src/ax/benchmark.ts
?? packages/core/src/ax/cookie-jar.ts
?? packages/dev/src/__tests__/ax-benchmark-cli.test.ts
?? packages/dev/src/__tests__/cli-stream-separation.test.ts
?? packages/dev/src/__tests__/git-worktree.test.ts
?? packages/dev/src/app-entry/ax-worker.ts
?? packages/dev/src/app-entry/runtime-runner.ts
?? packages/dev/src/app-entry/subprocess-ipc.ts
?? packages/dev/src/commands/ax-benchmark.ts
?? packages/dev/src/commands/git-worktree.ts
?? report/ax-cli-benchmark-v2-final-audit.md
?? report/ax-cli-benchmark-v2-remediation-report.md
```

### Recommended Next Actions for Maintainer Review

1. **Conduct independent final re-audit** against this remediation report (`AUD-01`–`AUD-10` + `HID-01`–`HID-11`), specifically inspecting `packages/core/src/ax/benchmark.ts`, `packages/dev/src/commands/ax-gate.ts`, `packages/dev/src/commands/ax-benchmark.ts`, `packages/dev/src/commands/git-worktree.ts`, and `packages/dev/src/app-entry/ax-worker.ts`.
2. **Decide on OpenSpec delta sync** for the new additive contract fields (`BenchmarkFilteredStats`, `maxInFlight`, `BenchmarkWireTopology`, `doctor --env --clean-worktrees`, `NR_REQUEST_TIMEOUT`) if they should be captured in `openspec/specs/agent-experience/spec.md` and `openspec/specs/dev-tooling/spec.md` before final merge.
3. **Evaluate macOS/Windows CI coverage** for `git-worktree.ts` PID start-time verification.
4. **Stage and split commits cleanly** (keeping `.agents/skills/nextrush` / `.agents/nextrush` separate from AX CLI & Benchmark v2 changes) once the maintainer's separate final review approves the diff.
