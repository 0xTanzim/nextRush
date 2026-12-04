# Suggested Repository Agent-Instruction Integration

Merge the following compact policy into the repository's existing performance-engineering section. Integrate rather than duplicate; preserve project-specific instructions and user changes.

## Expert systems performance engineering

For non-trivial performance-sensitive work, load the `systems-performance-engineering` skill. Reason from workload and contract through algorithm, data representation/DOD, memory, compiler/build, runtime, CPU microarchitecture, concurrency, OS/kernel, I/O/network/device and production behavior as applicable.

1. Trace the actual implementation, lifecycle and resource ownership before editing.
2. Inspect root/nested agent instructions, git/worktree state, toolchain/runtime versions, supported targets, tests, existing profiling procedures and previous benchmark artifacts. Preserve user work.
3. Discover the actual target hardware/OS/deployment limits. Do not assume CPU core symmetry, ISA features, cache/page sizes, PMU support, cgroup visibility or bare-metal execution.
4. Treat suspected costs as competing hypotheses. Match evidence to the layer: on-CPU versus off-CPU, allocation versus retention, cache latency versus bandwidth, compute versus queueing/I/O.
5. Use DOD and data-layout changes only when access patterns and measurements justify them. Preserve ownership, lifetime, numerical semantics and concurrency safety.
6. Do not mandate bit packing, pooling, arena allocation, zero-copy, branchless code, SIMD, affinity, lock-free algorithms, huge pages, kernel bypass, GPU offload or zero allocations.
7. Preserve API/ABI/protocol semantics, validation, security, cancellation, streaming/backpressure, bounded resources and supported-runtime compatibility.
8. Establish comparable baselines. Record exact workload, machine, toolchain, runtime, flags, load model, warm-up, repetitions and uncertainty. Do not claim a win from a single best run.
9. Validate relevant correctness, failure, security, concurrency, resource-limit and cross-platform paths. Report regressions and unresolved evidence honestly.
10. Keep specialized paths observable, testable, reversible and documented with preconditions/fallbacks.

For concrete repository commands, use existing documented project procedures or companion skills only after verifying they exist and reading their instructions. The systems-performance skill owns cross-layer reasoning; project-specific procedures own local commands and artifact conventions.

## Scope and safe changes

System Investigation is read-only by default. Do not change CI, workflows, benchmark thresholds, dependencies, lockfiles, release settings, public contracts, kernel settings, power limits or deployment policy without explicit authorization. Do not run destructive or high-load tests against shared/production systems without permission.
