---
"@nextrush/core": patch
"@nextrush/adapter-node": patch
---

Cut over default application dispatch across all runtime adapters to the unified mode-agnostic compiled dispatch plan:

- **Core (`@nextrush/core`)**: Route `app.callback()` and `app.compileRunnerCallback()` through a single mode-agnostic cached `CompiledApp` (`dispatchRaw` / `dispatchTracked`), eliminate redundant boot-time legacy compilation inside `compileApp()`, invalidate compiled cache on `setTelemetryObserver()`, reset sticky `_routeMiss404` status on matched routes across all compiled dispatch paths, and guard synchronous throws across `dispatchRaw`, `executeRoute`, and `executeFallback` while preserving telemetry-compiler instrumentation and routerless parity.
- **Node Adapter (`@nextrush/adapter-node`)**: Enable runner-managed error delegation (`runnerManagedErrors: true`) invoking `app.formatDispatchError(error, ctx)` with an armed handler deadline (`NODE_RES_ERROR_SETTLING`) during asynchronous `setErrorHandler` execution, destroyed/ended socket guards, single-settle race isolation, and zero `ctx.raw` allocation.
