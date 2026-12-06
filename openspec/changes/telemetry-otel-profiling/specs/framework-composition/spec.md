# Delta for framework-composition

## ADDED Requirements

### Requirement: Observability packages follow canonical ESM-only composition outside core bundle
`@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler` SHALL publish as canonical ESM-only workspace packages with zero install scripts, keep `@opentelemetry/api` as an optional peer dependency on `@nextrush/otel`, remain excluded from `nextrush` root, `@nextrush/core`, and adapter default bundles, and be registered in the maintained package catalog.

#### Scenario: Core bundle footprint remains within budget
- **GIVEN** `nextrush`, `@nextrush/core`, and `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`
- **WHEN** `pnpm validate:esm-only`, `pnpm validate:manifest-composition`, `pnpm validate:package-registry`, and `bundle-budget` checks run
- **THEN** all three new packages SHALL pass manifest/ESM/registry checks and `hello-nextrush-*` bundles SHALL contain zero static imports from `@nextrush/{telemetry,otel,profiler}`

## REMOVED Requirements

### Requirement: Standalone @nextrush/timer package
**Reason:** Per `OQ-04` and `ADR-0041`, maintaining `packages/middleware/timer/` alongside `@nextrush/telemetry` duplicates monotonic clock reads and header formatting with zero internal runtime dependents.
**Migration:** Hard-remove `packages/middleware/timer/` and replace `responseTime()` / `serverTiming()` imports with `@nextrush/telemetry`.
