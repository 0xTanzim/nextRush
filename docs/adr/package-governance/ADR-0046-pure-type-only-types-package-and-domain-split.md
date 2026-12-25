# ADR-0046 — Pure Type-Only `@nextrush/types` and Domain-Sovereign Split of `@nextrush/shared`

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0046` |
| **Primary group** | `package-governance` |
| **Secondary tags** | `framework-composition`, `architecture`, `compatibility` |
| **Decision status** | `Accepted` |
| **Implementation status** | `Implemented` (Wave 2 shipped on `feat/architecture-refoundation-wave2`) |
| **Decision date** | `2026-12-25` |
| **Last updated** | `2026-12-25` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Framework architecture review` |
| **Governing RFC** | `docs/RFC/framework-composition/060-ir-platform-lock.md` (evolution; OpenSpec change `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder`) |
| **OpenSpec change / capability** | `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder` · `framework-composition`, `public-surface-lock` |
| **Affected capabilities / features** | `framework-composition`, `public-surface-lock` |
| **Affected packages** | `@nextrush/types`, `@nextrush/shared` (retired), `@nextrush/http-codec` (new), `@nextrush/schema` (new), `@nextrush/stage` (new), `@nextrush/errors`, `@nextrush/router`, `@nextrush/runtime`, `@nextrush/core`, `@nextrush/ax`, `nextrush`, middleware & adapter packages |
| **Compatibility impact** | `Breaking` (internal packages: `@nextrush/shared` retired, runtime exports and `./symbols` removed from `@nextrush/types`; public `nextrush` facade preserved) |
| **Decision confidence** | `High` — verified against live workspace dependency graph, `dist/*.js` bundle imports, `git log` churn, and middleware public `.d.ts` signatures |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0005`, `ADR-0042`, `ADR-0047` |

---

## Adoption progress

**Overall:** `[████████████████████]` **100% — 4 / 4 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| `@nextrush/types` emits 0 runtime exports and 0 downstream `dist/*.js` runtime imports | Maintainer | `pnpm validate:architecture-boundaries` | ✅ Complete |
| `@nextrush/shared` deleted; `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage` (`./meta` & `./exec`) ship with surface locks | Maintainer | `pnpm build && pnpm test && pnpm validate:package-exports` | ✅ Complete |
| All 16 middleware packages depend on `@nextrush/stage/meta` only (zero `@nextrush/stage/exec` or `@nextrush/runtime` edges) | Maintainer | `pnpm validate:bundle-size && pnpm validate:architecture-boundaries` | ✅ Complete |
| Real Node.js, `workerd`, Bun, and Deno conformance suites pass with 0 CodeQL alerts | Maintainer | Conformance + `pnpm security:codeql` | ✅ Complete |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v1` | `2026-12-25` | `Project maintainer` | Accepted decision after empirical dependency and DX audit | Prevent circular dependencies and middleware callback DX regression while eliminating runtime bloat and catch-all coupling |

---

## 1. Executive Summary

**Situation:** `@nextrush/types` had accumulated `79` runtime exports (`8,934 B` of JS, `57` global `Symbol.for` keys, and `961` LOC of volatile AX/IR schemas), while `@nextrush/shared` (`2,802` LOC) had become a five-domain catch-all forcing every middleware package to import a `30.3 kB` execution engine.

**Decision:** Retain `@nextrush/types` as a strictly **zero-runtime-export, zero-dependency, compile-time-only L0 public ports package** (retiring `@nextrush/types/symbols` and evicting all runtime values and cold AX/IR internals), and **retire `@nextrush/shared` completely** in favor of domain-sovereign packages: L0 `@nextrush/http-codec`, L0 `@nextrush/stage-meta`, L1 `@nextrush/errors`, L1 `@nextrush/schema`, and L1 `@nextrush/stage`.

**Why this option:** Empirical source inspection proved that deleting `@nextrush/types` outright creates four circular dependencies (`runtime <-> errors`, `errors <-> cookies`, `runtime <-> cookies`, and router/DI coupling in `core`) and breaks TypeScript DX on public middleware callbacks accepting `ctx: Context`, whereas purifying `@nextrush/types` achieves zero runtime bytes and depth-9 builds without cycles or DX loss. Separating L0 `@nextrush/stage-meta` (~3 kB gzipped (~11 kB raw) leaf metadata/capabilities/audit/auth-policy + `defineMiddleware`) from L1 `@nextrush/stage` (pipeline executor) resolves the workspace build cycle between `@nextrush/errors` (`errorHandler()`/`notFoundHandler()` stamping `MIDDLEWARE_META`/`SECURITY_AUDIT`) and `@nextrush/stage` (`compose` throwing `StructuredError` and calling `toError`), and structurally prevents any middleware package from installing `@nextrush/stage`.

**Main cost / impact:** Internal workspace consumers and any direct consumer of `@nextrush/shared` or `@nextrush/types/symbols` must migrate to the domain packages; the public `nextrush` meta-package facade remains source-compatible.

**Use this decision when:** Placing any new compile-time port interface, shared wire/HTTP primitive, error base, schema helper, or middleware stage helper.

**Do not use it when:** Defining package-internal implementation types that have only one consumer (keep those inside the owning package).

---

## 2. Context and Problem Statement

### 2.1 Current state
- `packages/types/src/` exports `79` runtime values across 11 of 23 files (`dist/index.js`: `5,988 B`, `dist/symbols.js`: `2,946 B`); `39/44` consuming packages retain runtime imports from `@nextrush/types` in `dist/*.js`.
- `packages/shared/src/` bundles `executor.js` (`30,308 B`) alongside HTTP, net, encoding, text, schema, metadata, route-path, and error helpers across 12 subpaths consumed by 29 packages.
- Live Turbo build critical path is depth **10** (`@nextrush/types -> @nextrush/shared -> @nextrush/errors -> @nextrush/runtime -> @nextrush/core -> @nextrush/adapter-edge -> @nextrush/adapter-nextjs -> nextrush -> @nextrush/dev -> ax-sandbox`).

### 2.2 Trigger and problem
- **Trigger:** Pre-implementation architecture audit before retiring foundational catch-all packages.
- **Problem:** Two distinct failures had been conflated: (a) runtime JS, global `Symbol.for()` side-channels, and volatile AX/IR internals polluting `@nextrush/types`; (b) a generic `@nextrush/shared` catch-all dragging a `30.3 kB` pipeline executor into leaf middleware.
- **Cost of the current state:** High cache-invalidation blast radius across 46 packages, `30.3 kB` executor coupling in middleware bundles, ambient global symbol backdoors, and split-brain error ownership between `@nextrush/shared/error` and `@nextrush/errors`.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| Zero workspace dependency cycles (including `devDependencies`) | Hard | `scripts/validate-architecture-boundaries.ts` (`checkWorkspaceCycles`) | Rules out moving `Context`/`CookieCapability`/`Router` into runtime/domain packages |
| Router-optional and DI-optional `@nextrush/core` | Hard | `packages/core/package.json` | Requires compile-time `Router` and `Container` ports below `core` |
| Public middleware callbacks expose full `Context` | Hard | `rate-limit`, `csrf`, `logger`, `static`, `openapi`, `validation`, `cors` | Rules out narrow structural facets replacing `Context` in public callback options |
| Runtime independence across Node, Bun, Deno, `workerd` | Hard | `AGENTS.md` §4; conformance suite | All L0/L1 packages must contain `0` `node:*` imports |

### 2.4 Existing contracts and expectations
`nextrush` re-exports `Context`, `Middleware`, `Next`, `RouteHandler`, `RouteMetadata`, `Extension`, `HttpStatus`, `ContentType`, and error classes. Public application code using `nextrush` must continue to compile unchanged.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope
- **In scope:** Ownership and dependency boundaries of `@nextrush/types`, `@nextrush/shared`, `@nextrush/http-codec`, `@nextrush/errors`, `@nextrush/schema`, `@nextrush/stage`, and single-caller helpers evicted to `@nextrush/router`, `@nextrush/core`, `@nextrush/ax`, and `@nextrush/adapter-edge`.
- **Out of scope:** Middleware consolidation and adapter merging.
- **Primary owner:** Core / package-governance maintainers.
- **Affected audiences:** Framework maintainers, middleware/adapter authors, and direct low-level `@nextrush/*` consumers.

### 3.2 Feature and capability list

| Feature / capability | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| `@nextrush/types` | Existing (mixed runtime + types) | Change → strictly 0-runtime compile-time ports | `@nextrush/types` | `scripts/validate-architecture-boundaries.ts` |
| `@nextrush/types/symbols` | Existing (30 `Symbol.for` keys) | Remove | Retired; distributed to owning subsystems | `packages/types/package.json` |
| `@nextrush/shared` | Existing (12-subpath catch-all) | Remove | Split into domain packages | `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder/` |
| `@nextrush/http-codec` | Planned | Add (L0, `<= 1,000` LOC) | Wire/HTTP/net/encoding/stream/safe-prop | `packages/http-codec/` |
| `@nextrush/stage-meta` | Planned | Add (L0 leaf, zero exec/errors dep) | Middleware metadata, capabilities, audit, `defineMiddleware` | `packages/stage-meta/` |
| `@nextrush/schema` | Planned | Add (L1, `<= 250` LOC) | Standard Schema v1 runtime | `packages/schema/` |
| `@nextrush/stage` | Planned | Add (L1, `./exec` + `./meta` re-export) | Pipeline composition, stage executor, settlement | `packages/stage/` |

### 3.3 Explicitly unaffected areas
- Public functional `nextrush` entry point (`createApp`, `Context`, `Middleware`, `HttpStatus`, `ContentType`) — preserved via facade re-exports.
- Class runtime (`nextrush/class`) decorator semantics — unaffected except internal import updates.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)
1. **Acyclic layered dependency graph** — zero cycles across runtime and dev edges.
2. **Zero runtime JS and zero ambient backdoors in `@nextrush/types`** — compile-time types erase completely.
3. **Minimal leaf middleware footprint** — middleware import only lightweight metadata (`@nextrush/stage/meta`), never the execution kernel (`@nextrush/stage/exec`).
4. **Preserved TypeScript DX** — full `Context` typing on middleware callbacks and standalone package consumers.
5. **Reduced cache-invalidation blast radius & build depth** — evict high-churn compiler IR and AX/CLI schemas out of L0.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | `@nextrush/types` has `0` runtime exports and `0` workspace deps | Must | OpenSpec delta | `checkTypesPurity` (empty allowlist) + `dist/*.js` scan |
| `REQ-02` | `@nextrush/shared` does not exist in workspace | Must | OpenSpec delta | `validate-architecture-boundaries.ts` |
| `REQ-03` | `@nextrush/http-codec <= 1,000` LOC and `@nextrush/schema <= 250` LOC | Must | OpenSpec delta | `validate-architecture-boundaries.ts` |
| `REQ-04` | Middleware packages import `@nextrush/stage/meta` only, never `@nextrush/stage/exec` or `@nextrush/runtime` | Must | OpenSpec delta | `validate-architecture-boundaries.ts` + `validate:bundle-size` |

### 4.3 Hard constraints and guardrails
- **Must preserve:** Full runtime portability (Node, Bun, Deno, `workerd`), zero `node:*` in L0/L1, and public `nextrush` facade compatibility.
- **Must not introduce:** Workspace cycles, duplicate canonical interfaces, or new generic catch-all packages.
- **Allowed trade-offs:** Three focused packages (`http-codec`, `schema`, `stage`) replace one generic `shared` package.
- **Non-negotiable gates:** Correctness, security, compatibility, runtime portability, and maintainability.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | `packages/types/src/` has 79 runtime exports (`8,934 B` JS) and `39/44` packages import it at runtime | Measured | AST/dist scan on `6ff91e7` | Exact for current commit |
| `E-02` | Deleting `@nextrush/types` causes `runtime <-> errors` and `errors <-> cookies` cycles | Observed | `packages/runtime/package.json`, `packages/errors/src/{middleware,capabilities}.ts`, `packages/types/src/context.ts` | Structural fact |
| `E-03` | 7 middleware packages expose `Context` in public callback or inheritance positions | Observed | `packages/middleware/{rate-limit,csrf,logger,static,openapi,validation,cors}/src/` | Structural fact |
| `E-04` | `packages/shared/dist/executor.js` is `30,308 B` and imported by `cors/dist/index.js` and sibling middleware | Measured | `packages/shared/dist/executor.js`, `packages/middleware/cors/dist/index.js` | Exact for current commit |
| `E-05` | Current Turbo build critical path is depth 10 with serial `types -> shared -> errors` at L0–L1 | Measured | `pnpm turbo run build --dry=json` on `6ff91e7` | Exact for current commit |

### 5.1 Assumptions that could change the outcome

| Assumption | Why it is currently reasonable | How to verify | Revisit trigger |
| --- | --- | --- | --- |
| Core public types (`Context`, `Middleware`, `Router`, `Adapter`) change infrequently once `ax.ts` and `app-ir.ts` are evicted | Verified via `git log` churn (`cookies`: 3, `stream`: 5, `extension`: 6 vs `app-ir`: 20) | Monitor churn after migration | If core ports churn frequently enough to dominate CI rebuilds |

### 5.2 Evidence gaps
No material evidence gaps remain for the package boundary decision; runtime conformance and bundle budgets will be measured after implementation.

---

## 6. Options Considered

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| **Option 1: Pure `@nextrush/types` + split `@nextrush/shared`** | Keep L0 0-runtime `@nextrush/types`; retire `@nextrush/shared` into `http-codec`, `errors`, `schema`, `stage` (`./meta` & `./exec`) | **Chosen** | Zero cycles, zero runtime JS in `types`, full callback DX, depth 10 → 9, removes 30.3 kB executor from middleware | Requires mechanical migration across workspace packages |
| **Option 2: Separate `@nextrush/contracts` + `@nextrush/types`** | Split type-only definitions from a separate contracts package | Rejected | Keeps `types` pure | Split-brain ownership ("is X a type or a contract?"), depth stays 10, invites new runtime dumping ground |
| **Option 3: Delete both `@nextrush/types` and `@nextrush/shared`** | Move `Context` to `runtime` and domain types to domain packages | Rejected | One fewer package | Causes 4 circular dependencies or forces interface duplication and breaks middleware callback DX |
| **Option 4: Do nothing (retain both)** | Keep existing `@nextrush/types` and `@nextrush/shared` | Rejected | Zero migration cost | Preserves 8.9 kB runtime JS + 57 `Symbol.for` in `types` and 30.3 kB executor in middleware |

### 6.1 Options not evaluated in depth
Not applicable — all viable package-boundary topologies were evaluated against the live workspace graph.

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Decision driver | Priority | Option 1 (Chosen) | Option 2 (`contracts`) | Option 3 (Delete both) | Option 4 (Status quo) |
| --- | --- | --- | --- | --- | --- |
| Acyclic graph | Must | Strong (`E-02`) | Adequate | Weak — 4 cycles (`E-02`) | Strong |
| Zero runtime JS in `types` | Must | Strong (`0 B`) | Strong | N/A | Weak (`8.9 kB`, `E-01`) |
| Middleware bundle hygiene | High | Strong (`./meta` leaf) | Strong | Weak/Risky (`runtime` edge) | Weak (`30.3 kB`, `E-04`) |
| Middleware callback DX | High | Strong (`E-03`) | Adequate | Weak (`E-03`) | Strong |
| Build depth & cache blast | High | Strong (Depth 9) | Weak (Depth 10) | Strong (Depth 9) | Weak (Depth 10, `E-05`) |

### 7.2 Quantitative comparison (when useful)

| Measure | Workload / conditions | Option 1 (Chosen) | Option 4 (Status quo) | Method / evidence |
| --- | --- | --- | --- | --- |
| Turbo critical path depth | Full workspace `build` | `9` | `10` | `turbo run build --dry=json` (`E-05`) |
| Runtime imports from `@nextrush/types` in `dist/*.js` | All publishable packages | `0` | `39` | `dist/*.js` static scan (`E-01`) |

### 7.3 Why the selected option wins
Option 1 captures 100% of the build-depth, cache-isolation, zero-runtime-types, and bundle-size benefits of retiring `@nextrush/shared` and stripping `@nextrush/types`, while avoiding every circular dependency and public DX regression exposed in Option 3.

---

## 8. Decision and Rationale

### 8.1 Decision statement
**We will retain `@nextrush/types` strictly as a zero-runtime-export, zero-dependency L0 compile-time public ports package, retire `@nextrush/types/symbols` and `@nextrush/shared`, and replace `@nextrush/shared` with L0 `@nextrush/http-codec`, expanded L0 `@nextrush/errors`, L1 `@nextrush/schema`, and L1 `@nextrush/stage` (`./meta` and `./exec`).**

### 8.2 Rationale
- **Primary reason:** Compile-time L0 port interfaces are the standard dependency-inversion seam that keeps `errors`, `cookies`, `stream`, `router`, `di`, `runtime`, `core`, and middleware decoupled and acyclic (`E-02`, `E-03`).
- **Why it fits the drivers:** Evicting all 79 runtime exports and volatile `ax.ts`/`app-ir.ts` internals eliminates cache busting and runtime leakage, while splitting `@nextrush/shared` removes the `30.3 kB` executor from middleware (`E-04`).
- **Why the main alternative lost:** Deleting `@nextrush/types` fails the acyclic-graph and callback-DX hard constraints (`E-02`, `E-03`).

### 8.3 Contract of the decision

| Area | Required outcome | Explicit boundary / exception |
| --- | --- | --- |
| `@nextrush/types` | Only `export type` / `interface`; `0` runtime JS exports; `0` workspace deps | Public runtime constants (`HttpStatus`, `ContentType`) live in `@nextrush/http-codec` and are re-exported by `nextrush` |
| `@nextrush/stage` | Strict `./meta` vs `./exec` subpath boundary | Middleware packages may only import `./meta` |
| `@nextrush/shared` | Deleted from workspace | No replacement package may adopt a generic catch-all name |

### 8.4 Non-decisions
- Middleware package consolidation and adapter merging remain deferred to a subsequent composition phase.

---

## 9. Architecture and System Impact

### 9.1 Before
`@nextrush/types` (L0, runtime JS + symbols + AX/IR) → `@nextrush/shared` (L1, 30.3 kB executor + wire/schema/error) → all 44 downstream packages (depth 10).

### 9.2 After
Parallel L0 leaves (`@nextrush/types` [0 runtime], `@nextrush/http-codec`, `@nextrush/errors`) → L1 domain leaves (`@nextrush/schema`, `@nextrush/stage/{meta,exec}`, `router`, `stream`, `di`, middleware) → L2 `runtime` → `core` → adapters → `nextrush` (depth 9).

### 9.3 Boundaries and ownership

| Component / package | Responsibility after decision | May depend on | Must not depend on | Owner |
| --- | --- | --- | --- | --- |
| `@nextrush/types` | Pure compile-time public ports (`Context`, `Middleware`, `Router`, `Container`, `Adapter`, `Stream`, `Cookie`, `StandardSchemaV1`, `NextRushErrorEnvelope`) | None (`0` workspace deps) | Any workspace package; any runtime value export | Core |
| `@nextrush/http-codec` | Pure wire/HTTP/net/encoding/time/thenable/safe-prop/stream primitives + `HttpStatus`/`ContentType`/`HTTP_METHODS` | `@nextrush/types` (type-only) | `node:*`, `core`, `runtime`, `stage`, `errors` | Core |
| `@nextrush/errors` | Error hierarchy, `StructuredError`, coercion, `NEXTRUSH_ERROR_BRAND`, `errorHandler`, `UNINITIALIZED_COOKIES` | `@nextrush/types` (type-only) | `node:*`, `runtime`, `core`, `stage` | Core |
| `@nextrush/schema` | Standard Schema v1 runtime execution and issue formatting | `@nextrush/http-codec`, `@nextrush/types` (type-only) | `node:*`, `stage`, `core`, `runtime` | Validation |
| `@nextrush/stage` | `./meta` (stage metadata/effects/auth policy) & `./exec` (composition, fastpaths, settlement) | `@nextrush/http-codec`, `@nextrush/errors`, `@nextrush/types` (type-only) | `node:*`, `runtime`, `core`, `router` | Core |

### 9.4 Interfaces, state and data flow
See `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder/design.md`.

### 9.5 Architecture invariants
- **Preserved:** Acyclic workspace graph, runtime independence (`0` `node:*` in L0–L2), router/DI optionality in `@nextrush/core`.
- **Changed:** `@nextrush/types` allowlist for runtime exports reduced from 79 tokens to **0**.
- **Introduced:** `@nextrush/http-codec` (`<= 1,000` LOC) and `@nextrush/schema` (`<= 250` LOC) caps; middleware banned from importing `@nextrush/stage/exec`.

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice
Not applicable — this ADR governs package ownership and build/bundle boundaries rather than a request-path algorithm change. Hot-path execution implementations (`compose`, unrolled runners, `settleHandlerReturn`) move intact into `@nextrush/stage/exec`.

### 10.2 Runtime and hardware considerations
All L0/L1 packages remain `"sideEffects": false`, target `ES2024`, and emit pure ESM free of `node:*` globals so Node, Bun, Deno, and `workerd` execute identical code.

### 10.3 Benchmark and profiling evidence
Bundle sizes and hot-path parity will be verified via `pnpm validate:bundle-size`, `pnpm validate:hot-path-fences`, and paired Node/Bun sanity checks before completion.

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

| Surface | Existing contract / behaviour | Impact | Compatibility classification | Evidence |
| --- | --- | --- | --- | --- |
| Public `nextrush` meta-package | Re-exports `Context`, `Middleware`, `HttpStatus`, `ContentType`, errors | Preserve | None | `packages/nextrush/src/index.ts` |
| `@nextrush/types` | Mixed types + 79 runtime exports + `./symbols` | Change | Breaking (internal/runtime exports removed) | `packages/types/package.json` |
| `@nextrush/shared` | 12-subpath helper package | Remove | Breaking (replaced by domain packages) | `packages/shared/package.json` |

### 11.2 Legacy and deprecated paths

| Legacy surface | Current status | Consumer / usage evidence | Decision | Removal gate |
| --- | --- | --- | --- | --- |
| `@nextrush/shared` | Internal/low-level v1 | 29 workspace packages, 0 examples | Remove | All workspace consumers migrated and green |
| `@nextrush/types/symbols` | Internal | 21 workspace packages, 0 external | Remove | All keys distributed/replaced and green |

### 11.3 Migration plan

| From | To | Required action | Owner | Verification |
| --- | --- | --- | --- | --- |
| `@nextrush/shared/{http,net,encoding,time,text,thenable}` | `@nextrush/http-codec` | Update imports & `package.json` | Maintainer | Build + typecheck + tests |
| `@nextrush/shared/error` | `@nextrush/errors` | Update imports & `package.json` | Maintainer | Build + typecheck + tests |
| `@nextrush/shared/schema` | `@nextrush/schema` | Update imports & `package.json` | Maintainer | Build + typecheck + tests |
| `@nextrush/shared/{executor,metadata,settle}` | `@nextrush/stage/meta` or `@nextrush/stage/exec` | Split metadata vs execution imports | Maintainer | Bundle-size + tests |

### 11.4 Versioning and mixed-version behaviour
- **SemVer / release impact:** Major (v5 breaking internal surface cleanup, documented in changeset).

### 11.5 Upgrade, downgrade and rollback compatibility
Temporary strangler re-exports in `@nextrush/shared` and `@nextrush/types` keep every intermediate commit revertible and buildable until final deletion.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences
- Zero runtime JS in `@nextrush/types` (`39` runtime consumers → `0`).
- Middleware bundles shed the `30.3 kB` execution engine dependency.
- Turbo critical path drops from depth `10` to `9` and cache invalidation isolates AX/IR/executor churn from leaf packages.

### Negative consequences / costs accepted
- Three focused packages (`http-codec`, `schema`, `stage`) replace one `shared` package in the workspace manifest and website registry.

### Neutral consequences
- `HttpStatus`, `ContentType`, and `HTTP_METHODS` move from `@nextrush/types` to `@nextrush/http-codec` while remaining re-exported from `nextrush`.

### Follow-up work created
- Monotone `PlanBuilder` + `@nextrush/core/manifest` (`ADR-0047`).

### Technical debt accepted
- N/A — this decision removes existing architectural debt without introducing temporary shims past the final commit.

---

## 13. Risks, Failure Modes and Mitigations

| Risk / failure mode | Trigger / cause | Likelihood | Impact | Detection | Mitigation / recovery | Owner |
| --- | --- | --- | --- | --- | --- | --- |
| Duplicate `@nextrush/stage` copy across package versions | Diamond dependency in user `node_modules` | Low | High | `NR_DUPLICATE_STAGE_PACKAGE` versioned marker guard | Fail-closed duplicate-copy detection via allowlisted marker | Core |
| Registry / docs / benchmark drift | Missing entry for new L0/L1 packages or stale `@nextrush/shared` reference | Med | Med | `validate:package-registry`, `docs:sync:check`, `validate:doc-links` | Update registry, `deno.json`, and scripts in the same wave | Maintainer |

### 13.1 Failure behaviour
- **Partial failure:** Strangler re-exports prevent half-migrated broken states between commits.
- **Timeout / cancellation / resource exhaustion / data corruption:** Not applicable — compile-time and package-boundary refactor.

### 13.2 Residual risk
Low — mechanical CI validators enforce every boundary permanently once landed.

---

## 14. Security, Privacy and Trust Boundaries

| Boundary / asset | Threat or misuse case | Existing / new control | Verification | Residual concern |
| --- | --- | --- | --- | --- |
| Ambient `Symbol.for` registry | Untrusted or cross-package code forging internal slots via global symbol lookup | Retire `@nextrush/types/symbols`; move descriptors to `WeakMap` and typed ports | `validate:v5-invariants` + CodeQL | Remaining allowlisted symbols audited explicitly |
| Untrusted input helpers (`readStreamBounded`, `parseIpv4Int`, `hasDotSegment`, `readDataProperty`) | Splitting helpers drops edge-case security checks | Move full security/fuzz test suites verbatim into `@nextrush/http-codec` and `@nextrush/schema` | Unit + `fast-check` fuzz tests + `pnpm security:codeql` | None |

---

## 15. Observability and Operational Readiness
Not applicable — package boundary restructuring does not alter runtime telemetry cardinality, log formats, or health endpoints.

---

## 16. Anti-pattern and Design-quality Review

| Anti-pattern / design smell | Relevant? | Assessment | Why it matters here | Mitigation / evidence |
| --- | --- | --- | --- | --- |
| Excessive coupling / circular dependency | Yes | Avoided | Deleting `@nextrush/types` would create 4 cycles | Pure L0 `@nextrush/types` breaks all cycles |
| Hidden side effects / unclear ownership | Yes | Avoided | Generic `@nextrush/shared` encouraged unrelated utility dumping | Explicit domain packages with CI LOC caps |
| Runtime-specific leakage | Yes | Avoided | L0/L1 packages must stay Web-standard portable | `validate:v5-invariants` + real multi-runtime conformance |

### 16.1 Accepted design smells or compromises
None.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Requirement / risk ID | Verification method | Expected result / pass condition | Evidence location | Status |
| --- | --- | --- | --- | --- |
| `REQ-01` | `pnpm validate:architecture-boundaries` | `0` runtime exports in `@nextrush/types`; `0` `dist/*.js` runtime imports | `scripts/validate-architecture-boundaries.ts` | ⬜ Not started |
| `REQ-02` | `pnpm validate:architecture-boundaries` | `0` `@nextrush/shared` packages or imports | `scripts/validate-architecture-boundaries.ts` | ⬜ Not started |
| `REQ-03` | `pnpm validate:architecture-boundaries` | `http-codec <= 1,000` LOC; `schema <= 250` LOC | `scripts/validate-architecture-boundaries.ts` | ⬜ Not started |
| `REQ-04` | `pnpm validate:bundle-size` + boundary check | Zero middleware imports of `@nextrush/stage/exec` or `@nextrush/runtime` | `scripts/validate-bundle-size.ts` | ⬜ Not started |

### 17.2 Required regression and compatibility guards
- Per-package `src/__tests__/public-surface.test.ts` for `@nextrush/http-codec`, `@nextrush/schema`, `@nextrush/stage`, `@nextrush/errors`, and `@nextrush/types`.
- Unit tests in `scripts/__tests__/validate-architecture-boundaries.test.ts` proving violations fail CI.

### 17.3 Adoption / completion criteria
1. All new L0/L1 packages built, tested (`>= 90%` lines / `>= 85%` branches), and registered.
2. `@nextrush/shared` and `@nextrush/types/symbols` deleted; `@nextrush/types` emits 0 runtime exports.
3. Full workspace build, raw typecheck, lint, tests, coverage, conformance (Node, `workerd`, Bun, Deno), and CodeQL pass.

### 17.4 Verification commands and environment

```sh
pnpm build
pnpm typecheck
pnpm lint
NO_COLOR=1 FORCE_COLOR=0 pnpm turbo run test --filter='./packages/**'
pnpm check:coverage
pnpm validate:architecture-boundaries
pnpm validate:bundle-size
pnpm validate:package-exports
pnpm validate:package-registry
pnpm security:codeql
```

---

## 18. Agent Experience (AX) and Developer Experience (DX)

### 18.1 AX assessment

| AX dimension | Decision impact | Required support / contract | How it is verified |
| --- | --- | --- | --- |
| Discoverability | Clear domain package names replace opaque `shared` | Package `README.md`, `ARCHITECTURE.md`, `agent-manifest.json`, website registry | `pnpm artifacts:ax:check && pnpm validate:package-registry` |
| Understandability | Clean separation of compile-time ports vs runtime codecs vs stage metadata/execution | Explicit layer map in `validate-architecture-boundaries.ts` | `pnpm validate:architecture-boundaries` |
| Verifiability | Mechanical zero-runtime-export and LOC-cap CI gates | Automated validator rules + unit tests | `pnpm test:scripts` |

### 18.2 Human developer experience
- Public `nextrush` users experience zero breaking changes.
- Contributors immediately know where new code belongs (`types` = compile-time ports only, `http-codec` = wire/HTTP primitives, `errors` = errors, `schema` = Standard Schema, `stage/meta` = middleware descriptors, `stage/exec` = execution).

### 18.3 Safe agent workflow
- **Read before change:** `docs/adr/package-governance/ADR-0046-pure-type-only-types-package-and-domain-split.md`, `scripts/validate-architecture-boundaries.ts`.
- **Allowed actions:** Local strangler migration and full verification on branch.
- **Approval boundaries:** Pushing to remote or publishing packages requires explicit maintainer approval.

---

## 19. Implementation Handoff and Rollout

### 19.1 Ownership and affected artifacts

| Area | Required action | Owner | Tracking reference |
| --- | --- | --- | --- |
| Source / packages | Create `http-codec`, `schema`, `stage`; expand `errors`; purify `types`; delete `shared` | Maintainer | `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder/tasks.md` |
| Tests / CI | Add surface locks & tighten `validate-architecture-boundaries.ts` | Maintainer | `scripts/validate-architecture-boundaries.ts` |
| Registry / Docs | Update `package-registry-data-1.ts`, `agent-manifest.json`, docs | Maintainer | `pnpm artifacts:ax && pnpm docs:sync` |

### 19.2 Rollout and adoption strategy
Strangler migration across sequential, independently verified commits on `feat/architecture-refoundation-wave2`.

### 19.3 Rollback / recovery
Each commit is self-contained and revertible via standard git revert before merge.

---

## 20. Review Triggers and Revisit Conditions

| Revisit trigger | Signal / threshold | Review owner | Possible response |
| --- | --- | --- | --- |
| `@nextrush/http-codec` or `@nextrush/schema` approaches LOC ceiling | Exceeds `1,000` or `250` LOC | Maintainer | Split domain or prune dead helpers |
| `@nextrush/types` cache invalidation becomes a CI bottleneck | High commit churn on `packages/types/src/` | Maintainer | Re-audit whether domain-internal types leaked back into L0 |

- **Next review date:** N/A — event-driven review.
- **Decision expiry:** None.

---

## 21. Related Decisions and References

### 21.1 Related records
- **Governing RFC:** `docs/RFC/framework-composition/060-ir-platform-lock.md`
- **OpenSpec change:** `openspec/changes/archive/2026-12-25-domain-decongestion-and-plan-builder/`
- **Related ADRs:** `ADR-0005` (package tiers), `ADR-0042` (AX architecture), `ADR-0047` (monotone `PlanBuilder`)

### 21.2 Implementation evidence
- **Source:** `packages/types/`, `packages/http-codec/`, `packages/errors/`, `packages/schema/`, `packages/stage/`
- **Tests:** `scripts/__tests__/validate-architecture-boundaries.test.ts`

---

## 22. Decision Record Checklist

- [x] One coherent, independently meaningful decision is recorded.
- [x] Evidence, assumptions, inferences and unknowns are distinguished.
- [x] Realistic alternatives and the status quo were considered.
- [x] Architecture boundaries, ownership, compatibility, and verification commands are explicit.
- [x] Correct next global ADR ID (`ADR-0046`) checked against `docs/adr/INDEX.md`.
