# performance-gate

## Purpose

NextRush's CI performance-regression defense and its benchmark methodology: a fast, low-sample
"smoke" gate that runs on performance-sensitive PRs without becoming a merge bottleneck (distinct
from the slow multi-run profile used for publishable figures), plus a reproducible, fairness-
validated benchmark that measures the class/DI path's registration/boot cost at multiple
controller-count scales and its per-request overhead relative to the functional path.

## Requirements

### Requirement: The per-PR performance gate is fast enough to run routinely
The CI performance gate SHALL use a fast, low-sample "smoke" benchmark profile distinct from the
slower, multi-run profile used for publishable figures, so it can run on relevant PRs without
becoming a merge bottleneck.

#### Scenario: The CI gate completes within a reasonable time budget
- **WHEN** the performance-gate job runs on a PR
- **THEN** it completes using the smoke profile, not the full multi-run publishable profile

#### Scenario: The gate's tolerance accounts for CI environment noise
- **WHEN** the gate's regression tolerance is configured
- **THEN** it is set loosely enough to avoid failing on normal CI runner jitter, while still
  catching a gross regression, with the chosen value documented alongside the CI job

### Requirement: A reproducible benchmark measures class-path overhead against the functional path
A benchmark SHALL exist that measures and publishes: (a) registration/boot cost of the class/DI
path at multiple controller-count scales, and (b) per-request overhead of the class path relative
to the functional path, using the existing benchmark harness's fairness-validated methodology.

#### Scenario: The class-path server passes the harness's fairness check
- **WHEN** the class-path benchmark server and the existing functional benchmark server are
  compared via the harness's fairness validation (byte-identical response bodies/statuses)
- **THEN** both pass, confirming the comparison is apples-to-apples

#### Scenario: Registration cost is measured at multiple controller-count scales
- **WHEN** the class-path registration-cost benchmark runs
- **THEN** it reports boot time at more than one controller count (e.g. a small and a large N),
  revealing whether registration cost scales linearly or worse

#### Scenario: Published numbers include statistical confidence
- **WHEN** the class-path benchmark's numbers are published
- **THEN** they are produced via the harness's multi-run ("standard" or "full") profile and
  reported with mean ± stddev, per this repo's existing benchmark-publishing convention

### Requirement: CI fails a pull request on a significant performance regression
CI SHALL run the existing regression-checker tool against a stored baseline for
performance-sensitive changes, failing the pull request when a scenario regresses beyond the
configured tolerance.

#### Scenario: A deliberate regression fails the gate
- **WHEN** a pull request introduces a change that measurably slows a benchmarked scenario
  beyond the configured tolerance
- **THEN** the CI performance-gate job fails, using the existing `check-regression.js` tool

#### Scenario: A non-regressing change passes the gate
- **WHEN** a pull request's benchmark run shows no scenario regressing beyond tolerance
- **THEN** the CI performance-gate job passes

#### Scenario: The gate is scoped to performance-sensitive paths
- **WHEN** a pull request touches only paths unrelated to performance-sensitive code (per the
  scoping decided in design.md's Non-Goals)
- **THEN** the performance-gate job does not run, avoiding unnecessary CI cost

### Requirement: The param match path has a deterministic transient-allocation profiler

The benchmark harness SHALL provide a deterministic profiler that measures the **total** (transient
included) per-match allocation of the **real, built** `@nextrush/router` matcher — not net-retained
heap — so the allocation the net-retained micro-bench cannot see is measurable. It SHALL report a
static-hit baseline, a depth-2 param match, and a depth-8 deep-param match, so per-segment scaling
is visible, and SHALL be reproducible (low variance).

#### Scenario: Gross per-match allocation is measured for static, depth-2, and depth-8
- **WHEN** the param-match allocation profiler runs against the built matcher
- **THEN** it reports total bytes-per-match for a static hit, `/users/:id`, and a deep 3-param route, each as a mean over multiple runs

#### Scenario: The measurement captures transient garbage
- **WHEN** the profiler measures a param match that allocates objects the caller discards (frames, bind arrays, the params object)
- **THEN** those allocations are counted (the young generation is sized so no scavenge fires during the measured loop, making the `heapUsed` delta the total allocated), unlike the net-retained micro-bench

#### Scenario: The measurement is deterministic
- **WHEN** the profiler is run repeatedly
- **THEN** its per-match figures are stable across runs (low coefficient of variation), and a run in which GC fired during the measured window is rejected rather than reported

### Requirement: The route-params gap is attributed to call sites and to CPU

The route-params gap SHALL be attributed to concrete cost sources using allocation sampling
(`--heap-prof`) and CPU sampling (`--cpu-prof`) of the real matcher under the route-params load, so
the diagnosis distinguishes per-match allocation from per-segment `Map.get`/walk CPU — not
allocation alone. The allocation-sampling and gross-allocation methods SHALL agree on the dominant
allocation term before it is reported as the culprit.

#### Scenario: Allocation is attributed to specific call sites
- **WHEN** the matcher is profiled with allocation sampling under the route-params load
- **THEN** the per-match bytes are attributed to specific sources (e.g. walk-frame objects, the bind arrays, the params materialization, decode/segment slices), and the dominant term is confirmed by the deterministic gross-allocation profiler as well

#### Scenario: CPU is attributed, separating allocation from Map.get walk cost
- **WHEN** the matcher is CPU-profiled under the route-params load
- **THEN** the gap is split into allocation/GC pressure versus per-segment `Map.get`/walk CPU versus decode/normalize, so a CPU-dominated gap (which favors a data-structure change) is distinguished from an allocation-dominated one

### Requirement: A defensible route-params RPS number is established

A route-params RPS comparison (NextRush vs Fastify vs raw Node) SHALL be produced with a multi-run
and/or CPU-pinned method, so the gap is not asserted from a single unpinned run. The result SHALL
be labeled with its confidence level and SHALL NOT be presented as the publishable 5-run
CPU-pinned figure unless produced that way.

#### Scenario: The route-params gap is measured with reduced noise
- **WHEN** the route-params scenario is benchmarked
- **THEN** it uses a multi-run profile and/or a pinned run (not a single unpinned `quick` run), and reports the NextRush-vs-Fastify delta with its variance

#### Scenario: The confidence level is stated honestly
- **WHEN** the route-params number is recorded
- **THEN** it is labeled as directional/defensible or publishable according to how it was produced, never overstated

### Requirement: A decision artifact gates any route-params optimization

A decision report SHALL exist that names the dominant route-params cost with cited profile
evidence, gives the defensible RPS delta, recommends the follow-up path (segment-trie
allocation/CPU trim vs advancing the radix router), and settles the deferred HP-11 keep/park
verdict — and its durable conclusions SHALL be recorded into the radix RFC (T017). No route-params
matcher optimization SHALL be committed before this gate is cleared.

#### Scenario: The report names the dominant cost with evidence
- **WHEN** the decision report is complete
- **THEN** it states which cost term dominates (allocation term, or CPU/`Map.get`) with the profile data supporting it, not a hypothesis

#### Scenario: The report recommends trim vs radix on the evidence
- **WHEN** the dominant cost is identified
- **THEN** the report recommends a segment-trie trim if the cost is per-match allocation or shallow-path CPU a trim can cut, or advancing radix (RFC 015) if the cost is per-segment node-chasing only prefix-compression fixes — with the reasoning stated

#### Scenario: The HP-11 keep/park verdict is settled
- **WHEN** the report addresses HP-11
- **THEN** it records whether HP-11's allocation story was net-positive, neutral, or a regression on real evidence (its safety properties are kept regardless), resolving the deferred `router-match-path-allocation-trim` decision, and this is written into RFC 015 §7/T017

#### Scenario: The gate blocks a blind optimization
- **WHEN** a route-params matcher optimization is proposed
- **THEN** it must cite this report's diagnosis as its justification, so no matcher rewrite ships on structural reasoning alone

### Requirement: Dev-quick benchmarking can isolate server CPU from client CPU on one machine

The benchmark harness SHALL provide a core-pinned (`taskset`) quick-benchmark path that assigns the
load generator and the target server to disjoint CPU core sets on the same machine, so a
concurrency sweep is not confounded by the client and server competing for the same cores. This
path SHALL remain dev-quick (single run, seconds to low minutes) and SHALL NOT be presented as a
substitute for the pinned multi-run `full` profile on dedicated hardware.

#### Scenario: Client and server are pinned to disjoint cores
- **WHEN** the core-pinned quick benchmark runs
- **THEN** the load generator (`wrk`) and the target server process are each pinned via `taskset` to non-overlapping CPU core sets

#### Scenario: The pinned path stays dev-quick
- **WHEN** the core-pinned benchmark is run
- **THEN** it completes in a single run within a comparable time budget to the existing `bench:compare:quick` (not the multi-run, multi-minute `full` profile)

#### Scenario: Pinned results are not presented as publishable
- **WHEN** a result from the core-pinned quick path is reported
- **THEN** it is labeled directional/dev-only, distinct from the publishable 5-run CPU-pinned `full`-profile figure

### Requirement: The accept-queue theory is tested with a falsifiable re-test, not assumed

After a benchmark run implicates the TCP accept queue as a suspected bottleneck (throughput
collapse with rising idle time at high concurrency), the harness's re-test procedure SHALL: (a)
apply the backlog fix under test, (b) re-run the same concurrency sweep that showed the collapse,
and (c) report whether the collapse point moved. Both a confirming and a refuting result SHALL be
recorded as a complete, valid finding — the procedure MUST NOT be used only when it is expected to
confirm the hypothesis.

#### Scenario: A confirming result is recorded
- **WHEN** the same concurrency sweep is re-run after the backlog fix and the previous collapse point no longer reproduces at the same concurrency
- **THEN** the finding is recorded as confirming the accept-queue theory, with the new observed ceiling

#### Scenario: A refuting result is recorded
- **WHEN** the same concurrency sweep is re-run after the backlog fix and the collapse still occurs at the same concurrency
- **THEN** the finding is recorded as refuting (or not supporting) the accept-queue theory as the dominant cause, and the investigation is redirected rather than repeated unchanged

### Requirement: OS-level queue evidence replaces pattern-based inference

A suspected accept-queue bottleneck SHALL be confirmed or refuted with a direct operating-system
observation of the listening socket's queue state during a live load run (e.g. `ss -lt` or
equivalent), not solely inferred from the throughput/idle-time pattern.

#### Scenario: A growing queue during the run is captured
- **WHEN** a queue-suspected run is repeated with OS-level queue-state sampling active
- **THEN** the sampled queue depth on the listening socket is recorded for the duration of the run, showing whether it grows, saturates, or stays near empty

#### Scenario: An empty queue during a collapse redirects the investigation
- **WHEN** the sampled queue stays near empty throughout a run that still shows the throughput collapse
- **THEN** the accept queue is ruled out as the dominant cause for that run, and the finding records that some other factor (e.g. client/loopback contention) is the more likely explanation

### Requirement: The benchmark harness can capture a CPU profile for a single scenario under load

A diagnostic entry point SHALL exist that spawns one benchmark server, drives load against one
named scenario for a fixed duration using the existing load-generator integration, and captures a
standard V8 CPU profile (`.cpuprofile`) covering the server process for that duration, without
requiring any instrumentation to be added to the server file under profile.

#### Scenario: A CPU profile is captured for a named scenario
- **WHEN** the profiling entry point is invoked with a scenario name and the NextRush benchmark
  server
- **THEN** a `.cpuprofile` file is written covering the server process's execution during the
  load run, openable in a standard CPU-profile viewer

#### Scenario: No benchmark server file requires added instrumentation
- **WHEN** any benchmark server file (`apps/benchmark/catalog/servers/*.js`) is inspected, excluding the
  one diagnostic-only route described below
- **THEN** none of them contain CPU-profiling-specific code; profiling is achieved entirely from
  the external profiling entry point

### Requirement: The benchmark harness can capture before/after heap snapshots for a single scenario under load

The same diagnostic entry point SHALL capture a heap snapshot immediately before and immediately
after the load run, via a debugger-protocol connection to the spawned server process, so retained-
object growth across the run is inspectable.

#### Scenario: Before and after heap snapshots are captured
- **WHEN** the profiling entry point completes a run for a named scenario
- **THEN** two heap snapshot files exist for that run — one taken before load generation started
  and one taken immediately after it completed

#### Scenario: Heap snapshot capture does not require server-file changes
- **WHEN** heap snapshots are captured for the NextRush benchmark server
- **THEN** the snapshot is triggered externally via a debugger-protocol connection, not by a
  signal handler or diagnostic code added to the server file

### Requirement: The benchmark harness surfaces GC pause statistics already captured by the server-lifecycle helper

The profiling entry point SHALL consume the GC event data already captured by the existing
server-lifecycle helper's `--trace-gc` integration and report summary statistics (event count,
total pause duration, breakdown by GC type) for the profiled run, rather than introducing a
second GC-trace parser.

#### Scenario: GC summary statistics are reported for a profiled run
- **WHEN** the profiling entry point completes a run
- **THEN** its output includes a GC summary derived from the same `gcEvents` data structure the
  existing server-lifecycle helper already produces, with event count, total pause duration, and
  a breakdown by GC event type

### Requirement: The benchmark harness samples event-loop utilization during a profiled run

The profiling entry point SHALL sample the profiled NextRush server's own event-loop utilization
at a fixed interval during the load run, using the server process's own `perf_hooks` measurement,
and report the idle/active ratio observed — distinct from sampling the profiling script's own
event loop, which would not measure the server under test.

#### Scenario: Event-loop utilization is sampled from the server process, not the profiling script
- **WHEN** the profiling entry point runs against the NextRush benchmark server
- **THEN** the reported event-loop utilization reflects samples taken on the profiled server
  process itself, not on the process running the profiling entry point

#### Scenario: The event-loop utilization sampling route is excluded from fairness comparisons
- **WHEN** `apps/benchmark/catalog/scenarios.js` and `apps/benchmark/scripts/validate-parity.js`
  are inspected
- **THEN** neither includes the diagnostic event-loop-utilization sampling route as a scenario or
  a parity-checked endpoint

### Requirement: Profile artifacts are stored per run ID and excluded from version control

Profile artifacts (CPU profiles, heap snapshots, and a summary file) SHALL be written under the
existing `results/<run-id>/` directory convention, associated with the same provenance data
(commit SHA, dirty flag, effective adapter options) already captured for throughput-comparison
runs, and SHALL be excluded from version control by default.

#### Scenario: Profile artifacts inherit the existing provenance fields
- **WHEN** a profiling run completes
- **THEN** its summary artifact records the same git commit SHA and dirty-working-tree flag
  already wired into throughput-comparison result artifacts

#### Scenario: Profile artifacts are git-ignored by default
- **WHEN** `apps/benchmark/.gitignore` is inspected
- **THEN** it excludes profile artifact paths by the same pattern used for other non-baseline
  result directories

### Requirement: The benchmark suite covers object-body dispatch, static-file serving, and large request bodies

The comparative benchmark suite SHALL include scenarios exercising `send(object)`-style response
dispatch, static-file serving, and a request body at or above 1 MB — in addition to the scenarios
already covering JSON serialization, routing, query/param parsing, and the existing 5-layer
middleware stack — so that a change to the general request-dispatch or body-handling path can be
measured against real coverage rather than an unmeasured gap.

#### Scenario: An object-dispatch scenario exists and is measured

- **WHEN** the benchmark suite runs
- **THEN** a scenario exists that dispatches a plain object through each framework's response
  helper (not a pre-serialized string), and every compared framework's response for that scenario
  is validated for fairness the same way the other scenarios already are

#### Scenario: A static-file scenario exists and is measured

- **WHEN** the benchmark suite runs
- **THEN** a scenario exists that serves a static file through each framework's static-file
  mechanism, and its response is validated for byte-for-byte parity across frameworks where the
  frameworks' own static-serving mechanisms make that possible

#### Scenario: A large-request-body scenario exists and is measured

- **WHEN** the benchmark suite runs
- **THEN** a scenario exists that sends a request body at or above 1 MB and measures the framework's
  body-parsing and response cost at that size, distinct from the existing smaller `post-json`
  scenario

#### Scenario: A static-file scenario does not itself distort the other scenarios

- **WHEN** a framework's static-file mechanism is wired into a benchmark server
- **THEN** it SHALL be scoped (by path prefix, by route registration, or by that framework's own
  router) so that requests to unrelated scenarios do not execute static-file work — no filesystem
  probe and no additional global middleware layer on the shared request path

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

### Requirement: A throughput conclusion states whether the servers were saturated

A throughput comparison SHALL report whether the measured servers reached CPU/event-loop saturation
at the tested concurrency, and SHALL NOT be cited as evidence about framework CPU cost when they did
not. An unsaturated run is bounded by the load generator or the loopback rather than by framework
efficiency, so differences observed in it — including differences favourable to NextRush — do not
support a framework-CPU conclusion.

#### Scenario: A run records its saturation evidence

- **WHEN** a throughput comparison completes
- **THEN** its artifacts record per-server CPU utilization and idle share, and GC event count and
  total pause, for the tested concurrency

#### Scenario: An unsaturated run is not cited as CPU evidence

- **WHEN** a run's servers did not reach saturation at the tested concurrency
- **THEN** the report marks that run as unsuitable for attributing the result to framework CPU cost,
  rather than presenting the throughput ordering as a framework-efficiency finding

### Requirement: A publishable comparison controls for measurement-order position bias

A benchmark comparison whose profile is marked publishable SHALL counterbalance which framework
occupies each measurement position across its run repeats, rather than measuring every framework's
full workload in one fixed position for the entire comparison. A comparison that does not
counterbalance position SHALL NOT be presented as a cross-framework ranking.

This exists because the harness was shown to report an 11.7% throughput advantage to whichever
framework was measured in a later position, reversible by swapping which framework went first,
independent of any framework's actual behavior.

#### Scenario: Every framework occupies every position across a publishable run

- **WHEN** a publishable-profile comparison runs with more than one repeat
- **THEN** each framework is measured first, second, …, last an equal count (±1) across the full set
  of repeats, rather than always in the same position

#### Scenario: The report discloses the position-control scheme used

- **WHEN** a benchmark report is generated
- **THEN** it states whether framework measurement order was fixed, shuffled, or rotated for that
  run, so a reader can tell whether position bias was controlled for before trusting a ranking

#### Scenario: An unrotated comparison is not presented as a ranking

- **WHEN** a comparison ran with fixed (unrotated, unshuffled) order
- **THEN** its report does not present a cross-framework win/loss ranking as a framework-efficiency
  finding

### Requirement: The load generator sends each scenario's declared request body, not a hardcoded literal

For every scenario with a `body` field in `config/scenarios.js`, every supported load-generator tool
(`wrk`, `autocannon`) SHALL send that exact body when measuring the scenario. No tool integration
SHALL rely on a second, hand-maintained literal of a scenario's body that can drift from the
declared value.

#### Scenario: wrk sends the scenario's declared body, not a shared static literal

- **WHEN** a `POST` scenario with a `body` field is benchmarked with `wrk`
- **THEN** the request body wrk actually transmits is derived from that scenario's `body` field at
  run time, not from a static `.lua` file whose body literal was authored independently of
  `config/scenarios.js`

#### Scenario: A large-body scenario measures its declared size, not a smaller default

- **WHEN** the `large-post` scenario (declared body ≥ 1 MiB) is benchmarked with `wrk`
- **THEN** the server-side parsed item count in the response matches the item count the scenario's
  declared body actually contains, proving the full declared body was received and parsed — not a
  smaller placeholder body

#### Scenario: Request-body fidelity is checked before timing, like response-body fidelity already is

- **WHEN** the fairness pre-flight (`validate-parity.js`) runs
- **THEN** it asserts, for every scenario with a declared `body`, that the request actually sent to
  the server reflects that declared body — extending the existing response-side parity check to the
  request side, so a request-body divergence fails the same pre-flight a response-body divergence
  already does

### Requirement: A cross-framework ranking requires rotated measurement position, not merely recording what position was used

A benchmark run comparing more than one framework SHALL NOT be marked `publishable: true` unless its
recorded `positionControl` is `"rotated"`. A missing, null, or `"fixed"` position-control value
SHALL be treated as failing this criterion — never as passing by omission.

#### Scenario: A fixed-order multi-framework run is rejected as unpublishable

- **WHEN** `derivePublishable` evaluates a run comparing more than one framework whose recorded
  `positionControl` is `"fixed"`
- **THEN** it returns `publishable: false` with a reason naming position control as the cause

#### Scenario: A run with no recorded position control is rejected, not silently passed

- **WHEN** `derivePublishable` evaluates a run comparing more than one framework whose
  `positionControl` field is absent or `null`
- **THEN** it returns `publishable: false`, the same as an explicitly `"fixed"` run — an unrecorded
  value never satisfies the criterion

#### Scenario: A rotated multi-framework run is not rejected on this criterion

- **WHEN** `derivePublishable` evaluates a run comparing more than one framework whose recorded
  `positionControl` is `"rotated"`
- **THEN** this criterion does not cause rejection (the run may still be rejected by any of the
  other existing criteria — runs, concurrency levels, duration, timeouts)

#### Scenario: A single-framework run is exempt from this criterion

- **WHEN** `derivePublishable` evaluates a run measuring exactly one framework
- **THEN** the position-control criterion does not apply, since there is no cross-framework position
  to counterbalance

#### Scenario: The rendered scoreboard's "not a ranking" warning uses the same fallback logic as the run's own metadata table

- **WHEN** a report is generated for a run whose `positionControl` is missing, `null`, or `"fixed"`
- **THEN** the scoreboard section renders the "not a ranking" warning instead of a ranked table, using
  the same `positionControl ?? order` resolution the Load Configuration table already uses — so the
  two sections of one report can never disagree about whether the run backs a ranking

### Requirement: A run's publishability verdict is corrected in its own stored artifact, not only in artifacts derived from it

When a run's recorded configuration and results indicate it does not meet publishability criteria,
the correction SHALL be written into that run's own `results.json`, not only computed on the fly when
a report is later rendered from it.

#### Scenario: A freshly completed run's results.json already carries its correct verdict

- **WHEN** a benchmark run completes and `results.json` is written for the first time
- **THEN** its `publishable` and `publishableReason` fields already reflect the outcome of the full
  publishability evaluation (including the position-control criterion), not a value that a later,
  separate regeneration step must first correct

#### Scenario: The regression gate consumes the corrected verdict

- **WHEN** `check-regression.js` reads a baseline or latest run's publishability status
- **THEN** it evaluates that status through the same recomputation logic used elsewhere, rather than
  trusting a stored field that could be stale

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

### Requirement: A scenario's `identicalWork` classification reflects what the harness's fairness check actually verifies for it

A scenario SHALL be classified `identicalWork: true` only while the fairness pre-flight
(`validate-parity.js`) verifies enough of that scenario's response to support the claim that every
compared framework performed equivalent work. A scenario whose response varies across frameworks in
ways the pre-flight does not check (e.g. its full response header set) SHALL be classified
`identicalWork: false` and scored as idiomatic, alongside any other scenario already excluded from
the headline like-for-like score, until the pre-flight check is extended to cover it.

#### Scenario: A scenario with unverified header divergence is excluded from the headline score

- **WHEN** a scenario's response headers are known to differ across compared frameworks in ways
  `validate-parity.js` does not check, and no fix to the pre-flight closes that gap in the same
  change
- **THEN** that scenario is classified `identicalWork: false` in `config/scenarios.js`, is excluded
  from the like-for-like headline ranking, and is reported in the "all scenarios" table with the
  same idiomatic labeling already used for `middleware-stack` and `error-handling`

#### Scenario: Reclassification does not change ranking behavior for any other scenario

- **WHEN** a scenario is reclassified from `identicalWork: true` to `identicalWork: false`
- **THEN** every other scenario's classification, ranking, and points are unaffected — only the
  reclassified scenario moves out of the like-for-like scoring set

### Requirement: A generated report's methodology and metadata claims are derived from the run's own recorded state, never asserted as fixed literals

Every factual claim a generated report makes about how the reported run was measured — whether
fairness parity was validated, how many scenarios are like-for-like, at what interval resource
metrics were sampled, and why a run is or is not publishable — SHALL be computed from that run's own
recorded configuration and results, not written as a string that is identical regardless of what the
run actually did.

#### Scenario: The parity claim reflects whether parity validation actually ran for this run

- **WHEN** a report is generated for a run where the fairness pre-flight was skipped (e.g.
  `--no-validate`, or a single-framework run where cross-framework parity does not apply)
- **THEN** the report states that parity was not validated for this run and why, rather than
  asserting unconditionally that response bodies and content types were validated byte-identical

#### Scenario: The parity claim reflects a validation failure if one occurred

- **WHEN** a report is generated for a run where the fairness pre-flight ran and recorded failures
- **THEN** the report states that parity validation failed for this run, rather than presenting the
  same success claim it would for a clean run

#### Scenario: The scenario-fairness count matches the run's actual scenario set

- **WHEN** a report is generated for a run whose configuration includes fewer scenarios than the
  full suite (e.g. the `quick` profile's four-scenario subset)
- **THEN** the report's scenario-fairness statement names the actual count of like-for-like scenarios
  in that run and the actual names of any excluded scenarios, rather than a fixed count describing
  the full suite

#### Scenario: The resource-sampling interval statement matches the harness's configured interval

- **WHEN** a report's Resource Usage section states the sampling interval used for CPU/RSS metrics
- **THEN** the stated interval is read from the harness's configured sampling interval constant,
  rather than a literal that can independently drift from that constant

#### Scenario: A non-publishable run's header states its actual reason

- **WHEN** a report is generated for a run marked non-publishable, and that run's recorded
  `publishableReason` is present
- **THEN** the report's header callout states that specific reason, rather than a single generic
  explanation used for every non-publishable run regardless of cause

### Requirement: A resource-efficiency ratio's numerator and denominator describe the same measurement scope

Where a report presents a ratio of throughput to a resource metric (e.g. requests-per-second per
percent CPU, requests-per-second per megabyte of RSS), the report SHALL either compute both sides of
the ratio over the same measurement window, or state plainly that the resource metric is a whole-run
aggregate distinct from the throughput figure's narrower scope — never present a whole-run aggregate
under a heading naming one specific scenario as if the ratio were scoped to it.

#### Scenario: A whole-run resource aggregate is labeled as such

- **WHEN** a report's Efficiency section pairs one scenario's throughput with CPU/RSS metrics sampled
  across the entire run's scenario sweep
- **THEN** the section's heading and accompanying text state that the resource metrics are a
  whole-run aggregate, not scoped to the named scenario alone

#### Scenario: A "peak" resource value reported across multiple measurement passes is a true maximum

- **WHEN** a run's memory metrics are combined across more than one internal measurement pass (e.g.
  rotation's repeated per-framework passes)
- **THEN** the reported peak RSS value is the maximum peak observed across those passes, not an
  average of the passes' individual peak values

### Requirement: Harness fixes can be verified within a dev/agentic session's time budget without sacrificing methodological honesty

A benchmark profile SHALL exist that is fast enough to run repeatedly within a single development or
agentic session (on the order of minutes, not the multi-hour duration of the publishable `full`
profile), while still satisfying enough of the publishability criteria (multiple runs, multiple
concurrency levels, rotated position control) to meaningfully exercise those same criteria and the
fixes that depend on them. This profile SHALL be clearly and permanently marked as not publishable,
independent of whether its measured values would otherwise satisfy the numeric publishability
thresholds.

#### Scenario: The verification profile completes within a session-scale time budget

- **WHEN** the verification profile is run against its default scenario subset and framework set
- **THEN** it completes in minutes, not hours, making it practical to run once per fix during
  iterative development

#### Scenario: The verification profile exercises rotation-dependent behavior

- **WHEN** the verification profile is run with more than one framework and rotation enabled
- **THEN** it performs more than one run per framework, satisfying the minimum run count that makes
  position-rotation logic exercisable — unlike a single-run profile, which cannot rotate at all

#### Scenario: The verification profile is never presented as a publishable measurement

- **WHEN** the verification profile's results are recorded or rendered into a report
- **THEN** they are marked non-publishable unconditionally, regardless of whether the run happens to
  satisfy the other numeric publishability criteria

#### Scenario: Existing profiles are unchanged by the addition of the verification profile

- **WHEN** the verification profile is added to the harness's set of profiles
- **THEN** the `quick`, `standard`, `full`, and `stress` profiles' definitions, names, and behavior
  remain exactly as they were before this profile was added

### Requirement: Request-cost ratios are committed with a maximum and a target, measured in the same run

The benchmark harness SHALL commit request-cost ratios measured against a baseline framework in the
same run, so machine noise cancels, each with a hard maximum and a tighter target. CI SHALL fail a
pull request whose measured ratio exceeds its maximum.

#### Scenario: Ratios are measured in the same run

- **WHEN** the request-cost stage runs
- **THEN** the framework and the baseline framework are measured in the same process and machine
  conditions, and the ratio is derived from that single run

#### Scenario: Exceeding the maximum fails the pull request

- **WHEN** a change pushes a measured ratio above its committed maximum
- **THEN** the gate fails and reports the ratio, the maximum and the change from the previous run

#### Scenario: Reaching the target clears the warning

- **WHEN** the measured ratio reaches or falls below the committed target
- **THEN** the stage reports success with no warning, and the committed target is ratcheted down in
  the same change when a further reduction is proven

#### Scenario: The deterministic stages run in CI

- **WHEN** the gate runs on a pull request touching the request path
- **THEN** the deterministic bundle, cold-start, in-process, and probe stages run, and a failure in any
  of them fails the pull request

### Requirement: A known-failure id must cover a real probe and expires when the behaviour is fixed

Known, accepted probe failures SHALL be listed by id alongside the committed budgets, each id covering
at least one probe. The pull request that makes a listed probe pass SHALL delete that id in the same
change, so the probe becomes a permanent regression guard instead of a permanent exemption.

#### Scenario: A known failure must be a real probe

- **WHEN** the committed budgets list a known-failure id
- **THEN** at least one probe in the suite is identified by that id, and an id with no probe fails the
  gate as a bookkeeping error

#### Scenario: Fixing behaviour removes its id

- **WHEN** a change makes a formerly known-failing probe pass
- **THEN** the same change deletes that id from the committed budgets, and a re-introduced defect turns
  the gate red rather than being absorbed by a stale exemption

### Requirement: An in-proc request-cost measurement exercises the adapter it reports

Every in-proc request-cost entry SHALL exercise the request entry point of the adapter whose runtime
it reports, so a row attributed to a runtime measures that runtime's own adapter rather than a shared
runner reached through another runtime's entry point. Each recorded row SHALL state which adapter and
which runtime produced it, and a mismatch between the reported runtime and the exercised entry point
SHALL fail rather than be reported as that runtime's adapter cost.

#### Scenario: A runtime's in-proc row exercises that runtime's adapter

- **WHEN** the in-proc request-cost measurement runs for a given runtime
- **THEN** the entry under measurement uses that runtime's own adapter request entry point

#### Scenario: A row that measures a shared runner is labelled as such

- **WHEN** an in-proc entry exercises a shared per-request runner rather than an adapter's own entry
  point
- **THEN** the reported row states that it measures the runner, so its cost is not read as the
  adapter's cost

#### Scenario: A mismatch fails instead of being reported

- **WHEN** an in-proc entry's entry point does not match the runtime the measurement reports
- **THEN** the measurement fails and no number is recorded for that row

### Requirement: Every declared budget is evaluated on the runtime it applies to

A budget rule SHALL declare the runtimes it applies to. The gate MUST evaluate each applicable
budget on that runtime and MUST NOT evaluate a budget on a runtime it does not apply to. A
runtime-scoped budget that no run evaluates SHALL fail the bookkeeping stage.

#### Scenario: A budget scoped to Bun is gated on Bun

- **WHEN** the gate runs with Bun and a budget declares Bun as an applicable runtime
- **THEN** the metric is reported with PASS, WARN, or FAIL against that rule
- **AND** the metric is recorded for the next run's delta

#### Scenario: A budget scoped away from Node is not gated on Node

- **WHEN** the gate runs with Node and a budget declares only Bun as applicable
- **THEN** the metric may be printed as informational output
- **AND** it MUST NOT produce PASS, WARN, or FAIL for that rule

#### Scenario: An applicable budget that is never evaluated fails bookkeeping

- **WHEN** a budget declares the current runtime as applicable
- **AND** the stage set for the run never evaluates that budget
- **THEN** the bookkeeping stage fails with the unevaluated budget's name

### Requirement: The gate can measure the build users ship without replacing the source gate

The gate SHALL provide an opt-in mode that measures the resolved package build output instead of
the source alias. In that mode it MUST fail fast with an actionable message when a required build
output is missing. Built-mode numbers MUST be recorded separately from source-mode numbers, and
source-mode numbers remain the merge gate until a committed built-mode baseline exists.

#### Scenario: Built mode measures resolved package output

- **WHEN** the gate runs in built mode
- **THEN** entries resolve through the packages' published entry points
- **AND** the run reports the source-versus-built delta for each measured row

#### Scenario: Missing build output fails fast

- **WHEN** the gate runs in built mode and a required package build output is absent
- **THEN** the run stops before measuring
- **AND** the message names the missing output and the command that produces it

#### Scenario: Built mode does not silently become the gate

- **WHEN** a built-mode row exceeds a budget
- **THEN** the row is reported as informational
- **AND** the exit code is not affected by that row alone

### Requirement: The gate covers body-bearing and header-heavy request shapes

The per-request gate SHALL measure a body-bearing POST shape and at least two request-header
counts. The header-count rows MUST measure the same frameworks in the same run so the ratio
cancels machine noise.

#### Scenario: Body-bearing requests are part of the steady-state gate

- **WHEN** the in-process stage runs
- **THEN** it includes a POST shape whose body is parsed before the handler
- **AND** the shape reports microseconds per request for NextRush and its reference

#### Scenario: Header cost is measured at two counts

- **WHEN** the in-process stage runs
- **THEN** it reports a low-header and a high-header row for NextRush and its reference
- **AND** each row is evaluated against the budget for that header count

### Requirement: Informational wire measurements report repeatability

A wire-throughput measurement SHALL run the same server and load generator at least three times
and report the median together with the observed minimum and maximum. Wire measurements MUST NOT
fail the gate.

#### Scenario: Wire reports a median and a spread

- **WHEN** the wire stage completes a case
- **THEN** the row reports the median requests per second
- **AND** the row reports the spread between the lowest and highest run

#### Scenario: Wire noise never fails the build

- **WHEN** a wire case falls below its target or below a reference framework
- **THEN** the row remains informational
- **AND** the run's exit code is unchanged by that row

### Requirement: Deno runs the same gate contract as the other runtimes

The gate SHALL support Deno as a runtime target. A Deno run MUST execute the correctness probe
list through the Deno adapter and MUST apply runtime-scoped exemptions exactly as the Bun and Node
runs do. A Deno probe failure that is not exempt for Deno SHALL fail the gate.

#### Scenario: The probe list runs on Deno

- **WHEN** the gate runs with Deno selected as the runtime
- **THEN** every probe in the registry is sent to a Deno server through a real socket
- **AND** each probe reports the observed status and shape

#### Scenario: An exemption is honoured only on the runtime it names

- **WHEN** a known-failure id lists Bun but not Deno
- **AND** its probe fails on Deno
- **THEN** the run fails
- **AND** the row identifies the unexempted failure

### Requirement: A fast path accepted by the gate is equivalent and falls back

A compiled or otherwise specialized fast path added under this gate SHALL produce the same
observable result as the generic path for every supported input. It MUST fall back to the generic
path when the metadata or schema it depends on is missing or unsupported, and MUST NOT rely on
runtime code generation such as `eval` or `new Function`.

#### Scenario: Fast and generic paths agree

- **WHEN** the same request is processed once through the fast path and once through the generic
  path
- **THEN** the status, headers that affect interpretation, and response bytes are identical

#### Scenario: Unsupported input uses the fallback

- **WHEN** the fast path's required metadata is absent or its schema is unsupported
- **THEN** the request is processed by the generic path
- **AND** no error is surfaced to the client because of the fallback

#### Scenario: Runtime code generation is rejected

- **WHEN** framework source contains `eval`, `new Function`, or an `AsyncFunction` constructor
- **THEN** the gate's source guard fails

### Requirement: The committed gate target matches the programme's success metric

The Bun in-process target SHALL be `1.3` with a hard maximum of `1.9`. A change that alters either
committed value MUST update the RFC success metric that names it in the same change.

#### Scenario: Budget and RFC agree

- **WHEN** the committed Bun in-process target is read from the budget rules
- **THEN** the RFC success metric names the same target
- **AND** the hard maximum is unchanged at `1.9`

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

### Requirement: Phase 0 single-engine readiness gate blocks adapter cutover until compiled dispatch beats or matches legacy on Node and Bun

Before Phase 1 adapter cutover may begin, Phase 0 MUST pass parity validation and an interleaved `>= 3`-repeat (`ABABAB`) `VERDICT_ELIGIBLE` X-Ray gate (requiring non-null numeric `clientCpuPct < 70%` and `errors === 0` on every repeat) on final `HEAD` `dist/` across `hello-world`, `post-json`, and `realistic-api` on Node (V8) and Bun (JSC), plus `>= 3`-repeat `--expose-gc` allocation medians. Deno and `workerd` throughput MUST be labeled `UNMEASURED` and verified via conformance.

#### Scenario: Interleaved ABAB X-Ray gate passes on Node and Bun with verified response parity and non-saturated client
- **GIVEN** rebuilt `dist/` artifacts at the final Phase 0 lock-in `HEAD` for both legacy dispatch and the Phase 0 `CompiledDispatchPlan` + Phase 0c runtime optimizations
- **WHEN** `validate-parity.js` (against built HTTP server entries) and compiled-dispatch conformance/parity checks verify matching status, headers, and bodies across `hello-world`, `post-json`, and `realistic-api`, followed by `>= 3`-repeat interleaved `ABABAB` `xray.mjs` (`15s` warmup, `30s` steady, CPU-pinned `server=3,7 client=1,2`, fixed rates calibrated below `65%` client CPU) for both Node and Bun, plus the `>= 3`-repeat `--expose-gc` in-process allocation check
- **THEN** response parity passes across all 3 scenarios (with declared volatile fields masked per `validate-parity.js`), EVERY individual repeat records `VERDICT_ELIGIBLE`, non-null numeric `clientCpuPct < 70%` (disallowing missing client CPU readings), and `errors === 0`, median `insn/req <= legacy` and median `serverCPU <= legacy` (with IQR/spread, commit SHA, runtime versions, and CPU governor stamped in the captured gate summaries) on all 6 runtime×scenario cells with no `p99` regression, and the `>= 3`-repeat GC-bracketed allocation median is `<= legacy`

#### Scenario: Client CPU saturation or single-cell regression blocks Phase 1 cutover
- **GIVEN** an interleaved X-Ray gate run where ANY repeat records a missing or `>= 70%` `clientCpuPct`, records `errors > 0`, was captured on a stale commit prior to final `HEAD`, OR shows `insn/req > legacy` or `serverCPU > legacy` beyond noise on any of the 6 Node/Bun workload cells (including Bun `hello-world` and Node `realistic-api`)
- **WHEN** the Phase 0 readiness gate is evaluated by the multi-repeat evaluation harness or readiness audit
- **THEN** the gate MUST fail closed (`exit non-zero` in an automated multi-repeat evaluator), Phase 1 adapter cutover remains blocked, and the offending rate configuration or hotspot regression MUST be profiled, resolved, and re-verified on the final `HEAD` before cutover

### Requirement: All-consumer bundle-size budgets and hot-path fences gate `@nextrush/types` and core changes

Changes to `@nextrush/types`, `@nextrush/router`, `@nextrush/core`, or `@nextrush/runtime` MUST pass `pnpm validate:bundle-size` across all four targets (`router-leaf`, `di-leaf`, `edge-core-router`, `node-root`), `dev-check` minified KB bundle rules, and `pnpm validate:hot-path-fences`, keeping coexistence ceilings reconciled to measured `HEAD` bytes with zero `./ax` markers in production roots.

#### Scenario: Adding compiled slot contracts to `@nextrush/types` keeps all four bundle targets within budget and `di-leaf` unbloated
- **GIVEN** the Phase 0 compiled slot interfaces in `@nextrush/types` and Phase 0 lock-in changes across `@nextrush/core`, `@nextrush/router`, and `@nextrush/runtime`
- **WHEN** `pnpm build && pnpm validate:bundle-size && pnpm validate:hot-path-fences` and `dev-check` bundle checks execute
- **THEN** all four `validate:bundle-size` targets (`router-leaf`, `di-leaf`, `edge-core-router`, `node-root`) pass their reconciled `HEAD`-measured minified and gzip byte ceilings with zero leaked `./ax` markers, `dev-check` bundle checks pass their minified KB `max` ceilings in `budgets.json`, and all hot-path fence declarations pass `validate:hot-path-fences`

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

### Requirement: Production bundle-size and cross-runtime isolation gates enforce measured Wave 4 ceilings mechanically in CI
`scripts/validate-bundle-size.ts` SHALL enforce the measured Wave 4 production ceilings (`router-leaf <= 66.6 kB`, `di-leaf <= 42.5 kB`, `cookies-leaf <= 22.5 kB`, `core-only <= 142.3 kB`, `node-root <= 142.3 kB`, `edge-core-router <= 200.8 kB`, `edge-adapter <= 201.6 kB`, `node-adapter <= 206.9 kB`, `class-di <= 276.8 kB`) and dual-granularity (`dist` + `nextrush-source`) `0 B` isolation checks failing CI if `/runtime/web` leaks into Node, `/runtime/server` leaks into Edge, or `@nextrush/stream` / `PlanBuilder` / `@nextrush/schema` leaks into plain bundles.

#### Scenario: Regressing cross-runtime or cold-subsystem isolation fails `pnpm validate:bundle-size`
- **GIVEN** a commit that re-introduces an import from `@nextrush/runtime/web` into `@nextrush/adapter-node` or `@nextrush/stream` into `@nextrush/core`
- **WHEN** `pnpm validate:bundle-size` runs
- **THEN** the gate exits non-zero naming the leaked module and target bundle

### Requirement: Cold-start `N=1000` route-table build stays `<= 12 ms` on Node and Bun
`N=1000` route-table cold compilation SHALL complete in `<= 12 ms` median on both Node `v26.15.1` and Bun `1.5.0` inside `scripts/validate-bundle-size.ts` (app-level `compileApp() + buildNativeRouteTable()` reported alongside as supplementary diagnostic telemetry).

#### Scenario: `N=1000` route-table cold compilation meets the `<= 12 ms` budget on both Node and Bun
- **GIVEN** an application with `1,000` registered routes compiled in an isolated `0o700` temp directory
- **WHEN** measured across warm-up and timed runs on Node `v26.15.1` and Bun `1.5.0`
- **THEN** median route-table cold-start build time is `<= 12 ms` on both runtimes with zero errors and guaranteed temp-directory cleanup
