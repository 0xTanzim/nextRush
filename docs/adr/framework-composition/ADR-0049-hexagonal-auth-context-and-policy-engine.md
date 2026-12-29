# ADR-0049 — Hexagonal `@nextrush/auth` boundary, `ctx.state[AUTH_CONTEXT_KEY]` slot, and `@nextrush/class` guard/AX parity

| Field | Value |
| --- | --- |
| **ADR ID** | `ADR-0049` |
| **Primary group** | `framework-composition` |
| **Secondary tags** | `security`, `class-runtime`, `agent-experience` |
| **Document version** | `v2.1` |
| **Decision status** | `Accepted` |
| **Implementation status** | `Complete` (`M-00`–`M-05` implemented and verified on branch) |
| **Decision date** | `2026-12-29` |
| **Last updated** | `2026-12-29` |
| **Decision owner** | `Project maintainer` |
| **Deciders** | `Project maintainer` |
| **Contributors consulted** | `Arena design competition, SaaS/healthcare dogfooding review, and principal architecture review` |
| **Governing RFC** | `docs/RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md` |
| **OpenSpec change / capability** | `—` |
| **Affected capabilities / features** | `framework-composition`, `class-runtime`, `agent-experience` |
| **Affected packages** | `@nextrush/stage-meta`, `@nextrush/errors`, `@nextrush/class`, `@nextrush/auth` (new), `nextrush` (optional `./auth` subpath) |
| **Compatibility impact** | `Additive` (non-breaking; opt-in package, decorators, and `logMinStatus`) |
| **Decision confidence** | `High` — every constraint (`class-di` `3 B` headroom, `LazyGuardContext` `state`-only surface, prototype-chain inheritance in `decorators.ts`, 4 mirrored guard sites, and Better Auth / Keycloak capabilities) was directly verified |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related decisions** | `ADR-0009`, `ADR-0042`, `ADR-0046`, `ADR-0047` |

---

## Adoption progress

**Overall:** `[████████████████████]` **100% — 5 / 5 criteria complete**

| Criterion | Owner | Evidence / link | Status |
| --- | --- | --- | --- |
| Canonical symbols (`AUTH_CONTEXT_KEY`, `GUARD_DENY_STATUS_KEY`) in `@nextrush/stage-meta` + `errorHandler({ logMinStatus })` in `@nextrush/errors` | Maintainer | Commit `4176dea4`; `stage-meta` `9/9`, `errors` `26/26` (`317` tests), `validate:v5-invariants` | ✅ Complete |
| All 5 `@nextrush/class` guard/AX parity fixes (`G1–G5`) shipped with `@Public`/`@AuthPolicy` inheritance & conflict semantics and `@nextrush/core` `+0 B` | Maintainer | Commits `8ac343c4`, `dfdaf481` (`M-01`) | ✅ Complete |
| Lean L1 `@nextrush/auth` core (4 separated contracts + security invariants) shipped and registered in `PORTABLE_DIRS` (`validate:v5-invariants`) | Maintainer | Commits `3aafe4a9`, `b9826c33` (`M-02`) | ✅ Complete |
| Functional-vs-Class parity suite, 50-request concurrent CLS storm, hardened adapters (`./better-auth`, `./jwks`, `./webhook`), and optional `nextrush/auth` subpath green | Maintainer | Commits `55241e12`, `4581eef7`, `a714a48d` (`M-03`, `M-04`) | ✅ Complete |
| Dedicated `skills/nextrush-auth/SKILL.md`, package docs, repo validators, and changeset landed | Maintainer | `M-05` (`packages/identity/auth/{README,ARCHITECTURE}.md`, `skills/nextrush-auth/SKILL.md`, count updates, `validate:doc-links`, `validate:v5-invariants`) | ✅ Complete |

---

## 0. Revision History

| Version | Date | Owner | Change | Reason |
| --- | --- | --- | --- | --- |
| `v2.0` | `2026-12-29` | `Project maintainer` | Clean-slate v2.0 rewrite replacing v1.x drafts | Lock thin, zero-IAM-duplication 4-contract boundary (`AuthProvider`, `AuthorityResolver`, `AuthorizationEvaluator`, Enforcement), hardened JWKS/webhook contracts, honest AX capability boundary, explicit tenant-isolation ownership, and `@Public`/`@AuthPolicy` inheritance & conflict rules before `M-01` |
| `v2.1` | `2026-12-29` | `Project maintainer` | P0/P1/P2 contract clarifications | Added `ReplayStore` atomic claim port, `AbortSignal`/`timeoutMs` (`503` timeout vs `500` eval error, no default retries), discriminated-union `AuthContext`, canonical `AuthorityResolver` replacement, `authenticate({ mode: 'optional' })`, `ScopeConstraint` allowlist boundary, full JWKS/OIDC token profile (ID-token confusion, `crit`, `clockSkewSeconds`, `aud` array, `use`/`key_ops`), construction-time `mandatoryAudit` validation, and 5-case decorator inheritance test matrix |

---

## 1. Executive Summary

**Situation:** Better Auth, Keycloak, Okta, Auth0, Clerk, and external policy engines already solve identity storage, login flows, OAuth, API keys, and IAM administration — but they do not integrate into NextRush routes, `@UseGuard`, `LazyGuardContext`, `401`/`403`/`404` enforcement, or `@nextrush/ax` security metadata. Meanwhile, `@nextrush/core` has only `3 B` of headroom under `class-di` (`250,997 / 251,000 B`), and `@nextrush/class` has five verified guard/AX parity defects (`G1–G5`).

**Decision:** We will build `@nextrush/auth` as a **thin, high-integrity, L1 runtime-independent framework integration and enforcement layer** (`sideEffects: false`, `0 B` core growth) with four strictly separated contracts (Authentication, optional Authority Resolution, Authorization Evaluation, and Framework Enforcement), store frozen normalized `AuthContext` non-enumerably on `ctx.state[AUTH_CONTEXT_KEY]` (never freezing vendor `raw`), ship production-grade `./better-auth`, `./jwks`, and `./webhook` adapters plus optional `nextrush/auth` subpath, fix all five `@nextrush/class` parity defects (`G1–G5`), add `errorHandler({ logMinStatus })`, and ship a dedicated `skills/nextrush-auth/SKILL.md`.

**Why this option:** Thin implementation does not mean weak security. Separating NextRush's framework enforcement boundary from external IdPs/IAMs prevents duplicating Better Auth or Keycloak while guaranteeing strong failure semantics (`401`/`403`/`404`/`500`), downgrade protection (`abstain` vs `unauthenticated`), immutability, cross-track `LazyGuardContext` parity, and honest AX security reporting.

**Main cost / impact:** One new workspace package (`@nextrush/auth`) to maintain; apps needing persistent ReBAC graphs or distributed caches connect their own DB/IdP/policy engine through `AuthorityResolver` or `AuthorizationEvaluator`.

**Use this decision when:** Integrating Better Auth, Keycloak, Okta, Auth0, Clerk, webhooks, or a future standalone auth library into NextRush Functional or Class apps, and enforcing multi-tenant/RBAC/ABAC route guards.

**Do not use it when:** Building login UI, password hashing, session/org databases, API-key management stores, or ORM query builders.

---

## 2. Context and Problem Statement

### 2.1 Current state

- `@nextrush/core` exports `createGuard()` ([packages/core/src/guard.ts](../../../packages/core/src/guard.ts)) and sits `3 B` below `class-di` cap (`250,997 / 251,000 B`).
- `@nextrush/class` exposes `LazyGuardContext` ([packages/class/src/guard-context.ts](../../../packages/class/src/guard-context.ts)) which hides `_ctx` and exposes `state`, merges controller prototype chains in [packages/class/src/decorators.ts](../../../packages/class/src/decorators.ts), and suffers from 5 verified guard/AX defects (`G1–G5`).
- Multi-tenant SaaS apps (`school-os-platform`, healthcare `Helix`) write ad-hoc opaque middleware to bridge external IdPs into NextRush, producing opaque-guard warnings in `@nextrush/ax`.

### 2.2 Trigger and problem

- **Trigger:** Dogfooding on `school-os-platform` (303 routes) and national healthcare `Helix` (10–12 modules) ahead of NextRush v5 GA.
- **Problem:** Without a clean framework auth/enforcement contract, consumers duplicate opaque middleware and lose AX security visibility — yet building a monolithic IAM engine inside NextRush would duplicate Better Auth and Keycloak.
- **Cost of the current state:** Per-app auth boilerplate, 5 unfixed `@nextrush/class` security/AX bugs, inconsistent `401`/`403`/`404` behavior, and risk of premature v5 contract lock-in.

### 2.3 Constraints and forces

| Constraint / force | Type | Evidence or source | Effect on the decision |
| --- | --- | --- | --- |
| `class-di` `3 B` headroom (`250,997 / 251,000 B`) | Hard | `pnpm validate:bundle-size --json` | Keeps `@nextrush/core` at `+0 B`; isolates auth in `@nextrush/auth`. |
| `LazyGuardContext` exposes only `state` | Hard | `packages/class/src/guard-context.ts:5-68` | Mandates storing `AUTH_CONTEXT_KEY` non-enumerably on `ctx.state`. |
| Better Auth & Keycloak already own IAM/IdP | Hard | Official Better Auth & Keycloak docs | Cuts custom API-key store, built-in ReBAC engine, and decision cache from `@nextrush/auth` core. |
| Canonical `Symbol.for` registry & L1 purity | Hard | `scripts/validate-v5-invariants.ts` | Owns 2 symbols in `packages/stage-meta/src/symbols.ts`; registers `'packages/identity/auth/src'` in `PORTABLE_DIRS`. |
| `createGuard` `void`-throw compatibility | Hard | `packages/core/src/guard.ts` & `school-os-platform` | Leaves `@nextrush/core` `createGuard` untouched. |

### 2.4 Existing contracts and expectations

`StageEffects`, `SecurityCapabilities`, `RouteAuthPolicy`, `toErrorEnvelope()`, `createGuard()`, `@Validate({ headers })`, and controller prototype-chain inheritance remain preserved.

---

## 3. Scope and Feature / Capability Inventory

### 3.1 Decision scope

- **In scope:** 4-contract `@nextrush/auth` architecture and subpaths, canonical symbols in `@nextrush/stage-meta`, all 5 `@nextrush/class` parity fixes (`G1–G5`) + `@Public`/`@AuthPolicy` semantics, `errorHandler({ logMinStatus })`, optional `nextrush/auth` peer subpath, and standalone `skills/nextrush-auth/SKILL.md`.
- **Out of scope:** Login UI, user/session/API-key/org databases, ORM query engines, ReBAC graph engines, distributed caches, shadow canary rollout engines.
- **Primary owner:** Framework composition & security maintainers.
- **Affected audiences:** Functional and Class app developers, multi-tenant SaaS architects, and AI agents.

### 3.2 Feature and capability list

| Feature / capability | Current state | Decision effect | Contract or owner | Evidence / reference |
| --- | --- | --- | --- | --- |
| `AUTH_CONTEXT_KEY`, `GUARD_DENY_STATUS_KEY` | Added (`M-00`) | Add | `@nextrush/stage-meta` | `packages/stage-meta/src/symbols.ts` |
| `errorHandler({ logMinStatus })` | Added (`M-00`) | Add (opt-in) | `@nextrush/errors` | `packages/errors/src/middleware.ts` |
| `@AuthPolicy`, `@Public`, `GuardUnauthorizedError`, `G1–G5` fixes | Planned (`M-01`) | Add / Fix | `@nextrush/class` | `packages/class/src/` |
| `@nextrush/auth` (`.`, `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, `./testing`) | Planned (`M-02..M-04`) | Add | `@nextrush/auth` | [RFC-063](../../RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md) |
| `nextrush/auth` optional peer subpath | Planned (`M-04`) | Add | `nextrush` | `packages/nextrush/package.json` |
| `skills/nextrush-auth/SKILL.md` | Planned (`M-05`) | Add | `skills/` | Dedicated on-demand agent skill |

### 3.3 Explicitly unaffected areas

- `@nextrush/core` — unaffected (`0 B` delta, zero imports of `@nextrush/auth`).
- `@nextrush/router`, `@nextrush/runtime`, `@nextrush/adapters/*`, `@nextrush/validation` — unaffected.

---

## 4. Decision Drivers, Requirements and Constraints

### 4.1 Decision drivers (highest priority first)

1. Strict separation of the 4 contracts (`AuthProvider`, `AuthorityResolver`, `AuthorizationEvaluator`, Enforcement) with zero IAM duplication.
2. Zero core bundle growth (`@nextrush/core` `+0 B`) and L1 edge portability.
3. Uncompromised security invariants (immutability without freezing `raw`, downgrade resistance, fail-closed impersonation, full JWKS & webhook validation, denial vs evaluation-failure separation).
4. Honest AX security boundaries (declared capability coverage, not mathematical proof of callback logic).
5. Full Functional and Class symmetry, including explicit `@Public` / `@AuthPolicy` precedence and conflict handling.

### 4.2 Decision requirements

| ID | Requirement / invariant | Priority | Source | How it will be verified |
| --- | --- | --- | --- | --- |
| `REQ-01` | `@nextrush/core` `+0 B`; `'packages/identity/auth/src'` L1 pure | Must | `validate:bundle-size`, `validate:v5-invariants` | Automated CI validators |
| `REQ-02` | Frozen normalized `AuthContext` at non-enumerable `ctx.state[AUTH_CONTEXT_KEY]`, unfrozen `raw`, explicit `{ replace: true }` | Must | `LazyGuardContext` + safety audit | Unit + `fast-check` + proxy `raw` tests |
| `REQ-03` | 4 separated contracts: `AuthProvider` (`abstain` vs `unauthenticated`), optional `AuthorityResolver` (`active`/`inactive`/`not_member`), `AuthorizationEvaluator` (local + async external, denial vs error), Enforcement (`401`/`403`/`404`) | Must | Principal architecture review | Property + adversarial + differential tests |
| `REQ-04` | Hardened `./better-auth` (session vs mount split), `./jwks` (full JWT/OIDC + rotation), `./webhook` (HMAC + replay + timestamp + secret rotation + non-user context) | Must | Security review | Adversarial JWT + webhook suites on Node & Bun |
| `REQ-05` | All 5 `@nextrush/class` parity gaps (`G1–G5`) + `@Public`/`@AuthPolicy` inheritance & conflict throw | Must | Source audit | 4-path + inheritance + AX tests in `@nextrush/class` |

### 4.3 Hard constraints and guardrails

- **Must preserve:** `createGuard` `void`-throw semantics, `errorHandler()` default unconditional logging, `403` default on untagged/AuthZ class guards.
- **Must not introduce:** Workspace dependency cycles (including `devDependencies`), `node:*` imports in `@nextrush/auth`, ORM coupling, arbitrary adapter LOC limits, or secrets in error envelopes / `onDecision`.

---

## 5. Evidence, Assumptions and Unknowns

| ID | Claim / finding | Evidence class | Source / location | Confidence / limitation |
| --- | --- | --- | --- | --- |
| `E-01` | `class-di` is `250,997 / 251,000 B` | Measured | `pnpm validate:bundle-size --json` | Exact |
| `E-02` | `LazyGuardContext` hides `_ctx` and exposes `state` | Observed | `packages/class/src/guard-context.ts:5-68` | Verified in source |
| `E-03` | `getControllerMetadata()` merges prototype chains base -> child | Observed | `packages/class/src/decorators.ts:765-865` | Verified in source |
| `E-04` | `continuePreGuardsAsync` is dead once `direct-handler-compiler.ts` uses one per-guard loop | Observed | `packages/class/src/route-async-helpers.ts:54-71` | Verified by grep |
| `E-05` | `telemetry-stages.ts:242-259` breaks with boolean `guardOk` | Observed | `packages/class/src/telemetry-stages.ts:242-259` | Must capture `deniedStatus` before `break` |

### 5.1 Assumptions that could change the outcome

Web Crypto `crypto.subtle` supports `RS256`, `ES256`, `EdDSA`, and `HMAC-SHA256/512` identically on Node `>=24`, Bun, Deno, and Workers (to be verified on Node and Bun in `M-04`).

### 5.2 Evidence gaps

Exact net `class-di` byte delta of `M-01` will be measured via `pnpm validate:bundle-size --json` when `M-01` lands.

---

## 6. Options Considered

| Option | Short description | Status | Main strength | Main weakness |
| --- | --- | --- | --- | --- |
| **Option A: Thin 4-contract L1 `@nextrush/auth` + `@nextrush/class` `G1–G5` parity (Chosen)** | Strictly separated AuthN, Authority, Authorization Evaluation, and Enforcement contracts; hardened adapters; zero IAM duplication | **Chosen** | `0 B` core growth, strong security invariants, zero overlap with Better Auth/Keycloak, works with any future auth library | Apps wire their own DB/IdP/external policy engine through the ports |
| **Option B: Full IAM / Policy Engine in `@nextrush/auth` (v0.3 draft)** | Include custom API-key store, ReBAC engine, decision cache, shadow canary rollout | Rejected | Batteries-included | Duplicates Better Auth, Keycloak, and Permit.io/OPA; high maintenance surface |
| **Option C: Minimalist `ctx[AUTH_CONTEXT_KEY]` slot** | Store auth directly on `ctx` | Rejected | One fewer lookup | Broken on `LazyGuardContext` (`_ctx` is private) |
| **Option D: Auth helpers inside `@nextrush/core`** | Extend `packages/core/src/guard.ts` | Rejected | No new package | Breaks `class-di` cap and couples core to auth domain |

### 6.1 Options not evaluated in depth

Building a full IdP (login UI, passwords, user/session DB) was rejected as outside web framework scope.

---

## 7. Decision Analysis and Thinking Matrix

### 7.1 Qualitative comparison

| Criterion | Option A (Chosen) | Option B (Full IAM) | Option C (`ctx[sym]`) | Option D (In Core) |
| --- | --- | --- | --- | --- |
| Zero duplication of Better Auth / Keycloak | Yes | No | Yes | Yes |
| Cross-track `LazyGuardContext` safety | Works natively | Works natively | Fails | Works |
| `@nextrush/core` bundle impact | `0 B` | `0 B` | `0 B` | Exceeds cap |
| Protocol & failure security rigor | High | High | Medium | Low |
| Long-term maintainability | High | Low | Medium | Low |

### 7.2 Quantitative comparison (when useful)

`M-00` verified via `pnpm validate:bundle-size --json`: `core-only = 138,981 B` (`+0 B`), `class-di = 250,997 B` (`+0 B`).

### 7.3 Why the selected option wins

Option A hits the exact sweet spot: minimal framework surface with production-grade security invariants, zero duplication of external IdPs/IAMs, full Functional/Class/AX symmetry, and clean seams for any future standalone NextRush auth library.

---

## 8. Decision and Rationale

### 8.1 Decision statement

NextRush will ship `@nextrush/auth` as a lean, pure-L1 framework integration and enforcement package built on four separated contracts (`AuthProvider`, optional `AuthorityResolver`, `AuthorizationEvaluator`, and Framework Enforcement), store frozen normalized `AuthContext` non-enumerably on `ctx.state[AUTH_CONTEXT_KEY]` (never freezing `raw`), ship hardened `./better-auth`, `./jwks`, and `./webhook` adapters plus optional `nextrush/auth`, fix all five `@nextrush/class` guard/AX parity defects (`G1–G5`) with explicit `@Public`/`@AuthPolicy` inheritance and conflict rules, provide opt-in `errorHandler({ logMinStatus })`, and publish a dedicated `skills/nextrush-auth/SKILL.md`.

### 8.2 Rationale

See §§2.3, 6, and 7.3.

### 8.3 Contract of the decision

- `packages/stage-meta/src/symbols.ts` is the sole owner of `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY`.
- `ctx.state[AUTH_CONTEXT_KEY]` holds a discriminated-union `AuthContext` (`AuthenticatedAuthContext | UnauthenticatedAuthContext`); normalized fields (including nested arrays/objects) are frozen; vendor `raw` is never frozen; replacement requires explicit `{ replace: true }`.
- `AuthProvider` (`authenticated | unauthenticated | abstain`; `mode: 'optional'` still rejects `'unauthenticated'` with `401`), `AuthorityResolver` (`active | inactive | not_member`, canonically replacing token roles/permissions without silent merge), `AuthorizationEvaluator` (local or async external with `AbortSignal`/`timeoutMs`; `403`/`404` denial vs `503` timeout vs `500` eval error; no default retries), and Enforcement remain strictly separated.
- `ScopeConstraint` is a declarative hint only; applications validate fields against explicit allowlists and never allow predicates to override tenant constraints.
- `ImpersonationContext` requires finite `expiresAt` and `reason`, forbids nested impersonation by default, and applies deny-by-default `allowedActions` intersection ceiling.
- `mandatoryAudit: true` without `onDecision` throws synchronously at construction time.
- Better Auth session resolution (`betterAuthProvider`) and endpoint mounting (`mountBetterAuth`) are separate exports.
- `./jwks` enforces full OIDC/JWT profile (signature, allowlist, `iss`, `aud` string/array, `exp`/`nbf`/`iat`/`maxTokenAgeMs`/`clockSkewSeconds`, JWK `use`/`key_ops`/`alg`, unsupported `crit` rejection, and ID-token confusion rejection).
- `./webhook` produces non-user `WebhookVerificationContext` and enforces HMAC, timestamp, replay window + optional atomic `ReplayStore.claim()`, raw-body integrity, and multi-secret rotation.
- `@Public()` declares static `authPolicy: 'public'` without magically bypassing arbitrary custom guards; precedence is `Base Controller -> Child Controller -> Base Method -> Child Method`; conflicting decorators on the same target throw fail-closed at decoration time while identical repeats are idempotent.
- `@nextrush/class` never imports `@nextrush/auth`.

### 8.4 Non-decisions

- Built-in ReBAC graph engines, distributed decision caches, API-key management stores, and ORM query adapters are intentionally excluded from `@nextrush/auth` core; optional DB-agnostic `ScopeConstraint` types provide the extension seam.

---

## 9. Architecture and System Impact

### 9.1 Before

Per-app opaque middleware bridges external IdPs into NextRush; `@nextrush/class` collapses multi-guard chains, drops constructor/capability metadata, omits `@AuthPolicy`/`@Public`, and hardcodes `403`.

### 9.2 After

`@nextrush/auth` sits above `@nextrush/stage-meta` and `@nextrush/errors` with optional peer subpaths (`./class`, `./cls`, `./better-auth`) and zero-dep Web Crypto adapters (`./jwks`, `./webhook`), plus optional `nextrush/auth`. `@nextrush/class` emits named per-guard stages with full `StageEffects`, `SecurityCapabilities`, and `401`/`403` derivation.

### 9.3 Boundaries and ownership

- **IdP / App:** membership source of truth, login/session lifecycle, SQL/RLS tenant isolation.
- **`AuthorityResolver`:** live authorized scope (`ActiveScope`), roles, and entitlements.
- **NextRush (`@nextrush/auth` + `@nextrush/class`):** normalized context propagation, route enforcement, protocol adapters, and AX metadata emission.
- **`@nextrush/ax`:** declared security capability coverage, missing-coverage detection, opaque-guard identification, and Functional/Class parity verification (not proof of authorization business logic).

### 9.4 Interfaces, state and data flow

Request -> `authenticate(provider)` -> frozen `ctx.state[AUTH_CONTEXT_KEY]` -> optional `resolveAuthority(resolver)` (`{ replace: true }`) -> `authorize(evaluator)` -> Handler (`getAuth(ctx)` / `@CurrentAuth()`).

### 9.5 Architecture invariants

See `RFC-063` §7a (`INV-01` through `INV-10`).

---

## 10. Algorithm, Performance and Resource Assessment

### 10.1 Algorithm and data-structure choice

- Sync fast-path via `isThenable` avoids Promise allocations on synchronous providers, authority resolvers, and callbacks.
- Compile-time guard metadata extraction (`O(G)`) yields `O(1)` request-time `denyStatus` lookup.
- Bounded Map LRU/TTL cache with single-flight refresh in `./jwks` gives `O(1)` key lookup with capped memory.

### 10.2 Runtime and hardware considerations

Web Crypto (`crypto.subtle`) runs natively in Node `>=24`, Bun, Deno, and Cloudflare Workers without `node:crypto` or `Buffer`.

### 10.3 Benchmark and profiling evidence

`M-00` verified via `pnpm validate:bundle-size --json`: `core-only = 138,981 B` (`+0 B`), `class-di = 250,997 B` (`+0 B`), `cold.routeTable` Node `3.07 ms` / Bun `3.09 ms` (`<= 12 ms`).

---

## 11. Backward Compatibility, Legacy Behaviour and Migration

### 11.1 Compatibility assessment

Fully additive and non-breaking.

### 11.2 Legacy and deprecated paths

`createGuard()` in `@nextrush/core` stays intact; no existing API is deprecated or removed.

### 11.3 Migration plan

Opt-in per router or controller; `composeProviders()` supports running legacy and new providers concurrently during zero-downtime IdP migrations.

### 11.4 Versioning and mixed-version behaviour

`AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` use `Symbol.for(...)`, ensuring cross-version symbol identity.

### 11.5 Upgrade, downgrade and rollback compatibility

Reversible per milestone commit with zero persistent state migration.

---

## 12. Consequences and Accepted Trade-offs

### Positive consequences
- Zero IAM duplication; `0 B` core growth; zero circular dependencies; strong security invariants; full Functional/Class/AX symmetry; zero IdP lock-in.

### Negative consequences / costs accepted
- One additional workspace package (`@nextrush/auth`) to build, test, and publish.

### Neutral consequences
- `@nextrush/class` adds `@AuthPolicy`, `@Public`, and `GuardUnauthorizedError` (`sideEffects: false`).

### Follow-up work created
- Milestones `M-01` through `M-05` tracked in [RFC-063](../../RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md) §15.

### Technical debt accepted
- None.

---

## 13. Risks, Failure Modes and Mitigations

| Risk | Mitigation |
| --- | --- |
| `class-di` crosses `251,000 B` in `M-01` | Delete `continuePreGuardsAsync` and share `denyGuardResponse()` first; if readable security code legitimately needs a small cap bump, record measured before/after bytes here. |
| L1 `node:*` import regression | Register `'packages/identity/auth/src'` in `PORTABLE_DIRS` (`validate:v5-invariants`). |
| Fallback downgrade on invalid credentials | 3-way `AuthResolution`: only `'abstain'` falls through; `'unauthenticated'` fails `401`. |
| Confused `@Public()` security expectations | Explicit contract + decoration-time conflict error + clear docs/skill warnings. |

### 13.1 Failure behaviour

Fail-closed across all 4 contracts; evaluation exceptions return `500` (distinct from `403`/`404` authorization denials); `mandatoryAudit: true` fails closed if the audit callback throws.

### 13.2 Residual risk

Cloudflare Workers `workerd` conformance remains `UNMEASURED` until exercised on `workerd` in `M-04`; database-level tenant isolation remains the application + DB/RLS responsibility.

---

## 14. Security, Privacy and Trust Boundaries

- Untrusted credentials enter at `AuthProvider.authenticate()` and untrusted scope hints enter as `requested` scope (never trusted without `AuthorityResolver`).
- `./jwks` enforces signature, strict algorithm allowlist (`alg: none` rejected), `iss`, `aud`, `exp`, `nbf`, and bounded `kid` rotation.
- `./webhook` enforces constant-time HMAC, timestamp validation, replay window, raw-body integrity, multi-secret rotation, and non-user `WebhookVerificationContext`.
- Error envelopes and `onDecision` audit events never include raw tokens, secrets, cookies, or signatures.

---

## 15. Observability and Operational Readiness

- Per-guard `MIDDLEWARE_NAME_KEY`, `StageEffects`, and `SecurityCapabilities` expose exact culprit guards in `ax.trace()` and declared coverage in `ax.doctor()` / `ax.matrix()`.
- `errorHandler({ logMinStatus: 500 })` suppresses expected `4xx` noise while preserving all `5xx` diagnostics.

---

## 16. Anti-pattern and Design-quality Review

- Rejected `ctx[AUTH_CONTEXT_KEY]` (breaks `LazyGuardContext`).
- Rejected freezing `AuthContext.raw` (breaks vendor Proxy/getter objects).
- Rejected conflating `AuthorityResolver` with `hasPermission()`, Better Auth session resolution with endpoint mounting, webhooks with user principals, and AX capability metadata with proof of authorization logic correctness.
- Rejected arbitrary adapter LOC caps in favor of correctness, portability, and testability.

### 16.1 Accepted design smells or compromises

None.

---

## 17. QA, Verification and Adoption Criteria

### 17.1 Decision-to-verification traceability

| Criterion | Verification |
| --- | --- |
| Symbol ownership & L1 purity | `pnpm validate:v5-invariants` |
| Bundle ceiling (`@nextrush/core +0 B`) | `pnpm validate:bundle-size --json` |
| `errorHandler({ logMinStatus })` | Unit + seeded `fast-check` property test (`middleware.test.ts`) |
| `@nextrush/class` `G1–G5` + `@Public`/`@AuthPolicy` inheritance & conflict rules | 4-path + inheritance + AX tests (`guard-ax-parity.test.ts`) |
| 4-contract security invariants & adapters | Seeded `fast-check`, adversarial JWT/webhook suites, differential Functional/Class suite, 50-req CLS storm |

### 17.2 Required regression and compatibility guards

`public-surface.test.ts` in `@nextrush/stage-meta` and `@nextrush/class`; `middleware.test.ts` in `@nextrush/errors`; `create-guard.test.ts` in `@nextrush/core`.

### 17.3 Adoption / completion criteria

Matches the 5 rows in the top **Adoption progress** table (`1 / 5` complete after `M-00`).

### 17.4 Verification commands and environment

```bash
pnpm --filter @nextrush/stage-meta test
pnpm --filter @nextrush/errors test
pnpm --filter @nextrush/class test
pnpm --filter @nextrush/ax test
pnpm validate:v5-invariants
pnpm validate:architecture-boundaries
pnpm validate:manifest-composition
pnpm validate:package-registry
pnpm validate:ax-errors
pnpm validate:security-hygiene
pnpm validate:doc-links
pnpm validate:bundle-size --json
pnpm validate:bins
pnpm security:codeql
```

---

## 18. Agent Experience (AX) and Developer Experience (DX)

### 18.1 AX assessment

Flat, deterministic 4-contract architecture; machine-readable `AUTH_*` / `AUTHZ_*` error codes with `.fix` guidance; explicit documentation that AX certifies declared capabilities, missing coverage, opaque guards, and track parity — not mathematical correctness of authorization callbacks.

### 18.2 Human developer experience

One copy-paste golden path across Functional and Class tracks; zero lock-in across Better Auth, Keycloak, Okta, Auth0, Clerk, external policy engines, and any future standalone auth library.

### 18.3 Safe agent workflow

A dedicated standalone Agent Skill (`skills/nextrush-auth/SKILL.md`, delivered in `M-05` and cross-linked from `skills/nextrush*/SKILL.md`) lets agents load auth patterns on demand without bloating functional or class skills.

---

## 19. Implementation Handoff and Rollout

### 19.1 Ownership and affected artifacts

Tracked in `RFC-063` §15 (`M-00` through `M-05`).

### 19.2 Rollout and adoption strategy

Atomic per-milestone commits on `feat/architecture-refoundation-wave2`, released under `5.0.0-beta.*`.

### 19.3 Rollback / recovery

Revert individual milestone commits with zero state migration or core regression.

---

## 20. Review Triggers and Revisit Conditions

Revisit this ADR if:
- A future major version adds a first-class `ctx.auth` property across `@nextrush/types` `Context` and `GuardContext`.
- Consumer demand justifies optional Tier 3 subpaths (`@nextrush/auth/scope`, `./audit`).
- A future standalone NextRush identity library needs session-lifecycle hooks beyond `AuthProvider`.

---

## 21. Related Decisions and References

### 21.1 Related records
- [RFC-063](../../RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md) (v2.0)
- [ADR-0009](ADR-0009-framework-composition-and-functional-install-boundary.md)
- [ADR-0042](ADR-0042-package-native-ax-architecture.md)
- [ADR-0047](ADR-0047-monotone-plan-builder-and-frozen-manifest.md)

### 21.2 Implementation evidence
- Phase 0 (`M-00`): `AUTH_CONTEXT_KEY`, `GUARD_DENY_STATUS_KEY`, `errorHandler({ logMinStatus })` verified green.

---

## 22. Decision Record Checklist

### Decision quality
- [x] One coherent decision with clear scope, non-decisions, and 4-contract boundary
- [x] Alternatives compared honestly from verified source and ecosystem evidence
- [x] Constraints, threat model, failure modes, and revisit triggers documented

### Engineering quality
- [x] Exact file paths, symbols, inheritance rules, and bundle/runtime invariants verified against source
- [x] Traceable verification commands and falsifiable adoption criteria defined
- [x] Honest AX boundary and DX impact explicitly assessed

### Governance and discoverability
- [x] Globally unique ID (`ADR-0049`) registered in `docs/adr/INDEX.md` with matching group and count
- [x] Cross-linked with governing `RFC-063` in `docs/RFC/INDEX.md`
- [x] `pnpm validate:doc-links` and `pnpm validate:v5-invariants` verified
