# @nextrush/http-codec

## 1.0.0

### Patch Changes

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.
- Updated dependencies [[`cf6c5ef`](https://github.com/0xTanzim/nextRush/commit/cf6c5efceabac8909034c842d6f50bbd8d598cdf), [`e7a5c2c`](https://github.com/0xTanzim/nextRush/commit/e7a5c2c6039c3d67ec0587c3a56f35a34f387995), [`fc91a20`](https://github.com/0xTanzim/nextRush/commit/fc91a20f38320be8cb262bdfb04ca6a7b07a6f16), [`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0

## 1.0.0-beta.4

### Patch Changes

- [#170](https://github.com/0xTanzim/nextRush/pull/170) [`16816dd`](https://github.com/0xTanzim/nextRush/commit/16816dda955f35a4652b5bbb670d56cb46e0c69b) Thanks [@0xTanzim](https://github.com/0xTanzim)! - Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:
  
  - **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
  - **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
  - **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
  - **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
  - **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
  - **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
  - **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.

## 1.0.0-beta.3

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@5.0.0-beta.3

## 1.0.0-beta.2

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@5.0.0-beta.2

## 1.0.0-beta.1

### Patch Changes

- Updated dependencies []:
  - @nextrush/types@5.0.0-beta.1

## 1.0.0-beta.0

### Patch Changes

- Updated dependencies [[`e38e974`](https://github.com/0xTanzim/nextRush/commit/e38e974cc9bde9e4563c7696e39abb2f1e62f129), [`365d2f9`](https://github.com/0xTanzim/nextRush/commit/365d2f9ecfcda86a708aea48680074de6cfc0eb6), [`8d246d7`](https://github.com/0xTanzim/nextRush/commit/8d246d799427b0e1665d2faba6f41b5bea1ac10c), [`421b8ff`](https://github.com/0xTanzim/nextRush/commit/421b8ff572db1ab6996c56006e243d86f1eae188), [`f8d6eca`](https://github.com/0xTanzim/nextRush/commit/f8d6ecab2933c62e8ff4d777aec519d0e827d3f0), [`12b39b1`](https://github.com/0xTanzim/nextRush/commit/12b39b15e6ce1f2f0f2f2198450f6d4a93ae1f49), [`f2873e8`](https://github.com/0xTanzim/nextRush/commit/f2873e89c917f421a1039a773c53e7bc1d856912), [`7ffd4c6`](https://github.com/0xTanzim/nextRush/commit/7ffd4c6ff1773804919242a35f2343057369e8b6), [`0c9d872`](https://github.com/0xTanzim/nextRush/commit/0c9d8729b36e0bfc4bbd63f92a3591aeaef4eafa), [`453fada`](https://github.com/0xTanzim/nextRush/commit/453fada7cab975780978d598a5ae7e8e5a81f278), [`76e493a`](https://github.com/0xTanzim/nextRush/commit/76e493a9fd622ccaa0cf24b33799087fe97cc542), [`0f9b7c0`](https://github.com/0xTanzim/nextRush/commit/0f9b7c056aaff361d292ceb33a02d4268645866e), [`ce3d5c1`](https://github.com/0xTanzim/nextRush/commit/ce3d5c1c8b83a505672ea46ea49552e64757e8dc), [`1813fef`](https://github.com/0xTanzim/nextRush/commit/1813fefb9a6f7f8dac6e6c05aa6a9beeee770660), [`c6c0639`](https://github.com/0xTanzim/nextRush/commit/c6c063936c8426e5e887257eb4e94503ea043b49), [`26dd69a`](https://github.com/0xTanzim/nextRush/commit/26dd69ae3cee4fdf8b8f67408383fa11bb1ba78b), [`6c96503`](https://github.com/0xTanzim/nextRush/commit/6c965038e0e93b06fc22b5a51efa1afcee2aeaf5)]:
  - @nextrush/types@5.0.0-beta.0
