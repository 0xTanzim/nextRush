# Compiler, Generated Code, and Hardware Diagnostics

Use this reference when source-level reasoning and profiles leave a specific question about compiler/runtime output or hardware execution. It is not a requirement to inspect assembly for every change.

## 1. Follow the transformation pipeline

For TypeScript/JavaScript, distinguish:
1. TypeScript source and type checking.
2. Transforms/emitted JavaScript (if a compile/transpile step exists).
3. Bundled/minified artifact.
4. Runtime parsing/bytecode/interpreter representation.
5. JIT tiers and optimized machine code where applicable.
6. OS/kernel work and hardware execution.

The pipeline differs by runtime and build mode. Inspect the actual artifacts and runtime rather than assuming `tsc` is the only compiler or that emitted JavaScript maps one-to-one to instructions.

## 2. Questions generated-code inspection can answer

When supported and relevant, inspect whether:
- A hot function is inlined or remains a call.
- A bounds/type check is removed or retained.
- A value is boxed/unboxed or a temporary is materialized.
- A loop is vectorized.
- A property access is specialized or deoptimized.
- A value spills/reloads or creates extra memory traffic.
- A conversion/copy remains in the emitted path.
- Dead code/constant work is removed.

Generated code is evidence about a particular runtime version, architecture, flags and execution phase. Do not generalize it to all deployments.

## 3. Compiler and JIT controls

Record compiler/runtime versions, optimization flags, build mode and relevant environment. Verify flags with official/current runtime help. JIT diagnostics may perturb execution, change timing or expose unstable internal output. Use them to answer a narrow hypothesis, then benchmark without intrusive diagnostics.

For native toolchains, inspect relevant IR/assembly and compiler remarks when the build system supports them. For JavaScript runtimes, use supported profiler/JIT diagnostics for that exact engine/version. Do not invent flags or rely on undocumented internals in production code.

## 4. Assembly interpretation

When examining assembly, identify the exact symbol/optimized code version, architecture, calling convention and compiler context. Pay attention to instruction dependencies, branches, loads/stores, calls, vector operations and spills. Instruction count alone does not prove latency; independent instructions can overlap and one instruction can have high latency. Correlate with profiling/counters and a representative benchmark.

## 5. Hardware counters

Potential events include cycles, retired instructions, branch misses, cache misses/references, TLB events, stalled cycles and memory bandwidth. Event definitions, availability, precision, multiplexing and privilege requirements vary by CPU and OS. VMs and containers may restrict or virtualize them.

Do not infer a specific cache level or memory event from a generic “cache miss” counter unless the event definition supports that conclusion. Avoid comparing unlike processors or counter configurations directly. Record the exact counter/event description, collection tool and limitations.

## 6. When not to use this layer

Do not inspect assembly because it looks sophisticated. If a clear algorithmic issue dominates, fix or test that first. If a profiler shows the request is waiting on a database or network, CPU assembly is unlikely to answer the user-facing latency question. Use the least complex level that can establish the cause.
