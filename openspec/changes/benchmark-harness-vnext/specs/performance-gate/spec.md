# Delta for performance-gate

## MODIFIED Requirements

### Requirement: Socket-timeout accounting is consistent across every supported load-generator tool

The publishability gate SHALL count normalized `errors.timeout` identically across all supported out-of-process load-generator drivers (`wrk`, `oha`, `k6`, process-isolated `autocannon`, and native binaries). Every driver SHALL enforce process isolation and a bounded timeout so no driver stalls the orchestrator event loop.

#### Scenario: An autocannon run with socket timeouts is rejected the same as a wrk run with equivalent timeouts

- **WHEN** a run produced by isolated `autocannon` records one or more socket timeouts
- **THEN** the publishability gate's timeout criterion counts them and rejects the run on the same basis identically to `wrk`

#### Scenario: A run with zero timeouts from either tool passes this criterion identically

- **WHEN** a run produced by `wrk` or `autocannon` records zero socket timeouts
- **THEN** the publishability gate's timeout criterion does not reject the run, independent of which tool ran

#### Scenario: Additional pluggable drivers normalize timeouts and execute out-of-process cleanly

- **WHEN** a benchmark run or warmup executes with `oha`, `k6`, isolated `autocannon`, `wrk`, or a custom native binary
- **THEN** execution runs in an isolated child or worker process outside the orchestrator event loop with a hard timeout and normalized timeout counts

### Requirement: Server construction is equalized and disclosed, not just response output

Fairness validation SHALL compare servers strictly within compatible runtime stacks (Node-to-Node, Bun-to-Bun, Native-to-Native), enforce uniform listener backlog and handler sync/async shape, gate optional profiling routes behind `ENABLE_ELU_SAMPLE=1`, and disclose every harness override in reports.

#### Scenario: Disagreeing accept-queue backlogs fail the run

- **WHEN** fairness validation runs within a runtime peer group and two servers listen with different backlogs
- **THEN** validation fails with a message naming the servers and their differing backlog values

#### Scenario: The report discloses per-server configuration

- **WHEN** a benchmark report is generated
- **THEN** it states per-server accept-queue backlog and whether like-for-like handlers are sync or async

#### Scenario: A benchmark-applied override is stated as an override

- **WHEN** the harness sets a value on a server differing from that framework's native default
- **THEN** the report discloses it as a harness-applied override rather than native behavior

#### Scenario: Intra-runtime Bun validation does not fail on Node-specific HTTP headers

- **WHEN** parity validation runs across Bun servers (`nextrush-bun`, `hono-bun`, `elysia-bun`)
- **THEN** status, `HEAD` semantics, normalized JSON/plain bodies, `Content-Type`, framing, and Bun listener backlogs are compared against the Bun peer reference

#### Scenario: Standard throughput runs omit diagnostic profiling routes

- **WHEN** a benchmark server starts without `ENABLE_ELU_SAMPLE=1`
- **THEN** diagnostic routes such as `/__elu-sample` are not registered in the server router

## ADDED Requirements

### Requirement: Declarative configuration unifies developer timing, driver selection, and extensible registries

All harness execution parameters (profile, duration, warmup, cooldown, inter-test pause, concurrency levels, scenario suite filter, runtime family, load driver, CPU pinning, and telemetry toggles) SHALL resolve deterministically from one shared configuration model with explicit CLI and environment overrides, and adding or removing a target, scenario, or driver SHALL require only registering an entry in its declarative manifest.

#### Scenario: Developer CLI overrides control timing without editing config files

- **WHEN** a user runs the benchmark runner with `--time`, `--warmup`, `--cooldown`, `--pause`, `--runs`, `--connections`, `--suite`, or `--tool`
- **THEN** all effective values override profile defaults deterministically and are recorded verbatim in run provenance metadata

#### Scenario: Fast publishable sweeps support core-suite filtering and upfront runtime estimation

- **WHEN** `run.js` executes with `--profile modern --rotate --suite core` and passes all parity and load gates
- **THEN** it prints `Est. runtime: ~X.X min` upfront, executes the representative core scenarios at `64` and `256` connections across `3` rotated passes, and warns before multi-hour runs exceeding 30 minutes

### Requirement: Optional Linux perf telemetry attaches cleanly to live server processes during load windows

When `--perf` is enabled on Linux hosts with `perf` available, the harness SHALL attach `perf stat` to the active server PID only during the timed load window (without modifying server code), cleanly record hardware/software counters (`cycles`, `instructions`, IPC, `cache-misses`, `branch-misses`, `context-switches`, `page-faults`), and degrade gracefully when unsupported.

#### Scenario: Perf telemetry captures live server hardware counters on Linux

- **WHEN** `--perf` is passed on a Linux host where `perf` permits attaching to child user-space events
- **THEN** the runner attaches `perf stat -p <serverPid>` across the load window, terminates collection via `SIGINT` when load finishes, and stores parsed IPC, cache, branch, and context-switch counters per run

#### Scenario: Unsupported perf environments fall back without aborting throughput runs

- **WHEN** `--perf` is passed off Linux or when kernel `perf_event_paranoid` blocks event collection
- **THEN** the harness logs an explicit warning and completes the benchmark cleanly without failing the measurement pass

### Requirement: Server and load-generator lifecycles are deadlock-free and leak-free

The orchestrator, parity validator, profiler, smoke tester, and `dev-check` toolkit SHALL run external processes through bounded timeouts, pre-spawn port availability checks, crash-fast readiness races, and detached process-group teardown hooks.

#### Scenario: Pre-existing zombie listener on the target port fails startup immediately

- **WHEN** a benchmark or smoke-test server starts while the target loopback port already accepts TCP connections
- **THEN** startup fails immediately with an explicit port-in-use error instead of probing the stale listener

#### Scenario: Early server crash aborts readiness polling immediately

- **WHEN** a spawned target server exits or crashes before becoming HTTP-ready
- **THEN** readiness polling aborts immediately on the child `exit` event with captured bounded `stderr`

#### Scenario: Process-group teardown and signal interrupts leave zero orphan processes

- **WHEN** a server stops normally or the runner receives `SIGINT` or `SIGTERM` under open keep-alive connections
- **THEN** the detached process group terminates cleanly via `SIGTERM` and bounded `SIGKILL` escalation within `1,000 ms`

#### Scenario: Synchronous dev-check child commands enforce explicit timeouts

- **WHEN** `dev-check` executes bundled cold-start, in-proc, `wrk`, or `workerd` subprocesses
- **THEN** every subprocess enforces a finite timeout so no hung socket or child stalls CI or local runs indefinitely

### Requirement: Pluggable target runtimes support Node, Bun, and native compiled binaries uniformly

The target registry SHALL launch `node`, `bun`, or compiled native `binary` servers (such as future Rust or C++ targets) through one lifecycle, SMT-disjoint CPU pinning, intra-runtime HTTP parity, and `/proc` + `perf` telemetry contract.

#### Scenario: A compiled native binary target executes under the unified runner lifecycle

- **WHEN** a target registered with `runtime: 'binary'` (such as a Rust or C++ server) is benchmarked
- **THEN** the supervisor launches it with SMT-disjoint `taskset` pinning, runs intra-runtime parity, samples Linux telemetry metrics, and reaps its process group identically to Node and Bun targets

### Requirement: Only genuinely obsolete clutter is pruned while all active alloc, report, regression, and CI suites remain runnable

The maintained `apps/benchmark/` workspace SHALL remove dead v3 servers, RFC-035 `express-bridge` experiments (`morgan`, `response-time`), dead `cookie-stub-alloc` stubs, stale result dumps, and prose-coupled README checks while preserving CI-required `dev-check`, active V8 allocation/scaling suites (`scripts/alloc/*`), `registration-cost*.js`, `nextrush-v4-class.js`, `check-regression.js`, `generate-report.js`, `smoke-test.js`, `profile.js`, and `results/baseline/`.

#### Scenario: All retained benchmark suites and CI gates execute cleanly after legacy cleanup

- **WHEN** `pnpm --filter nextrush-benchmark test`, `dev-check` (`--rt node` and `--rt bun`), `validate-parity`, `check-regression`, and active `bench:alloc*` scripts run after cleanup
- **THEN** every suite passes with zero dependency on deleted v3, `express-bridge`, `cookie-stub-alloc`, or stale `README.md` files
