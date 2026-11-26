# Correctness, Security, and Adversarial Performance

A fast framework must remain correct and resource-bounded under invalid, hostile and failure-heavy workloads. Treat behavior and security as hard constraints, not as optional benchmark dimensions.

## 1. Define invariants before optimizing

Capture relevant contracts for route precedence, request/response semantics, header normalization, body ownership/locking, middleware order, DI scopes, error propagation, status/header commitment, streaming, cancellation, timeouts, retries and cleanup. Identify observable error timing and whether operations are idempotent. Optimization must preserve these invariants unless a deliberate API change is authorized.

## 2. Test strategies

Choose based on the subsystem:
- **Unit tests:** exact local behavior and edge cases.
- **Integration tests:** adapter, runtime and subsystem interactions.
- **Property-based tests:** invariants across generated inputs.
- **Fuzz tests:** parser, route compiler/matcher, serializer and boundary inputs.
- **Differential tests:** compare an optimized implementation against a simpler/reference implementation.
- **Conformance tests:** verify portable contracts across supported runtimes/adapters.
- **Stress/soak tests:** long-running load, resource growth and cleanup.
- **Fault-injection tests:** aborts, disconnects, timeouts, rejection, partial writes and downstream failures.

Do not claim a test category has been run unless it has. Preserve deterministic seeds or failing inputs when tooling supports them.

## 3. Resource-exhaustion surfaces

Inspect and bound, according to the public contract:
- Request line, header count, header bytes and header value length.
- Body size, stream duration, chunk size and decompression expansion.
- URL/path length, segment count, parameter length and route registration count.
- JSON nesting/depth, array/object cardinality and parser work.
- Regex complexity and user-supplied patterns.
- Connection count, idle duration and concurrent requests.
- Queue depth, worker-pool backlog and downstream wait time.
- Cache cardinality, TTL and memory footprint.
- Log/trace/metrics buffers and label cardinality.

Limits should be configurable where the product requires it, have documented defaults, and fail predictably. Do not silently truncate or change protocol semantics to achieve a performance result.

## 4. Adversarial complexity

Test hash collision or worst-case lookup assumptions where relevant, pathological regex inputs, deeply nested or oversized payloads, route patterns that maximize matcher work, slowloris/slow-reader behavior, burst traffic and retry storms. Use safe controlled tests; do not run destructive load against shared or production systems without explicit authorization.

## 5. Isolation and cross-request safety

When reusing buffers, contexts, objects or pooled resources, test that data from one request/tenant cannot leak into another. Cover reentrancy, nested dispatch, concurrent use, cancellation, exception paths and early returns. Mutable global caches and singleton providers require explicit concurrency and invalidation rules.

## 6. Async and streaming failure paths

Verify abort propagation, body locking/consumption, backpressure, partial writes, consumer cancellation, cleanup after rejection, timeout behavior and response commitment. Streaming changes must be tested with fast and slow consumers, disconnects, errors after headers, and bounded-memory assertions.

## 7. Security-performance trade-offs

Do not disable validation, escaping, authentication, authorization, TLS, request limits or security headers merely to improve a benchmark. If a security control is suspected of high cost, profile it, consider safe batching/precomputation/caching, and retain equivalent protection. Document any trade-off and obtain authorization for policy changes.

## 8. Acceptance gate

A performance change is not complete until relevant invariants, error/failure paths, adversarial limits and supported-runtime behavior are checked. If full coverage is impractical, state the gap, risk and follow-up explicitly.
