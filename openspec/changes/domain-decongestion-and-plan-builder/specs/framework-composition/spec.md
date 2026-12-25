# Delta Spec: framework-composition

## ADDED Requirements

### Requirement: `@nextrush/types` ships zero runtime exports and zero workspace dependencies
The `@nextrush/types` package SHALL export only compile-time TypeScript `type` and `interface` declarations, declare zero workspace dependencies, and omit any runtime symbol side-channel subpath (such as `./symbols`). Downstream publishable packages MUST NOT emit runtime imports from `@nextrush/types` in their built JavaScript artifacts.

#### Scenario: Architecture boundary check rejects a runtime export added to `@nextrush/types`
- **GIVEN** the repository architecture boundary validator runs against `packages/types/src/`
- **WHEN** a contributor adds an exported runtime constant, function, class, or `Symbol.for(...)` key to `packages/types/src/`
- **THEN** `pnpm validate:architecture-boundaries` fails with a `types-purity` violation naming the offending file and symbol

#### Scenario: Built downstream bundles erase `@nextrush/types` completely
- **GIVEN** the full workspace is built with `pnpm build`
- **WHEN** every publishable package's `dist/*.js` output is inspected
- **THEN** zero built JavaScript files contain a runtime `import` from `@nextrush/types`

### Requirement: Foundational runtime helpers are split into domain-sovereign L0/L1 packages without a generic `@nextrush/shared` catch-all
The monorepo SHALL NOT contain a generic `@nextrush/shared` package. Portable HTTP/network/encoding/stream primitives SHALL reside in L0 `@nextrush/http-codec`, error hierarchy and coercion primitives SHALL reside in L0 `@nextrush/errors`, Standard Schema v1 runtime execution SHALL reside in L1 `@nextrush/schema`, and middleware stage metadata vs execution SHALL reside in L1 `@nextrush/stage` behind strict `./meta` and `./exec` subpaths.

#### Scenario: Built-in middleware depends only on lightweight stage metadata
- **GIVEN** any built-in middleware package under `packages/middleware/*`
- **WHEN** its compiled `dist/*.js` bundle and `package.json` are inspected
- **THEN** it may import `@nextrush/stage/meta` for effect/metadata stamping and MUST NOT import `@nextrush/stage/exec` or `@nextrush/runtime`

#### Scenario: L0 and L1 leaf packages enforce bounded scope and zero upward edges
- **WHEN** `pnpm validate:architecture-boundaries` runs
- **THEN** `@nextrush/http-codec` stays within its configured LOC ceiling (`<= 1,000` non-test LOC), `@nextrush/schema` stays within `<= 250` non-test LOC, and zero workspace dependency cycles exist across `dependencies`, `devDependencies`, `peerDependencies`, and `optionalDependencies`

### Requirement: Application compilation seals routes monotonically and exposes a frozen manifest subpath
Application compilation SHALL assemble route and global stages through a monotone `PlanBuilder` over closed scalar `RouteMeta`, enforcing phase ordering (`BEFORE < GUARD < BODY < VALIDATE < HANDLER < AFTER`) and non-downgradeable `authPolicy` in a single linear `O(R·S)` `seal()` pass, and SHALL expose a frozen, deterministic application manifest via `@nextrush/core/manifest` without private `Symbol.for` reach-through.

#### Scenario: Observer cannot downgrade route auth policy or drop security capabilities
- **GIVEN** an application with a route declaring `authPolicy: 'authorized'` and a security guard stage
- **WHEN** an observer wraps or observes stages during compilation and `seal()` executes
- **THEN** the sealed plan preserves the stage's `originStageId`, `StageEffects`, `SecurityCapability` set, and `authPolicy`, and any attempt to invert stage phases or weaken `authPolicy` fails closed

#### Scenario: Linear sealing scales predictably on large route tables
- **GIVEN** two synthetic applications with `2,400` and `4,800` routes respectively
- **WHEN** `seal()` compiles both applications
- **THEN** the compilation ratio `T(4800) / T(2400)` stays within `<= 2.4x` and `T(2400)` completes in under `100ms`
