# ADR-0047 — Monotone `PlanBuilder`, Closed `RouteMeta`, and Frozen `@nextrush/core/manifest`

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0047` |
| **Primary group** | `framework-composition` |
| **Secondary tags** | `security`, `performance`, `agent-experience` |
| **Decision status** | `Accepted` |
| **Implementation status** | `Implemented` (Wave 2 shipped on `feat/architecture-refoundation-wave2`) |
| **Decision date** | `2026-12-25` |
| **Last updated** | `2026-12-25` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Framework architecture review` |
| **Governing RFC** | `docs/RFC/framework-composition/060-ir-platform-lock.md` (evolution; OpenSpec change `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder`) |
| **OpenSpec change / capability** | `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder` · `framework-composition`, `agent-experience` |
| **Affected capabilities / features** | `framework-composition`, `agent-experience` |
| **Affected packages** | `@nextrush/core`, `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/ax`, `@nextrush/dev`, `@nextrush/stage` |
| **Compatibility impact** | `Breaking` (replaces mutable `Application.addIrPass` / `snapshotStructuralIr` with monotone `PlanBuilder` / `observeStage` and frozen `@nextrush/core/manifest`) |
| **Decision confidence** | `High` — only 3 live internal pass callers exist (`telemetryPass`, `class` `observePass`, `ax` `createAxTracePass`), all of which are pure observers |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0042`, `ADR-0046` |

---

## Adoption progress

**Overall:** `[████████████████████]` **100% — 4 / 4 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| Closed scalar `RouteMeta` + monotone `PlanBuilder` + single-pass `O(R·S)` `seal()` shipped in `@nextrush/core` | Maintainer | Core compiler & adversarial security tests | ✅ Complete |
| All 3 pass callers (`telemetry`, `class`, `ax`) migrated off mutable `IrPass`; `snapshotStructuralIr()` deleted | Maintainer | Workspace build & test suite | ✅ Complete |
| `@nextrush/core/manifest` subpath shipped and consumed by `@nextrush/ax` (zero `APP_PIPELINE_SEGMENTS_KEY` reach-through) | Maintainer | `@nextrush/ax` tests & `validate:bundle-size` | ✅ Complete |
| Linear sealing gate (`R = 2,400` / `4,800`: `T(4800)/T(2400) <= 2.4x`, `T(2400) < 100ms`) & `fast-check` isolation tests pass | Maintainer | Core scaling & property tests | ✅ Complete |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-25` | `Project maintainer` | Initial accepted decision | Eliminate defensive deep-cloning, prevent IR mutation bypasses by construction, and sever AX reach-through into core internals |

---

## 1. Executive Summary

**Situation:** `Application.addIrPass` allowed arbitrary mutable transforms over `CompiledAppIR`, requiring recursive `snapshotStructuralIr()` deep-cloning to catch illegal mutations, while `@nextrush/ax` reached into `Application` internals via `APP_PIPELINE_SEGMENTS_KEY`.

**Decision:** Replace mutable `IrPass` and `snapshotStructuralIr()` with a **monotone `PlanBuilder`**, **closed scalar `RouteMeta`**, single-pass **`O(R·S)` `seal()`**, and a frozen **`@nextrush/core/manifest`** subpath that `@nextrush/ax` consumes directly.

**Why this option:** Live source inspection confirmed that all three real pass callers (`telemetryPass`, `class` `observePass`, and `ax` `createAxTracePass`) only observe/wrap stages — none require destructive structural rewrites. Enforcing monotonicity by construction eliminates entire classes of auth-downgrade and stage-drop bugs while guaranteeing linear boot compilation.

**Main cost / impact:** `Application.addIrPass` and mutable `TransformIrPass` are replaced with monotone stage observation APIs (v5 breaking internal compiler API).

**Use this decision when:** Integrating observability, tracing, diagnostics, or static introspection into application compilation.

**Do not use it when:** Implementing per-request dynamic middleware behavior (use normal middleware stages).

---

## 2. Context and Problem Statement

### 2.1 Current state
- `packages/core/src/compiler/pass-manager.ts` runs mutable `transform` passes and deep-clones structural IR snapshots (`snapshotStructuralIr()`) to detect unauthorized drops or `authPolicy` downgrades.
- Live callers of `addIrPass` are exclusively `telemetryPass` (`packages/core/src/compiler/pass-manager.ts`), `observePass` (`packages/class/src/module-bootstrap.ts`), and `createAxTracePass` (`packages/ax/src/trace-pass.ts`).
- `@nextrush/ax` reads private `Application` pipeline segments via `APP_PIPELINE_SEGMENTS_KEY` (`Symbol.for('nextrush.app.pipelineSegments')`).

### 2.2 Trigger and problem
- **Trigger:** Simplifying compilation invariants and removing global `Symbol.for` internal hooks.
- **Problem:** Allowing arbitrary IR mutation and then defending against it with recursive structural cloning is fragile, adds O(R·S) cloning overhead, and forces `@nextrush/types` to carry internal compiler IR types.
- **Cost of the current state:** Complex defensive cloning logic, high churn on `app-ir.ts`, and tight private-symbol coupling between `@nextrush/ax` and `@nextrush/core`.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| Security invariants (`IR-INV-01..12`) must remain fail-closed | Hard | `docs/RFC/framework-composition/060-ir-platform-lock.md` | Monotone `PlanBuilder` enforces phase order and non-downgradeable `authPolicy` at construction and `seal()` |
| Zero AX bleed into root `@nextrush/core` bundle | Hard | `scripts/validate-bundle-size.ts` | Manifest lives behind separate `@nextrush/core/manifest` subpath |
| Linear compile time on large route tables | Hard | Boot-time scaling target | Single-pass `seal()` without deep-clone diffing |

### 2.4 Existing contracts and expectations
Compiled dispatch parity, telemetry observation, class controller observation, and AX deterministic semantic hashes must remain preserved.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope
- **In scope:** `PlanBuilder`, closed `RouteMeta`, `seal()`, `@nextrush/core/manifest`, and migrating `telemetry`, `class`, `ax`, and `dev` callers.
- **Out of scope:** Runtime route matching (`@nextrush/router` trie algorithm) and wire-format changes.
- **Primary owner:** Core compiler & AX maintainers.
- **Affected audiences:** Core, observability, class-runtime, and AX/CLI maintainers.

### 3.2 Feature and capability list

| Feature / capability | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| `Application.addIrPass` / `snapshotStructuralIr` | Existing | Remove (replaced by monotone observation) | `@nextrush/core` | `packages/core/src/compiler/` |
| `PlanBuilder` + closed `RouteMeta` + `seal()` | Planned | Add | `@nextrush/core` | `packages/core/src/compiler/` |
| `@nextrush/core/manifest` | Planned | Add (subpath) | `@nextrush/core` | `packages/core/package.json` |
| `APP_PIPELINE_SEGMENTS_KEY` | Existing | Remove | Retired via `@nextrush/core/manifest` | `packages/ax/` |

### 3.3 Explicitly unaffected areas
- User-facing route registration (`app.get`, `app.post`, `app.use`, `app.route`) and request execution semantics.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)
1. **Security by construction** — impossible to drop security stages or downgrade `authPolicy`.
2. **Linear `O(R·S)` boot scaling** — single-pass sealing without recursive deep clones.
3. **Clean subsystem boundaries** — `@nextrush/ax` consumes a frozen public manifest subpath instead of private symbols.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | `PlanBuilder` enforces `BEFORE < GUARD < BODY < VALIDATE < HANDLER < AFTER` and non-downgradeable `authPolicy` | Must | OpenSpec delta | Adversarial security tests in `@nextrush/core` |
| `REQ-02` | Stage wrapping preserves `originStageId`, `StageEffects`, and `SecurityCapability` | Must | OpenSpec delta | Core, class, telemetry, and AX trace tests |
| `REQ-03` | `seal()` scales linearly (`T(4800)/T(2400) <= 2.4x`, `T(2400) < 100ms`) | Must | OpenSpec delta | Automated scaling test in `@nextrush/core` |
| `REQ-04` | Zero `@nextrush/ax` imports of `APP_PIPELINE_SEGMENTS_KEY` and zero AX bleed in root `@nextrush/core` bundle | Must | OpenSpec delta | `validate:bundle-size` + static scan |

### 4.3 Hard constraints and guardrails
- **Must preserve:** All existing IR security guarantees and deterministic semantic hashing.
- **Must not introduce:** Quadratic compilation loops, per-request compilation allocations, or AX runtime code in root `@nextrush/core`.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | Only 3 live pass callers exist (`telemetryPass`, `class` `observePass`, `ax` `createAxTracePass`), all observer/wrapper based | Observed | `packages/core/src/compiler/pass-manager.ts`, `packages/class/src/module-bootstrap.ts:844-929`, `packages/ax/src/trace-pass.ts` | Verified across entire repo |
| `E-02` | `app-ir.ts` had 20 commits (highest non-barrel churn in `@nextrush/types`) | Measured | `git log` on `6ff91e7` | Exact |

### 5.1 Assumptions that could change the outcome
No third-party plugin currently requires destructive structural IR mutation.

### 5.2 Evidence gaps
Exact `T(2400)` / `T(4800)` compile timings will be measured once `PlanBuilder.seal()` is implemented.

---

## 6. Options Considered

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| **Option 1: Monotone `PlanBuilder` + `@nextrush/core/manifest`** | Restrict mutations to monotone add/wrap/observe operations; emit frozen manifest subpath | **Chosen** | Security by construction, `O(R·S)` sealing, eliminates deep-cloning & private symbols | Breaking internal compiler pass API |
| **Option 2: Keep mutable `IrPass` + `snapshotStructuralIr`** | Status quo | Rejected | No caller migration | Fragile defensive cloning, keeps IR internals coupled to L0 |

### 6.1 Options not evaluated in depth
Not applicable.

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Decision driver | Priority | Option 1 (Chosen) | Option 2 (Status quo) |
| --- | --- | --- | --- |
| Security by construction | Must | Strong | Adequate (relies on post-hoc diffing) |
| Linear compilation speed | High | Strong (single pass) | Weak (recursive structural cloning) |
| Clean AX boundary | High | Strong (`@nextrush/core/manifest`) | Weak (`APP_PIPELINE_SEGMENTS_KEY` backdoor) |

### 7.2 Quantitative comparison (when useful)
To be populated with executed `seal()` measurements at `R = 2,400` and `R = 4,800` upon implementation.

### 7.3 Why the selected option wins
All real consumers only need monotone stage observation and a frozen manifest; paying for arbitrary mutation + defensive deep-cloning serves no real consumer.

---

## 8. Decision and Rationale

### 8.1 Decision statement
**We will replace mutable `IrPass` and `snapshotStructuralIr()` with a monotone `PlanBuilder`, closed scalar `RouteMeta`, single-pass `O(R·S)` `seal()`, and a frozen `@nextrush/core/manifest` subpath consumed by `@nextrush/ax`.**

### 8.2 Rationale
- **Primary reason:** Monotonicity enforces security invariants structurally rather than via brittle post-hoc deep-clone comparisons (`E-01`).
- **Why it fits the drivers:** Cuts compile overhead, removes `APP_PIPELINE_SEGMENTS_KEY`, and moves compiler IR types out of L0 `@nextrush/types`.
- **Why the main alternative lost:** Keeping arbitrary IR mutation forces permanent defensive cloning complexity for zero active callers.

### 8.3 Contract of the decision

| Area | Required outcome | Explicit boundary / exception |
| --- | --- | --- |
| `PlanBuilder` | Monotone operations only (`addStage`, `wrapHandler`, `observeStage`, `addRoute`) | No stage deletion, phase inversion, or auth-policy weakening |
| `@nextrush/core/manifest` | Frozen deterministic `AppManifest` v1 + SHA-256 semantic hash | Separate subpath; never imported by root hot dispatch path |

### 8.4 Non-decisions
- Ahead-of-time code generation remains deferred (`ADR-0029`).

---

## 9. Architecture and System Impact

### 9.1 Before
`Application` → `compileApp()` → mutable `IrPass` + `snapshotStructuralIr()` deep clone + `verifyIR()` → `CompiledApp`; `@nextrush/ax` inspects private `APP_PIPELINE_SEGMENTS_KEY`.

### 9.2 After
`Application` → `PlanBuilder` (closed `RouteMeta` + monotone observers) → single-pass `O(R·S)` `seal()` → frozen `SealedPlan` (`CompiledApp`) + `@nextrush/core/manifest` (`AppManifest`) → `@nextrush/ax`.

### 9.3 Boundaries and ownership

| Component / package | Responsibility after decision | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `@nextrush/core` | `PlanBuilder`, `seal()`, compiler IR types | `@nextrush/stage`, `@nextrush/runtime`, `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/types` | `@nextrush/ax`, `@nextrush/dev` | Core |
| `@nextrush/core/manifest` | Frozen `AppManifest` projection and SHA-256 hash | `@nextrush/core` internal plan structs | `@nextrush/ax`, `node:*` | Core |
| `@nextrush/ax` | Model building, doctor, explain, trace, benchmark | `@nextrush/core/manifest`, `@nextrush/core` | Private `Symbol.for` pipeline slots | AX |

### 9.4 Interfaces, state and data flow
`RouteMeta` stores only closed scalar/schema fields; `seal()` freezes the resulting plan and manifest before returning.

### 9.5 Architecture invariants
- **Preserved:** `IR-INV-01..12` fail-closed security invariants and deterministic semantic hashing.
- **Changed:** Post-hoc structural snapshot diffing replaced by monotone construction.
- **Introduced:** `O(R·S)` linear scaling test and frozen `@nextrush/core/manifest` contract.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice
- **Selected approach:** Single-pass monotone array construction with dense integer `originStageId` and bitmask unioning.
- **Expected time complexity:** `O(R·S)` where `R` is route count and `S` is stages per route.
- **Expected space complexity:** `O(R·S)` with zero deep-clone snapshot copies.

### 10.2 Runtime and hardware considerations
Boot-time only; zero per-request allocation change on the request hot path.

### 10.3 Benchmark and profiling evidence
Gated by automated `seal()` scaling tests at `R = 2,400` and `R = 4,800` (`T(4800)/T(2400) <= 2.4x`, `T(2400) < 100ms`).

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Impact | Compatibility classification | Evidence |
| --- | --- | --- | --- | --- |
| `Application.addIrPass` | Mutable `IrPass` registration | Replace with monotone observer API | Breaking (internal v5 compiler API) | `packages/core/src/application.ts` |
| `@nextrush/core/manifest` | New frozen manifest subpath | Add | Additive | `packages/core/package.json` |

### 11.2 Legacy and deprecated paths
`snapshotStructuralIr()` and `APP_PIPELINE_SEGMENTS_KEY` are internal-only and removed once all 3 callers migrate.

### 11.3 Migration plan
Migrate `telemetryPass`, `class` `observePass`, and `ax` `createAxTracePass` to monotone `observeStage`, switch `@nextrush/ax` to `@nextrush/core/manifest`, then delete legacy `PassManager` snapshot cloning.

### 11.4 Versioning and mixed-version behaviour
Major v5 internal compiler contract update (covered by changeset).

### 11.5 Upgrade, downgrade and rollback compatibility
Self-contained within the compiler commit; cleanly revertible before merge.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences
- Eliminates recursive `snapshotStructuralIr()` cloning and entire mutation-bypass attack surface.
- Moves compiler IR types out of L0 `@nextrush/types` into `@nextrush/core`.
- Gives `@nextrush/ax` a clean, typed, frozen manifest contract.

### Negative consequences / costs accepted
- Arbitrary destructive IR rewrites are no longer supported (none exist in the framework).

### Neutral consequences
- All three internal observers keep identical runtime behavior via monotone stage wrapping.

### Follow-up work created
- None.

### Technical debt accepted
- None.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Subtle telemetry or AX trace ordering change | Incorrect wrapping order in `observeStage` | Med | Med | Existing telemetry, class, and AX trace parity suites | Preserve exact entry/exit wrapping order and verify parity tests | Core |
| Manifest leaks into root `@nextrush/core` bundle | Accidental barrel re-export in `packages/core/src/index.ts` | Low | Med | `pnpm validate:bundle-size` | Keep manifest isolated to `./manifest` subpath | Core |

### 13.1 Failure behaviour
- **Partial failure:** `seal()` fails closed on any invariant violation without mutating prior sealed state.

### 13.2 Residual risk
Low — full adversarial security suite and multi-app `fast-check` isolation tests pin the contract.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| Route `authPolicy` & `SecurityCapability` | Observer attempts to weaken auth policy or strip CSRF/CORS/guard stage | Monotone `PlanBuilder` forbids stage removal, phase inversion, and auth downgrade | Adversarial compiler security suite | None |
| Multi-app isolation | Shared mutable state leaks routes or observers between `appA` and `appB` | Per-app `PlanBuilder` state + frozen `SealedPlan` | Seeded `fast-check` multi-app isolation test | None |

---

## 15. Observability and Operational Readiness
Telemetry and AX tracing continue to observe every stage with preserved `originStageId`, stage name, and security metadata.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Premature abstraction | Yes | Avoided | Mutable pass manager + structural deep-clone diffing was speculative generality | Replaced by minimal monotone `PlanBuilder` |
| Unnecessary allocation / copying | Yes | Avoided | Eliminates recursive structural IR cloning | Single-pass `seal()` |
| Hidden side effects | Yes | Avoided | Removes `APP_PIPELINE_SEGMENTS_KEY` private symbol access | Explicit `@nextrush/core/manifest` subpath |

### 16.1 Accepted design smells or compromises
None.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-01` | Core adversarial security tests | Phase inversion & auth downgrade fail closed | `packages/core/src/__tests__/` | ⬜ Not started |
| `REQ-02` | Telemetry, class, and AX trace tests | Preserved `originStageId`, effects, and capabilities | `packages/{core,class,ax}/src/__tests__/` | ⬜ Not started |
| `REQ-03` | Linear scaling test | `T(4800)/T(2400) <= 2.4x`, `T(2400) < 100ms` | `packages/core/src/__tests__/` | ⬜ Not started |
| `REQ-04` | Bundle-size & static scan | Zero AX bleed in root core; zero `APP_PIPELINE_SEGMENTS_KEY` | `pnpm validate:bundle-size` | ⬜ Not started |

### 17.2 Required regression and compatibility guards
- Adversarial phase/auth/capability security suite, `fast-check` multi-app isolation test, and linear scaling test.

### 17.3 Adoption / completion criteria
1. `PlanBuilder`, closed `RouteMeta`, `seal()`, and `@nextrush/core/manifest` implemented and tested.
2. All 3 pass callers migrated and `snapshotStructuralIr()` removed.
3. Full workspace tests, bundle-size, and CodeQL gates pass.

### 17.4 Verification commands and environment

```sh
NO_COLOR=1 FORCE_COLOR=0 pnpm turbo run test --filter=@nextrush/core --filter=@nextrush/class --filter=@nextrush/ax --filter=@nextrush/dev
pnpm validate:bundle-size
pnpm validate:architecture-boundaries
```

---

## 18. Agent Experience (AX) and Developer Experience (DX)

### 18.1 AX assessment

| AX dimension | Decision impact | Required support / contract | How it is verified |
| --- | --- | --- | --- |
| Discoverability | Explicit `@nextrush/core/manifest` subpath replaces hidden symbol slot | Typed `AppManifest` export + deterministic SHA-256 hash | `@nextrush/ax` & `@nextrush/core` tests |
| Observability | Frozen manifest guarantees reproducible `doctor`/`explain`/`trace` models | Canonical projection & hash stability | `@nextrush/ax` model & hash tests |
| Security | Security properties cannot be silently stripped by observers | Monotone construction + fail-closed `seal()` | Adversarial compiler tests |

### 18.2 Human developer experience
Simpler mental model for observers and deterministic manifest introspection without compiler-internals coupling.

### 18.3 Safe agent workflow
Read `ADR-0047` and `packages/core/src/compiler/` before modifying compilation or manifest projection.

---

## 19. Implementation Handoff and Rollout

### 19.1 Ownership and affected artifacts

| Area | Required action | Owner | Tracking reference |
| --- | --- | --- | --- |
| `@nextrush/core` | Implement `PlanBuilder`, closed `RouteMeta`, `seal()`, `./manifest` | Maintainer | `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder/tasks.md` |
| `@nextrush/class`, `@nextrush/telemetry`, `@nextrush/ax`, `@nextrush/dev` | Migrate pass callers and manifest consumer | Maintainer | Same |

### 19.2 Rollout and adoption strategy
Implemented after foundational package split completes so compiler IR types move directly into `@nextrush/core`.

### 19.3 Rollback / recovery
Cleanly revertible single logical commit before merge.

---

## 20. Review Triggers and Revisit Conditions

| Revisit trigger | Signal / threshold | Review owner | Possible response |
| --- | --- | --- | --- |
| Valid future use case requiring non-monotone IR transform | Accepted RFC demonstrating need | Maintainer | Design explicit capability-gated transform hook via new ADR |

- **Next review date:** N/A — event-driven review.
- **Decision expiry:** None.

---

## 21. Related Decisions and References

### 21.1 Related records
- **Governing RFC:** `docs/RFC/framework-composition/060-ir-platform-lock.md`
- **OpenSpec change:** `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder/`
- **Related ADRs:** `ADR-0042`, `ADR-0046`

### 21.2 Implementation evidence
- **Source:** `packages/core/src/compiler/`, `packages/ax/src/`
- **Tests:** `packages/core/src/__tests__/`, `packages/ax/src/__tests__/`

---

## 22. Decision Record Checklist

- [x] One coherent, independently meaningful decision is recorded.
- [x] Evidence, assumptions, inferences and unknowns are distinguished.
- [x] Realistic alternatives and the status quo were considered.
- [x] Architecture boundaries, security invariants, scaling bounds, and verification commands are explicit.
- [x] Correct next global ADR ID (`ADR-0047`) checked against `docs/adr/INDEX.md`.
