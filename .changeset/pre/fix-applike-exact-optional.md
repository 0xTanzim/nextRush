---
'@nextrush/class': patch
---

Allow explicit `undefined` on `AppLike.telemetryObserver`, `CompileRouteInput` optional fields (`moduleName`, `telemetryObserver`, `isCompilableHost`), and `ControllerOptions.path` so `registerModule(createApp(), ...)`, `registerModuleAsync`, `registerControllers`, `compileRoute`, and `@Controller({ path: undefined })` typecheck cleanly under `exactOptionalPropertyTypes: true`. Fixes [#160](https://github.com/0xTanzim/nextRush/issues/160).
