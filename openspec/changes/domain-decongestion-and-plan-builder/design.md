# Design: Domain-Sovereign Package Split, Pure Type-Only `@nextrush/types`, and Monotone `PlanBuilder`

## 1. Layered Dependency Architecture

### Target Layer Topology (Critical Path Depth: 10 → 9)

```text
L0 (Parallel, Zero Cross-L0 Cycles):
  ├── @nextrush/types       (0 workspace deps; 0 runtime exports; pure compile-time public ports)
  ├── @nextrush/http-codec  (<= 1,000 LOC; type-only @nextrush/types; HTTP/wire/net/encoding/time/thenable/safe-prop/stream-read)
  └── @nextrush/stage-meta  (~2 kB leaf; deps: @nextrush/http-codec, type-only @nextrush/types; StageKind/Effects/Caps, audit/meta/auth-policy, defineMiddleware)

L1 (Domain Leaves):
  ├── @nextrush/errors      (deps: @nextrush/stage-meta, type-only @nextrush/types; StructuredError, HttpError, toError, describeThrown, NEXTRUSH_ERROR_BRAND, errorHandler)
  ├── @nextrush/schema      (<= 250 LOC; deps: @nextrush/http-codec, type-only @nextrush/types)
  ├── @nextrush/stage       (deps: @nextrush/stage-meta, @nextrush/errors, @nextrush/http-codec, type-only @nextrush/types)
  │     ├── ./exec (and .)  (compose, unrolled fastpaths, stage executor, settlement for core/router/runtime)
  │     └── ./meta          (re-exports @nextrush/stage-meta for execution-layer ergonomics)
  ├── @nextrush/stream      (deps: @nextrush/http-codec, @nextrush/errors, type-only @nextrush/types)
  ├── @nextrush/di          (deps: @nextrush/http-codec, @nextrush/errors, type-only @nextrush/types)
  ├── @nextrush/router      (deps: @nextrush/http-codec, @nextrush/errors, @nextrush/stage, type-only @nextrush/types)
  └── 16 middleware pkgs    (deps: @nextrush/stage-meta + domain L0/L1 leaves + type-only @nextrush/types; @nextrush/stage forbidden)

L2+:
  @nextrush/runtime (deps: @nextrush/errors, @nextrush/http-codec, @nextrush/stage/exec, type-only @nextrush/types)
       │
       ▼
  @nextrush/core (deps: @nextrush/errors, @nextrush/runtime, @nextrush/stream, @nextrush/http-codec, @nextrush/schema, @nextrush/stage, type-only @nextrush/types)
       ├── .           (Application, compose, PlanBuilder, seal)
       └── ./manifest  (frozen AppManifest v1 + deterministic SHA-256 hash)
       │
       ├──► adapters/* ──► nextrush ──► @nextrush/dev
       └──► @nextrush/ax (owns AX/CLI/benchmark/doctor/trace types; consumes @nextrush/core/manifest)
```

### Alternatives Compared (Linked ADRs)
- See [ADR-0046](../../../docs/adr/package-governance/ADR-0046-pure-type-only-types-package-and-domain-split.md) for the full comparison of:
  1. Pure type-only `@nextrush/types` + split `@nextrush/shared` (**Selected**)
  2. Separate `@nextrush/contracts` + `@nextrush/types` (Rejected — split-brain ownership)
  3. Deleting both `@nextrush/types` and `@nextrush/shared` (Rejected — 4 structural cycles + middleware callback DX regression)
  4. Retaining both as-is (Rejected — keeps 30.3 kB executor bleed into middleware and 8.9 kB runtime JS in `@nextrush/types`)
- See [ADR-0047](../../../docs/adr/framework-composition/ADR-0047-monotone-plan-builder-and-frozen-manifest.md) for the Monotone `PlanBuilder` + closed `RouteMeta` + `@nextrush/core/manifest` decision.

## 2. Monotone `PlanBuilder` and `@nextrush/core/manifest`

### Execution & Compilation Path
1. Registration (`app.use`, `app.route`, router compilation) feeds immutable route descriptors and closed scalar `RouteMeta` (`authPolicy`, `summary`, `tags`, `bodyLimit`, `deprecated`, `schemas`) into `PlanBuilder`.
2. Observers (`telemetry`, `@nextrush/class`, `@nextrush/ax`) attach via monotone operations (`observeStage`, `wrapHandler`, `addStage`) that:
   - Never delete or reorder previously registered security stages;
   - Preserve integer `originStageId` provenance and unioned `StageEffects` / `SecurityCapability` sets;
   - Enforce monotonic phase ordering (`BEFORE < GUARD < BODY < VALIDATE < HANDLER < AFTER`) and non-downgradeable `authPolicy`.
3. `seal()` runs a single linear `O(R·S)` verification and lowering pass producing:
   - A frozen `SealedPlan` (`CompiledApp`) for runtime dispatch;
   - A deterministic, frozen `AppManifest` (`@nextrush/core/manifest`) with canonical semantic SHA-256 hash consumed by `@nextrush/ax` without private symbol reach-through.

## 3. Strangler Migration & Rollback Strategy

To keep the workspace buildable and green on every commit:
1. Introduce `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage`, and expand `@nextrush/errors` while retaining temporary re-export shims in `@nextrush/shared` and `@nextrush/types`.
2. Migrate consumers in strict topological order (L1 leaves & middleware → runtime & adapters → core, class, observability, AX, dev, meta-package, scripts, apps).
3. Implement monotone `PlanBuilder` + `@nextrush/core/manifest` and migrate the three active pass consumers (`telemetryPass`, `class` `observePass`, `ax` `createAxTracePass`).
4. Delete `packages/shared/`, strip all runtime exports and `./symbols` from `packages/types/`, and lock CI enforcement gates.

## 4. Risk-Based Verification Matrix

| Dimension | Verification Seam & Oracle |
|---|---|
| Public surface lock | `src/__tests__/public-surface.test.ts` in `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage`, `@nextrush/errors`, `@nextrush/types`, `@nextrush/core` |
| Zero-runtime `@nextrush/types` | `checkTypesPurity` (empty allowlist) + `dist/*.js` scan proving `0` runtime imports from `@nextrush/types` |
| Layer & cycle hygiene | `validate-architecture-boundaries.ts` (`layer-direction`, `no-workspace-cycles`, L0/L1 LOC caps, zero `@nextrush/shared`) |
| Bundle guardrails | `pnpm validate:bundle-size` confirming middleware bundles do not pull `@nextrush/stage/exec` and root bundles have zero AX/manifest bleed |
| Monotone compiler security | Adversarial phase-inversion, auth-downgrade, capability-drop, and `fast-check` multi-app isolation tests |
| Linear compilation scaling | `seal()` benchmark gate at `R = 2,400` and `R = 4,800` routes (`T(4800)/T(2400) <= 2.4x`, `T(2400) < 100ms`) |
| Cross-runtime portability | Real Node.js, `workerd`, Bun, and Deno conformance suites + `validate:v5-invariants` |
| Static security | Local CodeQL (`pnpm security:codeql` with 0 alerts) |
