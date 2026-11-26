# Suggested root AGENTS.md integration

Merge this compact section into the existing performance-engineering area. Integrate rather than duplicate project-specific rules.

## Systems-level engineering mindset

For non-trivial performance-sensitive work, load the `systems-performance-engineering` skill. Use it to reason from workload and contract through algorithms, NextRush architecture, TypeScript build/package output, runtime, memory, CPU, OS, networking and production behavior as relevant.

1. Trace the real implementation and lifecycle before changing code. Separate build, startup, first-use, request, response, failure and under-load work.
2. Inspect repository instructions, worktree state, runtime/build versions, supported targets, tests and existing profiling procedures. Preserve user work.
3. Treat suspected costs as hypotheses. Use evidence matched to the suspected resource; distinguish measured facts, code observations, hypotheses and unknowns.
4. Fix algorithmic or architectural waste before micro-optimizing instructions when evidence supports that order.
5. Never mandate stack allocation, bitsets, pooling, zero-copy, SIMD, lock-free code, or zero allocations without workload-specific evidence and a correct ownership/lifetime model.
6. Preserve API behavior, error semantics, security, runtime conformance, cancellation, streaming/backpressure and bounded resource use.
7. Validate with comparable benchmarks and relevant correctness/conformance tests. Report variance, regressions, limitations and uncertainty honestly.

For concrete NextRush profiling commands, read the repository's `framework-profiling` skill if present. For audits/comparisons and `.audit/` artifacts, read `framework-audit-profiling` if present. Verify their actual instructions; do not assume they exist or invent commands. The systems-performance skill owns reasoning and decision discipline; companion skills own their documented repository-specific procedures.

## Performance change acceptance

Keep the existing project rules requiring a baseline where feasible, a stated hypothesis, before/after comparison, relevant correctness and runtime-conformance tests, explicit trade-offs, a fallback when specialized-path preconditions require one, and a regression guardrail where practical. A performance budget must be tied to a defined workload, environment, measurement method, owner and noise tolerance. Do not claim a win unless evidence supports it at the layer being discussed.

## Scope control

System investigation is read-only by default. Do not change CI, benchmark thresholds, dependencies, lockfiles, public contracts or release configuration without explicit authorization. Do not apply deep hardware analysis mechanically to unrelated tasks.
