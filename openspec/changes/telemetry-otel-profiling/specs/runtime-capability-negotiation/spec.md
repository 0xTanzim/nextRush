# Delta for runtime-capability-negotiation

## ADDED Requirements

### Requirement: Telemetry and profiling capabilities are negotiated via RuntimeCapabilities
`@nextrush/types` and `@nextrush/runtime` SHALL expose additive `RuntimeCapabilities` flags (`sharedArrayBuffer`, `diagnosticsChannel`, `eventLoopDelay`, `v8Profiler`, `jscProfiler`, `denoMemory`, `nativeOtelEnv`, `highResMonotonicClock`) populated in `capabilitiesFor()` and `probeCapabilities()`, and telemetry/profiler drivers SHALL select behavior strictly from these flags without runtime-identity branching.

#### Scenario: Profiler driver selection via capability flags
- **GIVEN** a runtime environment probed via `probeCapabilities()`
- **WHEN** `@nextrush/profiler` or `@nextrush/telemetry/worker` selects a driver or transport mode
- **THEN** selection SHALL inspect only `RuntimeCapabilities` booleans (passing `nextrush/no-runtime-identity-capability` with zero violations) and report `clockClamped: true` when `highResMonotonicClock` is `false`
