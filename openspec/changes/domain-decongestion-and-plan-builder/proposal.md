# Proposal: Domain-Sovereign Package Split, Pure Type-Only `@nextrush/types`, and Monotone `PlanBuilder`

## Problem Statement

An empirical audit of the monorepo established three structural defects in the foundational package layer and application compilation pipeline:

1. **`@nextrush/types` is not a type-only package (SOURCE / MEASURED):**
   - `packages/types/src/` exports **79 runtime values** across 11 of 23 files (`dist/index.js`: `5,988 B`, `dist/symbols.js`: `2,946 B`).
   - **39 of 44** consuming workspace packages emit runtime imports from `@nextrush/types` into `dist/*.js`.
   - **57** of those runtime values are global `Symbol.for(...)` keys, including 30 private cross-package hooks in `@nextrush/types/symbols`.
   - Volatile internal and cold-path domains (`ax.ts`: `670` LOC; `app-ir.ts`: `291` LOC, 20 commits) sit at layer 0 above 46 build dependents, invalidating build caches across every middleware and adapter whenever compiler IR or CLI schemas evolve.
   - However, deleting `@nextrush/types` outright introduces circular dependencies (`@nextrush/runtime <-> @nextrush/errors`, `@nextrush/errors <-> @nextrush/cookies`, `@nextrush/runtime <-> @nextrush/cookies`), breaks `@nextrush/core`'s router-optional and DI-optional composition contract, and breaks user TypeScript DX on middleware callbacks accepting `ctx: Context`.

2. **`@nextrush/shared` is a multi-domain catch-all that bloats leaf middleware (SOURCE / MEASURED):**
   - `packages/shared/src/` (`2,802` LOC, 16 files, 12 subpaths, 29 package consumers) mixes five unrelated domains: a `30.3 kB` middleware/stage execution engine (`57%` of the package), HTTP/network/encoding/stream codecs, Standard Schema runtime validation, `StructuredError` / error coercion (split-brain with `@nextrush/errors`), and single-caller router/AX path helpers (including dead export `isWildcardShadowing`).
   - Because middleware metadata helpers (`stampMiddlewareMeta`, `tagStageEffects`) live inside `@nextrush/shared/executor`, all 14+ built-in middleware packages import the `30.3 kB` execution engine in their built output even though middleware never execute pipelines.

3. **Application compilation relies on mutable `IrPass` hooks and double deep-cloning (SOURCE):**
   - `Application.addIrPass` and `PassManager.snapshotStructuralIr()` defend against arbitrary IR mutation by recursively cloning route/stage structures across passes, and `@nextrush/ax` reaches into private `Application` pipeline internals via `APP_PIPELINE_SEGMENTS_KEY`.

## Scope and Non-Goals

### In Scope
- Purify `@nextrush/types` into a strictly **zero-runtime-export**, L0 compile-time public ports package (`dist/index.js` empty, `0` workspace dependencies, `0` runtime imports in downstream `dist/*.js`) and retire `@nextrush/types/symbols`.
- Retire and delete `@nextrush/shared`, replacing it with domain-sovereign packages:
  - **L0 `@nextrush/http-codec`** (`<= 1,000` LOC): HTTP/wire/network/encoding/time/thenable/bounded-stream/safe-property primitives and runtime HTTP constants (`HttpStatus`, `ContentType`, `HTTP_METHODS`).
  - **L0 `@nextrush/errors`**: absorbs `StructuredError`, `describeThrown`, `toError`, `safeReadString`, `safeReadNumber`, `NEXTRUSH_ERROR_BRAND`, `UNTRACEABLE_TRACE_ID`, and single canonical `UNINITIALIZED_COOKIES`.
  - **L1 `@nextrush/schema`** (`<= 250` LOC): Standard Schema v1 runtime execution and issue formatting.
  - **L1 `@nextrush/stage`**: split strictly into `./meta` (~2–3 kB lightweight descriptor/effect/audit stamping for middleware) and `./exec` (composition, unrolled fastpaths, stage executor, settlement for `core`/`router`/`runtime`).
  - Single-owner re-homing: AX/CLI/benchmark types (`~600` LOC) → `@nextrush/ax`; router-only helpers → `@nextrush/router`; `route-path.ts` → `@nextrush/core`; Vercel/Next `waitUntil` lookup → `@nextrush/adapter-edge`.
- Replace mutable `IrPass` / `snapshotStructuralIr()` with a monotone `PlanBuilder`, closed scalar `RouteMeta`, linear `O(R·S)` `seal()`, and a frozen `@nextrush/core/manifest` subpath consumed by `@nextrush/ax`.
- Enforce the boundaries mechanically via `scripts/validate-architecture-boundaries.ts` and `public-surface-lock` tests.

### Non-Goals
- Consolidating the 16 individual middleware packages or merging adapters (deferred to a separate composition change).
- Changing public functional `nextrush` application APIs (`createApp`, `Context`, `Middleware`, `HttpStatus`, `ContentType` remain source-compatible).

## Affected Capabilities, Packages, and Compatibility

- **Capabilities:** `framework-composition`, `public-surface-lock`, `agent-experience` (all existing capabilities in `openspec/README.md`).
- **Runtimes:** Node.js (`>= 24`), Bun, Deno, Cloudflare `workerd` (all L0/L1 packages remain 100% Web-standard portable with `0` `node:*` imports).
- **Compatibility:**
  - Public `nextrush` facade exports (`createApp`, `Context`, `Middleware`, `HttpStatus`, `ContentType`, error classes): **Preserved**.
  - Internal/low-level packages: **Breaking** — `@nextrush/shared` removed; `@nextrush/types/symbols` and runtime exports removed from `@nextrush/types`; `Application.addIrPass` replaced by monotone `PlanBuilder` / `observeStage` and frozen `@nextrush/core/manifest`.
- **Durable Decisions:** Recorded in `docs/adr/package-governance/ADR-0046-pure-type-only-types-package-and-domain-split.md` and `docs/adr/framework-composition/ADR-0047-monotone-plan-builder-and-frozen-manifest.md`.

## Failure-Oriented Pre-Mortem

| Failure Mode | Trigger / Interacting State | Blast Radius | Detection & Containment |
|---|---|---|---|
| **Transitive circular dependency** | Moving `Context`, `CookieCapability`, or `Router` into runtime/domain packages creates cycles (`runtime <-> errors`, `errors <-> cookies`). | Workspace build fails immediately. | Keep compile-time ports in L0 `@nextrush/types`; verified by `checkWorkspaceCycles` and `turbo run build`. |
| **Middleware bundle bloat or stage-exec bleed** | Middleware accidentally imports `@nextrush/stage/exec` instead of `@nextrush/stage/meta`. | Leaf middleware bundles regress by ~30 kB. | Strict subpath exports (`./meta` vs `./exec`) + `pnpm validate:bundle-size` + architecture boundary rule. |
| **Type-only package regression** | A future commit adds a runtime `const` or `Symbol.for` back into `@nextrush/types`. | Re-introduces runtime imports and ambient backdoors across 44 packages. | `checkTypesPurity` empties its allowlist and fails CI on any runtime export in `packages/types/src/`. |
| **Auth policy or phase downgrade during plan sealing** | A stage wrapper drops security capabilities or reorders `GUARD` after `HANDLER`. | Silent authorization bypass on compiled routes. | Monotone `PlanBuilder` rejects phase inversion / auth downgrade at `seal()` + adversarial compiler tests. |
| **Cross-runtime portability regression** | `node:*` or runtime globals slip into `@nextrush/http-codec`, `@nextrush/schema`, or `@nextrush/stage`. | Edge / `workerd` / Deno fail at import time. | `validate:v5-invariants` + real Node, `workerd`, Bun, and Deno conformance suites. |
