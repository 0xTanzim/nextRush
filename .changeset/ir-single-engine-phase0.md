---
"@nextrush/types": minor
"@nextrush/core": minor
"@nextrush/router": minor
"@nextrush/runtime": minor
"@nextrush/adapter-node": minor
---

IR-first single-engine Phase 0 foundation and hot-path allocation trims:

- **Core & Types (`@nextrush/types`, `@nextrush/core`)**: Build isolated `CompiledDispatchPlan` (`slotsById` + overflow map + root/branch `slotDispatch`) with per-request onion cursor isolation (`OnionFrame`), zero-allocation single-middleware fast runners (`createSingleMiddlewareRunner`), prototype-pollution key rejection (`hasUnsafeStaticKey`), and single-source-of-truth `isBodylessMethod`.
- **Router (`@nextrush/router`)**: Add `matchRouteId()` and `forEachStaticKey()` on compiled matchers with canonical key resolution, case-preserving param extraction, bounded constraint checks, and query-stripping dispatch alignment.
- **Runtime (`@nextrush/runtime`)**: Replace repeated `Object.defineProperties` allocations in `LazyHeadersTarget` with constructor-initialized proxy targets + WeakSet freeze tracking, reuse `settleHandlerReturn` in `native-routes.ts` for synchronous parity, and optimize two-param clean query parsing with null-prototype fast paths.
- **Node Adapter (`@nextrush/adapter-node`)**: Reuse single settle-state container (`settleNodeHandlerResult`), preserve deadline and close-target invariants, and avoid redundant fallback header mutations.
