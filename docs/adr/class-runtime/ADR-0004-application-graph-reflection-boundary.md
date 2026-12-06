# ADR-0004 — Immutable Application Graph & Single Metadata Boundary

- **Status:** Accepted · Shipped (modernized 2026-12 for zero-reflection `@nextrush/di`)
- **Primary group:** `class-runtime`
- **Date:** 2026-07 (modernized 2026-12)
- **RFC:** `docs/RFC/class-runtime/007-class-consolidation.md` (§ IR/runtime redesign)

## Context

Class bootstrap previously read decorator metadata at scattered points, and the
runtime re-derived structure per request. Two problems: (1) metadata lookups sprinkled across
the package made the dialect boundary hard to reason about;
(2) mutable, re-derived boot state is a correctness and performance hazard.

## Decision

1. **Single metadata/reflection boundary.** `@nextrush/di` and `@nextrush/class` are zero-reflection (zero `reflect-metadata`, zero `tsyringe`). All decorator metadata and injection-token reads (`static readonly inject`, `@inject(token)`, `createToken<T>()`, or `@nextrush/dev` SWC-synthesized metadata, across both TC39 Stage 3 and legacy `experimentalDecorators` without `emitDecoratorMetadata`) are confined to one boundary (`reflection/`).
2. **Immutable Application Graph IR.** Bootstrap runs as named stages
   (discover → metadata → provider-graph → validation → registrar → router) over a single
   context, then assembles an `ApplicationGraph` that is **deep-frozen** (`deepFreeze`). `@nextrush/di` compiles the graph at boot into Allocation Plans (`none`, `tree`, `compact`, `full`). The
   router stage registers routes from the frozen graph; the runtime executes against the frozen
   **shape**. Request-scoped instances are still created per request — freezing is of structure,
   not of live instances.

## Consequences

- **Positive:** read-once/freeze/run gives a clear, testable boot pipeline; the frozen shape
  and compiled Allocation Plans remove per-request re-derivation and `reflect-metadata` overhead; the metadata boundary is a single swappable seam.
- **Negative / cost:** one indirection (the graph) between metadata and runtime; guarded by a
  unit test proving the IR is real (deep-frozen, populated) and not dead code.
- **Public surface:** `ApplicationGraph` is public as a **read** type (for diagnostics
  consumers); `deepFreeze`, `bootstrapPipeline`, and `BootstrapContext` are internal (ADR-0005).
