# Agent Engineering & Tool-Usage Guideline (Evidence-First, Zero Hallucination)

**Core Law (see `EVIDENCE-FIRST.md` in the playbook folder):**
> **A number is not evidence. Evidence is a number plus a method that could have produced a different number.**

This document is mandatory for any AI agent performing benchmarking, profiling, performance engineering, or runtime diagnostics on NextRush. Treat unvalidated numbers, unverified CLI flags, and unmeasured runtime explanations as critical defects.

---

## 1. Failure Modes Strictly Prohibited

| Code | Failure Mode | How Agents Accidentally Do It | Hardcore Rule |
|---|---|---|---|
| **F1** | Proxy confidence / client saturation | Reporting RPS when `oha`/`wrk` saturates CPU, or measuring crashed/wrong ports | Measure aggregate loadgen CPU over all threads ÷ pinned client cores; require `< 70%` and verify the status distribution against the expected set. |
| **F2** | Single-pass estimation | Running A once, editing, running B once, then reporting `% delta` | Run paired repeated trials (`n >= 5` pairs for wire/E2E) and report median + paired bootstrap 95% CI. |
| **F3** | Sequential drift bias | Running all A trials, then all B trials (corrupted by `powersave`/Turbo thermal drift) | Randomize order *within* each pair (`A, B` vs `B, A`). |
| **F4** | Unvalidated instrument | Trusting a harness without negative & positive controls | Run at least one must-not-move control and one must-move control in the same session. |
| **F5** | Claim before proof | Writing speedups into docs/PRs/plans before G0–G4 gates pass | Never claim a speedup, root cause, or fix before gates G0–G4 succeed on clean builds; a published number later found wrong MUST be retracted where it was published. |
| **F6** | Mechanism storytelling | Saying "probably cache/inlining/deopt/GC" from inspecting source code | Use mechanical proof (`perf stat`, `perf record`, `--trace-deopt`, `--cpu-prof`, Bun Inspector `Profiler`). |
| **F7** | Silent tool misuse | Ignoring stderr, missing time units (`oha -z 2`), splitting `/proc/<pid>/stat` on spaces before the process name's `)`, or measuring a build/import crash | Validate exit status, inspect BOTH stdout and stderr, parse `/proc/<pid>/stat` after the last `)` (see section 2, rule 4), and fail loudly on missing expected counts. |
| **F8** | Scope & source inflation | Quoting microbenchmark deltas as production app gains, or confusing `--built` vs `src` | Always state exact workload, runtime version, entry mode (`--built` vs source), bundle impact, and limits in the same claim. |

---

## 2. Hardcore Gate Chain (G0 -> G5)

Execute in strict order. **If G0 fails, stop and fix the harness — all numbers collected before G0 passes are invalid.** If the environment cannot satisfy a check (no PMU, locked governor, shared runner), report the failing check and `UNMEASURED`; never substitute an estimate.

### G0 — Instrument & Tool Parameter Validation
Every probe script MUST enforce:
1. **PID owns the listening port:** Assert via `lsof -nP -iTCP:<port> -sTCP:LISTEN -Fp` (or `ss -ltnp`) that the spawned server PID owns `<port>` before warmup AND still owns it after load ends.
2. **Process alive & clean status counts:** Assert `summary.total ≈ qps × durationSec` (scheduling tolerance) and `sum(statusCodeDistribution.values()) == round(summary.total)`; require `summary.successRate == 1.0` unless the workload intentionally returns errors (then assert the exact expected status set).
3. **Explicit CLI units & stdout+stderr handling:**
   - `oha`: ALWAYS pass explicit duration unit (`-z 5s`, NEVER `-z 5`), `--no-tui`, `--stats-success-breakdown`, `--output-format json`; when measuring fixed-rate CPU/req pass `-q <QPS>` and `--latency-correction` only if latency matters. Verify computed `clientCorePct` (aggregate loadgen CPU ÷ pinned client cores) `< 70%`.
   - `perf stat`: ALWAYS capture **stderr** (`perf stat` prints counters to stderr, `-x ,` CSV format); check column 0 is NOT `<not counted>` / `<not supported>`; attach `:u` events (`cycles:u,instructions:u,L1-icache-load-misses:u,branch-misses:u`) when `/proc/sys/kernel/perf_event_paranoid >= 2`.
4. **Process CPU accounting from `/proc/<pid>/stat`:** Read `/proc/<pid>/stat` once per sample and parse after `lastIndexOf(')') + 2`, so a process name containing spaces or parentheses (`HTTP Server`, `a) b`) never shifts fields. Sum fields `11` (`utime`) and `12` (`stime`) counted from the field after the name, and divide by `getconf CLK_TCK`. The process-level counters already include every thread the process has run, including threads that have exited; they do not include child processes, so sample the PID that does the work (server or load generator), not a launcher such as `taskset` or `pnpm`.
5. **Pinning hygiene:** Pin server and load generator on disjoint physical cores, and leave the first physical core to the OS (`allocateDisjointPins()`: `server=3,7` (a whole core, both SMT siblings), `client=1,2`, OS keeps `0,4` on the 4C/8T `i5-8300H`) — never let server and client share a core or SMT sibling.
6. **Build verification before running:** Before spawning any server/bench entrypoint, confirm the target exits `0` or answers a single HTTP fingerprint check (`GET`/`POST` 200 OK) so `perf stat` NEVER times a module-resolution crash.

### G1 — In-Experiment Controls
Include at least one **must-not-move control** in the same harness:
- Unchanged route/workload slice (`0%` target path, or `timeout: 0` baseline, or raw framework floor).
- Negative control when setting up a new harness (run `A` vs `A`; if diff CI excludes `0`, the harness has systematic bias).

### G2 — Randomized Interleaving
- Randomize `(A, B)` vs `(B, A)` per pair (`n >= 5` pairs minimum for E2E wire runs, `>= 2` sanity trials on fast deterministic `instructions:u` checks).
- Record exact machine state: `scaling_governor` (`powersave` vs `performance`), Turbo state, host 1-minute load average, and exact runtime versions.

### G3 — Statistical Verdict & Pre-Registered Thresholds
Write down BEFORE editing code:
- **Hypothesis** (1 sentence)
- **Predicted magnitude & direction**
- **Practical threshold** (minimum effect worth keeping the complexity)
- **Falsifier** (exact measurement outcome that disproves the claim)

Verdict from paired differences (`B_i - A_i`, ≥2,000-sample bootstrap 95% CI; retain every raw per-trial sample):
- **CI contains `0`** -> **NO CHANGE** (never claim speedup or regression).
- **CI excludes `0`, effect < practical threshold** -> measurable, weigh complexity/bundle cost strictly.
- **CI excludes `0`, effect >= practical threshold** -> verified win.

### G4 — Cross-Metric Agreement & Decomposition
Require at least two independent metrics from the ladder that agree in direction:
1. **Rung 1 — Deterministic work:** `perf stat` user-space retired `instructions:u` per request (observed 1–5% spread per side on `powersave`; report the measured spread, never assume a fixed variance). Also inspect `branch-misses:u` and `L1-icache-load-misses:u` (`MPKI = L1I_misses * 1000 / instructions`).
2. **Rung 2 — In-process compute/GC:** Pooled inputs (`inproc` µs/req, zero socket noise). Note: guard against missing-header artifact differences (`Content-Length` absent vs wire)!
3. **Rung 3 — Fixed-rate wire CPU:** Fixed-QPS `oha -q <rate>` keeping client CPU `< 70%`, dividing multi-thread server `/proc` CPU µs + `perf` instructions by verified `200` responses.
4. **Rung 4 & 5 — Capacity & Tail Latency:** Unthrottled `wrk`/`oha` RPS + `p50`/`p99`/`p99.9` **only when client CPU < 70%**.

Decompose every delta into its additive components (e.g. `58.3k -> 53.3k` timeout removal = `-5.0k`; `-> X` bodyParser) and inspect mechanical traces (`node --trace-deopt`, `node --cpu-prof` `--no-minify`, Bun `node:inspector` `Profiler.start/stop`).

### G5 — Reporting Format (Every Non-Trivial Claim)
Use the 6-line proof block:
```text
Claim:      ...
Method:     tool + flags + pinning + N pairs (A/B randomized) + runtime versions + governor
Controls:   negative/invariant control values
Result:     metric deltas, paired median + bootstrap 95% CI, plus cross-metric check
Limits:     scope (workload shape, payload size, runtime tested vs untested, bundle delta)
Falsifier:  exact condition that voids this claim
```

**Gate mapping:** `G0→PG-15` (instrument), `G1/G2→PG-08` (hygiene), `G3→PG-09` (statistics), `G5→PG-16` (publication).

---

## 3. Verified Fedora Tool Command Patterns & Gotchas

| Tool | Exact Verified Usage | Trap Caught in Real Runs |
|---|---|---|
| `perf stat` | `perf stat -p <pid> -x , -e cycles:u,instructions:u,L1-icache-load-misses:u,branch-misses:u -- sleep <sec>` | Writes CSV to **`stderr`**, not `stdout`. Requires `:u` under `perf_event_paranoid = 2`. Attaching to an idle `sleep` reports `<not counted>`. |
| `perf record` | `perf record -o /tmp/out.data -e cycles:u -- node --perf-basic-prof ...` then `perf report -i /tmp/out.data --stdio -n` | Without `--perf-basic-prof`, Node JIT frames show raw `[JIT] 0x...` addresses. Diagnostic-only! |
| `oha` | `taskset -c 1,2 oha -m POST -T application/json -d "$BODY" -z 3s -c 24 -q 12000 --worker-threads 2 --latency-correction --no-tui --stats-success-breakdown --output-format json http://127.0.0.1:$PORT/` | Missing `s` (`-z 3`) fails or exits with zero requests; verify `--stats-success-breakdown` `200` count matches `qps * dur`. |
| `/proc` CPU | Parse `/proc/<pid>/stat` after `lastIndexOf(')') + 2`, sum `fields[11] + fields[12]`, divide by `CLK_TCK` | Splitting on `' '` before `)` shifts fields when the process name contains spaces. Do NOT sum `/proc/<pid>/task/*/stat` instead: it drops the CPU time of threads that have already exited (measured on this host: with two busy worker threads alive the two methods differ by 2 ticks; after the threads exit, `/proc/<pid>/stat` kept 308 ticks while the task sum fell to 5). |
| `lsof` | `lsof -nP -iTCP:$PORT -sTCP:LISTEN -Fp` | Verifies the spawned PID actually holds the listening socket before load starts. |
| `node --cpu-prof` | Bundle with `--no-minify` first so call frames show real function names (`parseAndCheckJson`, not `xt:17`). | With `minify: true`, profiler attributes time to mangled aliases. |
| `bun` Profiler | `import { Session } from 'node:inspector/promises'` (`Profiler.enable` / `Profiler.start` / `Profiler.stop`) inside a controlled in-process loop. | Works on Bun `1.4.5`; run warmups before starting `Profiler.start`. |
| `node --trace-deopt` | `node --trace-deopt <built_probe.js>` | Never speculate about V8 deopts — check actual `[bailout]` / `deoptimizing` lines. |
| `bpftrace` / `strace` | `bpftrace -e '...'`, `strace -f -c ...` | High overhead / probe attachment — diagnostic-only, never active during timed RPS or CPU/req runs. |
