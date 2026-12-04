# Reproducible Benchmark Plan

**Benchmark:**  
**Claim/hypothesis:**  
**Owner/date:**  
**Revision:**  

## 1. Correctness and workload

- Operation and measurement boundary:
- Correctness oracle/output consumed:
- Input distribution/cardinality/payload:
- Success/miss/error mix:
- Arrival model: Open-loop / Closed-loop / Fixed-concurrency / Replay / Other
- Offered/started/completed/dropped accounting:
- Concurrency/connection/batch settings:
- Cache state/warm-up/cold-start definition:

## 2. Environment

- CPU/ISA/topology/affinity:
- OS/kernel/container/cgroup/VM:
- Runtime/compiler/build flags/dependencies:
- Frequency/thermal/power notes:
- Memory/NUMA/page policy:
- Network/storage/device:
- Generator machine and saturation check:

## 3. Method

- Baseline/candidate identity:
- Run order (paired/interleaved/randomized):
- Warm-up:
- Repetitions and duration:
- Sample collection/histogram precision:
- Instrumentation/profiler overhead:
- Statistical comparison method:
- Noise/stopping rule:

## 4. Metrics

| Metric | Unit | Direction | Primary/guardrail | Collection method |
|---|---|---|---|---|
| p50/p95/p99/p99.9 | | | | |
| Throughput | | | | |
| CPU time/cycles/request | | | | |
| Allocation/retained memory/RSS | | | | |
| Queue depth/wait | | | | |
| Errors/timeouts/drops | | | | |
| Power/energy | | | | |

## 5. Integrity checks

- [ ] Work is not optimized away; output is validated.
- [ ] Generator is not saturated.
- [ ] Warm-up/cold state is intentional and equal.
- [ ] A/B builds, workload and measurement boundaries match.
- [ ] Raw samples/histograms and environment are saved.
- [ ] Coordinated omission and arrival-rate effects are addressed.
- [ ] Profiling is separate from low-overhead timing where needed.
- [ ] All guardrails and correctness checks are included.
