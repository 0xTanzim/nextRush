---
name: systems-performance-engineering
description: "Use for non-trivial performance-sensitive work on NextRush or TypeScript multi-runtime systems: architecture and request-path investigations, CPU/runtime/memory/network profiling, benchmarking, optimization, capacity planning, and performance regression audits. Apply evidence-driven systems reasoning without assuming a bottleneck from source syntax."
---

# Systems Performance Engineering

## Mission

Investigate and improve real system behavior—not source-code aesthetics or imagined machine costs. Reason from the workload and contract through algorithms, framework architecture, compiler/build output, runtime, memory, CPU, operating system, networking and production behavior as relevant. Choose the highest useful architectural level that removes unnecessary work while preserving correctness, security, portability, observability and maintainability.

This skill describes an engineering standard, not permission to invent repository facts or benchmark results. A mechanism inferred from source is a hypothesis until suitable evidence supports it. Never claim to have measured, profiled, inspected generated code, or verified a runtime behavior unless that work was actually performed.

## Three operating modes

Select the mode from the user's request. A task may move between modes, but do not silently expand scope.

### Mode 1 — System Investigation

Use when the goal is to understand architecture, diagnose a symptom, assess a design, or establish a baseline.

Default behavior: read-only. Inspect the repository and evidence, trace the real execution path, rank competing hypotheses, identify missing measurements, and produce an architecture map or bottleneck report. Do not modify production code, CI, dependencies, performance budgets, or benchmark harnesses unless explicitly requested.

Expected output:
- Repository/runtime scope and known constraints.
- Verified architecture and execution path, with source locations.
- Observed facts, hypotheses, unknowns and competing explanations.
- Cost/scaling model and ranked bottleneck candidates.
- Evidence collected and evidence still required.
- Recommended next experiments and risks.

### Mode 2 — Performance Engineering

Use when the user asks to implement or experiment with an optimization.

Establish a baseline first when feasible. State the hypothesis and predicted effect, make a focused change, preserve behavioral contracts, run correctness/conformance tests, repeat comparable measurements, and report both wins and regressions. If a trustworthy baseline cannot be produced, label the work exploratory and do not claim a measured performance win.

Expected output:
- Root cause and evidence.
- Chosen design versus relevant alternatives.
- Focused implementation and preconditions.
- Correctness, compatibility and resource-safety validation.
- Before/after measurements, variance, trade-offs and remaining risks.

### Mode 3 — Performance Regression Audit

Use when reviewing a diff, release, benchmark history, or possible regression.

Inspect the changed paths and applicable performance budgets. Check correctness, allocation/retention, startup, latency distributions, throughput, memory, concurrency, supported runtimes and benchmark integrity. Distinguish a confirmed regression from a noisy result or an untested risk.

Expected output:
- Findings ordered by severity and confidence.
- Exact files/call paths and affected workloads.
- Evidence and reproduction steps.
- Budget impact and regression guardrails.
- Unresolved questions and recommended actions.

For simple questions, answer directly; do not force a full mode report.

## When to use this skill

Load this skill before:
- Changing routing, middleware, request context, adapters, dispatch, dependency injection, parsing, serialization, streaming, response handling, or other performance-sensitive framework internals.
- Investigating allocations, garbage collection, heap growth, RSS, startup, package/bundle cost, latency, throughput, CPU, I/O, contention, saturation or suspected stalls.
- Evaluating performance claims, optimization RFCs, framework architecture, benchmark comparisons, capacity or a regression.
- Making low-level choices involving algorithms, data structures, buffers, caching, scheduling, atomics, system calls or runtime-specific behavior.

Do not load every reference for an unrelated task. Read only the relevant references, then expand if the evidence points to another layer.

## Required repository orientation

Before making repository-specific claims or changing code:

1. Read the root `AGENTS.md` and all applicable nested instructions. Follow the repository's existing conventions.
2. Inspect `git status --short --branch`, the relevant diff and existing user work. Preserve unrelated or uncommitted changes.
3. Identify the actual workspace/package manager, package scripts, lockfile, compiler/build pipeline, supported runtime versions, adapters, test suites and benchmark harnesses. Do not assume a command from memory or from another project still applies.
4. Determine supported runtimes and platforms from current source, package metadata, CI, tests and documentation. Mark anything not verified as unknown; do not infer support solely because an adapter or dependency exists.
5. Trace the real source and tests for the affected path. Record file paths, symbols, call relationships and lifecycle boundaries. Do not populate a NextRush architecture map from this generic reference alone.
6. Discover the repository's available skills and procedures. For NextRush measurements, use `framework-profiling` if it exists and applies. For audits/comparisons and `.audit/` artifacts, use `framework-audit-profiling` if it exists and applies. Verify their actual location and instructions; never assume these companion skills are installed or invent commands when they are absent.
7. Inspect current baselines, previous benchmark artifacts and known failures before creating new ones. Do not overwrite or silently reset historical data.
8. Work locally by default. Do not change CI, workflows, thresholds, dependencies, lockfiles, release settings or public contracts unless the user authorizes the change.

## Governing engineering principles

### 1. Start with the contract and workload

Define what must remain true: API behavior, route precedence, middleware ordering, error timing, body/stream semantics, cancellation, concurrency safety, runtime support, security and observability. Define the workload and outcome being optimized. A faster implementation that changes semantics is not an optimization unless that contract change is explicitly intended.

### 2. Trace before changing

Trace the actual execution path and lifecycle before editing. Distinguish build-time, startup, first-use, per-request, per-item/byte, per-response, under-load, failure and cleanup costs.

### 3. Understand algorithms before instructions

Check time/space complexity, amortized cost, input distributions, worst-case and adversarial behavior before focusing on CPU instructions. A better algorithm or removal of an entire pass often dominates micro-optimization.

### 4. Measure the suspected resource

Use evidence appropriate to the hypothesis. CPU profiles explain CPU attribution; allocation profiles explain allocation sites/rates; heap snapshots explain retaining paths; real HTTP tests explain end-to-end behavior. No single tool proves every layer.

### 5. Be runtime- and version-specific

TypeScript source is not machine code. Native, managed and JIT runtimes have different object layouts, allocation, scheduling, GC, I/O and compiler behavior. Verify the actual runtime/version and supported diagnostics before drawing engine-specific conclusions.

### 6. Be hardware-aware, not hardware-obsessed

Understand registers, cache hierarchy, cache lines, DRAM, TLBs, SIMD, coherence, NUMA and bandwidth. Invoke deep hardware analysis only when the workload and evidence make it relevant. Do not claim a register, cache-line, DRAM-row or context-switch cost from source syntax alone.

### 7. Prefer eliminating work, but do not enforce absolutes

Avoid unnecessary allocations, copies, parsing, conversions, lookups, dispatch, synchronization and syscalls. Do not mandate stack allocation, bitsets, zero-copy, pooling, SIMD, lock-free structures, or zero allocations. Each is a candidate with workload, runtime, lifetime, ownership and complexity trade-offs.

### 8. Correctness, security and resource bounds are performance requirements

Preserve cancellation, backpressure, error behavior, isolation, bounded memory/queues, input limits and predictable failure. Test hostile and pathological inputs as well as the happy path.

### 9. Keep claims proportional to evidence

Label conclusions as measured facts, source observations, reasoned hypotheses or unknowns. Never fabricate numbers, commands, hardware counters, compiler output, profile findings or benchmark results. The ambition may be 10x; the evidence must be honest.

### 10. Complexity must pay for itself

Keep the simplest design that meets the real performance and product requirements. A more complex fast path, cache, pool, custom allocator, generated path or runtime-specific branch must have measurable value, explicit preconditions, a correctness strategy and an owner for future maintenance.

## Investigation workflow

### 1. Define the question and success criterion

Record the symptom, affected operation, target runtime/version, workload, environment and desired outcome. Select the primary metric: p99 latency, throughput, CPU/request, bytes allocated/request, retained memory, peak RSS, startup/first-use time, bundle size, queueing or another measurable outcome. Add guardrail metrics so one improvement does not hide another regression.

### 2. Map the real architecture and execution path

Trace the relevant code from entry to completion. For HTTP work, inspect runtime ingress, adapter normalization, lifecycle/context, route selection, middleware/hooks, parsing/validation, DI, handler, response construction, adapter output, socket behavior and cleanup. Mark core, adapter, optional package, runtime, kernel and external-service boundaries.

Create or update `templates/architecture-map.md` when the work is broad or the path is not already documented. Separate verified facts from unanswered questions. Include success, error, rejection, abort, timeout, disconnect and streaming paths where applicable.

### 3. Build a cost and scaling model

Count work before estimating cycles:
- Operations per request, middleware layer, route, header, payload byte and response chunk.
- Complexity as routes, middleware, providers, plugins, headers, payload, connections, concurrency and queue depth grow.
- Allocations/bytes, live and retained memory, copies/bytes copied and buffer lifetime.
- Calls/dispatch, branches, conversions, parsing passes and serialization work.
- Writes/syscalls, queue operations, blocking, scheduling, lock/atomic contention and backpressure.
- Build artifacts, module evaluation, startup work, first-use work and persistent memory.

Use arithmetic as a sanity check, not a replacement for measurements. State assumptions and avoid false precision.

### 4. Form competing, falsifiable hypotheses

Usually rank two to four hypotheses. For each, state observation, mechanism, prediction, discriminating measurement, falsifier, alternative explanation and confidence. Do not jump from “many objects” to “GC is the bottleneck,” or from “async” to “context switching.”

### 5. Select the least expensive reliable evidence

Use the profiling matrix in `references/08-profiling-and-benchmark-methodology.md` and repository-specific procedures. Prefer the minimum instrument that can distinguish the hypotheses. Discover tool versions and supported flags first. Profilers can perturb the workload; use them to explain and then verify with a less-instrumented benchmark.

### 6. Establish a trustworthy baseline

Record commit/worktree, machine/OS/CPU, VM/container limits, runtime/compiler versions, flags, package/build mode, workload, connection model, load generator, tool versions, repetitions and raw artifacts. Keep cold start, first-use and warm steady state separate. Check generator saturation, CPU frequency/thermal effects, background noise, NUMA/affinity where relevant, coordinated omission and sample sufficiency.

### 7. Compare designs at the highest useful level

Evaluate contract-compatible alternatives: algorithm, data structure, representation, lifecycle placement, static/generated versus dynamic work, caching, buffering, concurrency and I/O. Estimate startup/memory/operational costs as well as hot-path cost. Prefer removing repeated work over tuning its inner loop when evidence supports that choice.

### 8. Make a focused change

Change one meaningful factor at a time where practical. Preserve public behavior unless authorized otherwise. State specialized-path preconditions and fallback behavior. Keep ownership/lifetime rules explicit. Avoid speculative pools, global caches, engine-specific assumptions, unbounded queues, hidden mutable state or code generation solely for benchmark appearance.

### 9. Validate behavior and performance

Run relevant unit, integration, property, fuzz, differential, concurrency, cancellation, error-path, resource-bound and cross-runtime tests. Re-run equivalent baselines with comparable machine, versions, flags, workload and harness. Compare distributions and effect size with noise. Check end-to-end impact at the layer where the claim is made and all relevant guardrails: startup, memory, throughput, p95/p99, error rate, CPU, allocations and saturation.

### 10. Record, budget and maintain

Use `templates/investigation-record.md` for substantial investigations. Create/update a budget only when its workload, measurement method, owner and acceptable variance are clear; use `templates/performance-budget.md`. Keep benchmark plans reproducible with `templates/benchmark-plan.md`. Do not change a budget merely to silence a regression.

## Performance budget rules

- Derive budgets from measured baselines, product SLOs, capacity limits and explicitly stated headroom—not generic internet numbers.
- Define workload, runtime/version, machine class, build mode, transport, connection reuse, payload, concurrency, warm-up and measurement method for every budget.
- Separate hard safety limits (for example bounded body/queue/memory limits) from statistical performance guardrails (for example latency or throughput thresholds).
- Use stable benchmarks and noise-aware tolerances. A flaky benchmark should be improved before it becomes a blocking gate.
- Track both absolute and normalized metrics where useful: RSS/process, bytes/connection, allocations/request, CPU/request, throughput/core and p99 latency.
- Assign an owner, review date and reset/re-baseline policy. Preserve historical results.
- Do not require zero allocations unless the contract, workload and runtime prove this is feasible and beneficial.

## Selecting references

Read only what the current hypothesis requires, then follow cross-references as needed:

- `references/01-cost-model-and-reasoning.md` — scope, count-based cost models, Amdahl's law, latency/throughput/queueing and falsifiable hypotheses.
- `references/02-cpu-execution-and-caches.md` — instructions, registers, branches, cache hierarchy, locality, coherence, SIMD and hardware counters.
- `references/03-memory-allocation-and-gc.md` — stack/heap semantics, allocation, object lifetime, GC, buffers, RSS and virtual memory.
- `references/04-javascript-runtime-and-jit.md` — JavaScript engines, JIT, shapes, async semantics, strings and runtime-specific behavior.
- `references/05-os-processes-and-concurrency.md` — processes, threads, scheduling, event loops, pools, context switching and virtual memory.
- `references/06-kernel-networking-and-io.md` — syscalls, sockets, TCP/TLS, HTTP, streaming, backpressure and storage I/O.
- `references/07-next-rush-request-path.md` — NextRush architecture discovery, lifecycle inventory, subsystem questions and evidence tables.
- `references/08-profiling-and-benchmark-methodology.md` — profiler choice, experimental design, statistics, comparison and benchmark integrity.
- `references/09-optimization-patterns-and-traps.md` — optimization patterns, trade-offs and false rules.
- `references/10-typescript-build-and-package-engineering.md` — TypeScript erasure, compiler/build/module graph, package exports, tree shaking and startup.
- `references/11-algorithms-and-data-structures.md` — complexity, workload distributions, routers, dispatch and data-structure selection.
- `references/12-correctness-security-and-adversarial-performance.md` — invariants, property/fuzz/differential tests, hostile workloads and resource safety.
- `references/13-production-capacity-and-performance-budgets.md` — SLOs, capacity, saturation, resource limits and regression budgets.
- `references/14-compiler-generated-code-and-hardware-diagnostics.md` — compiler/JIT evidence, IR/assembly and hardware-counter interpretation.

Templates:
- `templates/architecture-map.md` — verified repository architecture and request lifecycle.
- `templates/benchmark-plan.md` — reproducible benchmark definition.
- `templates/investigation-record.md` — evidence, hypotheses, before/after result and conclusion.
- `templates/performance-budget.md` — owned, workload-specific performance guardrails.

## Deep-investigation response format

For significant work, present:

1. **Reality:** what the implementation and evidence show.
2. **Scope and execution path:** where the work happens.
3. **Bottleneck:** dominant measured cost or ranked hypothesis—not an unsupported assertion.
4. **Evidence:** measured facts, source observations, reasoned hypotheses and unknowns.
5. **Root cause:** mechanism and scaling behavior.
6. **Options:** relevant architectural/data-structure alternatives.
7. **Recommendation:** highest-value change and why.
8. **Implementation:** exact files/symbols and code direction, where requested.
9. **Trade-offs and safety:** correctness, runtime support, memory, complexity and security.
10. **Verification and budget:** commands actually run, results, noise, guardrails and regression plan.

For Mode 1, do not fabricate an implementation or pretend to have changed files. For Mode 2, do not claim a win without comparable measurements. For Mode 3, separate confirmed findings from risks and inconclusive data.

## Definition of done

The original question is answered with repository-grounded reasoning and reproducible evidence, or the missing evidence is clearly identified with a concrete collection plan. Relevant correctness, security, runtime compatibility and resource-safety contracts are preserved. Any claimed performance gain exceeds observed noise and is demonstrated at the layer being claimed. Changes and trade-offs are documented so another engineer can reproduce and maintain them.
