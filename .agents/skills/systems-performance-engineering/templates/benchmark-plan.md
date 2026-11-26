# Performance Benchmark Plan

## Question and claim
- Question:
- Claim to test:
- Primary metric:
- Guardrail metrics:
- Decision this benchmark will inform:

## Hypothesis
- Observation:
- Proposed mechanism:
- Prediction if true:
- Falsifier:
- Competing explanation(s):

## Implementation and semantic equivalence
- Baseline implementation / revision:
- Candidate implementation / revision:
- Behavior/features held equivalent:
- Known differences and why acceptable:

## Environment
- Machine / CPU / architecture:
- OS / kernel:
- Container / VM / cgroup / CPU quota:
- Runtime / engine / compiler version:
- Build mode / flags:
- Benchmark tool / version:
- Load-generator placement and capacity:
- Background activity / power / thermal notes:

## Workload
- Endpoint/operation:
- Route distribution / route count:
- Middleware and optional features:
- Request and response payloads:
- Headers/body sizes:
- Connection reuse / keep-alive / TLS / protocol:
- Arrival model (closed-loop/open-loop/burst/soak):
- Concurrency / target arrival rate:
- Duration / warm-up / stabilization:
- Errors, timeouts, retries and drops counted:
- Coordinated-omission handling:

## Procedure
1. Confirm clean/relevant worktree and record revision.
2. Run correctness/conformance checks.
3. Build using the production-equivalent command.
4. Run baseline repetitions and retain raw output.
5. Run candidate repetitions under equivalent conditions.
6. Randomize/interleave A/B order where practical.
7. Collect relevant profiles/telemetry separately from low-instrumentation timing runs.
8. Check generator saturation and environment drift.

## Results
| Metric | Baseline runs/distribution | Candidate runs/distribution | Effect | Noise/limitations |
|---|---|---|---|---|
| Throughput | | | | |
| p50 latency | | | | |
| p95 latency | | | | |
| p99 latency | | | | |
| Error/drop rate | | | | |
| CPU/request or CPU/core | | | | |
| Allocated bytes/request | | | | |
| RSS/heap/native memory | | | | |
| Other relevant metric | | | | |

## Interpretation
- Does evidence support the hypothesis?
- Is the effect larger than observed run-to-run noise?
- Does the measured layer match the intended claim?
- End-to-end impact:
- Regressions/guardrail changes:
- Remaining uncertainty:
- Decision: accept / reject / repeat / inconclusive

## Reproducibility
- Exact commands actually run:
- Raw artifact paths:
- Data/configuration/seeds:
- Follow-up required:
