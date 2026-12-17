---
'@nextrush/types': major
'@nextrush/router': major
'@nextrush/core': major
'@nextrush/telemetry': major
'@nextrush/errors': major
'@nextrush/class': major
'@nextrush/logger': major
'@nextrush/openapi': major
'@nextrush/adapter-edge': major
'@nextrush/adapter-node': major
'nextrush': major
---

IR Single-Engine Wave 5A (`ir-single-engine-phase5a-pass-manager-ax-ir`):

- **Single-Owner Telemetry Contract & `TELEMETRY_CARRIER_KEY` Consolidation:** `@nextrush/types` is now the sole owner of `TelemetryObserver` (with typed `irPass?`, `shutdown?`, `flush?`, `mountEndpoints?`, `runInContext?`, `emitLog?`, `onMetricSnapshot?`, `onProfile?`), `TELEMETRY_CARRIER_KEY`, `CLASS_OBSERVED_KEY`, and `MiddlewareMeta`. Removed `TELEMETRY_CONTEXT_KEY` (`nr.telemetry`) and ad-hoc symbol backdoors (`nr.telemetryIrPass`, `nr.telemetryObserver`, `nr.telemetryShutdown`, `nr.telemetryFlush`, `nr.telemetryMountEndpoints`, `nr.telemetryContext`, `nr.telemetryRunInContext`).
- **Deterministic `PASS_REGISTRY`, `irSchemaVersion: 1`, & `verifyIR()`:** `CompiledAppIR` now stamps `irSchemaVersion: 1` and removes eager boot `modelHash` (along with `CompiledIRDiagnostic.modelHash`). `compileApp()` executes `PASS_REGISTRY` via `runIrPasses()` and runs `verifyIR()` (`IR-INV-01`..`IR-INV-06`) in non-production builds, failing closed with `NR_IR_SCHEMA_MISMATCH`, `NR_IR_PASS_FAILED`, or `NR_IR_INVARIANT_VIOLATION`.
- **Single Route Truth (`CompiledRouteIR` Only):** Deleted `RouteDefinition`, `Router.getRoutes()`, `routeDefinitions`, `registrations`, `pushAnyMethodDefinition`, `packages/router/src/ax-ledger.ts`, `_mwLedger`, `_mountLedger`, and `packages/core/src/ax-ledger.ts`. `CompiledRouteIR` is now the single source of truth for router introspection, child-router sealing from `PipelineSegment[]`, and `@nextrush/openapi`.
- **AX Trace IR Pass & `AppIntrospection`:** Deleted `packages/core/src/middleware-trace.ts` and `composeTracedPipeline`; `trace()` now runs through `compileApp(app, { extraPasses: [createAxTracePass(sink)] })`. Added typed `app.introspect(): AppIntrospection` and pure `computeModelHash(ir)` in `@nextrush/core/ax`.
