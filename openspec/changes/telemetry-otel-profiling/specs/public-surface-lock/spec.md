# Delta for public-surface-lock

## ADDED Requirements

### Requirement: Public surface locks for observability packages and additive exports
`@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler` SHALL each ship a `public-surface.test.ts` locking runtime `Object.keys()` and compile-time type tuples, `@nextrush/types` and `@nextrush/class` / `nextrush/class` surface locks SHALL include their additive telemetry exports (`RuntimeCapabilities` flags, `TelemetryObserver`, `Span`, `Metric`), and the removed `@nextrush/timer` surface lock SHALL be deleted.

#### Scenario: Surface lock tests enforce exact exported symbols
- **GIVEN** the built exports of `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`, `@nextrush/types`, `@nextrush/class`, and `nextrush/class`
- **WHEN** `public-surface.test.ts` runs across those packages
- **THEN** every runtime export and public type tuple SHALL match the locked surface exactly
