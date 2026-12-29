## ADDED Requirements

### Requirement: Production bundle-size and cross-runtime isolation gates enforce v5 targets mechanically in CI
`scripts/validate-bundle-size.ts` SHALL enforce the v5 production ceilings (`edge-core-router <= 72 kB`, `edge-adapter <= 72 kB`, `node-root <= 85 kB`, `bun <= 82 kB`, `router-leaf <= 15 kB` after Wave 4) and fail CI if `/runtime/web` leaks into Node, `/runtime/server` leaks into Edge, or `@nextrush/stream` / `PlanBuilder` leaks into Hello World bundles.

#### Scenario: Regressing cross-runtime or cold-subsystem isolation fails `pnpm validate:bundle-size`
- **GIVEN** a commit that re-introduces an import from `@nextrush/runtime/web` into `@nextrush/adapter-node` or `@nextrush/stream` into `@nextrush/core`
- **WHEN** `pnpm validate:bundle-size` runs
- **THEN** the gate exits non-zero naming the leaked module and target bundle

### Requirement: Cold-start `N=1000` route table build stays `<= 12 ms` on Node and Bun
`buildNativeRouteTable()` + `compileApp()` for `N=1000` routes SHALL complete in `<= 12 ms` median on both Node `v26.15.1` and Bun `1.5.0`.

#### Scenario: `N=1000` route cold compilation meets the `<= 12 ms` budget on both Node and Bun
- **GIVEN** an application with `1,000` registered routes compiled and lowered for Node and Bun
- **WHEN** measured across 3 warm-up and 10 timed runs on Node `v26.15.1` and Bun `1.5.0`
- **THEN** median cold-start build time is `<= 12 ms` on both runtimes with zero errors
