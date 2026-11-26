# Memory, Allocation, Object Lifetime, and Garbage Collection

## 1. Stack is not the same as the JavaScript call stack

At the native level, stack frames commonly hold return information, saved registers and stack-resident values. JavaScript engines use interpreter frames, optimized frames, heap objects and internal representations that change with execution tier. A TypeScript local variable is not guaranteed to occupy a native stack slot; it may be held in a register, represented indirectly, stored on a heap object, or optimized away.

Treat “stack versus heap” as a conceptual starting point, not a way to infer physical layout from source.

## 2. Allocations: rate, size, and lifetime

Allocation cost depends on runtime implementation, object type and size, allocation rate, heap state, synchronization and subsequent collection. Many small objects may be cheap to allocate in a young generation but still create pressure through volume. Objects surviving collection may be promoted; long-lived graphs increase retained memory. Large buffers may use external/native memory accounting.

Measure at least these dimensions when relevant:
- Objects allocated per operation.
- Bytes allocated per operation.
- Total allocation rate under throughput load.
- Live/retained heap after warm-up and after a representative load.
- Peak RSS and external/native memory where relevant.
- GC frequency, pause distribution and CPU share.

Allocation volume and memory leaks are different problems. A workload can allocate heavily but retain little; another can allocate modestly yet retain request objects indefinitely.

## 3. Common sources of avoidable allocation

Investigate rather than assume:
- Rebuilding invariant arrays/maps/closures or middleware chains per request.
- Repeatedly constructing wrappers for the same object or converting between equivalent forms.
- Multiple string/byte conversions or copies along one path.
- Eager parsing/decoding of headers, query, cookies or body that handlers never read.
- Temporary collections created just to pass values between adjacent layers.
- Repeated serialization metadata/schema/regex compilation.
- Logging or tracing payloads that copies large values unnecessarily.
- Closures retaining large contexts or request/response objects beyond their intended lifetime.

Some abstractions are important for ownership, correctness or clarity. Remove allocation only after confirming it matters and preserving identity, mutability, cancellation, lifetime and error semantics.

## 4. Object lifetime and retention

For every request-owned object, ask:
- Who creates it and who owns it?
- Who holds references after the request completes?
- Could a closure, listener, cache, timer, promise, hook, logger, trace buffer or global registry keep it alive?
- Is cleanup required on success, rejection, abort, disconnect and timeout?
- Is the resource bounded under long-running load?

Memory-retention investigations need evidence such as heap snapshots and retaining paths. RSS alone cannot identify which JavaScript objects are retained. Heap size alone cannot describe total process memory. Use the runtime's documentation to understand metric semantics.

## 5. Garbage collection mechanisms and trade-offs

Managed runtimes typically trace reachability. Common strategies include generational collection, marking, sweeping, compaction, and incremental or concurrent work, but the exact implementation varies by engine/version.

GC may affect performance through:
- CPU consumed by collection work.
- Pauses or scheduling interference.
- Promotion and scanning of long-lived objects.
- Pointer updates/write barriers in relevant runtimes.
- Heap growth and memory pressure.
- Collection triggered by high allocation rate.

Do not write “avoid all objects.” Objects can simplify ownership and are often efficiently allocated. Aim to remove unnecessary allocations on measured hot paths, reduce accidental retention, and keep memory bounded. A design with fewer objects but much more manual mutation or retained pooled objects may be worse.

### Pooling and reuse

Pooling can reduce allocation churn but introduces lifetime and correctness risks: stale data, use-after-reuse, concurrent ownership, retained memory, complex cleanup and cross-request contamination. It can also defeat runtime allocation optimizations. Pool only after measured evidence; establish explicit ownership, maximum pool size, reset invariants, failure/cancellation cleanup and tests.

## 6. Buffers and copying

Track bytes, not only objects. A request may cross several representations: a string, encoded bytes, copied body, stream chunks, and runtime-specific buffers. Determine which conversions are contractually required, which can be delayed, and which can be avoided.

Zero-copy claims require care: a view/slice may still share and retain a large backing allocation; a native API may copy internally; ownership and mutability can constrain reuse. Streaming reduces buffering only when the path actually preserves streaming and backpressure.

## 7. Virtual memory and metrics

- **RSS**: physical memory currently resident for the process, subject to OS reporting details.
- **Virtual size/address space**: mapped address-space range, not the same as physical memory used.
- **Managed heap**: runtime-defined managed memory; excludes or accounts differently for native/external allocations depending on the engine.
- **External memory**: native buffers or other memory outside the ordinary managed heap, where the runtime reports it.

Page faults, TLB misses, swapping, cgroup limits, copy-on-write and OOM behavior can matter in constrained or large-memory environments. Diagnose them using OS/container metrics rather than inferring them from JavaScript heap graphs alone.

## 8. Diagnostic decision tree

- High allocation rate + frequent GC + CPU profile showing GC: investigate short-lived allocation volume and expensive allocations.
- Heap/RSS rises continuously under stable workload: inspect retaining paths, caches, listeners, queues and external buffers.
- Heap stable but RSS high: examine native/external memory, allocator arenas, mappings and platform reporting.
- Allocation profile looks clean but p99 spikes during load: correlate GC, event-loop delay, queueing, OS scheduling and downstream I/O.
- Memory reduction but throughput regression: compare allocation, copying, cache locality, branches and runtime optimization rather than assuming smaller memory is faster.

## 9. Data representation, compactness, and object layout

For hot data, inspect the representation the runtime actually uses before proposing a change. Relevant questions include object/array density, pointer indirection, tagged values, headers, alignment, padding, backing stores, wrapper objects and external buffers. JavaScript does not provide portable control over ordinary object field offsets, cache-line placement or register residency.

Candidate representations include contiguous arrays, typed arrays, bitsets/bitmaps, compact integer IDs, packed flags, fixed-capacity buffers, structure-of-arrays (SoA), and array-of-structures (AoS). Choose based on access patterns, update frequency, iteration, concurrency, memory density and conversion cost.

A bitset can reduce storage for many boolean flags, but individual bit extraction/update, atomicity and readability have costs. Some language/runtime collections are already bit-packed; inspect their actual representation. Do not replace every boolean array mechanically.

Inline-capacity or stack-backed collections can avoid some heap traffic in suitable native languages, but are not a general TypeScript optimization. In managed runtimes, arrays and typed arrays are generally runtime-managed objects; do not describe a TypeScript local as guaranteed stack memory.

## 10. Arenas, pools, and bounded reuse

For native or explicitly controlled allocation systems, arenas/regions can make group lifetime and release efficient; slabs/pools can reduce allocator work for stable object sizes. In managed runtimes, object pools can increase retention and defeat generational allocation advantages. Evaluate:
- Allocation rate and size distribution.
- Lifetime distribution and safe reset point.
- Maximum retained capacity and trim policy.
- Cross-request and cross-tenant isolation.
- Reentrancy and concurrent ownership.
- Error, abort and timeout cleanup.
- High-water behavior after bursts.

A pool without a hard bound and cleanup tests is a potential memory leak with a more complicated API.

## 11. Memory accounting under load

Model memory as a function of concurrency, not just one request. Include per-connection state, per-request objects, body buffers, queued work, caches, runtime overhead, native/external memory and allocator slack. Estimate a lower bound, then validate with process/container metrics under representative and worst-case loads. Distinguish live application data from allocator-retained pages and runtime heap reservation.

