# public-surface-lock Specification Delta

## ADDED Requirements

### Requirement: Surface locks cover AX protocol symbols, contracts, and ./ax subpaths
`@nextrush/types` `public-surface.test.ts` SHALL lock its AX runtime protocol symbols (`NEXTRUSH_ERROR_BRAND`, `MIDDLEWARE_META`, `INSPECT_PROVIDER`, `DOCTOR_PROVIDER`, `AX_CAPTURE`) and compile-time AX contract types, and every package adding a `./ax` subpath (`@nextrush/router`, `@nextrush/di`, `@nextrush/core`, `nextrush`) SHALL lock that subpath's runtime and type exports alongside its root `.` barrel.

#### Scenario: Unintended AX export drift fails surface-lock suites
- **GIVEN** the public barrels and `./ax` subpaths of `@nextrush/types`, `@nextrush/router`, `@nextrush/di`, `@nextrush/core`, and `nextrush`
- **WHEN** `public-surface.test.ts` runs across those packages
- **THEN** runtime `Object.keys()` and compile-time type tuples SHALL match the locked surface lists exactly
