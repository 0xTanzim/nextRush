# Tasks: Domain-Sovereign Package Split, Pure Type-Only `@nextrush/types`, and Monotone `PlanBuilder`

## 1. Governance & ADRs
- [ ] 1.1 Record `ADR-0046` (`docs/adr/package-governance/ADR-0046-pure-type-only-types-package-and-domain-split.md`) and `ADR-0047` (`docs/adr/framework-composition/ADR-0047-monotone-plan-builder-and-frozen-manifest.md`), register both in `docs/adr/INDEX.md`, and verify `pnpm validate:doc-links`.

## 2. Foundational L0/L1 Packages & Error Consolidation
- [ ] 2.1 Create `@nextrush/http-codec` (`packages/http-codec/`) absorbing HTTP/net/encoding/time/thenable/wire-text/safe-property primitives and runtime `HttpStatus`/`ContentType`/`HTTP_METHODS`, with unit, property, and `public-surface.test.ts` tests (`<= 1,000` non-test LOC).
- [ ] 2.2 Absorb `shared/error.ts` (`StructuredError`, `toError`, `describeThrown`, `safeReadString`, `safeReadNumber`), `NEXTRUSH_ERROR_BRAND`, `UNTRACEABLE_TRACE_ID`, and canonical `UNINITIALIZED_COOKIES` into `@nextrush/errors`, removing its `@nextrush/shared` dependency.
- [ ] 2.3 Create `@nextrush/schema` (`packages/schema/`) absorbing `shared/schema.ts` (`<= 250` non-test LOC) with full unit and `public-surface.test.ts` coverage.
- [ ] 2.4 Create `@nextrush/stage` (`packages/stage/`) with strict `./meta` and `./exec` subpaths, migrating executor/settle/metadata/stage-descriptor tests and locking both subpaths in `public-surface.test.ts`.
- [ ] 2.5 Wire temporary re-export shims in `@nextrush/shared` and `@nextrush/types`, update package registry, architecture layer map, and test-typing ledger, and verify `pnpm build`, raw `pnpm typecheck`, `pnpm lint`, and `pnpm validate:package-registry`.

## 3. Domain Evictions Out of `@nextrush/types` and `@nextrush/shared`
- [ ] 3.1 Move AX/CLI/benchmark/doctor/trace types from `packages/types/src/ax.ts` into `@nextrush/ax`, router-only path helpers into `@nextrush/router`, `route-path.ts` into `@nextrush/core`, and `wait-until.ts` into `@nextrush/adapter-edge`.
- [ ] 3.2 Distribute and retire internal protocol keys from `packages/types/src/symbols.ts` and `telemetry.ts`/`dispatch-marker.ts`/`body-reader.ts`/`outgoing-response.ts`/`trusted-headers.ts` to their owning subsystems.

## 4. Workspace Consumer Migration
- [ ] 4.1 Migrate L1 leaf packages (`router`, `stream`, `di`, `cls`, `events`, `websocket`) and all 16 middleware packages onto `@nextrush/stage/meta`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/errors`, and type-only `@nextrush/types`.
- [ ] 4.2 Migrate `@nextrush/runtime`, all 6 adapters (`node`, `bun`, `deno`, `edge`, `nextjs`, `serverless`), and `@nextrush/express-bridge`, verifying Node, `workerd`, Bun, and Deno conformance.
- [ ] 4.3 Migrate L2–L5 packages (`core`, `class`, `observe`, `telemetry`, `profiler`, `otel`, `ax`, `dev`, `testing`, `nextrush`, `integration-tests`, `apps/`, `scripts/`).

## 5. Monotone `PlanBuilder` & `@nextrush/core/manifest`
- [ ] 5.1 Implement closed scalar `RouteMeta`, monotone `PlanBuilder`, linear `O(R·S)` `seal()`, and frozen `@nextrush/core/manifest` subpath with TDD red-first security, isolation, and scaling tests.
- [ ] 5.2 Migrate `telemetryPass`, `@nextrush/class` `observePass`, and `@nextrush/ax` `createAxTracePass` + model builder onto monotone observation and `@nextrush/core/manifest`; remove mutable `IrPass` / `snapshotStructuralIr()` and move compiler IR types out of `@nextrush/types` into `@nextrush/core`.

## 6. Deletion, Boundary Lock & Final Verification
- [ ] 6.1 Delete `packages/shared/`, remove `packages/types/src/symbols.ts` and all runtime exports from `packages/types/src/`, and lock empty allowlist in `checkTypesPurity` + L0/L1 LOC caps + zero `@nextrush/shared` check in `scripts/validate-architecture-boundaries.ts`.
- [ ] 6.2 Refresh `pnpm artifacts:ax`, `pnpm docs:sync`, package registry, and docs; run full build, raw typecheck, lint, workspace tests, coverage gate, all validators, bundle-size check, real Node/`workerd`/Bun/Deno conformance, `pnpm security:codeql`, and independent review.
