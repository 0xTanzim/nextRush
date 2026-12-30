---
"@nextrush/runtime": patch
"@nextrush/adapter-node": patch
"@nextrush/adapter-edge": patch
"@nextrush/adapter-nextjs": patch
"@nextrush/body-parser": patch
"@nextrush/http-codec": patch
"@nextrush/class": patch
"create-nextrush": patch
---

Hot-path performance improvements across Node, Bun, Edge, Next.js, body-parser, and `@nextrush/class` (keeping beta prerelease channel active), plus 5-layer independent versioning alignment in `create-nextrush`:

- **`@nextrush/runtime`:** inline Promise settlement, deferred retire tracking, shared runner hooks, two-slot inline response headers, Bun `staticKindInit` Headers clone for multi-header responses, batched deferred `settleDispatch` microtasks, and `hasTelemetry` guards in `web-runner.ts`.
- **`@nextrush/adapter-node`:** two-slot inline response headers, reused flat `writeHead` arrays, extended `CONTENT_LENGTH_STR` cache (`0..512`), and optimized UTF-8 byte-length check.
- **`@nextrush/adapter-edge`:** hoisted `EdgeContext` constructor options, direct `new EdgeContext(...)` instantiation, internal `CACHED_EDGE_PLATFORM` export, and direct `run` fetch handler in `createCloudflareHandler`.
- **`@nextrush/adapter-nextjs`:** streamlined warm dispatch path.
- **`@nextrush/body-parser` & `@nextrush/http-codec`:** unlocked `bodyParser` JSON fast-path, extended guarded post-parse JSON checks up to 128 KB, inlined proto-key check and indexed array traversal, and zero-array `readStreamBounded`.
- **`@nextrush/class`:** unrolled `param-invoker`, skipped redundant `finishPlain` wrapper for interceptor-only routes on compilable hosts, and fused 4-to-6 sync parameter singleton actions in `buildFusedAction`.
- **`create-nextrush`:** updated fallback version map for 5-layer independent versioning.
