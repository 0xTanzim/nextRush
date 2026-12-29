---
"@nextrush/types": major
"@nextrush/core": major
"@nextrush/router": patch
"@nextrush/runtime": patch
"@nextrush/adapter-node": patch
"@nextrush/telemetry": patch
---

Phase 4A native pipeline model & v5 contract tightening (held under the Phase 4A–4D release freeze before cutting `v5.0.0`):

- **Breaking (`@nextrush/types`):** `Router.compileRoutes()` and `Router.compileMatcher()` are now required members on `Router`, and the exported `Routable` interface in `@nextrush/core` requires them as well. `ROUTER_DIRECT_DISPATCH` is removed.
- **Breaking (`@nextrush/core`):** `Application.syncDispatchSafe` is removed — read `app.compile().syncDispatchSafe` after `ready()`/boot instead (computed directly from the compiled pipeline plan: `!hasTelemetry && !hasGlobalFallback && !hasPreStages && !hasUnbakedMounts && app.router !== undefined`). Custom router objects lacking `compileRoutes()` or `compileMatcher()` now fail closed at registration, boot, and compilation with `NextRushError` (`code: 'NR_CORE_UNCOMPILABLE_ROUTER'`), deleting the duplicate `structural-matcher.ts` fallback and `compileUnbakedFallback()`. Internal shape: `Application._segments` replaces the JS-visible `middlewareStack` array, and the exported `compileApp`/`CompilableApplication` input now requires `_segments`.
- **Core Pipeline:** Application registration and boot now record typed internal `PipelineSegment[]` (`stage | baked-mount | unbaked-mount | root | error-marker`) and compile ownership directly via `buildSegmentStackModel()` and `mount-ownership.ts`, eliminating boot-time `createMountGuard()` closures, `_rootRoutesMiddleware`, `_rm = 1`, `MOUNT_GUARD_OWNERSHIP_KEY`, and `nr.mountGuardPrefix`. Standard `optionsDiffer` child routers continue as typed `unbaked-mount` segments. `Application.middlewareCount` now reflects registered middleware stages without synthetic mount-guard or root entries. Unbaked mount isolation is tightened: a throwing unbaked child no longer leaks in-place `ctx.params` mutations to the error handler, a successful unbaked hit preserves child params for outer onion middleware after `next()`, and root-mount misses restore the outer `ctx.path` before downstream runs.
- **Runtime & Adapters:** `@nextrush/runtime` (`createWebRunner`) and `@nextrush/adapter-node` now determine synchronous dispatch eligibility exclusively from `CompiledApp.syncDispatchSafe`. `WebRunnerApp.syncDispatchSafe` is removed, and `BootableApp` gains an optional `compile()`.
