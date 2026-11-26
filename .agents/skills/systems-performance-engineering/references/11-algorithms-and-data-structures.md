# Algorithmic Complexity and Data-Structure Engineering

A better algorithm usually has more leverage than low-level tuning. Complexity is not the whole cost model, but it reveals how work grows and where pathological behavior can emerge.

## 1. Define dimensions and distributions

For every subsystem, identify input dimensions: routes, path length, segments, parameters, middleware count, providers, headers, body bytes, response chunks, plugins, cache entries, connections, concurrency and queue depth. Measure realistic distributions, common cases, misses, boundaries and adversarial inputs.

State whether the expected complexity is worst-case, average-case, amortized or dependent on hash/runtime assumptions. Never present expected O(1) as a hard worst-case guarantee without qualification.

## 2. Complexity checklist

For each operation, record:
- Time complexity in relevant dimensions.
- Auxiliary and retained space complexity.
- Construction/update cost versus lookup/read cost.
- Amortized behavior and resize/rehash spikes.
- Worst-case and adversarial behavior.
- Constant factors, allocation and locality likely to matter.

A Big-O improvement can lose for tiny inputs due to setup, indirection or memory overhead. A simple scan can be best for a small fixed set. Benchmark realistic sizes and include growth curves, not a single point.

## 3. Router architecture

Compare possible approaches only after documenting route semantics: static/dynamic segments, parameter names, wildcards, optional segments, method matching, host/version constraints, precedence, case sensitivity, trailing slash, decoding, ambiguity and registration mutation.

Potential designs include linear scans, method/path maps, prefix tries, radix trees, segment tries, generated/compiled matchers and hybrid static/dynamic indexes. Evaluate:
- Registration/build time and memory.
- Lookup work for hits and misses.
- Common route distribution and route-count scaling.
- Parameter extraction and path decoding.
- Branch/pointer locality and allocation.
- Error/ambiguity detection and deterministic precedence.
- Dynamic registration and adapter compatibility.

Never replace a router based only on a benchmark of one static route. Differential-test the new matcher against the current implementation across generated and hand-written route sets.

## 4. Middleware and dispatch

Model cost as a function of middleware depth and behavior. A no-op chain can reveal dispatch overhead, but real middleware may parse, allocate, await, short-circuit or call external services. Compare dynamic arrays/loops, nested composition, pre-composed handlers and generated/static dispatch only if compatible with ordering, error handling, context mutation, cancellation and dynamic registration.

Avoid optimizing function calls based on source syntax; JIT inlining and specialization may change the result. Use a focused in-process benchmark and then validate real HTTP behavior.

## 5. Maps, arrays, tries, bitsets, and compact tables

Select representation using operation frequency, cardinality, update/read ratio, iteration order, memory, hash/key costs, object lifetime and runtime implementation. A bitset is useful for dense boolean domains and bulk bitwise operations; a map is often clearer for sparse keys; a compact array can win for tiny sets. Typed arrays can make numeric representation explicit but may add conversion and bounds semantics.

Consider SoA versus AoS when repeated scans touch only a subset of fields. Compact layouts can improve cache density but may require joins/indirection for full-object access. Do not apply native struct-layout assumptions directly to ordinary JavaScript objects.

## 6. Complexity attacks

Analyze worst-case behavior for route patterns, regular expressions, hash maps, parser inputs, nested payloads and user-provided expressions. Bound input lengths, nesting depth, route compilation work, cache cardinality and queue sizes. Test worst-case and adversarial distributions, not only average random data.

## 7. Decision method

For each candidate, compare current design, alternative, construction cost, lookup/update cost, memory, worst case, semantics, portability and implementation risk. Select the simplest design that meets the workload. Keep a reference implementation or differential oracle where practical.
