# Public Surface Lock Specification Delta

## ADDED Requirements

### Requirement: Single-owner telemetry, IR schema, and zero-legacy surface removals are locked with zero leaf bloat

Public-surface locks across `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/telemetry`, `@nextrush/errors`, and `@nextrush/class` SHALL enforce removal of `RouteDefinition`, `Router.getRoutes`, `modelHash` IR fields, `TELEMETRY_CONTEXT_KEY`, and legacy telemetry symbols, lock single-owner `TelemetryObserver`, `irSchemaVersion`, and `computeModelHash`, and guarantee zero leaf growth or production `verifyIR` bleed.

#### Scenario: Surface locks, export validators, Deno import map, and bundle gates enforce exact zero-legacy contracts
- **GIVEN** the built ESM bundles, `.d.ts` declarations, `public-surface.test.ts` suites, and `deno-runner/deno.json` after removing `RouteDefinition`, `Router.getRoutes`, `modelHash` fields, `TELEMETRY_CONTEXT_KEY`, and `middleware-trace.ts`
- **WHEN** `pnpm build`, `pnpm verify`, `pnpm validate:package-exports`, and `pnpm validate:bundle-size` run
- **THEN** all removed symbols are absent from public surfaces, `@nextrush/telemetry` re-exports `TelemetryObserver` and `PipelineStage` from `@nextrush/types` with identical types, `di-leaf <= 40,197 B` and `router-leaf <= 53,868 B`, and production `edge-core-router` and `node-root` bundles contain zero `verifyIR` or `./ax` trace code
