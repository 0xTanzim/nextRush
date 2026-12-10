# NextRush v2 — Final Independent Implementation Audit (AX CLI & Benchmark v2)

**Date:** 2026-12-10  
**Branch:** `feat/ax-first-platform` (HEAD `8d246d79`, uncommitted AX CLI & Benchmark v2 changes in working tree)  
**Environment:** Linux `7.3.7-200.fc44.x86_64`, Node `v26.12.1`, Bun `1.4.5`, pnpm `12.23.0`  
**Audit Mode:** Independent read-only source inspection + fresh adversarial execution (no product features added; no refactoring; no commits/pushes/publishes)  
**Release Readiness Verdict:** **NO-GO (HOLD PENDING P1 FIXES)**

---

## 1. Executive Summary & Release Readiness Verdict

This report documents an independent adversarial audit of the **AX CLI & Benchmark v2** implementation against its statistical, measurement, Git/worktree, and agent-workflow contracts. All findings below were independently reproduced against the live source tree and built CLI artifacts (`packages/core/src/ax/*`, `packages/dev/src/*`, `packages/dev/bin/nextrush.js`, `examples/ax-sandbox/`). No results were carried forward from prior implementation reports.

### Summary of Confirmed Findings

| ID | Severity | Area | Summary | Primary File(s) |
| --- | --- | --- | --- | --- |
| `AUD-01` | **P1 (Blocker)** | Statistical / Outliers | Tukey outliers are silently dropped from primary reported throughput/variance (`rps`, `meanRps`, `stddevRps`, `withinProcessCvPct`) with no raw unfiltered summary metrics; a route with `42.59%` raw CV reports `0.18%` CV and `confidence: "moderate"`. Sample-window inference also drops outliers below `minUnitCount = 5`. | `packages/core/src/ax/benchmark.ts:542-554, 1078-1085` |
| `AUD-02` | **P1 (Blocker)** | Measurement / Concurrency | `connections > 1` is unimplemented: `benchmark()` and `--wire` (default `connections = 16`) record `connections` in `config` and `comparabilityKey`, yet execute a strictly sequential 1-in-flight `while { await }` loop (`49.14 RPS` for both `c=1` and `c=16` on a `20ms` route; `2,924` vs `2,780 RPS` on `wire-loopback`). | `packages/core/src/ax/benchmark.ts:341, 460-509`; `packages/dev/src/app-entry/ax-worker.ts:184, 220` |
| `AUD-03` | **P1 (Blocker)** | Agent Workflow / Gate | `INSUFFICIENT_DATA` becomes a **passing** performance gate (`stages.benchmark.status: "PASS"`) when `--quick --allow-quick-bench` are passed to `nextrush check`. | `packages/dev/src/commands/ax-gate.ts:679-684` |
| `AUD-04` | **P2** | Statistical / Aggregation | `aggregateProcessRuns()` sums `totalRequests` across runs for `latencyQuality.observations` while taking the median of per-run `p99Ms`, falsely marking `p99` reliable (`1,200 >= 1,000`) when each run only observed `400` requests. Also retains only run 0 in top-level `route.samples` and bypasses `opts.quickMode` / `opts.maxCvPct` when `runs.length === 1`. | `packages/core/src/ax/benchmark.ts:696-698, 766, 783-793, 849, 1138` |
| `AUD-05` | **P2** | Statistical / Validation | `validateBenchmarkReport()` accepts missing `routes[i].statusCodes`, causing an uncaught `TypeError` crash in `compareBenchmarks()` (`benchmark.ts:1048`). It also accepts `NaN`/`Infinity` in secondary fields (`latency.p95Ms`, `processRuns[i].meanRps`, `quality.withinProcessCvPct`), and `compareBenchmarks()` trusts JSON `quality.cvPct` instead of recomputing CV from `beforeValues`/`afterValues`. | `packages/core/src/ax/benchmark.ts:911-998, 1048, 1136-1161` |
| `AUD-06` | **P2** | Measurement Boundaries | `wire-loopback` runs a custom `node:http` -> `app.request()` -> `ReadableStream` bridge in the **same single worker process** as client `fetch()` (not `@nextrush/adapter-node`). `MemoryProbe` samples **before warmup** (`reqCount=0`), mixing JIT/cold-start and latency-reservoir allocations into `heapDeltaBytes` (`+64.8 MiB`) and `rssDeltaBytes` (`+134.2 MiB`). | `packages/dev/src/app-entry/ax-worker.ts:95-145, 208-215`; `packages/core/src/ax/benchmark.ts:201-263, 400, 531` |
| `AUD-07` | **P2** | Git / `diff --base` | Header-only response changes emit `headersChanged: true` inside `responseDiffs`, but top-level `changed` reports `false` because `hasBreakingResponseDiff` checks only `statusChanged || bodyChanged`. Dirty lockfiles fail `diff --base` with `NR_LOCKFILE_DIVERGED` (`409`) prior to inspecting app diffs. | `packages/dev/src/commands/ax-gate.ts:363-379, 454-460` |
| `AUD-08` | **P2** | Worktree Recovery | (a) Quarantined `.corrupt-*` directories are hidden from `listStaleWorktrees()` and `doctor --env` due to dot-prefix filtering; (b) directories left by a crash before `worktree.json` is written are permanently invisible to listing and sweep; (c) `doctor --env` recommends `git worktree prune` (`expectedOutcome: "Stale worktree warnings are cleared."`), which does **not** remove stale `/tmp/nextrush-worktrees/...` directories; (d) `unlinkSymlinkIfPresent` skips dangling symlinks (`existsSync` returns `false`), and stale sweep omits sub-package `node_modules` symlinks. | `packages/dev/src/commands/git-worktree.ts:323, 331, 363, 441, 450, 472`; `packages/dev/src/project/doctor-env.ts:68-73` |
| `AUD-09` | **P3** | Statistical Edge Cases | `detectTukeyOutliers` skips when `IQR === 0` (`[1000, 1000, 1000, 1000, 200]` flags 0 outliers vs `[998, 999, 1001, 1002, 200]` flagging `200`). `welchTTest` uses a fixed-baseline-denominator CI `(tCrit * se / |meanA|) * 100` rather than Fieller's theorem / log-ratio CI. `welchTTest([0x5], [10x5])` returns `Infinity` (caught downstream in `compareBenchmarks`). | `packages/core/src/ax/benchmark-stats.ts:114-129, 288-298` |
| `AUD-10` | **P3** | Receipt Accuracy | `check` receipt `summary.fail` double-counts `doctor` (`doctor` + `doctor:NR_DI_SCOPE_BUBBLED` = `fail: 2` for 1 failing stage). `workingTree.excluded` claims gitignored files are excluded even though live working-tree execution loads imported gitignored files on disk. | `packages/dev/src/commands/ax-gate.ts:138-145, 535-565` |

### Release Readiness Verdict: **NO-GO (HOLD PENDING P1 FIXES)**

The implementation has strong foundations—clean Web-portable core (`0` runtime-specific imports in `packages/core/src/ax/`), single-line JSON stdout separation, real live working-tree execution for `diff --base`, PID-start-time worktree locking, and passing unit suites (`@nextrush/core`: `608/608`, `@nextrush/dev`: `469/469`).

However, **release is blocked** until the three **P1** defects are resolved:
1. **`AUD-01`:** Preserve raw unfiltered observations as primary reported evidence (or report raw alongside Tukey-filtered metrics without collapsing `cvPct` / `confidence` or silently dropping outliers from primary metrics and sample-window inference).
2. **`AUD-02`:** Either implement true concurrent in-flight request execution (`connections > 1` worker pool) or explicitly reject/cap `connections > 1` rather than reporting `connections: 16` while executing sequentially.
3. **`AUD-03`:** Remove the `!(quickMode && args.allowQuickBench)` exemption on `verdict === 'INSUFFICIENT_DATA'` so `INSUFFICIENT_DATA` can **never** yield `stages.benchmark.status: "PASS"`.

---

## 2. Statistical Correctness Audit

### 2.1 Code Inspection Summary

- **Tukey IQR (`packages/core/src/ax/benchmark-stats.ts:114-129`):** Requires `values.length >= 4`, computes `Q1 = percentileR7(sorted, 0.25)`, `Q3 = percentileR7(sorted, 0.75)`, `IQR = Q3 - Q1`, fences `[Q1 - 1.5*IQR, Q3 + 1.5*IQR]`. If `IQR <= 0`, returns all `false`.
- **Raw vs Filtered (`packages/core/src/ax/benchmark.ts:542-554`):**
  - `effectiveRps` drops all samples flagged `outlier: true` whenever `nonOutlierRps.length >= 2`.
  - Primary reported `route.rps` (median), `route.meanRps`, `route.stddevRps`, and `route.quality.withinProcessCvPct` are **all computed from `effectiveRps`**, NOT raw observations. Raw unfiltered RPS/mean/CV are **not** reported on the route object (outliers remain only inside `route.samples[]` with `outlier: true` and count `quality.outliersDropped`).
  - **Contract violation (`AUD-01`):** Outliers ARE silently discarded from the primary reported throughput and variance metrics. In `selectInferenceSamples()` (`benchmark.ts:1078-1085`), `sample-windows` mode also filters out `s.outlier` before Welch's t-test, shrinking 5 collected windows down to 4 (`< minUnitCount = 5`) and producing `INSUFFICIENT_DATA`.
- **p99 Calculation & Reservoir Sampling (`benchmark.ts:189-199`, `benchmark-stats.ts:3-74`):**
  - Uses linear R-7 interpolation (`percentileR7`) with uniform Algorithm R reservoir sampling capped at `MAX_LATENCY_RESERVOIR = 100_000` per route (`sampleLatencies` also capped per sample).
  - Reliability thresholds: `p50 >= 50`, `p75 >= 100`, `p95 >= 500`, `p99 >= 1,000`.
  - **Defect (`AUD-04`):** In `aggregateProcessRuns()` (`benchmark.ts:783-793`), `p99Ms` is computed as `median(perRunP99Ms)`, while `latencyQuality.observations` sums `totalRequests` across all runs (`400 * 3 = 1,200 >= 1,000`). This falsely promotes `reliable.p99 = true` and `p99Comparable = true` even when no individual run met the 1,000-observation floor.
- **Process-Level vs Sample-Level Aggregation (`benchmark.ts:694-855, 1072-1091`):**
  - When `processRuns.length >= 3` on both sides, `compareBenchmarks` uses `unit = 'process-runs'` (`medianRps` per process run, `minUnitCount = 3`).
  - Otherwise it falls back to `unit = 'sample-windows'` (`samples[].rps` with outliers excluded, `minUnitCount = 5`).
  - **Defect (`AUD-04`):** `aggregateProcessRuns([singleRun], { quickMode: true })` returns `runs[0]` verbatim (`line 696: if (runs.length === 1) return first;`) without propagating `opts.quickMode` or `opts.maxCvPct`.
- **Welch's t-test & Confidence Intervals (`benchmark-stats.ts:239-299`):**
  - Implements two-tailed Welch's t-test with Welch–Satterthwaite degrees of freedom and regularized incomplete beta function CDF (`studentTCdf`).
  - Zero-variance handling: equal means -> `pValue = 1, deltaPct = 0, ci95 = [0, 0]`; unequal means -> `pValue = 0, ci95 = [deltaPct, deltaPct]`.
  - **Limitation (`AUD-09`):** Percentage CI uses `marginPct = ((tCrit * se) / Math.abs(meanA)) * 100`, treating `meanA` as fixed rather than random (Fieller's theorem / log-ratio CI diverges when baseline CV is elevated).
- **Verdict Boundaries (`benchmark.ts:1133-1208`):**
  1. Status/error regression (`errorRate` crossed `maxErrorRate` or 2xx disappeared) -> `REGRESSION` (checked first, even before comparability/quality).
  2. `(!comparable && !forceCompare) || lowQuality` -> `INSUFFICIENT_DATA` (`lowQuality` checks `confidence === 'insufficient'`, `cvPct > maxCvPct (20)`, `totalRequests === 0`, `values.length < minUnitCount`, non-finite `deltaPct`/`ci95`, `bRoute.rps <= 0`).
  3. `deltaPct < 0 && pValue < alpha (0.05) && |deltaPct| >= practicalThresholdPct && ci95[1] < 0` -> `REGRESSION`, where `practicalThresholdPct = Math.max(thresholdPct, 2 * Math.hypot(cvA, cvB))`.
  4. `deltaPct > 0 && pValue < alpha && deltaPct >= practicalThresholdPct && ci95[0] > 0` -> `IMPROVED`.
  5. `ci95[0] >= -thresholdPct && ci95[1] <= thresholdPct` -> `UNCHANGED`.
  6. Otherwise -> `NOISE`.

### 2.2 Deterministic Synthetic Dataset Results

Executed directly against `packages/core/src/ax/benchmark-stats.ts` and `packages/core/src/ax/benchmark.ts` via Bun `1.4.5`:

| Scenario | Input Dataset | Observed Output | Audit Assessment |
| --- | --- | --- | --- |
| Zero variance (equal) | `[1000×5]` vs `[1000×5]` | `deltaPct: 0, pValue: 1, df: 8, ci95: [0, 0]` | PASS |
| Zero variance (unequal) | `[1000×5]` vs `[800×5]` | `deltaPct: -20, pValue: 0, df: 8, ci95: [-20, -20]` | PASS |
| Zero variance (`-0.1%`) | `[1000×5]` vs `[999×5]` | `deltaPct: -0.1, pValue: 0, df: 8, ci95: [-0.1, -0.1]` | PASS |
| Baseline mean `0` | `[0×5]` vs `[10×5]` | `welchTTest`: `deltaPct: Infinity, ci95: [Infinity, Infinity]`; `compareBenchmarks`: `INSUFFICIENT_DATA` | PASS (guarded in `compareBenchmarks`; note raw `Infinity` in helper) |
| Highly skewed | `[100,102,105,110,115,130,200,500,2000,10000]` | Tukey flags indices `8, 9` (`2000, 10000`); raw `mean=1336.2, median=122.5, cv=232.03%` | PASS for detection; FAIL if dropped from primary metrics (`AUD-01`) |
| Extreme outlier (identical base, `IQR=0`) | `[1000, 1000, 1000, 1000, 200]` & `[1000×4, 50000]` | Tukey flags **0** outliers (`IQR=0`); raw `cv=42.59%` / `202.90%` | NOTE (`AUD-09`): inconsistent with jittered case |
| Extreme outlier (jittered base) | `[998, 999, 1001, 1002, 200]` | Tukey flags `200` (`true`). **Raw:** `mean=840, median=999, cv=42.59%`. **Filtered:** `mean=1000, median=1000, cv=0.18%`. Sample-window `compareBenchmarks`: **`INSUFFICIENT_DATA`** (4 < 5) | **FAIL (`AUD-01`)**: primary metrics silently discard outlier & collapse CV `42.59% -> 0.18%` |
| Unequal sample counts | `nA=3 [1000,1010,990]` vs `nB=5 [850,860,840,855,845]` | `deltaPct: -15, pValue: 6.42e-5, df: 3.53, ci95: [-16.98, -13.02]` | PASS |
| Unequal sample counts (`nA=1`) | `[1000]` vs `[800×5]` | `deltaPct: NaN, pValue: 1, df: 0, ci95: [-Infinity, Infinity]` | PASS (triggers `INSUFFICIENT_DATA`) |
| Verdict 1: `REGRESSION` | `[1000,1002,998]` vs `[850,852,848]` | `REGRESSION`, `p = 8.42e-8` | PASS |
| Verdict 2: `IMPROVED` | `[1000,1002,998]` vs `[1150,1152,1148]` | `IMPROVED`, `p = 8.42e-8` | PASS |
| Verdict 3: `UNCHANGED` | `[1000,1005,995]` vs `[1010,1015,1005]` | `UNCHANGED`, `p = 0.0705` (CI within `[-10%, +10%]`) | PASS |
| Verdict 4: `NOISE` | `[900,1000,1100]` vs `[790,880,970]` | `NOISE`, `p = 0.1980` | PASS |
| Verdict 5: `INSUFFICIENT_DATA` | 2 process runs + 3 sample windows | `INSUFFICIENT_DATA` | PASS |
| Threshold boundaries | Zero-var `-10.00%`, `-9.99%`, `+10.00%` | `-10.00% -> REGRESSION`, `-9.99% -> UNCHANGED`, `+10.00% -> IMPROVED` | PASS |
| CV gate boundary | `cvPct=20.0` vs `cvPct=20.01` (`-20%` delta) | `20.0 -> NOISE` (`practicalThresholdPct = 2*hypot(20,20) = 56.57%`), `20.01 -> INSUFFICIENT_DATA` | PASS |
| Tampered JSON `quality.cvPct` | `processRuns: [500, 1000, 1500]` (true `CV=50%`) with `quality.cvPct: 0` | `compareBenchmarks` accepted & returned **`NOISE`** instead of `INSUFFICIENT_DATA` | **FAIL (`AUD-05`)** |
| Missing `routes[0].statusCodes` | `delete r.routes[0].statusCodes` | `validateBenchmarkReport`: **ACCEPTED**; `compareBenchmarks`: **uncaught `TypeError` crash** (`benchmark.ts:1048`) | **FAIL (`AUD-05`)** |
| Non-finite secondary fields | `latency.p95Ms = NaN`, `processRuns[0].meanRps = NaN`, `withinProcessCvPct = Infinity` | `validateBenchmarkReport`: **ACCEPTED** (no error) | **FAIL (`AUD-05`)** |
| Invalid primary fields | `meanRps = -50`, `samples[0].rps = NaN`, `processRuns[1].medianRps = NaN`, `routes[0].rps = -1` | `validateBenchmarkReport`: **REJECTED** (`NR_BENCH_INVALID_BASELINE`) | PASS |
| Missing process run (2 of 3) | Route present in 2 of 3 runs | `processRepetitions: 2, confidence: "insufficient", releaseGateEligible: false` | PASS |
| `p99` observation inflation | 3 runs × 400 obs each (`aggregateProcessRuns`) | `latencyQuality: { observations: 1200, reliable: { p99: true } }` despite 400 obs/run | **FAIL (`AUD-04`)** |
| Single-run `quickMode` | `aggregateProcessRuns([run], { quickMode: true })` | Returns `config.quickMode: false, reliable: true` (options ignored) | **FAIL (`AUD-04`)** |

---

## 3. Measurement Correctness & Execution-Mode Definitions

### 3.1 Exact Execution-Mode Measurement Definitions

| Mode | Entry Point & Transport | What Is Measured | Overheads Included | Overheads Excluded |
| --- | --- | --- | --- | --- |
| `inproc-loaded` | Direct `benchmark(app, opts)` call in caller's already-loaded process (`packages/core/src/ax/benchmark.ts`). Invokes `app.fetch(new Request(url, init))` directly. | In-process Web Fetch routing, middleware, handler execution, response serialization, and body draining. | Per-request `new Request(...)` allocation, `AbortController` + `setTimeout` + `Promise.race` + `clearTimeout` harness (included in RPS window; `started = performance.now()` starts after timer setup so latency excludes setup), response body stream drain (`reader.read()`), reservoir insertion (`allLatencies` + `sampleLatencies`). | Process startup/cold JIT, TCP/loopback sockets, HTTP/1.1 parsing/serialization, native adapter (`@nextrush/adapter-node`) socket handling, multi-connection concurrency. |
| `inproc-fresh-process` | `nextrush benchmark` (default CLI mode) spawns an isolated worker subprocess (`packages/dev/src/app-entry/ax-worker.ts`) via `runtime-runner.ts` + temp-file IPC (`subprocess-ipc.ts`). Worker loads the user entry fresh and calls `benchmark(app, opts)` with `app.fetch`. | Same in-process `app.fetch` lifecycle as `inproc-loaded`, isolated per process run (`--runs N`) to capture between-process JIT/layout variance. | Everything in `inproc-loaded` (harness + `Request` + body drain + reservoir). Process spawn & module-load cost occur **outside** the benchmark timing windows (prior to `benchmark()`), though `MemoryProbe` captures post-load pre-warmup to post-sample delta. | TCP/loopback sockets, HTTP/1.1 wire framing, native runtime adapter (`@nextrush/adapter-node`), multi-connection concurrency. |
| `wire-loopback` | `nextrush benchmark --wire` spawns a worker subprocess (`ax-worker.ts:95-145, 205-225`) that starts a **custom `node:http` server** on `127.0.0.1:0` in the **same worker process** and sends requests to it via global `fetch()` (`undici` on Node). | Full single-process loopback HTTP/1.1 round-trip through a custom `node:http` <-> Web `app.request()` bridge. **Does NOT exercise `@nextrush/adapter-node`'s production `NodeContext` fast path.** | Client `fetch()` (undici HTTP/1.1 client), kernel loopback TCP, `node:http` server parsing, `IncomingMessage` -> `app.request()` Web `Request` bridging, handler execution, `ReadableStream.getReader()` -> `ServerResponse.write()` streaming bridge, client response drain, AND client/server event-loop contention within one process/thread. | Separate-process client/server isolation, production `@nextrush/adapter-node` direct socket handler, TLS, real network latency, and **actual concurrent connections** (`AUD-02`: `connections` is ignored in the loop). |

### 3.2 Empirical Measurement Verification Results

Measured on `examples/ax-sandbox` (`GET /health`, `warmup=50ms`, `duration=150ms`, `samples=5`, `minRequests=50`) and synthetic probe apps:

| Probe | Command / Configuration | Observed Measurement | Verdict |
| --- | --- | --- | --- |
| `inproc-loaded` (Bun direct) | `benchmark(sandboxApp, ...)` | `65,175 RPS`, `p50: 0.0081 ms`, `p99: 0.0327 ms`, `51,675 reqs` | Verified |
| `inproc-fresh-process` (Node CLI) | `nextrush benchmark --quick -P /health --duration 150 --warmup 50 --min-requests 50 --samples 5` | `26,330 RPS`, `p50: 0.0276 ms`, `p99: 0.0716 ms`, `19,362 reqs`, `heapDelta: +64.77 MiB`, `rssDelta: +134.20 MiB` | Verified (`AUD-06` confirms huge pre-warmup memory delta) |
| `wire-loopback` (`c=1`, Node CLI) | Same + `--wire --connections 1` | `2,924 RPS`, `p50: 0.3202 ms`, `p99: 1.1963 ms`, `1,953 reqs` | Verified (~9× slower than `inproc-fresh-process` due to loopback + `node:http`/`app.request` bridge) |
| `wire-loopback` (`c=16`, Node CLI) | Same + `--wire --connections 16` | **`2,780 RPS`**, `p50: 0.2998 ms`, `p99: 1.2795 ms`, `config.connections: 16` | **FAIL (`AUD-02`)**: strictly sequential despite `connections: 16` |
| Synthetic 20ms route (`c=1` vs `c=16`) | `benchmark(delayApp, { connections: 1 | 16 })` | `c=1`: **`49.14 RPS`** (`p50: 20.29 ms`); `c=16`: **`49.14 RPS`** (`p50: 20.25 ms`) | **FAIL (`AUD-02`)**: 100% sequential (`1 / 0.020s ≈ 49 RPS`, expected `~800 RPS` at `c=16`) |
| Body draining (> 1 MiB) | `1.5 MiB` body with `maxResponseBodyBytes: 1 MiB` | `totalRequests: 163`, `errors: 0`, `truncatedResponses` field tracked, stream cleanly cancelled after cap | PASS |
| `MemoryProbe` boundaries | Instrumented `memoryProbe.sample()` + request counter | Invocation order: `memoryProbe.sample(reqCount=0)` -> `first-request-during-warmup` -> `memoryProbe.sample(reqCount=4946)` | **FINDING (`AUD-06`)**: sampled before warmup, not before measured windows |
| Streaming: `first-chunk` | `text/event-stream` (`chunk1` immediate, `chunk2` +80ms) | `totalRequests: 3,228`, `p50: 0.01 ms`, `errors: 0`, `fullStreamRead: 0` (reads first chunk and cancels stream) | PASS (measures TTFB/first-chunk only, never full stream) |
| Streaming: `skip` | Same SSE route | `routes: []` (route skipped) | PASS |
| Streaming: `error` | Same SSE route | `totalRequests: 5,964`, `errors: 5,964`, `p50: 0 ms` (marks every request errored rather than failing fast) | PASS (matches error-counting design; note high request spin) |
| Per-request timeout | `requestTimeoutMs: 25` on `120ms` handler | `totalRequests: 6, timeouts: 6, errors: 6, errorRate: 1.0` | PASS |
| Mid-run `AbortSignal` | `ac.abort()` at `70ms` on `500ms×5` run | Clean early stop: `samplesCompleted: 1, totalRequests: 3, errors: 0, timeouts: 0` | PASS (note: if handler throws `AbortError` mid-request, `executeSingleRequest` counts that partial request as `errored: true`) |

---

## 4. Git Working-Tree & Worktree Verification

Executed in an isolated temporary Git repository with real NextRush entrypoints and `packages/dev/src/commands/git-worktree.ts` / `packages/dev/src/project/doctor-env.ts`:

### 4.1 `diff --base HEAD` Working-Tree Coverage

| Test Case | Setup | Observed Result | Verdict |
| --- | --- | --- | --- |
| Live working tree (staged + unstaged + deleted + untracked) | Staged `src/staged-route.ts` (`GET /staged`), unstaged edit to `src/index.ts`, deleted `src/deleted-helper.ts` + removed `GET /removed`, untracked `src/untracked-helper.ts` imported by `src/index.ts` | `ok: true, changed: true`, `routes.added: ["GET /staged"]`, `routes.removed: ["GET /removed"]`, `responseDiffs[0]` captured `/health` body change `"from-deleted-helper" -> "from-untracked-file"`, `workingTree: { dirty: true, modifiedCount: 1, untrackedCount: 2, stagedCount: 1, deletedCount: 1, renamedCount: 0 }` | **PASS** — no dirty source changes were silently excluded |
| Header-only response change | Modified `x-audit: "v1"` -> `"v2"` on `GET /header-only` with identical status & JSON body | `ok: true`, `responseDiffs[0]: { path: "/header-only", headersChanged: true, bodyChanged: false, statusChanged: false }`, **top-level `changed: false`** | **FAIL (`AUD-07`)** |
| Dirty lockfile (`pnpm-lock.yaml`) | Appended comment to `pnpm-lock.yaml` | Exited `1` with `NR_LOCKFILE_DIVERGED` (`409`) before probing live working tree | **FINDING (`AUD-07`)**: lockfile guard short-circuits `diff --base` |

### 4.2 Worktree Concurrency, Recovery & Diagnostics

| Test Case | Setup | Observed Result | Verdict |
| --- | --- | --- | --- |
| Concurrent worktrees | 6 parallel `withGitWorktree(repo, "HEAD", ...)` calls with staggered async delays | All 6 succeeded (`["0:true","1:true","2:true","3:true","4:true","5:true"]`); `0` registry entries remaining after cleanup | **PASS** |
| Interrupted cleanup (dead PID orphan) | Synthetic `orphan-dead-pid` with `pid: 9999999`, `processStartTime: "linux:1"` | Detected by `listStaleWorktrees()` (`kind: "stale"`) and removed by `sweepStaleWorktrees()` (`cleaned: ["orphan-dead-pid"]`) | **PASS** |
| Corrupted manifest quarantine | Synthetic `corrupt-entry/worktree.json` containing `"{broken json"` | Detected before sweep (`kind: "corrupt"`), quarantined to `.corrupt-corrupt-entry-<ts>` with `NR_WORKTREE_CORRUPT_MANIFEST`; **HOWEVER**, `listStaleWorktrees()` returns `[]` afterward because `.`-prefixed directories are skipped | **PARTIAL / FAIL (`AUD-08`)** |
| Crash before manifest write | Synthetic `crash-before-manifest/owner.lock` (no `worktree.json`) | Ignored by BOTH `listStaleWorktrees()` and `sweepStaleWorktrees()`; remained permanently on disk | **FAIL (`AUD-08`)** |
| `doctor --env` recovery diagnostics | Stale worktree in default `/tmp/nextrush-worktrees/<hash>/` | `doctor --env` reported `NR_WORKTREE_STALE` with `next[0].argv = ["git", "worktree", "prune"]` and `expectedOutcome: "Stale worktree warnings are cleared."`. Executing `git worktree prune` and re-running `doctor --env` **still reported the exact same `NR_WORKTREE_STALE` warning** | **FAIL (`AUD-08`)** |

---

## 5. Agent Workflow Verification (`examples/ax-sandbox/`)

Executed the full end-to-end CLI pipeline against `examples/ax-sandbox/` using `node packages/dev/bin/nextrush.js`:

| Stage | Command | Exit | Machine-Readable Single-Line JSON | Observed Result & Receipt Assessment |
| --- | --- | --- | --- | --- |
| 1. `routes` | `nextrush routes` | `0` | Yes (`stdout` single-line JSON, `0` noise) | `ok: true`, `10` routes discovered. |
| 2. `snapshot --jsonl` | `nextrush snapshot --probe-get --jsonl` | `0` | Yes (`6` valid JSONL lines on `stdout`, `0` stderr bytes) | Emitted 6 `GET` probe steps (`/api/v1/orders`, `/health`, `/api/v1/events`, `/api/v1/stream/items`, `/api/v1/admin/metrics`, `/__nextrush_nonexistent_probe__`). |
| 3. `batch -` | `... \| nextrush batch -` | `0` | Yes (`singleLine: true`) | `ok: true`, `summary: { total: 6, passed: 6, failed: 0 }`; accurately matched `200`, `401` (`SANDBOX_AUTH_REQUIRED`), `404`, SSE, and NDJSON responses. |
| 4. `diff --base HEAD` | `nextrush diff --base HEAD` | `0` | Yes (`singleLine: true`) | `ok: true`, `changed: false`, accurate `workingTree` dirty counts. |
| 5. `benchmark` | `nextrush benchmark --quick -P /health --duration 80 --warmup 30 --min-requests 20 --samples 5` | `0` | Yes (`singleLine: true`) | `ok: true`, `mode: "inproc-fresh-process"`, `27,803 RPS`, `confidence: "moderate"`, `releaseGateEligible: false`. Emitted valid structured `next[0]` (`argv: ["nextrush","benchmark","--runs","3","--save",".nextrush-baseline.json"]`, `safety: "local-write"`, `requiresConfirmation: true`). |
| 6a. `check` (no `--bench`) | `nextrush check --base HEAD` | `1` | Yes (`singleLine: true`) | `NR_CHECK_FAILED` (`409`). Stages accurately reported: `doctor: FAIL` (`NR_DI_SCOPE_BUBBLED`), `lockfile: PASS`, `batch: SKIPPED ("--batch not specified")`, `benchmark: SKIPPED ("--bench not specified")`. Valid structured `next[0]` (`["nextrush","doctor"]`). Note `summary.fail: 2` double-counts `doctor` (`AUD-10`). |
| 6b. `check --bench --quick` | `nextrush check --base HEAD --bench --quick -P /health ...` | `1` | Yes (`singleLine: true`) | `stages.benchmark`: `status: "FAIL"`, `quality.verdict: "INSUFFICIENT_DATA"`, reason: quick mode ineligible. Emitted structured `next[]` including `rerun-higher-confidence` (`argv: ["nextrush","benchmark","--runs","5","--samples","7"]`). |
| 6c. `check --bench --quick --allow-quick-bench` | `nextrush check --base HEAD --bench --quick --allow-quick-bench -P /health ...` | `1` (only due to `doctor`) | Yes (`singleLine: true`) | **CRITICAL GATE FAILURE (`AUD-03`):** `stages.benchmark` reported **`"status": "PASS"`** with **`"quality": { "verdict": "INSUFFICIENT_DATA", "quickMode": true, "releaseGateEligible": false }`**! On any app whose `doctor` stage passes, `INSUFFICIENT_DATA` would exit `0` and pass the performance gate. |

---

## 6. Final Repository Review

- **Working Tree & Staged Diff (`git status --short --branch`, `git diff --cached --stat`, `git diff --stat`):**
  - **Staged changes:** `0` files staged (`git diff --cached --stat` is empty).
  - **Unstaged working tree:** `23` modified tracked files (`+1,868 / -162` lines) plus `13` untracked implementation/test/changeset files (`packages/core/src/ax/benchmark*.ts`, `cookie-jar.ts`, `packages/dev/src/commands/ax-benchmark.ts`, `git-worktree.ts`, `packages/dev/src/app-entry/ax-worker.ts`, `runtime-runner.ts`, `subprocess-ipc.ts`, test suites, and `.changeset/ax-cli-benchmark-v2.md`).
- **Pre-existing `.agents/` Changes Preserved:** Verified via `git status --short -- .agents`:
  - ` D .agents/skills/nextrush`
  - `?? .agents/nextrush`
  Both remain completely untouched.
- **Playbook Version Mismatch Resolved:**
  - `.playbook/PLAYBOOK.md` line 1 and `.playbook/VERSION` both declare `8.2.0`, whereas `AGENTS.md` `<playbook_routing>` still referenced `8.1.0`.
  - Updated `AGENTS.md` lines `328` and `335` from `8.1.0` to `8.2.0` so routing matches the installed local playbook.
- **Historical OpenSpec Warnings:** Left untouched as instructed.
- **Architecture & Code Hygiene Checks:**
  - Runtime independence: Grep across `packages/core/src/ax/` confirmed **`0`** matches for `node:`, `process.`, `Buffer.`, `Deno`, or `Bun`.
  - Source comment policy: Grep across `packages/core/src/ax/benchmark.ts` and `packages/dev/src/commands/ax-gate.ts` confirmed **`0`** non-mandatory comments.
- **Fresh Automated Test Verification:**
  - `pnpm --filter @nextrush/core test -- src/__tests__/ax-benchmark.test.ts` -> **47/47 files, 608/608 tests passed** (`4.14s`).
  - `pnpm --filter @nextrush/dev test -- src/__tests__/ax-benchmark-cli.test.ts src/__tests__/git-worktree.test.ts src/__tests__/cli-stream-separation.test.ts` -> **56/56 files, 469/469 tests passed** (`22.00s`).

---

## 7. Remaining Limitations & Unverified Surfaces

1. **Multi-runtime live CLI verification (Bun & Deno workers):** This audit ran statistical unit probes under Bun `1.4.5` and CLI E2E probes under Node `v26.12.1`; full `--runtime bun`, `--runtime deno`, and `--runtime all` CLI subprocess invocations were not re-executed in this audit pass and should not be claimed independently verified here.
2. **Large-scale reservoir (> 100,000 observations) live runtime run:** Algorithm R reservoir capping was verified structurally in source (`benchmark.ts:189-199`) and via `computeLatencyQuality(200000, ...)` rather than executing a 200k-request live HTTP run.
3. **Interactive TTY / `SIGINT` subprocess teardown:** Interactive terminal cancellation (`Ctrl-C` SIGINT propagation to child workers and active worktree cleanup) was not tested in a live PTY; programmatic `AbortSignal` cancellation was verified directly on `benchmark()`.
4. **Windows path & process-start-time handling:** All tests ran on Linux (`x64`, `/proc/<pid>/stat`); macOS (`ps -o lstart=`) and Windows worktree/symlink behavior remain unverified in this environment.

---

## 8. Recommended Remediation Order Before Release

1. **Fix `AUD-01` (P1):** Compute primary route RPS, mean, stddev, and `withinProcessCvPct` from raw unfiltered observations (retaining Tukey outlier flags as diagnostic metadata or optional secondary `filteredRps` fields), and stop silently dropping outliers from sample-window inference below `minUnitCount`.
2. **Fix `AUD-02` (P1):** Implement a true `connections`-wide concurrent request worker pool in `benchmark()` (or explicitly enforce `connections === 1` with a clear validation error and remove the misleading `--wire` default of `16`).
3. **Fix `AUD-03` (P1):** Unconditionally fail `stages.benchmark` whenever `verdict === 'INSUFFICIENT_DATA'`, even when `--quick --allow-quick-bench` are set.
4. **Fix `AUD-04` & `AUD-05` (P2):** Compute `latencyQuality.reliable.p99` from `min(perRunObservations)` (or pooled raw latencies) rather than summing per-run request counts; validate `routes[i].statusCodes` and all numeric fields in `validateBenchmarkReport()`; recompute `cvPct` from `beforeValues`/`afterValues` inside `compareBenchmarks()`.
5. **Fix `AUD-06`, `AUD-07`, `AUD-08` (P2):** Move `memBefore` sampling after warmup; clarify or upgrade `wire-loopback` vs `@nextrush/adapter-node`; include `headersChanged` in `diff --base` `changed` (or document breaking vs non-breaking header policy explicitly); surface `.corrupt-*` and manifest-less orphan directories in `listStaleWorktrees()` / `sweepStaleWorktrees()` and provide an actual cleanup action in `doctor --env` instead of `git worktree prune`.
