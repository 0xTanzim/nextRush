# systems-performance-engineering

**Version:** 2.0.0  
**Skill name:** `systems-performance-engineering`

A repository-aware, evidence-driven systems performance engineering skill for NextRush and TypeScript multi-runtime frameworks. V2 preserves the mature V1 cost model, CPU/cache, memory/GC, runtime, OS/concurrency, networking, request-path, profiling and optimization references while adding build/package engineering, algorithmic analysis, correctness/security under adversarial load, production capacity, performance budgets and generated-code diagnostics.

## Package contents

- `SKILL.md` — activation, repository orientation, three operating modes, engineering principles, investigation workflow, budget rules and definition of done.
- `references/01-cost-model-and-reasoning.md` — scope, counts, complexity, Amdahl's law, latency/throughput/queueing and falsifiable hypotheses.
- `references/02-cpu-execution-and-caches.md` — instructions, registers, branches, cache hierarchy, locality, DRAM/NUMA, coherence, SIMD and hardware counters.
- `references/03-memory-allocation-and-gc.md` — allocation, object lifetime, GC, data representation, buffers, pools, RSS and capacity.
- `references/04-javascript-runtime-and-jit.md` — JavaScript runtime semantics, V8/JSC differences, JIT, event loop and typed arrays.
- `references/05-os-processes-and-concurrency.md` — processes, threads, scheduling, event loops, queues, saturation and overload.
- `references/06-kernel-networking-and-io.md` — syscalls, TCP/HTTP, TLS, streaming, backpressure, connections and storage I/O.
- `references/07-next-rush-request-path.md` — repository architecture discovery and NextRush lifecycle/request-path investigation. It is a checklist, not a claim about uninspected source.
- `references/08-profiling-and-benchmark-methodology.md` — profiling, benchmark design, statistics, workload models, integrity and regression guardrails.
- `references/09-optimization-patterns-and-traps.md` — architectural choices, memory/data techniques, safe acceptance and common false rules.
- `references/10-typescript-build-and-package-engineering.md` — TypeScript erasure, compiler/build pipeline, module graph, package exports and startup.
- `references/11-algorithms-and-data-structures.md` — complexity, router/dispatch design, workload distributions and data-structure trade-offs.
- `references/12-correctness-security-and-adversarial-performance.md` — invariants, test strategies, resource exhaustion and hostile workloads.
- `references/13-production-capacity-and-performance-budgets.md` — SLOs, capacity, saturation, resource limits and budget ownership.
- `references/14-compiler-generated-code-and-hardware-diagnostics.md` — emitted output, JIT/IR/assembly and hardware-counter interpretation.
- `templates/architecture-map.md` — repository-derived architecture map.
- `templates/benchmark-plan.md` — reproducible benchmark plan.
- `templates/investigation-record.md` — investigation, evidence, validation and conclusion record.
- `templates/performance-budget.md` — workload-specific, owned performance guardrail.
- `AGENTS-md-integration.md` — compact root instruction integration.

## V2 design principles

1. Preserve the V1 evidence-first method and mature technical guidance.
2. Keep hardware-aware reasoning conditional on the workload and evidence.
3. Never mandate stack allocation, bitsets, zero-copy, pooling, SIMD, lock-free algorithms or zero allocations as universal rules.
4. Separate verified repository facts, source observations, hypotheses and unknowns.
5. Treat correctness, security, compatibility, backpressure and bounded resources as hard constraints.
6. Use reproducible baselines and performance budgets derived from actual requirements and measurements.
7. Load references selectively instead of forcing every low-level detail into every task.

## Installation

Copy the `systems-performance-engineering/` directory into the skill location already used by the repository/agent. Do not create a second competing skills directory. Merge the relevant compact guidance from `AGENTS-md-integration.md` into the existing root `AGENTS.md`; preserve unrelated project instructions.

Verify that the coding agent supports the `SKILL.md` frontmatter convention and can read relative reference paths. Explicitly reference the skill for non-trivial performance-sensitive work if automatic discovery is unreliable.

## Companion procedures

The skill teaches reasoning and investigation. It does not replace repository-specific commands or artifact conventions. If available, use the repository's `framework-profiling` skill for concrete NextRush profiling commands and `framework-audit-profiling` for audit/comparison workflows and `.audit/` artifacts. Verify that these companion skills actually exist and read their instructions before relying on them. If they are absent, discover existing scripts/tooling; never invent commands or pretend the companion procedure ran.

## Repository-specific limitation

This package was upgraded from the supplied V1 skill ZIP. The NextRush source repository was not included in that ZIP. Therefore V2 provides an architecture-discovery process and blank architecture-map template; it does not fabricate the current NextRush package graph, call paths, runtime support or benchmark commands. Populate those from the actual repository before making implementation-specific claims.

## Version history

- **2.0.0** — Preserved and expanded the V1 skill; added operating modes, stronger repository orientation, TypeScript build/package engineering, algorithmic complexity, adversarial correctness/security, production capacity/budgets, compiler/generated-code diagnostics and practical templates.
