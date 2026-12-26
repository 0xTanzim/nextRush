# ADR-0045 — V6 Next-Major Deferral and Prerequisite Evidence Gates

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0045` |
| **Primary group** | `governance` |
| **Secondary tags** | `architecture`, `compatibility`, `package-governance`, `performance`, `release-process`, `runtime`, `testing` |
| **Decision status** | `Proposed (Deferred — V5 Remains Canonical)` |
| **Implementation status** | `Not started` (V5 remains canonical; no V6 next-major implementation authorized) |
| **Decision date** | `—` (proposed; awaiting maintainer sign-off) |
| **Last updated** | `2026-12-24` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Final Architecture Council decision registry (FC-DEC-01, FC-DEC-03, FC-DEC-04, FC-DEC-10) and master plan (FC-TSK-16)` |
| **Governing RFC** | `—` (governance deferral record; no V6 architectural change is approved here — any future V6 evolution requires its own maintainer-approved RFC after the prerequisite gates pass) |
| **OpenSpec change / capability** | `—` |
| **Affected capabilities / features** | V5 IR v2 & pass API preservation, AOT/codegen/manifest deferral, router matcher / radix deferral, 45-package topology preservation, V6 RFC prerequisite gates |
| **Affected packages** | `@nextrush/types`, `@nextrush/core`, `@nextrush/router`, `@nextrush/dev`, `@nextrush/adapters-conformance` (gate scope only; zero code changes) |
| **Compatibility impact** | `None` (V5 public contracts, IR v2, compiled slot matcher, and 45-package topology remain unchanged) |
| **Decision confidence** | `High` on deferral direction; `Unknown` on future V6 consumer demand and AOT/radix payoff until prerequisite gates run |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0005`, `ADR-0006`, `ADR-0010`, `ADR-0015`, `ADR-0028`, `ADR-0029`, `ADR-0043`, `ADR-0044` |

---

## Adoption progress

**Overall:** `[░░░░░░░░░░░░░░░░░░░░]` **0% — 0 / 6 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| Waves A–C V5 closure release candidate and exact-SHA evidence complete | Release lead / Maintainers | `04_IMPLEMENTATION_MASTER_PLAN.md` (`FC-TSK-14`, `FC-TSK-15`) | ⬜ Not started |
| Verified consumer census completed (distinguishing unique `.ir` files from real consumer units) | Core/compiler maintainer | `—` | ⬜ Not started |
| Five-part AOT/codegen/manifest evidence gate passed (if AOT is proposed) | Core/compiler maintainer | `—` | ⬜ Not started |
| Compiled/reference dispatch parity and router benchmark differential passed (if matcher change is proposed) | Router maintainer | `—` | ⬜ Not started |
| Bundle-size, acyclic workspace graph (incl. `devDependencies`), and 93-scenario runtime conformance gates passed | Build & adapters maintainers | `—` | ⬜ Not started |
| Maintainer signs off on V6 deferral record (and separately approves any future V6 RFC) | Project maintainer | `—` | ⬜ Not started |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-24` | Wave 4 Layer 1 Owner C | Initial proposed deferral and gate ADR (`FC-TSK-16`) | Consolidate all V6 deferrals (`FC-DEC-01`, `FC-DEC-03`, `FC-DEC-04` / `ADR-0015`, `FC-DEC-10`) and mandatory evidence gates before any V6 RFC approval |

---

## 1. Executive Summary

**Situation:** Next-major architectural proposals—replacing IR v2 with a semantic graph, introducing AOT/codegen/public manifests, building `@nextrush/router-radix`, and forcing workspace package consolidation—lack reconciled consumer census data, parity proof, and paired runtime performance evidence.

**Decision (Proposed):** NextRush **defers all V6 next-major architectural changes** and keeps **V5 canonical** (`FC-DEC-01`, `FC-DEC-03`, `FC-DEC-04` / `ADR-0015`, `FC-DEC-10`). This record is **`Proposed (Deferred — V5 Remains Canonical)`** and does not grant maintainer approval to begin V6 implementation or ship any breaking change.

**Why this option:** Current executable V5 contracts, IR v2, the compiled slot matcher, and the 45-package topology protect compatibility and avoid speculative maintenance cost across unproved rewrites, AOT artifact loading, duplicate routing engines, and forced package churn.

**Main cost / impact:** Next-major exploration remains restricted to discardable internal prototypes until the prerequisite consumer census, parity, bundle, conformance, and (for AOT) five-part evidence gates pass and a maintainer explicitly approves a V6 RFC.

**Use this decision when:** Evaluating any proposal that touches IR v2 schema replacement, public pass/manifest/AOT contracts, router matcher replacement, or Phase 2 package consolidation.

**Do not use it when:** Recording targeted V5 correctness, security, or boundary fixes under existing V5 contracts (governed by their own tasks and `ADR-0044` product calls).

---

## 2. Context and Problem Statement

### 2.1 Current state

- **Production baseline (`FC-DEC-01`):** V5 runs on the compiled execution spine with IR v2 and `Application.addIrPass()`. Exact external consumer counts remain `UNKNOWN`; internal static search (`C3-CON-01`) found **12 unique production `.ir` files** (not 16, and not a count of consumer units—typed/source-traced `CompiledApp.ir` readers are a narrower set).
- **Pass extension and AOT (`FC-DEC-03`, `ADR-0029`):** Built-in passes are non-overridable, custom checks are additive, and semantic projection is internal-only. `ADR-0029` already recorded AOT as deferred because RFC-040's four re-open criteria were unmet (`cold.n1000.vs_hono` = 0.48 vs bar 1.5; registration ≈2.5 µs/route vs bar 25 µs; schema compile cost 0 ms; no app reports >10,000 routes).
- **Router matcher (`FC-DEC-04`, `ADR-0015`):** NextRush ships the compiled slot matcher. `ADR-0015` already deferred `@nextrush/router-radix` as evidence-negative on T017 (~4% total matcher CPU; ~1.44% CPU in `matchNodeIndexed`'s `Map.get` walk vs a −7.4% RPS gap dominated by `writev` ~33% and JSON ~4.8%).
- **Package topology (`FC-DEC-10`):** The workspace holds 45 first-party manifests (44 publishable packages plus the private `@nextrush/adapter-conformance` manifest; fixtures and generated output excluded). Moving a shared helper to the wrong leaf previously added +38 kB to leaf bundles.

### 2.2 Trigger and problem

- **Trigger:** Final Architecture Council closure (`FC-TSK-16` / `C3-TASK-16`) requires a single formal record uniting every V6 deferral and its reopening gates.
- **Problem:** Without a single gate record, speculative V6 prototypes, `V6U` prototype measurements, or unproved consolidation ideas risk leaking into V5 closure work or being treated as approved next-major commitments.
- **Cost of the current state:** Potential churn, breaking changes, unmeasured runtime regressions, and supply-chain/integrity hazards from premature AOT/manifest loading or unverified package reorganization.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| No invented maintainer approval | Hard | Governance & `docs/adr/TEMPLATE.md` | Status stays `Proposed (Deferred — V5 Remains Canonical)` |
| No clean-slate rewrite | Hard | `02_FINAL_DECISION_REGISTRY.md` (binding exclusions) | Incremental V5 hardening only; no rewrite authorization |
| No speculative public `ResponseEmitterPort` | Hard | `02_FINAL_DECISION_REGISTRY.md` (`CF-003`, `FC-DEC-05`) | Zero production callers; no new public emitter ABI |
| No forced 12-package (or 8–10) consolidation | Hard | `02_FINAL_DECISION_REGISTRY.md` (`CF-007`, `FC-DEC-10`) | Preserve 45 manifests through V5 closure |
| `V6U` prototype observations are non-authoritative | Hard | `02_FINAL_DECISION_REGISTRY.md` | Prototype numbers/pass counts never count as production proof |
| Public/breaking/new-package changes require RFC | Hard | `AGENTS.md` §8 | V6 changes require a maintainer-approved RFC after gates pass |

### 2.4 Existing contracts and expectations

- `ADR-0005` governs package tiers, sealed public surfaces, and deprecation policy.
- `ADR-0010` governs cross-runtime observable parity and per-cell real-runtime proof.
- `ADR-0015` defers `@nextrush/router-radix` on evidence-negative T017.
- `ADR-0029` records runtime-scoped performance budgets and deferred AOT criteria.
- `ADR-0044` holds the open V5 product-call register and security-default confirmations pending maintainer sign-off.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope

- **In scope:** Consolidating all V6 next-major deferrals (`FC-DEC-01`, `FC-DEC-03`, `FC-DEC-04` / `ADR-0015`, `FC-DEC-10`), binding exclusions, and the mandatory prerequisite evidence gates required before approving any V6 RFC.
- **Out of scope:** Implementing V6 features, modifying runtime code, running a V6 consumer census, approving any V6 RFC, or resolving individual V5 product calls tracked in `ADR-0044`.
- **Primary owner:** Project maintainer (governance).
- **Affected audiences:** Core/compiler maintainers, router maintainers, package/build maintainers, adapter maintainers, and downstream consumers.

### 3.2 Feature and capability list

| Area / decision | Current V5 state | Proposed deferral effect | Contract / owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| **IR v2 & pass API (`FC-DEC-01`, `CF-001`)** | Compiled V5 spine, IR v2, `Application.addIrPass()` | **Preserve**; defer semantic graph / v3 public contract to internal prototype post-census | `@nextrush/core`, `@nextrush/types` | `02_FINAL_DECISION_REGISTRY.md` (`FC-DEC-01`) |
| **AOT / codegen / public manifest (`FC-DEC-03`, `CF-010`)** | Dynamic plan; built-in passes non-overridable; internal projection only | **Defer** for 4.x and 5.0; require 5-part evidence gate before reopening | `@nextrush/core`, `@nextrush/dev` | `02_FINAL_DECISION_REGISTRY.md` (`FC-DEC-03`), `ADR-0029` |
| **Router radix / matcher replacement (`FC-DEC-04`, `ADR-0015`)** | Compiled slot matcher; security/correctness fixes only | **Defer** `@nextrush/router-radix` and matcher replacement pending differential parity + benchmark proof | `@nextrush/router` | `02_FINAL_DECISION_REGISTRY.md` (`FC-DEC-04`), `ADR-0015` |
| **Package topology (`FC-DEC-10`, `CF-007`)** | 45 first-party manifests (44 publishable + private harness) | **Preserve**; reject forced 12 (or 8–10) consolidation; enforce acyclic graph incl. `devDependencies` | Workspace / build | `02_FINAL_DECISION_REGISTRY.md` (`FC-DEC-10`) |
| **V6 RFC gate (`FC-TSK-16`)** | Not started | **Gate** any V6 RFC approval on Waves A–C RC, census, parity, bundle, conformance, and independent review | All above + `@nextrush/adapters-conformance` | `04_IMPLEMENTATION_MASTER_PLAN.md` (`FC-TSK-16`) |

### 3.3 Explicitly unaffected areas

- Targeted V5 bug, security, lifecycle, streaming, and conformance hardening under existing V5 contracts.
- Previously accepted decisions (`ADR-0015`, `ADR-0029`, `ADR-0043`) — reinforced, not superseded.
- `ADR-0044` V5 product calls — tracked separately with their own sign-off rows.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)

1. **Compatibility and reversibility** — preserve V4/V5 public behavior and import boundaries absent an approved major version (`REQ-COMPAT-01`).
2. **Evidence-before-architecture** — require reproducible, exact-SHA, consumer-backed evidence before replacing IR, routing, build, or topology contracts (`REQ-EVID-01`, `REQ-MIG-01`).
3. **Security and integrity by construction** — refuse unverified AOT/manifest loading and preserve IR verification invariants (`REQ-SEC-01`, `REQ-IR-01`).
4. **Runtime portability and honest denominator** — keep runtime-neutral core/router packages and attempt the full 93-scenario conformance catalog per claimed runtime (`REQ-RUNTIME-01`).
5. **Minimal maintenance surface** — avoid maintaining duplicate router engines, speculative public ABIs, or unmotivated package reorganizations.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-V6-01` | IR v2 and `Application.addIrPass()` stay intact; no public graph/manifest contract ships without census + migration/integrity proof | Must | `FC-DEC-01`, `CF-001` | Consumer contract suite & IR property tests |
| `REQ-V6-02` | No AOT, codegen, `eval`, or public manifest ships in 4.x/5.0; reopening requires all 5 `CF-010` gates | Must | `FC-DEC-03`, `CF-010`, `ADR-0029` | 5-part gate checklist (§8.3) |
| `REQ-V6-03` | `@nextrush/router-radix` and full matcher replacement stay deferred unless parity + p95/p99/allocation evidence beats baseline on a relevant workload | Must | `FC-DEC-04`, `ADR-0015` | Differential parity, fuzzing, paired benchmark |
| `REQ-V6-04` | 45-package topology stays intact through V5 closure with acyclic graph (incl. `devDependencies`), `apps/` scanned, and lowest-common-leaf placement | Must | `FC-DEC-10`, `CF-007` | `validate:architecture-boundaries`, `validate:bundle-size` |
| `REQ-V6-05` | No V6 RFC is approved before Waves A–C RC, census, parity, bundle, conformance, and independent review complete | Must | `FC-TSK-16` | Maintainer sign-off + gate evidence bundle |

### 4.3 Hard constraints and guardrails

- **Must preserve:** V5 public contracts, IR v2, compiled slot matcher, 45-manifest workspace graph, and 93-scenario conformance denominator.
- **Must not introduce:** Clean-slate rewrite, speculative `ResponseEmitterPort`, forced 12-package consolidation, `eval`/codegen/AOT in 4.x or 5.0, or fabricated approval status.
- **Rollback rule:** Any internal V6 prototype can be discarded immediately; V5 remains canonical.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | Council verdicts, conflict locks (`CF-001`, `CF-003`, `CF-007`, `CF-010`, `CF-011`, `CF-012`), and decisions `FC-DEC-01`, `03`, `04`, `10` | Specified | `/home/tanzim/research/nextrush/final-council/02_FINAL_DECISION_REGISTRY.md` | Binding research artifact; exact-SHA rerun still required for any code change |
| `E-02` | `C3-CON-01`: displayed production `.ir` census is **12 unique files**, not 16, and is not a count of consumer units | Specified | `02_FINAL_DECISION_REGISTRY.md` (correction #1) | External consumer count remains `UNKNOWN` |
| `E-03` | T017 found matcher is ~4% of request CPU and `matchNodeIndexed`'s `Map.get` walk is ~1.44% vs −7.4% RPS gap dominated by `writev` (~33%) and JSON (~4.8%) | Measured (historical) | `docs/adr/runtime-adapters/ADR-0015-defer-router-radix.md` | Historical; must be rerun on new table shapes before reopening |
| `E-04` | RFC-040 AOT re-open criteria were unmet at `ADR-0029` evaluation (`cold.n1000.vs_hono` 0.48 vs bar 1.5; registration ≈2.5 µs/route vs bar 25 µs) | Measured (historical) | `docs/adr/runtime-adapters/ADR-0029-runtime-scoped-budgets-deferred-aot.md` | Historical; rerun required to reopen |
| `E-05` | Placing a shared helper in the wrong package leaf previously added +38 kB to router-leaf bundles | Measured (historical) | `AGENTS.md` §4 & `FC-DEC-10` | Illustrative bundle-edge cost |
| `E-06` | `FC-TSK-16` scope, dependencies (Waves A–C RC, `FC-TSK-14`, `FC-TSK-15`), and required gates | Specified | `/home/tanzim/research/nextrush/final-council/04_IMPLEMENTATION_MASTER_PLAN.md` | Planning artifact; gates not yet executed |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| Existing V5 IR v2 and compiled slot matcher meet real production workloads | No reproducible correctness/scalability wall demonstrated in current evidence | Controlled paired benchmarks + consumer census | Reproducible wall not fixable within V5 contracts |
| Maintaining 45 manifests is lower risk than forced consolidation during V5 closure | Preserves import compatibility and prevents cross-package bundle bloat | Consumer census + release-cost simulation | Consumer-safe measured build/release win |

### 5.2 Evidence gaps

- **External and internal consumer census** — owner: Core/compiler maintainer; impact: required before any IR v3, semantic graph, AOT, or Phase 2 topology change.
- **Fresh paired, interleaved, quiet-host dispatch & cold-start benchmarks (`CF-012`)** — owner: Benchmark/runtime maintainers; impact: prior ratios (`ADR-0015`, `ADR-0029`) are historical context until rerun.
- **Complete 93-scenario runtime conformance ledger (`FC-TSK-14`)** — owner: Adapters maintainer; impact: required before approving any V6 RFC.

---

## 6. Options Considered

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| **Defer V6 behind evidence gates (this ADR)** | Keep V5 canonical (IR v2, compiled slot matcher, 45-package topology, no AOT/codegen/public manifest); permit only discardable internal prototypes until prerequisite gates pass and a V6 RFC is approved | **Proposed (holding direction)** | Protects compatibility, security, and single-maintainer capacity; demands proof before breaking change | Delays potential future V6 ergonomic or cold-start experiments |
| **Begin V6 implementation now (C4 / V6U / rewrite)** | Replace IR v2 with semantic graph, build AOT/public manifest, add radix router, or force 12-package consolidation immediately | Rejected | Explores cleaner long-term abstractions sooner | Unproved consumer demand, high migration risk, duplicate engines, and unproven runtime/bundle gains |
| **Open-ended informal deferral ("maybe later")** | Leave V6 ideas undocumented without explicit reopening criteria | Rejected | Zero drafting effort | Invites repeated drift, silent scope creep, and accidental acceptance of prototype assumptions |

### 6.1 Options not evaluated in depth

- **`find-my-way` wrapper** — already rejected in `ADR-0015` (CJS-only, three runtime deps, Node-only engine requirement violating zero-dep, ESM-only, and runtime-independence policies).
- **Public `ResponseEmitterPort` ABI** — excluded by `FC-DEC-05` / `CF-003` (zero production callers; dual-finalizer defect belonged to prototype history, not V5 `HEAD`).

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Decision driver | Priority | Defer behind gates (this ADR) | Implement V6 now | Informal deferral |
| --- | --- | --- | --- | --- |
| Compatibility & reversibility | Must | Strong — V5 remains unchanged; prototypes discardable | Weak — unproved migration/breaking risk (`REQ-COMPAT-01`) | Adequate — no immediate break, but weak boundary |
| Evidence-before-architecture | Must | Strong — codifies 5-part AOT gate, census, parity, bundle, conformance | Weak — proceeds despite `UNKNOWN` census & historical-only perf data | Weak — no objective bar to stop drift |
| Security & integrity | Must | Strong — refuses unverified AOT/manifest loading | Weak — premature artifact loading expands attack surface | Adequate — relies on memory/convention |
| Runtime portability | Must | Strong — keeps runtime-neutral core/router + 93-scenario gate | Unknown — unmeasured across all runtimes | Adequate — no explicit conformance gate |
| Maintenance surface | High | Strong — single router engine, stable 45 manifests | Weak — duplicate engines & forced package churn | Adequate — no immediate churn |

### 7.2 Quantitative comparison (when useful)

Historical baselines referenced (rerun required before any V6 reopening):
- Router T017 (`ADR-0015`): matcher ~4% CPU, `Map.get` walk ~1.44% CPU vs −7.4% RPS gap (`writev` ~33%, JSON ~4.8%).
- AOT (`ADR-0029`): `cold.n1000.vs_hono` = 0.48 (bar 1.5); registration ≈2.5 µs/route (bar 25 µs); schema compile cost 0 ms.
- Package leaf example (`FC-DEC-10`): wrong-leaf shared helper placement added +38 kB to router-leaf bundles.

### 7.3 Why the selected option wins

Deferring V6 behind concrete, falsifiable evidence gates satisfies every binding council exclusion while giving legitimate future improvements a clear, objective reopening path. Neither implementing V6 now nor leaving deferral informal protects V5 stability with comparable rigor.

---

## 8. Decision and Rationale

### 8.1 Decision statement

**Proposed (Deferred — V5 Remains Canonical):** We propose deferring all V6 next-major architectural changes—IR v2 replacement / public semantic graph, AOT / codegen / `eval` / public manifest contracts, `@nextrush/router-radix` / full matcher replacement, and Phase 2 package consolidation—until the prerequisite evidence gates in §8.3 pass and the maintainer explicitly approves a V6 RFC.

### 8.2 Rationale

- **Primary reason:** V5 contracts work today, while external consumer counts, AOT cold-start payoffs, alternate-workload radix payoffs, and consolidation benefits remain unproved or evidence-negative (`E-01`–`E-05`).
- **Why it fits the drivers:** Eliminates premature breaking changes and security/integrity surface while keeping reopening criteria explicit and falsifiable.
- **Why the main alternative lost:** Starting V6 now treats prototype hypotheses (`V6U`, `C4`) as production proof, violating `REQ-EVID-01`, `REQ-COMPAT-01`, and `REQ-MIG-01`.

### 8.3 Contract of the deferral and prerequisite gates

| Deferred item | Holding contract (while `Proposed (Deferred)`) | Mandatory reopening / V6 RFC gate |
| --- | --- | --- |
| **IR v2 & pass API (`FC-DEC-01`)** | Keep compiled V5 spine, IR v2, and `Application.addIrPass()`. Internal semantic projection prototypes only; no public graph/manifest contract. | Reconciled consumer census (distinguishing unique `.ir` files from real consumer units), migration/compatibility path, IR property tests, compiled/reference parity, and maintainer-approved RFC. |
| **AOT / codegen / manifest (`FC-DEC-03`, `CF-010`)** | Dynamic plan only; built-in passes non-overridable; custom checks additive. **Zero AOT, codegen, `eval`, or public manifest in 4.x or 5.0.** | **All five `CF-010` gates:** (1) reconciled consumer census, (2) deterministic manifest, (3) integrity, version, and capability checks, (4) safe fallback, and (5) paired, interleaved end-to-end performance gain (exceeding spread). |
| **Router radix / matcher (`FC-DEC-04`, `ADR-0015`)** | Keep compiled slot matcher; apply targeted correctness/security fixes and bound raw-path work only. | Differential route/miss parity, case/redirect fuzzing, paired p95/p99/allocation win on a route-table shape T017 did not test (or sustained Fastify-migrant demand), and a superseding ADR/RFC. |
| **45-package topology (`FC-DEC-10`, `CF-007`)** | Keep all 45 first-party manifests (44 publishable + private harness). Scan `apps/`, forbid cycles incl. `devDependencies`, place shared helpers in lowest common existing leaf. | Consumer census, alias/shim migration plan, release-cost simulation, acyclic graph check, and `validate:bundle-size` proof showing consumer-safe gain. |
| **Any V6 RFC approval (`FC-TSK-16`)** | V5 remains default and canonical; no V6 implementation authorized. | Waves A–C release candidate complete, consumer census verified, parity + bundle + 93-scenario runtime conformance gates green, independent contract review complete, and explicit maintainer RFC approval. |

### 8.4 Non-decisions

- This ADR does **not** select V6's future architecture (semantic graph shape, manifest format, matcher algorithm, or target package count).
- This ADR does **not** authorize or schedule any V6 release date.
- Open V5 product calls remain owned by `ADR-0044`.

---

## 9. Architecture and System Impact

Not applicable — this record preserves the existing V5 architecture and introduces no code, dependency, runtime, or export changes.

### 9.1 Before

V5 compiled spine (IR v2 + `Application.addIrPass()`), compiled slot matcher, dynamic execution plan, and 45-manifest workspace graph.

### 9.2 After

Unchanged while deferred — V5 remains canonical.

### 9.3 Boundaries and ownership

| Component / package | Responsibility | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `docs/adr/governance/` | Hold V5/V6 deferral and gate records | Final Council registry, master plan, accepted ADRs | Fabricated approvals or prototype-only claims | Project maintainer |

### 9.4 Interfaces, state and data flow

Not applicable — governance record only.

### 9.5 Architecture invariants

- **Preserved:** Runtime independence of `core`/`router`/`middleware`, acyclic workspace graph including `devDependencies`, lowest-common-leaf helper placement, IR verification schedule (`FC-DEC-02`), and 93-scenario conformance denominator.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice

Not applicable — no algorithms or data structures are added or changed.

### 10.2 Runtime and hardware considerations

Not applicable — future V6 benchmark proposals must satisfy the paired, interleaved, quiet-host evidence rules (`CF-012`), recording engine version, machine, workload, warm-up, repetitions, variance, p50/p95/p99, error counts, and raw artifacts across every affected runtime.

### 10.3 Benchmark and profiling evidence

No new benchmarks were executed for this governance record. Cited T017 (`ADR-0015`) and RFC-040 (`ADR-0029`) figures are explicitly labeled historical context and must be rerun before reopening either decision.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing V5 contract | Impact of this ADR | Compatibility classification | Evidence |
| --- | --- | --- | --- | --- |
| Public API / types / IR v2 | `Application.addIrPass()`, IR v2 | Preserved unchanged | None | `FC-DEC-01`, `FC-DEC-03` |
| Router behavior | Compiled slot matcher | Preserved (security/correctness fixes tracked separately) | None | `FC-DEC-04`, `ADR-0015` |
| Package graph & exports | 45 first-party manifests | Preserved unchanged | None | `FC-DEC-10` |
| Runtime / conformance | Runtime-neutral core; 93-scenario catalog | Preserved unchanged | None | `FC-TSK-14` |

### 11.2 Legacy and deprecated paths

Not applicable — this ADR deprecates no existing V5 surface and forbids breaking 4.x removals (`CF-011`).

### 11.3 Migration plan

Not applicable until a future V6 RFC is approved. Any future breaking major requires representative migration cost data, consumer census, codemod, rollback plan, and maintainer authorization (`CF-011`).

### 11.4 Versioning and mixed-version behaviour

Zero SemVer impact — documentation-only governance deferral.

### 11.5 Upgrade, downgrade and rollback compatibility

Fully reversible — any internal V6 prototype experiment is discarded cleanly while V5 remains canonical.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences

- Single, auditable source consolidating all V6 deferrals (`FC-DEC-01`, `03`, `04`, `10`) and reopening gates (`FC-TSK-16`).
- Protects V5 closure from speculative rewrites, premature AOT/codegen complexity, duplicate routing engines, and forced package consolidation.

### Negative consequences / costs accepted

- Potential V6 cold-start, routing, or topology improvements wait until the prerequisite evidence gates are funded and executed.

### Neutral consequences

- `ADR-0015` and `ADR-0029` remain active and linked rather than replaced.

### Follow-up work created

- Execute Waves A–C closure, consumer census, 93-scenario conformance ledger, and quiet-host benchmark baselines before proposing any V6 RFC — owners: domain maintainers per `04_IMPLEMENTATION_MASTER_PLAN.md`.
- Maintainer sign-off on this deferral record — owner: `Project maintainer`.

### Technical debt accepted

- Maintaining IR v2, the compiled slot matcher, and 45 workspace manifests continues until evidence justifies a next-major change.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Silent V6 scope creep into V5 closure | Implementing graph, AOT, radix, or consolidation changes without passing gates | Med | High | PR/RFC review & `validate:architecture-boundaries` | Block merge; require §8.3 gate evidence + approved RFC | Project maintainer |
| Misusing prototype or stale numbers as release/RFC proof | Treating `V6U` metrics or historical ratios as current baseline | Med | Med | Evidence-label review (`CF-012`) | Require fresh paired, exact-SHA measurements | Release lead |
| Treating 12 `.ir` file hits as full consumer count | Misreading `C3-CON-01` | Low–Med | Med | Census review | Complete separate typed/external consumer census | Core/compiler maintainer |

### 13.1 Failure behaviour

Not applicable — governance record only.

### 13.2 Residual risk

Residual uncertainty remains about external consumer usage and future V6 performance payoffs until the census and paired benchmarks are executed.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| AOT / generated manifests (deferred) | Tampered, stale, or capability-mismatched artifacts executing untrusted code or `eval` | Deferred entirely in 4.x/5.0; requires deterministic manifest, integrity/version/capability check, and safe fallback (`CF-010`) | 5-part gate check prior to any V6 RFC | None while deferred |
| Router / IR invariants | Bypassing route safety or IR verification during a rewrite | Compiled slot matcher and IR v2 retained; `verifyIR` schedule preserved | Differential parity, fuzzing, `verifyIR` tests | Tracked per targeted V5 task |

- **Sensitive data:** Not applicable.
- **Trust assumptions:** No third-party or unverified build artifact is trusted.
- **Least privilege:** Not applicable.
- **Supply-chain / dependency impact:** None (avoids adding `find-my-way` or AOT codegen dependencies).

---

## 15. Observability and Operational Readiness

Not applicable — documentation-only deferral record. Operational readiness criteria apply to any future V6 RFC implementation.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Premature abstraction / speculative generality | Yes | Avoided | Building semantic graphs, `ResponseEmitterPort`, or AOT without consumer proof adds permanent surface | Deferred in §8.3 behind census & 5-part gate |
| Invented approval / false authority | Yes | Avoided | Governance records must not claim maintainer approval before sign-off | Status strictly `Proposed (Deferred — V5 Remains Canonical)` |
| Rewrite bias | Yes | Avoided | Clean-slate rewrites lose executable V5 parity and migration safety | Explicitly excluded (`02_FINAL_DECISION_REGISTRY.md`) |
| Wrong-leaf bundle coupling | Yes | Guarded | Wrong helper placement added +38 kB to leaf bundles | `FC-DEC-10` lowest-common-leaf rule + `validate:bundle-size` |
| Stale or prototype evidence laundering | Yes | Avoided | Historical ratios and `V6U` notes cannot justify breaking V6 work | Separated & labeled in §5 and §10.3 |

### 16.1 Accepted design smells or compromises

- None introduced by this record; existing V5 constraints remain intentionally preserved until evidence clears §8.3.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-V6-01` | Census + IR property + dispatch parity review | V5 IR v2 preserved; no public graph/manifest absent census & proof | `docs/adr/governance/ADR-0045-v6-next-major-deferral-and-gates.md` | ⬜ Awaiting sign-off |
| `REQ-V6-02` | 5-part `CF-010` gate checklist | Zero AOT/codegen/`eval`/public manifest in 4.x/5.0 | §8.3 | ⬜ Awaiting sign-off |
| `REQ-V6-03` | Differential parity + fuzzing + paired benchmark | `@nextrush/router-radix` stays deferred absent new-workload win | `ADR-0015`, §8.3 | ⬜ Awaiting sign-off |
| `REQ-V6-04` | `validate:architecture-boundaries` + `validate:bundle-size` | 45 manifests preserved, acyclic incl. `devDependencies`, `apps/` scanned | §8.3 | ⬜ Awaiting sign-off |
| `REQ-V6-05` | Index & link check + maintainer sign-off | Registered as `Proposed (Deferred — V5 Remains Canonical)`; maintainer sign-off remains pending | `docs/adr/INDEX.md` | 🟡 In progress |

### 17.2 Required regression and compatibility guards

- Block any PR introducing AOT/codegen/`eval`, a public semantic graph/manifest, `@nextrush/router-radix`, `ResponseEmitterPort`, or forced package consolidation without passing the corresponding §8.3 gate and citing a maintainer-approved V6 RFC.
- Preserve the full 93-scenario runtime conformance denominator and keep `validate:architecture-boundaries` scanning `apps/` and `devDependencies`.

### 17.3 Adoption / completion criteria

1. Maintainer reviews and explicitly signs off on this deferral record (updating `Decision status` and `Decision date` only upon approval).
2. Prior to opening any V6 implementation RFC: Waves A–C release candidate, reconciled consumer census, parity suite, `validate:bundle-size`, 93-scenario conformance ledger, and (for AOT) all five `CF-010` gates complete with exact-SHA evidence.
3. Independent contract review and maintainer approval recorded on the resulting V6 RFC before any V6 implementation begins.
