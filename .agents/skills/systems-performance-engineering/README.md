# Systems Performance Engineering

**Version:** 3.0.0  
**Skill name:** `systems-performance-engineering`  
**Package type:** Agent Skill with progressive-disclosure references, templates and a local validator.

## Mission

An expert-agent performance engineering skill for cross-layer investigation and optimization. It covers workload/cost reasoning, data representation and DOD, memory hierarchy and allocators, CPU microarchitecture, ISA/SIMD, compiler IR/PGO/LTO, managed runtimes/JIT, concurrency memory models, operating systems, Linux resource controls, I/O/networking, accelerators, profiling, benchmarking, correctness/security, production capacity and energy.

The v3 package keeps the v2.0.0 evidence-first workflow and NextRush-specific request-path guidance, while making the general systems model cross-language and platform-aware. Platform-specific knowledge must be verified for the actual target before it is applied.

## Package layout

- `SKILL.md` — mission, four operating modes, principles, mandatory investigation pipeline, diagnosis order, evidence labels, reference map and definition of done.
- `references/00-topic-taxonomy-and-loading-map.md` — original 109-topic matrix, 57 added topics, applicability classifications and loading rules.
- `references/01-workload-cost-models-and-queueing.md` — contracts, workload distributions, complexity, Amdahl, Little's law and queueing.
- `references/02-diagnosis-and-performance-models.md` — cross-layer bottleneck classes, Roofline, latency/bandwidth and diagnosis ladder.
- `references/03-data-representation-and-numerics.md` — bit/byte operations, integer semantics, fixed point, floating point, encoding and compression.
- `references/04-algorithms-and-data-oriented-design.md` — DOD workflow, AoS/SoA/AoSoA, algorithms and data structures.
- `references/05-memory-hierarchy-and-locality.md` — caches, coherence, MLP, TLB, pages, NUMA and memory diagnosis.
- `references/06-allocation-allocators-and-gc.md` — stack/heap, allocators, arenas/pools, fragmentation, object lifetime, GC and memory accounting.
- `references/07-cpu-microarchitecture-and-topdown.md` — pipeline, frontend/backend, speculation, ILP, hybrid CPUs, PMUs and frequency/thermal.
- `references/08-isa-simd-and-vectorization.md` — ISA/ABI, SIMD, vectorization, SVE and portable fallback.
- `references/09-compiler-ir-pgo-and-code-generation.md` — IR/SSA, alias analysis, optimization passes, PGO, LTO, remarks, AOT/JIT and assembly.
- `references/10-managed-runtimes-and-jit.md` — managed runtime, GC, JavaScript engines and other runtime-specific guidance.
- `references/11-concurrency-memory-model-and-scheduling.md` — atomics, happens-before, lock-free, memory reclamation, pools and scheduling.
- `references/12-os-processes-and-scheduler.md` — process/thread model, scheduler, context switches and virtual memory.
- `references/13-linux-resource-controls-and-observability.md` — cgroups, PSI, perf, eBPF, ftrace, CPUFreq and kernel observation.
- `references/14-io-storage-and-networking.md` — I/O, storage, sockets, TCP/TLS, buffers and backpressure.
- `references/15-advanced-linux-io-and-packet-processing.md` — io_uring, XDP/AF_XDP, NIC topology, DMA and kernel bypass.
- `references/16-gpu-and-accelerator-performance.md` — GPU/accelerator execution, memory, occupancy, divergence and transfer costs.
- `references/17-profiling-and-hardware-counters.md` — profiling, PMU events, multiplexing, on/off-CPU and tracing.
- `references/18-benchmarking-statistics-and-experiment-design.md` — benchmark types, load models, coordinated omission, environment and statistics.
- `references/19-correctness-security-and-adversarial-performance.md` — invariants, testing, concurrency safety, side channels and resource exhaustion.
- `references/20-production-capacity-budgets-and-energy.md` — SLO, capacity, overload, cgroups, budgets and energy.
- `references/21-nextrush-request-path.md` — NextRush repository discovery and request-path inventory retained from v2.
- `references/22-typescript-build-and-package-engineering.md` — TypeScript build, module graph, package exports and runtime matrix.
- `references/23-platform-discovery-and-source-verification.md` — environment discovery, sources, version applicability and evidence labels.
- `references/24-optimization-patterns-and-traps.md` — technique trade-offs, applicability and false rules.
- `references/25-authoritative-source-index.md` — curated technical source index verified for the v3 research snapshot.
- `templates/` — architecture, environment, investigation, benchmark, hypothesis, budget, acceptance and v3 quality-scorecard templates.
- `scripts/validate_skill.py` — standard-library-only structural, taxonomy, path and manifest validator.
- `scripts/build_manifest.py` — regenerate the SHA-256 manifest after package changes.
- `templates/v3-quality-scorecard.md` — hard 20-category audit rubric. A score is manual/evidence-based; the validator does not invent technical quality scores.

## Design decisions

1. Preserve v2's three modes and ten principles, adding a fourth architecture/capacity-review mode.
2. Retain NextRush request-path knowledge as a specialized adapter, not the universal systems model.
3. Keep the original 109 topics and explicitly route each to references; add missing diagnostic topics separately.
4. Distinguish core concepts, conditional techniques and specialist techniques. No blanket optimization mandates.
5. Treat DOD as access-pattern-driven data design, not an anti-OOP rule.
6. Separate CPU latency, execution throughput, memory latency/bandwidth, queueing, off-CPU wait and device/network costs.
7. Use vendor-specific TMA/PMU/ISA guidance only on the matching architecture and supported tool/kernel version.
8. Require evidence, correctness, security, bounded resources and rollback for accepted changes.
9. Verify volatile platform facts at task time. The source index is a research starting point, not a replacement for live environment discovery.

## Installation

Copy the `systems-performance-engineering/` directory into the skill location used by the target agent. Do not create a second competing skills directory. Merge relevant guidance from `AGENTS-md-integration.md` into existing repository instructions without deleting local rules.

The package follows the common Agent Skills layout (`SKILL.md` plus optional `references/`, `templates/`, `scripts/`). Confirm the target agent's exact frontmatter and relative-file loading support. Keep the root skill available for discovery; load references selectively.

## Validation

Run from the extracted package directory:

```bash
python3 scripts/build_manifest.py  # after changing package files
python3 scripts/validate_skill.py
```

The validator checks frontmatter fields, reference/template paths, topic IDs, code-fence balance, manifest checksums and required package files. It does **not** prove that every technical claim is true, that the agent can access a profiler, or that a performance improvement exists. Use the 20-category scorecard and source-specific technical review for those judgments.

## Scope and limitations

- No NextRush source repository is bundled. `references/21-nextrush-request-path.md` is a discovery map, not a pre-filled architecture truth.
- Hardware-counter names, event equations, runtime flags, kernel interfaces, page sizes, cache properties and scheduling details vary. Discover and verify the target.
- Platform-specific performance recommendations require actual measurements or a clearly labelled hypothesis.
- GPU, kernel-bypass, RDMA, CXL and DPU topics are conditional/specialist; they should not enter a normal application investigation without evidence.

## Version history

See `CHANGELOG.md`.
