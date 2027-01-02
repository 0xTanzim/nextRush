# framework-composition

## Purpose

The contract for how NextRush's packages compose into one installable framework: which packages
the `nextrush` meta-package re-exports and via which subpaths (`.` functional, `./class`, `./serve`, `./node`, `./fetch`); the
requirement that the advertised dependency footprint matches the actual install graph; the
canonical publishable-package manifest conventions (ESM `exports` shape, dependency-vs-peer-vs-
optional discipline, the no-unjustified-install-script rule, build-target/engines alignment); and
the discoverability of the framework's satellite packages. This capability exists so the
framework's stated promises — "install only what you need", "zero-dependency functional core" —
are true at install time, not merely at runtime, and cannot silently drift as packages are added,
versioned, or re-tiered.

## Requirements

### Requirement: The advertised functional footprint matches the functional install graph
The `nextrush` meta-package SHALL declare `@nextrush/class`, `@nextrush/di`, and
`reflect-metadata` as OPTIONAL peer dependencies (`peerDependencies` with
`peerDependenciesMeta.<name>.optional: true`), NOT as hard `dependencies`, so that installing
`nextrush` for functional use does not download the class runtime, the DI container, `tsyringe`,
or `reflect-metadata`. The `.` (functional) entry point MUST remain importable and fully
functional with those optional peers absent.

#### Scenario: A functional install omits the class/DI stack
- **WHEN** `nextrush` is installed into a fresh project with no explicit class-runtime dependency
- **THEN** the resolved install tree contains none of `@nextrush/class`, `@nextrush/di`, `tsyringe`, or `reflect-metadata`, and `import { createApp } from 'nextrush'` with `import { listen } from 'nextrush/serve'` works

#### Scenario: A class install resolves the optional peers
- **WHEN** a project installs `nextrush` together with `@nextrush/class`
- **THEN** `import { Controller, Get } from 'nextrush/class'` resolves and works, `reflect-metadata` is loaded once via the subpath's side-effect import, and no duplicate DI container/`reflect-metadata` instance is introduced

### Requirement: The nextrush/class subpath fails with an actionable error when its peers are absent
When the `nextrush/class` subpath is imported in a project that has not installed the optional
class peers, resolution SHALL fail with an actionable message that names the missing package and
the exact install command, rather than an opaque module-not-found error or a silent partial
failure.

#### Scenario: Importing nextrush/class without the peer gives install guidance
- **WHEN** code imports from `nextrush/class` in a project where `@nextrush/class` is not installed
- **THEN** the failure message names `@nextrush/class` (and `reflect-metadata`) and states the install command (e.g. `pnpm add @nextrush/class reflect-metadata`)

### Requirement: Class-based scaffolds install the class peers automatically
`create-nextrush` SHALL add the class optional peers (`@nextrush/class`, and `reflect-metadata`
if not transitively provided) to the generated `package.json` for its class-based and full
templates, and MUST NOT add them for the functional (routes-only) template.

#### Scenario: The class template scaffolds a working class project
- **WHEN** a project is scaffolded with the class-based or full template
- **THEN** the generated `package.json` includes `@nextrush/class`, and a generated controller runs without a missing-peer error

#### Scenario: The functional template stays class-free
- **WHEN** a project is scaffolded with the functional (routes-only) template
- **THEN** the generated `package.json` does not include `@nextrush/class` or `reflect-metadata`

### Requirement: Publishable packages execute no code at install time
No publishable NextRush package SHALL declare an `install`, `preinstall`, or `postinstall`
lifecycle script. Discovery of optional tooling (e.g. `@nextrush/dev`) MUST be surfaced through
documentation, the scaffolder, or an actionable runtime message from the CLI — never by executing
a script during dependency installation. The actionable runtime message MUST be produced by a
launcher the `nextrush` meta-package ships itself (not by `@nextrush/dev`, which cannot run if it
is the package that is missing), and MUST be checked by an automated test — not left as a
documented-but-unverified scenario.

#### Scenario: The meta-package manifest declares no install script
- **WHEN** the `nextrush` `package.json` is inspected
- **THEN** it declares no `postinstall`/`preinstall`/`install` script, and ships no install-time script file in its `files` allow-list

#### Scenario: The optional dev CLI is still discoverable
- **WHEN** a developer wants the `nextrush dev`/`nextrush build` CLI
- **THEN** the README quick-start and the scaffolder point to `@nextrush/dev`, and running the `nextrush` CLI without it installed prints an actionable install message, verified by an automated test that invokes the launcher with `@nextrush/dev` unresolvable and asserts the message names the missing package and the install command

### Requirement: The nextrush launcher delegates transparently or explains absence actionably
The `nextrush` meta-package SHALL ship a `bin` entry point (`nextrush`) that, on invocation,
resolves `@nextrush/dev`'s CLI entry point. When resolution succeeds, the launcher MUST delegate
to it transparently — passing through all arguments and mirroring its exit code — such that a
developer who has `@nextrush/dev` installed observes no behavioral difference from invoking
`@nextrush/dev`'s own binary directly. When resolution fails because `@nextrush/dev` is not
installed, the launcher MUST print a message naming `@nextrush/dev`, the exact install command,
and a one-line description of what the toolkit provides, then exit non-zero. The launcher MUST
NOT execute during package installation, and MUST pass through any unrelated resolution or
execution error unchanged rather than masking it as a missing-package case.

#### Scenario: Delegation is transparent when the toolkit is installed
- **WHEN** `@nextrush/dev` is installed and a developer runs `nextrush dev --port 4000`
- **THEN** the launcher resolves and invokes `@nextrush/dev`'s CLI with the same arguments, and the process exits with the same code the underlying CLI would have produced

#### Scenario: A missing toolkit produces an actionable, non-zero-exit message
- **WHEN** `@nextrush/dev` is not installed and a developer runs `nextrush dev`
- **THEN** the launcher prints a message naming `@nextrush/dev`, the command `pnpm add -D @nextrush/dev` (or the equivalent for the invoking package manager), and a one-line description of the toolkit, then exits with a non-zero status

#### Scenario: An unrelated failure is not mistaken for a missing package
- **WHEN** `@nextrush/dev` is installed but its CLI throws an unrelated error during execution
- **THEN** the launcher does not print the missing-package message and instead surfaces the original error unchanged

#### Scenario: The launcher never runs at install time
- **WHEN** `nextrush` (or a project depending on it) is installed via any supported package manager
- **THEN** the launcher binary is not invoked as part of the install — it only runs when a developer explicitly executes `nextrush <command>`

### Requirement: Always-shipped transitive packages are documented accurately
Documentation SHALL NOT describe a package that already ships transitively with an installed
NextRush package as "install separately" in a way that implies it is absent. Where such a package
(e.g. `@nextrush/stream`, `@nextrush/runtime` via `@nextrush/adapter-node`) is optional to *use*,
the docs MUST state that it ships with the adapter and that a direct dependency entry is only
needed to import it directly.

#### Scenario: Stream/runtime are documented as shipping with the node adapter
- **WHEN** the meta-package README lists `@nextrush/stream` and `@nextrush/runtime`
- **THEN** it states they ship with `@nextrush/adapter-node` and explains a direct dependency is only required for a direct import — it does not imply they are missing from a `nextrush` install

### Requirement: Publishable package manifests follow one canonical shape
Every publishable NextRush package manifest SHALL follow one canonical shape, locked by a repo
test: an ESM `exports` map is the source of truth for entry points; no package declares the same
dependency as both a regular `dependency` and a required `peerDependency`; the non-standard
`module` field is applied consistently (either present on every publishable package or none); the
build `target` is at or above the declared `engines.node` floor; and no empty or vestigial
directory is included in the published `files` allow-list.

#### Scenario: A dependency/peer double-declaration fails the manifest lock
- **WHEN** a publishable package lists the same package in both `dependencies` and required
  `peerDependencies` (as `@nextrush/class` does for `@nextrush/core`/`@nextrush/router`)
- **THEN** the canonical-manifest lock test fails until the redundant declaration is resolved

#### Scenario: A build target below the engines floor fails the manifest lock
- **WHEN** a package's build `target` is lower than its `engines.node` floor (e.g. `node20` while `engines` is `>=22`)
- **THEN** the canonical-manifest lock test fails until they are aligned

### Requirement: Satellite packages are discoverable through a maintained catalog
The framework SHALL provide a single canonical, maintained package catalog listing every
publishable package with its tier and install command, and the `nextrush` meta-package README
SHALL link to it. The meta-package's runtime export surface MUST stay minimal — the catalog is the
discovery mechanism, not a meta-package barrel that re-exports every satellite package.

#### Scenario: A new publishable package appears in the catalog
- **WHEN** a new publishable `@nextrush/*` package is added
- **THEN** the package catalog gains an entry (name, tier, install command) and the meta README's link continues to resolve, without the package being re-exported from the meta runtime surface

### Requirement: Observability packages follow canonical ESM-only composition outside core bundle
`@nextrush/telemetry`, `@nextrush/otel`, and `@nextrush/profiler` SHALL publish as canonical ESM-only workspace packages with zero install scripts, keep `@opentelemetry/api` as an optional peer dependency on `@nextrush/otel`, remain excluded from `nextrush` root, `@nextrush/core`, and adapter default bundles, and be registered in the maintained package catalog.

#### Scenario: Core bundle footprint remains within budget
- **GIVEN** `nextrush`, `@nextrush/core`, and `@nextrush/telemetry`, `@nextrush/otel`, `@nextrush/profiler`
- **WHEN** `pnpm validate:esm-only`, `pnpm validate:manifest-composition`, `pnpm validate:package-registry`, and `bundle-budget` checks run
- **THEN** all three new packages SHALL pass manifest/ESM/registry checks and `hello-nextrush-*` bundles SHALL contain zero static imports from `@nextrush/{telemetry,otel,profiler}`

### Requirement: Future off-thread execution boundary is locked in `ADR-0043` before shipping any worker package
The repository SHALL record `docs/adr/framework-composition/ADR-0043-execution-boundary-and-resource-ownership.md` in `docs/adr/INDEX.md` to lock the future execution boundary before adding any worker package or speculative runtime capability API.

#### Scenario: `ADR-0043` is sequentially registered and satisfies doc-link validation without introducing speculative code
- **GIVEN** `docs/adr/INDEX.md` previously ended at `ADR-0042` (`42` records, `framework-composition: 3`)
- **WHEN** `ADR-0043` is authored from `docs/adr/TEMPLATE.md` and registered in `docs/adr/INDEX.md`
- **THEN** `ADR-0043` defines the 3-class workload taxonomy, `TaskEnvelopeV1` canonical byte/transfer accounting, dual queue bounds, 1-in-flight-task-per-CPU-worker isolation with 3-layer cancellation, minimal W3C `TaskTraceContext`, `AT-MOST-ONCE` crash semantics, 4-stage shutdown ownership, and explicit `workerd: UNMEASURED` status; `docs/adr/INDEX.md` records `43` ADRs (`framework-composition: 4`, next free ID `ADR-0044`); `pnpm validate:doc-links` passes; and zero speculative worker packages or `RuntimeCapabilities` flags are added

### Requirement: Live reference docs and release pack checks match shipped package contracts
Live website reference docs (`runtime.mdx`, `types.mdx`) and active RFC summaries (`RFC-055`, `RFC-058`) SHALL match the shipped `RuntimeCapabilities`, telemetry, and `EXECUTION_TIERS` contracts, and changed public packages MUST pass full repo verification and isolated tarball pack smokes before release.

#### Scenario: Docs, full verification, and isolated tarball smoke confirm release readiness
- **GIVEN** the completed Changes #1–#4 working tree with live docs swept and `validate-foundation-legacy-purge.mjs` added
- **WHEN** `pnpm validate:doc-links`, `node scripts/validate-foundation-legacy-purge.mjs`, `pnpm verify`, and isolated `pnpm pack` import smokes run across changed public packages
- **THEN** zero stale `workers` or `sharedArrayBuffer` entries remain in `runtime.mdx` / `types.mdx`, all gates exit `0`, packed tarballs import cleanly from outside the workspace, and independent sign-off status (cross-vendor vs same-vendor) is recorded honestly

### Requirement: Active RFCs, isolated consumer tarballs, cross-runtime probes, and journey log align before closure
Active RFCs (`RFC-055`, `RFC-058`, `RFC-059`) SHALL match live `RouteCaps`, `EXECUTION_TIERS`, and telemetry contracts; packed public tarballs MUST import cleanly from an isolated `/tmp` ESM consumer; cross-runtime lifecycle/IR/runtime probes MUST pass on Node, Bun, and Deno (`workerd`: `UNMEASURED`); and `docs/engineering/journey/engineering-journey.md` SHALL record the milestone.

#### Scenario: Consumer install, cross-runtime smokes, and full `pnpm verify` confirm zero-legacy closure
- **GIVEN** reconciled RFCs (`055`, `058`, `059`), the hardened purge gate wired into `pnpm verify`, and packed tarballs for `@nextrush/{types,shared,runtime,core,telemetry,observe,ax,dev}`
- **WHEN** an isolated `/tmp` consumer imports live entrypoints (confirming purged `./worker` subpaths fail resolution), Node/Bun/Deno run lifecycle DAG + IR v2 + 16-key capability probes, hot-path checks execute, and `pnpm verify` completes
- **THEN** live imports succeed, purged subpaths fail resolution, Node `v26.15.1` / Bun `1.5.0` / Deno `2.9.9` probes pass, `pnpm verify` exits `0` (`0` skipped), `engineering-journey.md` is updated with no private IDs, and independent sign-off (`se-red-team`, `se-validator`, cross-vendor `codex exec`) reports exact findings honestly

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
The monorepo SHALL NOT contain `@nextrush/shared`. Portable HTTP/encoding/network primitives SHALL reside in L0 `@nextrush/http-codec`, error primitives in L0 `@nextrush/errors`, stage metadata/tagging in L0 `@nextrush/stage-meta`, Standard Schema execution in L1 `@nextrush/schema`, and stage execution/composition in L1 `@nextrush/stage` (`./meta`, `./exec`).

#### Scenario: Built-in middleware depends only on lightweight stage metadata
- **GIVEN** any built-in middleware package under `packages/middleware/*`
- **WHEN** its compiled `dist/*.js` bundle and `package.json` are inspected
- **THEN** it may import `@nextrush/stage-meta` for effect/metadata stamping and MUST NOT depend on `@nextrush/stage` (`./exec`) or `@nextrush/runtime`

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
- **GIVEN** two synthetic applications with `1,200` and `4,800` routes respectively
- **WHEN** `compileApp()` seals both applications
- **THEN** the CPU scaling ratio `T(4800) / T(1200)` stays within `<= 8x` (rejecting quadratic ~`16x` growth) and `T(1200)` completes in under `500ms` wall time

### Requirement: Publishable packages never reuse an already-published version for changed behavior
Before publishing a NextRush package whose runtime behavior or public types differ from the currently published npm version, its manifest version MUST be incremented via Changeset so consumers and lockfiles never resolve two different implementations under the same version string. Specifically, `@nextrush/validation` MUST be bumped past `1.1.2` before publishing the callable-schema and message-preservation fixes.

#### Scenario: Local @nextrush/validation manifest advances beyond npm 1.1.2
- **GIVEN** npm already serves `@nextrush/validation@1.1.2` without callable-schema support while the local repository includes callable-schema and `ValidationError.message` fixes
- **WHEN** the Changeset for this change is created and validated
- **THEN** `@nextrush/validation` SHALL have a Changeset bumping it to a new version strictly greater than `1.1.2` (minor or major per semver impact of `ValidationError.message`), alongside Changesets for `@nextrush/errors` and `@nextrush/logger`

### Requirement: Companion package upgrades document breaking type boundaries across versions
NextRush release and migration documentation SHALL publish a companion-package compatibility matrix whenever a shared contract in `@nextrush/types` or `@nextrush/core` changes (including the addition of `'QUERY'` to `HttpMethod` / `CommonHttpMethod` in `@nextrush/types@4.4.0` and `@nextrush/core` structural identity across adapters and middleware), explaining how partial upgrades fail typechecking and which versions MUST be upgraded together.

#### Scenario: Consumer diagnosing mixed 4.1.0 and 4.4.0 companion type errors finds the lockstep upgrade path
- **GIVEN** a consumer upgrading `nextrush` from `4.1.0` to `4.4.0` while leaving `@nextrush/adapter-edge`, `@nextrush/logger`, `@nextrush/request-id`, or `@nextrush/helmet` on older `@nextrush/types@4.1.0` / `@nextrush/core@4.1.0` transitive versions
- **WHEN** they consult the migration / compatibility documentation
- **THEN** the table SHALL map the affected packages (`nextrush`, `@nextrush/core`, `@nextrush/types`, `@nextrush/errors`, `@nextrush/schema`, `@nextrush/validation`, `@nextrush/logger`, `@nextrush/request-id`, `@nextrush/observe`, `@nextrush/telemetry`, `@nextrush/adapter-nextjs`, `@nextrush/adapter-edge`, `@nextrush/body-parser`, `@nextrush/helmet`) and state that mixed `HttpMethod` / `Application` versions require upgrading companion packages together and replacing `@nextrush/timer` with `@nextrush/telemetry` / `@nextrush/observe`

### Requirement: Identity packages live under `packages/identity/*` with L1 purity and zero core bundle bloat
The workspace (`pnpm-workspace.yaml`) SHALL group identity packages under `packages/identity/*`, placing `@nextrush/auth` at `packages/identity/auth`. `@nextrush/auth` SHALL declare `"sideEffects": false`, expose tree-shakeable ESM subpaths with optional peers, add `0 B` to `@nextrush/core`, introduce zero dependency cycles (including `devDependencies`), and be enforced as L1-pure via `PORTABLE_DIRS`.

#### Scenario: Installing or bundling core NextRush without importing `@nextrush/auth` incurs zero auth bytes and zero peer install requirements
- **GIVEN** the workspace after adding `packages/identity/auth` and registering `packages/identity/*`
- **WHEN** `pnpm validate:v5-invariants`, `pnpm validate:architecture-boundaries`, `pnpm validate:manifest-composition`, `pnpm validate:package-registry`, and `pnpm validate:bundle-size --json` execute
- **THEN** all validators SHALL pass with `0` violations, `packages/identity/auth/src` and `dist/` SHALL pass `l1-node-import` and `l1-dist-node-import`, `@nextrush/core` (`core-only`) SHALL show `0 B` growth, and zero workspace dependency cycles SHALL exist

---

### Requirement: Optional `nextrush/auth` peer subpath provides runtime-aware missing-peer guidance
`nextrush` SHALL declare `@nextrush/auth` as an optional peer dependency and expose an optional `./auth` subpath (`nextrush/auth`) with `0 B` root impact. Importing `nextrush/auth` when `@nextrush/auth` is absent SHALL fail with an actionable `NextRushError` naming `@nextrush/auth` and the active package manager's install command (`pnpm`/`bun`/`yarn`/`npm`).

#### Scenario: Missing optional `@nextrush/auth` peer emits runtime-aware install guidance while functional root stays unaffected
- **GIVEN** a project with `nextrush` installed and `@nextrush/auth` absent under `npm_config_user_agent=bun/1.5.0`
- **WHEN** code imports `nextrush` root (`.`) and then attempts to import `nextrush/auth`
- **THEN** `nextrush` root SHALL work normally with zero auth bytes, and `nextrush/auth` SHALL fail with an actionable `NextRushError` naming `@nextrush/auth` and `bun add @nextrush/auth`

---

### Requirement: Better Auth session resolution and endpoint mounting are separate exports
`@nextrush/auth/better-auth` SHALL separate session-to-`AuthContext` resolution (`betterAuthProvider(auth, options?)`) from mounting Better Auth's own authentication HTTP endpoints (`mountBetterAuth(app, auth, prefix)`), so applications can resolve sessions without coupling route mounting or body-parser lifecycles.

#### Scenario: Session provider resolves Better Auth sessions without mounting auth endpoints
- **GIVEN** a Better Auth instance passed to `betterAuthProvider(auth)` on a protected API router
- **WHEN** an authenticated request arrives at `/api/items` without calling `mountBetterAuth`
- **THEN** `betterAuthProvider` SHALL resolve `auth.api.getSession({ headers })` into a frozen `AuthenticatedAuthContext` without registering `/api/auth/*` routes

### Requirement: Publishable packages adhere to a canonical five-layer downward-only dependency architecture
Every publishable NextRush package SHALL belong to one of five canonical layers (`L1` Foundation, `L2` Core Engine, `L3` Capabilities, `L4` Adapters, `L5` Meta & CLI). Workspace edges across `dependencies`, `peerDependencies`, `optionalDependencies`, and `devDependencies` MUST point only downward or laterally (`targetLayer <= sourceLayer`) with zero cycles; `@nextrush/types` MUST have zero workspace edges, and middleware MUST NOT depend on `@nextrush/runtime` or `@nextrush/stage`.

#### Scenario: All 48 publishable packages satisfy the five-layer DAG with zero upward edges or cycles
- **GIVEN** the workspace containing all 48 publishable packages across `packages/**`
- **WHEN** `pnpm validate:architecture-boundaries` executes
- **THEN** every publishable package resolves to one of Layers `1`–`5` (`[6, 6, 27, 6, 3]`), zero `layer-direction` or `no-workspace-cycles` violations are reported across `dependencies`, `peerDependencies`, `optionalDependencies`, and `devDependencies`, `@nextrush/types` has `0` workspace edges, and no middleware package depends on `@nextrush/runtime` or `@nextrush/stage`

#### Scenario: An upward dependency or cross-layer `devDependency` cycle is rejected mechanically
- **GIVEN** a workspace manifest in Layer 2 (e.g. `@nextrush/core`) that adds a `dependencies` or `devDependencies` edge to a Layer 3 or Layer 4 package (e.g. `@nextrush/adapter-node` or `@nextrush/auth`), or a new publishable package omitted from the canonical layer map
- **WHEN** architecture-boundary validation runs
- **THEN** validation exits non-zero with a `layer-direction` violation naming the offending package, dependency field, source layer, and target layer (or missing layer registration), and rejects any introduced cycle under `no-workspace-cycles`

---

### Requirement: All publishable packages are independently versioned using caret workspace ranges
All publishable NextRush packages SHALL be independently versioned (`"fixed": []`, `"linked": []`, `"updateInternalDependencies": "minor"` in `.changeset/config.json`) without downgrading published npm versions. Every publishable package MUST declare internal workspace edges in `dependencies`, `peerDependencies`, and `optionalDependencies` with `workspace:^` — never exact-pin `workspace:*` — enforced by `validate:architecture-boundaries`.

#### Scenario: A single-package patch or prerelease changeset releases only the changed package without cascading to unaffected dependents
- **GIVEN** a repository state where all 48 publishable packages use `workspace:^` for internal `dependencies`, `peerDependencies`, and `optionalDependencies`, `.changeset/config.json` sets `"fixed": []` and `"updateInternalDependencies": "minor"`, and a single changeset declares `@nextrush/auth: patch` (or `@nextrush/core: patch`)
- **WHEN** Changesets computes the release plan (`changeset status`)
- **THEN** the release plan contains only the changed package (`1` release, not a 44-package cascade), untouched packages keep their current versions and Turbo cache hashes, and published peer/runtime ranges remain SemVer caret ranges (`^x.y.z`) that avoid `ERESOLVE` conflicts when peer packages ship independent patches

#### Scenario: A genuine breaking major bump in a Layer 1 foundation package flags out-of-range dependents
- **GIVEN** Layer 2–5 packages depending on `@nextrush/types` via `workspace:^` (`^5.0.0-beta.3` or `^5.0.0`)
- **WHEN** a changeset declares a breaking `major` bump for `@nextrush/types` (`6.0.0`)
- **THEN** SemVer range satisfaction (`^5.0.0` vs `6.0.0`) evaluates to `false`, so Changesets automatically detects and flags out-of-range dependents for compatibility updates rather than silently shipping incompatible major combinations

#### Scenario: An exact-pin `workspace:*` in a publishable package `dependencies` or `peerDependencies` fails validation
- **GIVEN** a publishable package manifest (for example `@nextrush/auth` or `@nextrush/http-codec`) declaring `"@nextrush/class": "workspace:*"` in `peerDependencies` or `"@nextrush/types": "workspace:*"` in `dependencies`
- **WHEN** `pnpm validate:architecture-boundaries` runs
- **THEN** validation fails with a `no-pinned-workspace-star` violation identifying the package, field (`dependencies` / `peerDependencies` / `optionalDependencies`), and offending dependency specifier, while exempting private packages and `devDependencies`

---

### Requirement: Workspace discovery, release changelog aggregation, and documented package counts stay synchronized across all package directories
Every publishable package directory (including `packages/identity/*`) SHALL be consistently registered in `pnpm-workspace.yaml`, root `package.json` (`workspaces.packages` and `lint:fix`), and `scripts/create-github-release.ts` (`WORKSPACE_PACKAGE_DIRS`). Documentation scanned by `validate:v5-invariants` (`public-package-count`) MUST report the exact publishable (`48`) and independently-versioned (`48`) counts derived from the workspace manifests and `.changeset/config.json`.

#### Scenario: A release including `@nextrush/auth` resolves its changelog and passes manifest/doc count invariants
- **GIVEN** `packages/identity/*` is registered in `pnpm-workspace.yaml`, root `package.json`, and `scripts/create-github-release.ts`, and release/versioning docs reflect `48` independent publishable packages
- **WHEN** release-note assembly looks up `@nextrush/auth` (`packages/identity/auth/CHANGELOG.md`) and `pnpm validate:v5-invariants` runs
- **THEN** `findChangelogPath('@nextrush/auth')` resolves `packages/identity/auth/CHANGELOG.md` (non-null), canonical GitHub Releases are created when `nextrush` is in the published set and cleanly skipped (preserving per-package git tags) on package-only waves, and `pnpm validate:v5-invariants` reports `0` `public-package-count` violations

#### Scenario: Documented independent-package counts drifting from `.changeset/config.json` fail verification
- **GIVEN** `.changeset/config.json` has `"fixed": []` (`48` independent packages) while a scanned doc still states `40 independent` or `The other 40 public packages`
- **WHEN** `pnpm validate:v5-invariants` executes
- **THEN** the validator exits non-zero with a `public-package-count` violation citing the drifted file, claimed count, and manifest-derived expected count (`48`)

---

### Requirement: Repository verification executes single-pass cached coverage and surfaces unmasked failure diagnostics
`pnpm verify` SHALL execute Vitest at most once per package — running Turbo-cached `test:coverage` for all 30 coverage-enforced packages (`>=90%` lines / `>=85%` branches) and `test` for the remaining non-enforced packages. On any coverage or test failure, `scripts/check-coverage.ts` MUST exit non-zero and print the failing package and full Vitest output without swallowing Turbo stderr or truncating at 500 characters.

#### Scenario: Full verification checks all 30 enforced packages in a single cached Vitest pass
- **GIVEN** a clean build and warm or cold Turbo cache across the workspace
- **WHEN** `pnpm verify` runs
- **THEN** each of the 30 coverage-enforced packages runs Vitest once via `test:coverage` (producing both test pass verification and `coverage/coverage-summary.json`), `scripts/check-coverage.ts` reads the produced/cached summaries and asserts `>=90%` lines and `>=85%` branches for all 30 packages without re-running Vitest on packages that already produced valid summaries

#### Scenario: A failing test during coverage surfaces the failing package and full Vitest output
- **GIVEN** a test failure in a coverage-enforced package (e.g. `@nextrush/core`) where Vitest exits non-zero before writing `coverage/coverage-summary.json`
- **WHEN** `scripts/check-coverage.ts` executes
- **THEN** `scripts/check-coverage.ts` exits non-zero and prints the failing package name alongside the complete captured failure output (test name, assertion diff, and stack trace) rather than swallowing Turbo stderr or cutting the message off at 500 characters

---

### Requirement: CI, Security, Website Deploy, and Release workflows avoid 0-job failures, duplicate deploys, and redundant builds
GitHub Actions workflows SHALL prevent `0-job` workflow failures on `changeset-release/main` pull requests, gate non-code pull requests via an explicit `changes` job without deadlocking branch protection, skip duplicate website deployments on pure release version-bump commits, and invoke a publish-only script inside `release.yml` without a redundant third `turbo run build`.

#### Scenario: A `changeset-release/main` PR and its merge to `main` pass cleanly without 0-job failures or duplicate website deploys
- **GIVEN** a `changeset-release/main` pull request titled `chore(release): version packages` followed by merging it into `main` and dispatching `release.yml`
- **WHEN** `ci.yml`, `security.yml`, `deploy-website.yml`, `docs-pages.yml`, and `release.yml` evaluate their trigger conditions
- **THEN** on the PR, `ci.yml` runs `release-pr-preflight` (`>0` jobs, green) and `security.yml` runs `dependency-review` while skipping `codeql`; on the merge commit to `main`, `codeql`, `deploy-website.yml`, and `docs-pages.yml` skip cleanly; and on `release.yml` dispatch, `pnpm build` + `pnpm validate:package-exports` + `pnpm release:publish` execute without a redundant third `turbo run build`

#### Scenario: A workflow-only or docs-only PR completes cleanly without triggering full workspace build/test or hanging required checks
- **GIVEN** a pull request modifying only `.github/workflows/release.yml` or `docs/**`
- **WHEN** `ci.yml` runs on the pull request
- **THEN** the `changes` gate job reports `code=false`, heavy workspace jobs (`ci`, `runtime-parity`, `request-cost-gate`, `create-nextrush-install-matrix`) are skipped or short-circuited cleanly while the workflow completes green with `>0` executed jobs

---

### Requirement: `@nextrush/tenancy` composes as one Layer-3 ESM-only package with zero-bleed subpaths and optional `nextrush/tenancy` umbrella re-export
`@nextrush/tenancy` SHALL publish as one Layer-3 ESM-only `sideEffects: false` package with subpaths `.`, `./class`, `./cls`, `./propagation`, and `./testing`, optional peers `@nextrush/class` and `@nextrush/cls`, zero runtime dependency on `@nextrush/auth`, and zero `node:*` in portable `src/`/`dist/`. `nextrush/tenancy` SHALL add `0 B` to core bundles and throw `TENANCY_PEER_MISSING` when absent.

#### Scenario: Monorepo composition, portability, bundle-budget, and missing-peer gates pass with zero core bloat
- **GIVEN** `@nextrush/tenancy` built across all 5 subpaths and registered in the package catalog alongside `nextrush/tenancy`
- **WHEN** `pnpm validate:v5-invariants`, `pnpm validate:architecture-boundaries`, `pnpm validate:bundle-size`, `pnpm validate:esm-only`, `pnpm validate:manifest-composition`, and `pnpm --filter @nextrush/tenancy run exports:check` execute, and `nextrush/tenancy` is imported with `@nextrush/tenancy` unresolvable
- **THEN** all validators exit `0` with zero `node:*` leakage in portable `src/`/`dist/`, `0 B` added to `nextrush` root / `core-only` / adapter bundles, and missing-peer import fails with `TENANCY_PEER_MISSING` naming `@nextrush/tenancy` and the package-manager install command

---

### Requirement: `@nextrush/class` `@UseMiddleware` accepts canonical `Middleware` cleanly without unsafe type intersections
`@UseMiddleware` in `@nextrush/class` SHALL accept both `MiddlewareFn` and canonical `@nextrush/types` `Middleware` directly so `@nextrush/tenancy` (`Tenancy.middleware()`) returns plain `Middleware` without intersecting `Omit<TenantRequest, 'get'>` or other unsound type casts.

#### Scenario: Functional `tenancy.middleware()` mounts cleanly inside `@UseMiddleware()` with strict TypeScript checking
- **GIVEN** a `@Controller('/items')` decorated with `@UseMiddleware(tenancy.middleware())` where `tenancy.middleware()` has return type `Middleware`
- **WHEN** compiled under `tsc --strict` and executed via `registerModule()`
- **THEN** TypeScript compiles with zero errors or casts, and requests execute `tenancy.middleware()` before controller guards and handlers

---

### Requirement: Multi-tenant testing helpers preserve scoped grants and dynamic module imports
`@nextrush/auth/testing` `createTestAuthContext(overrides)` SHALL preserve `overrides.grants` on normalized `AuthenticatedAuthContext` objects. `@nextrush/testing` `createTestModule(config)` SHALL accept `imports?: readonly ModuleImport[]`, resolve imported module providers and controllers via canonical `@nextrush/class` semantics before applying `.override(...)` bindings, and reject invalid or cyclic imports fail-fast.

#### Scenario: `createTestAuthContext({ grants })` enforces one-way scoped grants against an ambient narrowed tenant
- **GIVEN** a route guarded by `@nextrush/auth` with an ambient tenant `{ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }, { kind: 'branch', id: 'b1' }] }`
- **WHEN** tests construct auth contexts via `createTestAuthContext({ grants: [{ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }], roles: ['manager'], permissions: ['payroll:read'] }] })` and a sibling-branch grant for `c2`
- **THEN** `auth.grants` is preserved and frozen on the returned context, the `c1` ancestor grant authorizes the `c1/b1` route, and the `c2` grant fails closed (`403`) without falling back to unscoped top-level roles

#### Scenario: `createTestModule({ imports: [erp.module()] })` boots `defineClassTenancy()` and honors `.override()` precedence
- **GIVEN** `defineClassTenancy('erp').inject(DbService)...` and a controller decorated with `@UseGuard(erp.Guard)` and `@erp.CurrentTenant()`
- **WHEN** a test executes `await createTestModule({ imports: [DatabaseModule, erp.module({ imports: [DatabaseModule] })], controllers: [PayrollController] }).override(DbService).useValue(fakeDb).compile()` and sends a request via `ref.request('GET', ...)`
- **THEN** `erp.module()` registers `erp.TENANCY` and `erp.TENANT`, `.override(DbService).useValue(fakeDb)` replaces the imported `DbService` before `container.bootstrap()`, `TenancyGuard` resolves the tenant using `fakeDb`, and `@erp.CurrentTenant()` injects the isolated `Tenant`

#### Scenario: `createTestModule()` rejects invalid, non-`@Module`, or cyclic `imports` fail-fast without partial container corruption
- **GIVEN** `createTestModule({ imports: [NotAModule] })` (a bare class missing `@Module(...)`), `createTestModule({ imports: [null] })`, or `createTestModule({ imports: [CyclicModule] })`
- **WHEN** `.compile()` is called
- **THEN** `.compile()` rejects fail-fast with a deterministic DI/module error rather than silently skipping imported providers

---

### Requirement: Tenant CLS stores and scheduled tenant bindings preserve full scope metadata
`@nextrush/tenancy/cls` `TenantClsStore<TData, K>` and `createTenantClsStore<TData, K>()` SHALL preserve the literal scope-kind generic `K extends string = string` through `run()`, `get()`, `require()`, and `defineClassTenancy().CURRENT`. `@nextrush/extensions/schedule` `ScheduleTenant` SHALL declare optional `path`, `version`, `region`, and `cell` fields via `@nextrush/types` with zero runtime dependency on `@nextrush/tenancy`.

#### Scenario: `TenantClsStore<TData, K>` and `ScheduleTenant` type-check strictly with narrow ERP scope kinds and preserve runtime metadata
- **GIVEN** `defineClassTenancy('erp').scopes('company', 'branch')...` and a scheduled tenant job binding `tenants: { resolve: (id, signal) => erp.load(id, { signal }), run: (t, fn) => t ? erp.CURRENT.run(t, fn) : fn() }`
- **WHEN** type-checked under `tsc --strict` and executed in a tenant-scoped schedule run
- **THEN** `erp.CURRENT.require().path[number]['kind']` infers `'company' | 'branch'` (not widened `string`), `erp.load()`'s `Tenant` is assignable to `ScheduleTenant` without type assertions, and `@nextrush/extensions/schedule` retains zero dependency on `@nextrush/tenancy`
