# Production Capacity, SLOs, and Performance Budgets

Microbenchmarks answer narrow questions. Production engineering must understand sustained load, tail latency, resource headroom, overload and failure recovery.

## 1. Start with service objectives

Translate product/service requirements into measurable objectives where known: availability, latency percentiles, throughput, error rate, startup/recovery, memory ceiling and resource cost. Do not invent an SLO. If none exists, report the missing requirement and propose candidate measurements rather than silently imposing a target.

Separate:
- **Service-level objective:** user-facing outcome over a time window.
- **Capacity target:** workload the service should sustain with headroom.
- **Performance budget:** component/resource allowance under a defined benchmark.
- **Hard resource limit:** body, queue, connection, memory or CPU ceiling.

A component budget is useful only if it is tied to the end-to-end objective and a stable measurement method.

## 2. Capacity model

Estimate and then measure:
- CPU time per request and throughput per core.
- Memory per idle connection and active request.
- Concurrent request and connection limits.
- Queue capacity and expected wait time.
- Request/response bytes and buffering.
- External dependency latency and connection pools.
- GC and allocation under sustained load.
- Startup and deployment footprint.

State assumptions. Capacity is constrained by the first saturated resource and changes with payload mix, cache hit rate, keep-alive, TLS, runtime, hardware and downstream services.

## 3. Saturation and overload behavior

Sweep concurrency and/or arrival rate until the system approaches saturation. Observe latency distributions, achieved throughput, error rate, queue depth, CPU, memory, event-loop delay, thread-pool wait, network and downstream saturation. Identify the knee of the curve and the failure mode beyond it.

Test admission control, bounded queues, load shedding, deadlines, cancellation, timeouts and graceful degradation. An unbounded queue is not capacity; it is deferred failure and memory growth.

## 4. Connection and memory capacity

Model memory as fixed process/runtime cost plus per-connection, per-request, queued-buffer, cache and external/native memory. Include idle keep-alive connections and slow clients. Test burst and soak behavior. Watch for high-water retention after load falls; a runtime/allocator retaining pages is not automatically a leak, but it still affects container capacity.

## 5. Performance budget schema

Each budget should specify:
- Name and owner.
- Metric and direction (lower/higher is better).
- Workload and semantic configuration.
- Runtime/compiler/build version and machine/container class.
- Measurement command/tool/version and warm-up/run policy.
- Baseline, target/threshold and tolerance.
- Sample/repetition method and known variance.
- Guardrails and consequences of failure.
- Review date and re-baseline approval policy.

Separate blocking correctness/security/resource caps from noisy statistical performance checks. Start new statistical budgets in observation/reporting mode until stability is established.

## 6. Budget examples (schema, not universal targets)

Examples of budget dimensions include router match at several route counts, middleware overhead at several depths, allocation bytes/request, memory per connection, cold startup, first request, JSON serialization at representative sizes, p99 HTTP latency at defined load, sustained throughput per core, event-loop delay and maximum queue depth. Populate numbers only from measured baselines and requirements.

## 7. Regression policy

A regression should trigger investigation, not automatic threshold relaxation. Check machine/runtime drift, benchmark noise, workload changes, dependencies and actual code paths. Keep historical artifacts and record the rationale for every accepted baseline change. Avoid letting one aggregate score hide a severe regression in a critical workload.
