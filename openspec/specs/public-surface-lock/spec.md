# public-surface-lock

## Purpose

The requirement that every publishable NextRush package has a test locking its exported symbol
set (runtime exports via `Object.keys()`, type-only exports via a compile-time surface check), so
an unintended export addition, removal, or rename fails CI rather than shipping silently.

## Requirements

### Requirement: Every publishable package has a surface-lock test
Every publishable NextRush package (all packages with `private` unset or `false` in their
`package.json`) SHALL have a test that locks its exported symbol set from `src/index.ts`, so an
unintended addition, removal, or rename of a public export fails that package's test suite rather
than shipping undetected.

#### Scenario: A throwaway export addition fails the surface test
- **WHEN** a new, unintended value is exported from a package's barrel (`src/index.ts`)
- **THEN** that package's surface-lock test fails until either the export is removed or the
  test's expected list is intentionally updated

#### Scenario: A private/non-published package is exempt
- **WHEN** a package's `package.json` sets `"private": true` (e.g. `@nextrush/adapter-conformance`)
- **THEN** it is not required to carry a surface-lock test, since it has no public consumers

### Requirement: Runtime exports are locked via Object.keys()
For a package whose barrel exports functions, classes, or constants (values visible at runtime),
the surface-lock test SHALL assert the sorted `Object.keys()` of the imported barrel module
equals an explicit, intentional list.

#### Scenario: A runtime export is removed
- **WHEN** a previously-exported function or constant is removed from the barrel
- **THEN** the `Object.keys()` assertion fails, naming the missing export

### Requirement: Type-only exports are locked via a compile-time surface check
For a package whose barrel exports `export type` declarations (invisible to `Object.keys()`), the
surface-lock test SHALL assert their continued importability via a compile-time construct (e.g. a
type tuple referencing every type-only export) that fails to compile if any listed type is
removed or renamed from the barrel.

#### Scenario: A type-only export is renamed without updating the lock
- **WHEN** a type exported via `export type` is renamed in the package's source without a
  corresponding update to the surface-lock test's type-tuple import list
- **THEN** the surface-lock test file fails to type-check, surfacing the discrepancy

### Requirement: A package with both export kinds locks both
A package whose barrel exports a mix of runtime values and type-only declarations SHALL apply
both the `Object.keys()` check and the compile-time type-tuple check in the same surface-lock
test file, rather than choosing only one and leaving the other kind unlocked.

#### Scenario: A hybrid package's runtime and type surfaces are both covered
- **WHEN** a package (e.g. one exporting both a runtime constant and several `export type`
  interfaces) is given a surface-lock test
- **THEN** the test asserts both the runtime `Object.keys()` list and the type-only surface, not
  just one of the two

### Requirement: A CLI-only package with no library barrel locks the absence of exports
A publishable package whose `src/index.ts` is a side-effecting CLI entry point (a `main()`
invocation) rather than a barrel of named exports SHALL lock that fact structurally — asserting
that no `export` statement exists in the entry source — rather than importing the module directly
(which would trigger the entry point's runtime side effects, e.g. `process.exit()`, under a test
harness) or being exempted from surface-lock coverage entirely.

#### Scenario: A CLI entry point gains an accidental named export
- **WHEN** a future refactor of a CLI-only package's `src/index.ts` adds an `export` statement
  (e.g. extracting `main()` into an exported function for testability)
- **THEN** the structural "no export statement" assertion fails, forcing an intentional decision
  about whether that export should become public API rather than letting it leak in silently

#### Scenario: The CLI entry point is not imported to check its runtime exports
- **WHEN** locking a CLI-only package's surface
- **THEN** the test reads the entry source file's text rather than importing and executing the
  module, avoiding the module's side effects under the test harness

### Requirement: Public type names are coherent across a package's subpaths
A package that exposes more than one entry point (e.g. `nextrush`'s `.` and `./class`) SHALL NOT
export two structurally-divergent public types under the same name across those subpaths. A single
public type name maps to a single meaning; a renderer/contract type and an implementation-detail
type MUST NOT collide on one identifier. The surface-lock tooling MUST detect such a collision.

#### Scenario: A cross-subpath type-name collision fails the coherence check
- **WHEN** a type named `RouteMetadata` is exported from `nextrush` (the renderer-facing contract
  from `@nextrush/types`) and a structurally-different `RouteMetadata` is exported from
  `nextrush/class` (the decorator-storage shape from `@nextrush/class`)
- **THEN** the cross-subpath coherence check fails until one is renamed (e.g. the class type to
  `ControllerRouteMetadata`), reserving `RouteMetadata` for the single renderer-facing contract

#### Scenario: A deprecated alias does not reintroduce the collision
- **WHEN** the renamed type ships a temporary deprecated alias for one minor release
- **THEN** the alias is marked `@deprecated` and the coherence check treats the canonical name — not the alias — as the locked identity, so the deprecation window does not itself count as a live collision

### Requirement: A published README documents only symbols in the locked surface
A publishable package's README SHALL NOT present, in an import example or an exports table, a
runtime export that is absent from that package's locked surface. A check MUST fail the build when
the README references an identifier as an export of the package that the surface-lock list does
not contain (a removed or never-existing export).

#### Scenario: A README documenting a non-existent export fails the check
- **WHEN** the `nextrush` README shows `import { VERSION } from 'nextrush'` while `VERSION` is not
  in the package's locked runtime surface
- **THEN** the README↔surface check fails until either the export is added intentionally or the
  README stops documenting it

#### Scenario: A README documenting a removed export fails the check
- **WHEN** the README lists a removed export (e.g. `catchAsync`) in its "what's included" table
- **THEN** the README↔surface check fails until the entry is removed, keeping the published
  landing page consistent with the sealed surface

### Requirement: Public surface locks cover HTTP `QUERY` additions

Package surface-lock tests for `@nextrush/types`, `@nextrush/router`, `@nextrush/class`, and `nextrush` SHALL include `'QUERY'` in `HTTP_METHODS`, `acceptQuery`, `HttpQuery`, and `AcceptQuery` in their locked runtime and type exports.

#### Scenario: Surface-lock tests verify new `QUERY` exports
- **WHEN** surface-lock test suites run across `@nextrush/types`, `@nextrush/router`, `@nextrush/class`, and `nextrush`
- **THEN** the locked runtime and type export lists match the updated public API exactly

### Requirement: Public surface locks for observability packages and additive exports
`@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`, and `@nextrush/observe` SHALL each ship a `public-surface.test.ts` locking runtime `Object.keys()` and compile-time type tuples, `@nextrush/types` and `@nextrush/class` / `nextrush/class` surface locks SHALL include their additive telemetry exports (`RuntimeCapabilities` flags, `TelemetryObserver`, `Span`, `Metric`), and the removed `@nextrush/timer` surface lock SHALL be deleted.

#### Scenario: Surface lock tests enforce exact exported symbols
- **GIVEN** the built exports of `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`, `@nextrush/observe`, `@nextrush/types`, `@nextrush/class`, and `nextrush/class`
- **WHEN** `public-surface.test.ts` runs across those packages
- **THEN** every runtime export and public type tuple SHALL match the locked surface exactly

### Requirement: Surface locks cover AX protocol symbols, contracts, and AX entrypoints
`@nextrush/types` `public-surface.test.ts` SHALL lock its AX runtime protocol symbols (`NEXTRUSH_ERROR_BRAND`, `MIDDLEWARE_META`, `INSPECT_PROVIDER`, `DOCTOR_PROVIDER`, `AX_CAPTURE`) and compile-time AX contract types; package-local `./ax` subpaths (`@nextrush/router/ax`, `@nextrush/di/ax`) and the standalone `@nextrush/ax` / `nextrush/ax` entrypoints SHALL lock their runtime and type exports alongside root `.` barrels.

#### Scenario: Unintended AX export drift fails surface-lock suites
- **GIVEN** the public barrels and AX entrypoints of `@nextrush/types`, `@nextrush/router`, `@nextrush/di`, `@nextrush/ax`, and `nextrush`
- **WHEN** `public-surface.test.ts` runs across those packages
- **THEN** runtime `Object.keys()` and compile-time type tuples SHALL match the locked surface lists exactly

### Requirement: `@nextrush/shared/executor` subpath export and `@nextrush/core` re-export continuity are locked and bundle-isolated

`@nextrush/shared` SHALL expose a dedicated `"./executor"` subpath export whose runtime and type surfaces are locked alongside its root `.` barrel, `@nextrush/core` MUST continue exporting all existing middleware and stage-executor symbols verbatim without breaking changes, and packaging MUST prevent executor code from bleeding into `di-leaf` or duplicating shared root helpers across multi-entry builds.

#### Scenario: Surface-lock tests and package export validators enforce exact root and `./executor` exports alongside `@nextrush/core` continuity
- **GIVEN** the built ESM bundles, TypeScript declarations, and `package.json` `exports` maps of `@nextrush/shared` and `@nextrush/core`
- **WHEN** public-surface lock tests and package-export validators (`publint` and `attw`) execute
- **THEN** `@nextrush/shared` locks both its root `.` primitives and its `"./executor"` subpath (`compose`, `composePipeline`, `flattenMiddleware`, `isMiddleware`, `compileStageExecutor`, `compileSlotWithPrefix`, `wrapMountedExecutor`, `resetRouteMiss404`, `classifyStageKind`, `tagStage`, `toStageIR`, `rejectMultipleNext`, `rejectSyncError`, `MULTIPLE_NEXT_MESSAGE`, and associated types), and `@nextrush/core` retains every pre-existing executor and middleware export verbatim

#### Scenario: Multi-entry `@nextrush/shared` packaging isolates `di-leaf` and prevents duplicate shared helper chunks
- **GIVEN** a production build of `@nextrush/shared` consumed by `@nextrush/di` (root `.` only via `@nextrush/types`), `@nextrush/router` (root `.` + `@nextrush/shared/executor`), and `@nextrush/core` (root `.` + `@nextrush/shared/executor`)
- **WHEN** bundle-size validation builds and inspects `di-leaf`, `router-leaf`, `edge-core-router`, and `node-root`
- **THEN** `di-leaf` contains zero executor code from `@nextrush/shared/executor`, shared root helpers are not duplicated into both entry chunks when a consumer imports both `.` and `./executor`, and every measured bundle target stays within its declared budget

### Requirement: v5 native-pipeline contract removals and required `Router` compile methods are locked with zero leaf bundle growth

Public-surface locks for `@nextrush/types`, `@nextrush/core`, and `@nextrush/router` SHALL enforce the v5 removal of `ROUTER_DIRECT_DISPATCH` and `Application.syncDispatchSafe`, lock `Router.compileRoutes()` and `Router.compileMatcher()` as required interface members, keep `PipelineSegment` internal to `@nextrush/core`, and verify zero bundle growth on `di-leaf` and `router-leaf`.

#### Scenario: Surface-lock tests, package export checks, Deno import map, and bundle budgets pass after v5 contract tightening
- **GIVEN** the built ESM bundles, TypeScript declarations, `public-surface.test.ts` suites, and `deno-runner/deno.json` import map after removing `ROUTER_DIRECT_DISPATCH`, `Application.syncDispatchSafe`, and `structural-matcher.ts`
- **WHEN** `pnpm build`, `pnpm verify`, `pnpm validate:package-exports`, and `pnpm validate:bundle-size` run
- **THEN** `ROUTER_DIRECT_DISPATCH` is absent from `@nextrush/types` runtime exports, `Application.syncDispatchSafe` is absent from `@nextrush/core`, `Router.compileRoutes` and `Router.compileMatcher` are required in TypeScript contracts, `di-leaf` and `router-leaf` incur `0 B` bundle growth, and `edge-core-router` and `node-root` shrink measurably
