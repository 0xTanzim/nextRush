# framework-composition

## ADDED Requirements

### Requirement: `@nextrush/tenancy` composes as one Layer-3 ESM-only package with zero-bleed subpaths and optional `nextrush/tenancy` umbrella re-export
`@nextrush/tenancy` SHALL publish as one Layer-3 ESM-only `sideEffects: false` package with subpaths
`.`, `./class`, `./cls`, `./propagation`, and `./testing`, optional peers `@nextrush/class` and
`@nextrush/cls`, zero runtime dependency on `@nextrush/auth`, and zero `node:*` in portable `src/`/`dist/`.
`nextrush/tenancy` SHALL add `0 B` to core bundles and throw `TENANCY_PEER_MISSING` when absent.

#### Scenario: Monorepo composition, portability, bundle-budget, and missing-peer gates pass with zero core bloat
- **GIVEN** `@nextrush/tenancy` built across all 5 subpaths and registered in the package catalog alongside `nextrush/tenancy`
- **WHEN** `pnpm validate:v5-invariants`, `pnpm validate:architecture-boundaries`, `pnpm validate:bundle-size`, `pnpm validate:esm-only`, `pnpm validate:manifest-composition`, and `pnpm --filter @nextrush/tenancy run exports:check` execute, and `nextrush/tenancy` is imported with `@nextrush/tenancy` unresolvable
- **THEN** all validators exit `0` with zero `node:*` leakage in portable `src/`/`dist/`, `0 B` added to `nextrush` root / `core-only` / adapter bundles, and missing-peer import fails with `TENANCY_PEER_MISSING` naming `@nextrush/tenancy` and the package-manager install command

### Requirement: `@nextrush/class` `@UseMiddleware` accepts canonical `Middleware` cleanly without unsafe type intersections
`@UseMiddleware` in `@nextrush/class` SHALL accept both `MiddlewareFn` and canonical `@nextrush/types`
`Middleware` directly so `@nextrush/tenancy` (`Tenancy.middleware()`) returns plain `Middleware`
without intersecting `Omit<TenantRequest, 'get'>` or other unsound type casts.

#### Scenario: Functional `tenancy.middleware()` mounts cleanly inside `@UseMiddleware()` with strict TypeScript checking
- **GIVEN** a `@Controller('/items')` decorated with `@UseMiddleware(tenancy.middleware())` where `tenancy.middleware()` has return type `Middleware`
- **WHEN** compiled under `tsc --strict` and executed via `registerModule()`
- **THEN** TypeScript compiles with zero errors or casts, and requests execute `tenancy.middleware()` before controller guards and handlers
