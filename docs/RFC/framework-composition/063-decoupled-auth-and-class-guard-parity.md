# RFC-063: Decoupled Multi-Tenant `@nextrush/auth` & `@nextrush/class` Guard/AX Parity

| Field | Value |
|---|---|
| **RFC ID** | `RFC-063` |
| **Template version** | `vNext` |
| **Document version** | `v2.2` |
| **Status** | `Approved` |
| **Profile** | `High-impact` |
| **Created** | `2026-12-29` |
| **Last updated** | `2026-12-31` |
| **Author(s)** | `Framework engineering` |
| **Proposal owner** | `Project maintainer` |
| **Decision owner** | `Project maintainer` |
| **Reviewers** | `Core, Class Runtime, Security, AX, and SaaS architecture reviewers` |
| **Group** | `framework-composition` |
| **Affected packages** | `@nextrush/types`, `@nextrush/stage-meta`, `@nextrush/errors`, `@nextrush/class`, `@nextrush/auth`, `@nextrush/tenancy` (added in v2.2), `nextrush` (optional `./auth` and `./tenancy` peer subpaths), `@nextrush/ax` (verification) |
| **Change type** | `Architecture`, `Public API`, `Security` |
| **Compatibility impact** | `Non-breaking` (additive package, additive decorators, opt-in `logMinStatus`, backwards-compatible `401` only for `ENFORCES_AUTHN`-only guards) |
| **Implementation status** | `Complete` (`M-00`–`M-05` implemented and verified on branch) |
| **Supersedes** | `—` |
| **Superseded by** | `—` |
| **Related** | [ADR-0049](../../adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md), [RFC-060](060-ir-platform-lock.md), [RFC-057](057-ax-first-platform.md), [ADR-0047](../../adr/framework-composition/ADR-0047-monotone-plan-builder-and-frozen-manifest.md) |

**Profile rationale:** `High-impact` because this introduces a new public L1 package (`@nextrush/auth`), registers two canonical cross-package symbols in `@nextrush/stage-meta`, fixes five guard/AX parity defects across four mirrored execution paths in `@nextrush/class`, and locks the security contract boundary between NextRush and external identity/authorization providers.

---

## Progress Tracker

**Work progress:** `[████████████████████]` **100%** — **6 / 6** applicable milestones complete  
**RFC status:** `Approved` · **Implementation:** `Complete` · **Updated:** `2026-12-30`  
**Current focus:** `Complete` — all milestones (`M-00`–`M-05`) landed  
**v2.2 tenancy extension (`2026-12-31`):** Shape C contract locked in §17. Implementation of the L1 binding, `@nextrush/auth` enforcement, `@nextrush/class` guard forwarding, `@nextrush/tenancy`, `nextrush/tenancy`, docs, and skills is in progress; integration verification is pending.  
**Blockers:** `None`

---

## 0. Revision History

- **v2.0 — `2026-12-29`**: Clean-slate rewrite replacing v0.x drafts.  
  **Why:** Re-centered `@nextrush/auth` as a **thin, high-integrity framework integration and enforcement layer** (zero IAM/IdP duplication of Better Auth, Keycloak, or Permit.io/OPA) while locking four strict contracts (`AuthProvider`, `AuthorityResolver`, authorization evaluation, framework enforcement), production-grade JWKS and webhook security invariants, explicit tenant-isolation ownership, honest AX security boundaries, and unambiguous `@Public()` / `@AuthPolicy()` inheritance and conflict semantics.
- **v2.1 — `2026-12-29`**: Closed all remaining P0/P1/P2 security contract gaps before `M-01`/`M-02`: added storage-neutral `ReplayStore` atomic claim port for `./webhook`, `AbortSignal` + `timeoutMs` (`503` timeout vs `500` eval error vs `403`/`404` denial, no default retries) on `AuthorizationEvaluator`, strict `ScopeConstraint` enforcement boundary (application-allowlisted fields only), discriminated-union `AuthContext`, canonical `AuthorityResolver` replacement rule (never silently merging stale token permissions), `authenticate(..., { mode: 'required' | 'optional' })` (rejecting invalid credentials even in optional mode), full JWKS/OIDC token profile (ID-token confusion rejection, `iat`/`maxTokenAgeMs`, `clockSkewSeconds`, `aud` array, JWK `use`/`key_ops`/`alg`, unsupported `crit` JOSE header rejection), construction-time throw for `mandatoryAudit: true` without `onDecision`, and the 5-case `@Public`/`@AuthPolicy` inheritance test matrix for `M-01`.  
  **Why:** Close every remaining security ambiguity surfaced in the v2.0 principal review before starting implementation.
- **v2.2 — `2026-12-31`**: Extended the multi-tenant architecture in place with the **Pre-Auth Tenancy Layer** (`@nextrush/tenancy`, optional `nextrush/tenancy` subpath, L1 `ScopeNode` / `Tenant<TData>` types in `@nextrush/types`, canonical `TENANT_CONTEXT_KEY` and a shared tenant/auth binding invariant in `@nextrush/stage-meta`, enforced by both `@nextrush/tenancy` and `@nextrush/auth`). The contract follows the minimal Shape C design: required `resolve`, Standard Schema `schema`, per-request `admit`, `denyMode`, and read-through CLS.  
  **Why:** Real multi-tenant SaaS apps (public booking storefronts, white-label portals, custom domains, webhooks, tenant-scoped caching/rate-limiting, Postgres RLS) need tenant resolution **before** authentication runs, while keeping `@nextrush/auth` decoupled from URL/host routing and preserving zero-glue handoff between Stage 1 (pre-auth tenancy) and Stage 2 (post-auth membership verification).

---

## 1. Summary (TL;DR)

NextRush will **not** build an Identity Provider or a full IAM platform — Better Auth, Keycloak, Okta, Auth0, Clerk, and external policy engines already own login UI, password/session databases, OAuth/MFA, organization tables, API key storage, and admin consoles. Instead, NextRush owns the **framework-side integration, context propagation, route enforcement, and AX metadata boundary** that external IdPs cannot provide. This RFC introduces a lean, pure-L1 `@nextrush/auth` package (`sideEffects: false`, `0 B` added to `@nextrush/core`) structured around four strictly separated contracts (Authentication, Authority Resolution, Authorization Evaluation, and Framework Enforcement), fixes five source-verified guard/AX parity defects in `@nextrush/class`, adds opt-in `errorHandler({ logMinStatus })` in `@nextrush/errors`, and delivers a dedicated standalone Agent Skill (`skills/nextrush-auth/SKILL.md`).

**At a glance**

- **Problem:** `@nextrush/core` has `3 B` of headroom on `class-di` (`250,997 / 251,000 B`), `@nextrush/class` has five verified guard/AX parity defects, and multi-tenant SaaS apps (`school-os-platform`, healthcare `Helix`) duplicate ad-hoc opaque middleware to bridge Better Auth, Keycloak, and domain policies into NextRush.
- **Proposal:** Ship a thin, high-integrity `@nextrush/auth` L1 package (plus optional `nextrush/auth` peer subpath) with four strict contracts and hardened `./better-auth`, `./jwks`, and `./webhook` adapters; fix all 5 `@nextrush/class` defects; add `errorHandler({ logMinStatus })`.
- **Expected outcome:** Identical, fail-closed `401`/`403`/`404` enforcement, immutable per-request `AuthContext` / `ActiveScope` propagation, and transparent AX security coverage across Functional and Class tracks for any external IdP or future standalone auth library.
- **Main cost / constraint:** One new workspace package (`@nextrush/auth`) to test and maintain; strict separation from IdP/ORM concerns so `@nextrush/auth` never bloats into an IAM clone.
- **Compatibility posture:** `Preserve existing behaviour` (`@nextrush/core` `createGuard` untouched, `logMinStatus` defaults to `undefined`, untagged/AuthZ class guards stay `403`).

---

## 1a. Terminology

| Term | Definition in this RFC | Existing project meaning changed? |
|---|---|---|
| `AuthProvider` | Outbound authentication port answering *"who is the caller, and are their credentials valid?"* via 3-way `AuthResolution` (`authenticated \| unauthenticated \| abstain`). | No |
| `AuthorityResolver` | Optional post-AuthN port resolving **live authoritative identity context** (membership status `'active' \| 'inactive' \| 'not_member'`, live roles, entitlements, `ActiveScope`, `authzVersion`) — never action-level permission checks. | No |
| `AuthorizationEvaluator` | Local callback or async external provider (e.g., Better Auth `hasPermission`, Permit.io, OPA) answering *"can this subject perform this action on this resource?"*. | No |
| `AuthContext` | Frozen per-request normalized identity snapshot stored non-enumerably at `ctx.state[AUTH_CONTEXT_KEY]` (`raw` vendor payload is never frozen). | No |
| `ActiveScope` | Pair of untrusted client `requested` scope hint and authority-verified `authorized` `TenantScope` (with fast-path `tenantId`/`organizationId`/`branchId` and optional arbitrary `scopePath` + `residency`). | No |
| `WebhookVerificationContext` | Dedicated non-user verification result produced by `./webhook` (never conflated with human `AuthSubject`). | No |

---

## 2. Decision Summary

### 2.1 Decision requested

- **Request:** Approve the v2.0 decoupled `@nextrush/auth` architecture (4 separated contracts, zero IAM duplication, hardened adapters), canonical symbol registration in `@nextrush/stage-meta`, all 5 `@nextrush/class` guard/AX parity fixes (including explicit `@Public`/`@AuthPolicy` semantics), `errorHandler({ logMinStatus })`, optional `nextrush/auth` peer subpath, and standalone `skills/nextrush-auth/SKILL.md`.
- **Proposed direction:** Execute `M-01` (`@nextrush/class` 5 parity fixes) independently first, then implement minimal, rock-solid `@nextrush/auth` contracts (`M-02`), Class/CLS symmetry (`M-03`), production-grade adapters (`M-04`), and dedicated skills/docs/CodeQL verification (`M-05`).
- **Breaking change:** `No`
- **Migration required:** `No` (opt-in additive package and decorators; zero changes required for existing apps).
- **Expected blast radius:** `Medium` — touches `@nextrush/stage-meta`, `@nextrush/errors`, and `@nextrush/class` guard lowering/metadata, plus adds `@nextrush/auth` and optional `nextrush/auth`.
- **Conditions for approval:** `@nextrush/core` delta remains `0 B`; `@nextrush/auth` registered in `PORTABLE_DIRS` (`validate:v5-invariants`); AX documentation explicitly distinguishes declared security capabilities from proof of business-logic correctness; local `pnpm security:codeql` passes before release.

### 2.2 Decision outcome

- **Outcome:** `Approved`
- **Decision owner:** `Project maintainer`
- **Decision date:** `2026-12-29`
- **Rationale and conditions:** Recorded in [ADR-0049](../../adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md) (v2.0) and §19.

---

## 2a. Decision Drivers

1. **Thin surface, strong security guarantees:** Never duplicate Better Auth, Keycloak, or external policy engines — yet never weaken failure semantics, immutability, downgrade protection, or protocol validation.
2. **Zero core bundle bloat:** `@nextrush/core` sits at `3 B` below `class-di` cap (`250,997 / 251,000 B`) and must grow by `0 B`.
3. **Strict contract separation:** Authentication, live authority/membership resolution, authorization evaluation, and HTTP enforcement are distinct responsibilities with distinct failure modes (`401` vs `403` vs `404` vs `500`).
4. **Full Functional, Class, and AX symmetry:** Both tracks share `ctx.state[AUTH_CONTEXT_KEY]`, emit canonical `StageEffects` / `SecurityCapabilities` / `MIDDLEWARE_NAME_KEY`, and preserve exact `@Public` / `@AuthPolicy` precedence.
5. **L1 edge portability & zero lock-in:** Pure Web Crypto (`crypto.subtle`) and structural TypeScript ports let apps run Better Auth, Keycloak, Okta, Auth0, Clerk, or a future standalone NextRush auth library interchangeably across Node `>=24`, Bun, Deno, and Workers.

---

## 3. Problem & Motivation

### 3.1 Current state

- `@nextrush/core` provides `createGuard(check, options?)` ([packages/core/src/guard.ts](../../../packages/core/src/guard.ts)), supporting `void`-returning throwing checks and boolean predicates (`Observed`).
- `@nextrush/security` ([packages/middleware/security/src/security.ts](../../../packages/middleware/security/src/security.ts)) handles HTTP transport hardening (`helmet`, `cookies`, `csrf`, `rate-limit`) with zero identity or authorization contracts (`Observed`).
- `@nextrush/class` supports `@UseGuard`, `@Validate({ body, query, params, headers })` ([packages/class/src/validation.ts](../../../packages/class/src/validation.ts)), controller prototype-chain inheritance ([packages/class/src/decorators.ts](../../../packages/class/src/decorators.ts)), and `LazyGuardContext` ([packages/class/src/guard-context.ts](../../../packages/class/src/guard-context.ts)) which wraps `_ctx` privately and exposes `state` (`Observed`).
- `@nextrush/errors` `errorHandler()` logs all caught errors unconditionally (`Observed` prior to `M-00`).

### 3.2 Problems

1. **Core bundle ceiling (`Observed`):** `class-di` is `250,997 / 251,000 B` (`3 B` headroom). Auth contracts and IdP bridges cannot live in `@nextrush/core`.
2. **Ad-hoc opaque middleware in multi-tenant SaaS (`Observed`):** Real apps (`school-os-platform`, 303 routes; healthcare `Helix`, 10–12 modules) hand-write session bridges, membership lookups, branch scope checks, and RBAC/ABAC wrappers, causing opaque guard warnings in `@nextrush/ax` and inconsistent `401`/`403`/`404` handling.
3. **Five verified `@nextrush/class` guard/AX parity defects (`Observed`):**
   - `G1`: No `@AuthPolicy(...)` or `@Public()` decorator; `buildRouteDocMetadata()` omits `authPolicy`.
   - `G2`: `compileGuards()` discards guard constructors, causing request-scoped class guards and class-tagged singletons to report `StageEffects = 0`.
   - `G3`: `SecurityCapabilities` (`webhook-hmac`, etc.) are never forwarded in `packages/class/src/`.
   - `G4`: `direct-handler-compiler.ts` collapses `guardLen > 1` into one unnamed `guardStage`, erasing per-guard names in `ax.trace()` and silently hiding untagged guards from `NR_SEC_OPAQUE_GUARD`.
   - `G5`: Returning `false` from a guard hardcodes `403` across 4 mirrored sites (`direct-handler-compiler.ts`, `route-async-helpers.ts`, `pipeline-stages.ts`, `telemetry-stages.ts`) even for `ENFORCES_AUTHN`-only guards.
4. **Expected `4xx` log noise (`Observed`, fixed in `M-00`):** `errorHandler()` lacked `logMinStatus`.

### 3.3 Why now

`nextrush` is in `5.0.0-beta.*`. Locking the decoupled `@nextrush/auth` contracts and fixing `@nextrush/class` `G1–G5` before v5 GA avoids breaking changes after stable release.

### 3.4 Evidence register

| ID | Claim | Class | Source |
|---|---|---|---|
| `E-01` | `class-di` measures `250,997 / 251,000 B` (`3 B` headroom) | Observed | `pnpm validate:bundle-size --json` on `f1b33755` / `118b63d5` |
| `E-02` | `LazyGuardContext` wraps `_ctx` privately and exposes `state` | Observed | `packages/class/src/guard-context.ts:5-68` |
| `E-03` | `getControllerMetadata()` merges prototype chains from base to child (`chain.reverse()`) | Observed | `packages/class/src/decorators.ts:765-865` |
| `E-04` | `compileGuards()` drops constructors; `direct-handler-compiler.ts:167-199` merges `guardLen > 1` | Observed | `packages/class/src/pipeline-stages.ts`, `packages/class/src/direct-handler-compiler.ts` |
| `E-05` | Zero `tagSecurityCapabilities` calls exist in `packages/class/src/` | Observed | `grep -rn tagSecurityCapabilities packages/class/src/` |
| `E-06` | Guard `403` denial is mirrored across 4 files (`telemetry-stages.ts:242-259` breaks with boolean `guardOk`) | Observed | `direct-handler-compiler.ts`, `route-async-helpers.ts`, `pipeline-stages.ts`, `telemetry-stages.ts` |
| `E-07` | Better Auth ships built-in `organization`, `teams`, `admin` impersonation, `apiKey`, and `hasPermission`; Keycloak ships Organizations, RBAC/ABAC Authorization Services, and FGAP | External | Official Better Auth & Keycloak documentation (2025–2026) |

---

## 4. Goals & Non-Goals

### 4.1 Goals and requirements

- `REQ-01`: Keep `@nextrush/core` at `0 B` growth and ship `@nextrush/auth` as a pure L1 runtime-independent package (`sideEffects: false`, zero external runtime dependencies at root) plus optional `nextrush/auth` peer subpath (`0 B` root bundle impact).
- `REQ-02`: Enforce four strictly separated contracts: (1) `AuthProvider` (Authentication), (2) optional `AuthorityResolver` (live membership, roles, entitlements, `ActiveScope`), (3) `AuthorizationEvaluator` (local sync/async callbacks + external async providers, distinguishing denial from evaluation failure), and (4) Framework Enforcement (`401`/`403`/`404`, `onDecision` with fail-closed `mandatoryAudit`).
- `REQ-03`: Store normalized frozen `AuthContext` non-enumerably on `ctx.state[AUTH_CONTEXT_KEY]` (never freezing vendor `raw`, requiring explicit `{ replace: true }` to overwrite) so Functional `Context`, Class `RouteContext`, and Class `LazyGuardContext` interoperate seamlessly.
- `REQ-04`: Ship production-grade optional subpath adapters (`./better-auth` separating session resolution from endpoint mounting, `./jwks` with full JWT/OIDC verification and key rotation, `./webhook` with HMAC, timestamp/replay protection, secret rotation, and non-user principal isolation, plus `./class`, `./cls`, `./testing`).
- `REQ-05`: Close all 5 verified `@nextrush/class` parity defects (`G1–G5`) with unambiguous `@Public()` and `@AuthPolicy()` precedence, inheritance, and conflict-throw rules.
- `REQ-06`: Maintain strict AX credibility: explicitly distinguish declared security capabilities, missing coverage, opaque guards, and Functional/Class parity from mathematical proof of authorization business logic.
- `REQ-07`: Add opt-in `errorHandler({ logMinStatus })` (`M-00`, complete) and publish a dedicated standalone Agent Skill (`skills/nextrush-auth/SKILL.md`, `M-05`).

### 4.2 Non-goals

- Rebuilding IdP or IAM features owned by Better Auth, Keycloak, Okta, Auth0, Clerk, or Permit.io/OPA: login UI, password hashing, session/org databases, custom API key management stores, built-in ReBAC graph engines, distributed decision caches, shadow canary rollout engines, or dual-control workflow databases.
- Embedding any ORM or database query builder inside `@nextrush/auth`.
- Replacing or breaking `@nextrush/core`'s `createGuard()`.
- Imposing arbitrary LOC limits on security adapters (correctness, portability, testability, and maintainability govern adapter design).

### 4.3 Constraints

- Zero workspace dependency cycles (including `devDependencies`).
- All `Symbol.for(...)` keys owned exclusively in `packages/stage-meta/src/symbols.ts`.
- `'packages/identity/auth/src'` must be registered in `PORTABLE_DIRS` in `scripts/validate-v5-invariants.ts`.
- Zero `node:*`, `process`, `Buffer`, `Deno`, or `Bun` in `@nextrush/auth` source or `dist/`.

---

## 5. Impact

### 5.1 Affected surface

| Package | Surface Change | Risk |
|---|---|---|
| `@nextrush/stage-meta` | Add `AUTH_CONTEXT_KEY`, `GUARD_DENY_STATUS_KEY` (`M-00` done) | Low (additive, `/* @__PURE__ */`) |
| `@nextrush/errors` | Add `ErrorHandlerOptions.logMinStatus?: number` (`M-00` done) | Low (opt-in, default `undefined`) |
| `@nextrush/class` | Add `@AuthPolicy`, `@Public`, `GuardUnauthorizedError`; fix `G1–G5` across 4 mirrored guard sites | Medium (mitigated by shared `denyGuardResponse()` + 4-path tests) |
| `@nextrush/auth` (new) | New L1 package with subpaths `.`, `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, `./testing` | Low (opt-in new package) |
| `nextrush` | Optional `nextrush/auth` peer subpath (`M-04`) | Low (`0 B` root bundle impact) |

### 5.2 Explicitly not affected

- `@nextrush/core` (`0 B` delta; `createGuard` preserved verbatim).
- `@nextrush/router`, `@nextrush/runtime`, `@nextrush/adapters/*`, `@nextrush/validation`.

### 5.3 Documentation impact

- New `packages/identity/auth/README.md` (ASCII-only) and `packages/identity/auth/ARCHITECTURE.md` (Mermaid).
- New standalone Agent Skill: `skills/nextrush-auth/SKILL.md` (cross-linked from `skills/nextrush/SKILL.md`, `skills/nextrush-functional/SKILL.md`, and `skills/nextrush-class/SKILL.md`).
- Update `packages/class/README.md` (document `@Public`, `@AuthPolicy` precedence/inheritance/conflict rules, `GuardUnauthorizedError`) and `docs/engineering/journey/engineering-journey.md`.

---

## 6. Proposed Solution (overview)

### 6.1 Problem-to-solution mapping

| Problem | Proposed Solution |
|---|---|
| Core bundle ceiling (`3 B` headroom) | Dedicated L1 `@nextrush/auth` package (`0 B` core growth) + optional `nextrush/auth` peer subpath. |
| Duplicating Better Auth / Keycloak vs leaving framework gaps | Strictly separate 4 framework contracts (`AuthProvider` -> `AuthorityResolver` -> `AuthorizationEvaluator` -> Enforcement) so external IdPs and policy engines plug in cleanly without rebuilding IAM. |
| Cross-track context & tenant propagation | Non-enumerable `ctx.state[AUTH_CONTEXT_KEY]` holding frozen normalized `AuthContext` + `ActiveScope` (never freezing `raw`). |
| 5 `@nextrush/class` guard/AX defects | `@AuthPolicy`/`@Public` (with inheritance & conflict throw), compile-time `extractGuardSecurityMeta()`, per-guard named stages, and shared `denyGuardResponse()` across all 4 twins. |
| Expected `4xx` log noise | `errorHandler({ logMinStatus })` evaluated on effective HTTP status (`M-00`, shipped). |

### 6.2 Design overview

`@nextrush/auth` uses **Hexagonal Ports and Adapters** for identity and authority resolution, and a **single-owner enforcement wrapper** for middleware and class guards. Every enforcement wrapper handles sync fast-paths (`isThenable`), canonical HTTP status codes (`401`/`403`/`404`/`500`), `onDecision` audit emission, and `@nextrush/stage-meta` tagging (`StageKind.GUARD`, `StageEffects`, `SecurityCapabilities`, `MIDDLEWARE_NAME_KEY`) in one place.

### 6.3 Scope of the proposal

Six atomic milestones (`M-00` through `M-05`, see §15). `M-00` is complete; `M-01` proceeds independently before `M-02`.

### 6.4 Solution-space evaluation

Refined across three passes: (1) Arena competition (2 candidates + independent read-only Cross-Judge catching `LazyGuardContext` `state`-only storage, `continuePreGuardsAsync` dead code, `PORTABLE_DIRS` wiring, and `telemetry-stages.ts` `deniedStatus`), (2) SaaS/healthcare dogfooding review (`school-os-platform` + `Helix` catching `AuthorityResolver` separation, `raw` freeze exclusion, `ImpersonationContext` fail-closed rules, arbitrary `scopePath`, `ActiveScope`, and `crossTenantDenialMode`), and (3) Principal-architect audit removing IAM duplication while hardening the four contracts, JWKS/webhook security, AX honesty, and `@Public`/`@AuthPolicy` inheritance semantics.

---

## 6a. Trade-offs

| Trade-off | Accepted Cost | Mitigation |
|---|---|---|
| Thin `@nextrush/auth` (no built-in DB/ReBAC/Cache/API-key store) | Apps needing persistent ReBAC graphs or distributed caches pair `@nextrush/auth` with their DB, Better Auth, Keycloak, Permit.io, or OPA | Clean async `AuthorityResolver` and `AuthorizationEvaluator` ports + DB-agnostic `ScopeConstraint` type seam make external integration trivial. |
| Per-guard lowered stages in `@nextrush/class` | One `StageKind.GUARD` wrapper per guard on multi-guard routes | Single-guard fast path is unchanged; deleting `continuePreGuardsAsync` offsets bundle size; fixes `NR_SEC_OPAQUE_GUARD` soundness and `ax.trace()` culprit names. |
| Readable `M-01` guard lowering over byte-level code-golfing | May require a small documented `class-di` budget bump if net delta exceeds `3 B` | Delete `continuePreGuardsAsync` and share `denyGuardResponse()` first; record exact measured bytes in `ADR-0049` if cap adjustment is needed (`AGENTS.md` §6). |

---

## 7. Architecture

### 7.1 Current architecture (before)

```mermaid
flowchart LR
  Req["Incoming Request"] --> AdHoc["Per-app opaque auth wrappers"]
  AdHoc -.->|"Missing StageEffects / Capabilities"| AX["@nextrush/ax (opaque warnings)"]
  ClassG["@nextrush/class @UseGuard(a, b)"] -->|"Collapsed guardStage + hardcoded 403"| Lower["direct-handler-compiler"]
```

*Proves:* Custom wrappers and class guards lose security metadata before reaching `@nextrush/ax`, and multi-guard routes collapse into one unnamed stage.

### 7.2 Proposed architecture (after)

```mermaid
flowchart TD
  Types["@nextrush/types"] --> Codec["@nextrush/http-codec"]
  Codec --> Meta["@nextrush/stage-meta (+AUTH_CONTEXT_KEY, +GUARD_DENY_STATUS_KEY)"]
  Meta --> Errors["@nextrush/errors (+logMinStatus)"]
  Meta --> Core["@nextrush/core (0 B delta)"]
  Meta --> Class["@nextrush/class (G1-G5 fixed, @AuthPolicy/@Public)"]
  Errors --> Auth["@nextrush/auth (L1 portable, sideEffects: false)"]
  Meta --> Auth
  Auth --> SubClass["./class (optional peer)"]
  Auth --> SubCls["./cls (optional peer)"]
  Auth --> SubBA["./better-auth (session provider + separate mount helper)"]
  Auth --> SubJWKS["./jwks (Web Crypto OIDC/JWKS: Keycloak/Okta/Auth0/Clerk)"]
  Auth --> SubWH["./webhook (Web Crypto HMAC + replay + secret rotation)"]
  Auth --> SubTest["./testing (mock providers & security test helpers)"]
  Class --> AX["@nextrush/ax (reads declared StageEffects, Capabilities, authPolicy)"]
  Auth --> AX
```

*Proves:* Dependencies point strictly inward; neither `@nextrush/core`, `@nextrush/class`, nor `@nextrush/ax` depends on `@nextrush/auth`.

### 7.3 Architecture rationale

Separating the four contracts (`AuthProvider`, `AuthorityResolver`, `AuthorizationEvaluator`, Framework Enforcement) keeps each concern small, testable, and replaceable. Separating Better Auth session resolution from endpoint mounting, and webhook verification from user `AuthSubject`, eliminates mixed responsibilities.

### 7.4 Architecture quality review (when relevant)

#### Tenant isolation responsibility matrix

| Responsibility | Owner |
|---|---|
| Membership & role source of truth | Identity provider / Application |
| Live authorized scope resolution (`ActiveScope`) | Configured `AuthorityResolver` |
| Normalized scope propagation & route-level enforcement | **NextRush (`@nextrush/auth`)** |
| Scope-aware SQL / query construction | Application / Database adapter |
| Data-layer tenant isolation enforcement | Application + Database constraints / RLS |

*Note:* Propagating `ActiveScope` on `ctx.state` does not by itself prevent an application from executing an unrestricted SQL query. `@nextrush/auth` exposes an optional DB-agnostic `ScopeConstraint` type seam so applications can translate authorized scope into repository filters or Postgres RLS without pulling any ORM into `@nextrush/auth`.

#### Honest AX security boundary

`@nextrush/ax` (`doctor()`, `matrix()`, `trace()`) verifies:
- Presence of declared `ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, and `SecurityCapabilities` (`webhook-hmac`, etc.),
- Missing security coverage on mutating/protected routes,
- Opaque untagged middleware/guards (`NR_SEC_OPAQUE_GUARD`),
- Individual guard identity in runtime traces,
- Functional-vs-Class metadata parity.

`@nextrush/ax` does **not** mathematically prove that authorization callback business logic is bug-free (for example, `authorize(() => true)` declares `ENFORCES_AUTHZ` while allowing every request). Documentation and skills state this boundary explicitly.

---

## 7a. Architecture Invariants

| ID | Invariant | Enforcing Mechanism |
|---|---|---|
| `INV-01` | `@nextrush/core` bundle delta is `0 B` | `pnpm validate:bundle-size --json` |
| `INV-02` | `@nextrush/auth` source and `dist/` contain zero `node:*`, `process`, `Buffer`, `Deno`, `Bun` | `pnpm validate:v5-invariants` (`PORTABLE_DIRS`) |
| `INV-03` | Normalized framework-owned fields of `AuthContext` (including nested `roles`, `permissions`, `scope`, `impersonation`, `claims`) are deep-frozen at non-enumerable `ctx.state[AUTH_CONTEXT_KEY]`; vendor `raw` payload is **never** frozen; overwriting requires explicit `{ replace: true }` | Unit + `fast-check` immutability + proxy/getter `raw` + overwrite tests |
| `INV-04` | `composeProviders()` advances only on `'abstain'` and fails closed (`401`) on `'unauthenticated'` — invalid credentials never fall back to another provider or degrade to anonymous in `mode: 'optional'` | Property + adversarial downgrade + optional-mode invalid-token tests |
| `INV-05` | `AuthorityResolver` fails closed (`403`) on `'inactive'` / `'not_member'`; its returned `roles`, `permissions`, `entitlements`, and `activeScope` canonically **replace** token-derived permissions (never silently merged); `requested` hints never bypass `authorized` `ActiveScope` | Multi-tenant revocation + canonical-replacement + scope-tampering tests |
| `INV-06` | `ImpersonationContext` requires finite `expiresAt` and non-empty `reason`, forbids nested impersonation by default, and enforces deny-by-default `allowedActions` intersection ceiling | Seeded `fast-check` impersonation property tests |
| `INV-07` | Authorization **denial** (`403` / masked `404`), **timeout** (`503 AUTHZ_EVALUATOR_TIMEOUT` with `AbortSignal`, no default retries), and **evaluation failure** (`500 AUTHZ_EVALUATION_FAILED`) are strictly distinct | Unit + timeout/abort + external-evaluator error tests |
| `INV-08` | `mandatoryAudit: true` without `onDecision` throws synchronously at construction time; `onDecision` never emits tokens, secrets, cookies, or signatures; `mandatoryAudit: true` fails closed if the audit callback throws | Construction + redaction + mandatory-audit failure tests |
| `INV-09` | Webhook verification produces non-user `WebhookVerificationContext`, enforces HMAC + timestamp + raw-body integrity + multi-secret rotation + optional atomic `ReplayStore.claim()` deduplication inside the replay window | `./webhook` adversarial replay & rotation suite |
| `INV-10` | All 4 mirrored `@nextrush/class` guard denial sites route through one `denyGuardResponse()`; conflicting `@Public`/`@AuthPolicy` on the same target throws fail-closed at decoration time while identical repeats are idempotent | 4-path differential + 5-case inheritance/conflict matrix in `@nextrush/class` |

---

## 8. Detailed Design

### 8.1 Public API / contract

*Proposed* (`packages/identity/auth/src/types.ts`):

```ts
export type AuthScheme = 'session' | 'bearer' | 'api-key' | 'custom';
export type PrincipalKind = 'user' | 'service' | 'api-key' | 'agent' | 'anonymous';

export interface ScopeNode {
  readonly kind: string; // e.g. 'country' | 'region' | 'hospital' | 'ward' | 'school' | 'branch'
  readonly id: string;
}

export interface TenantScope {
  readonly tenantId: string;
  readonly organizationId?: string;
  readonly branchId?: string;
  readonly allowedBranchIds?: readonly string[];
  readonly scopePath?: readonly ScopeNode[];
  readonly residency?: string;
  readonly attributes?: Readonly<Record<string, unknown>>;
}

export interface ActiveScope {
  readonly requested?: Partial<TenantScope>;
  readonly authorized: TenantScope;
  readonly mode: 'single' | 'multi' | 'all-in-parent';
}

export interface AssuranceContext {
  readonly level: number;
  readonly authTime: number;
  readonly methods?: readonly string[];
}

export interface ImpersonationContext {
  readonly actorId: string;
  readonly actorRoles?: readonly string[];
  readonly reason: string;
  readonly startedAt?: number;
  /** Required UTC epoch ms; missing, non-finite, or expired fails closed (401). */
  readonly expiresAt: number;
  /** Deny-by-default unless explicit '*' or mode: 'full'. */
  readonly allowedActions?: readonly string[];
  readonly mode?: 'restricted' | 'full';
}

export interface AuthSubject<
  TClaims extends Readonly<Record<string, unknown>> = Readonly<Record<string, unknown>>,
  TRole extends string = string,
  TPermission extends string = string,
> {
  readonly id: string;
  readonly kind: PrincipalKind;
  readonly provider: string;
  readonly sessionId?: string;
  readonly roles: readonly TRole[];
  readonly permissions: readonly TPermission[];
  readonly entitlements?: readonly string[];
  readonly scope?: TenantScope;
  readonly impersonation?: ImpersonationContext;
  readonly claims: TClaims;
  readonly issuedAt?: number;
  readonly expiresAt?: number;
}

export interface AuthenticatedAuthContext<TSubject extends AuthSubject = AuthSubject> {
  readonly authenticated: true;
  readonly subject: TSubject;
  readonly provider: string;
  readonly scheme: AuthScheme;
  readonly scope: TenantScope | null;
  readonly activeScope: ActiveScope | null;
  readonly assurance?: AssuranceContext;
  readonly purpose?: string;
  readonly authzVersion?: string;
  readonly isImpersonating: boolean;
  readonly actorId: string;
  /** Provider-native payload (NEVER frozen; never serialized into error envelopes). */
  readonly raw?: unknown;
}

export interface UnauthenticatedAuthContext {
  readonly authenticated: false;
  readonly subject: null;
  readonly provider: null;
  readonly scheme: null;
  readonly scope: null;
  readonly activeScope: null;
  readonly isImpersonating: false;
  readonly actorId: null;
}

/** Discriminated union making `{ authenticated: true, subject: null }` a compile-time error. */
export type AuthContext<TSubject extends AuthSubject = AuthSubject> =
  | AuthenticatedAuthContext<TSubject>
  | UnauthenticatedAuthContext;

export interface AuthenticateOptions {
  /**
   * 'required' (default): rejects 'unauthenticated' and 'abstain' with 401; stamps PARSES_IDENTITY | ENFORCES_AUTHN.
   * 'optional': allows 'abstain' as UnauthenticatedAuthContext (stamps PARSES_IDENTITY only),
   *   but STILL rejects 'unauthenticated' (invalid/expired credentials) with 401.
   */
  readonly mode?: 'required' | 'optional';
}

// 1. Authentication Contract
export type AuthResolution<TSubject extends AuthSubject = AuthSubject> =
  | { readonly status: 'authenticated'; readonly subject: TSubject; readonly assurance?: AssuranceContext; readonly raw?: unknown }
  | { readonly status: 'unauthenticated'; readonly reason: string; readonly code?: string; readonly cause?: unknown }
  | { readonly status: 'abstain' };

export interface AuthProvider<TSubject extends AuthSubject = AuthSubject> {
  readonly name: string;
  readonly scheme: AuthScheme;
  canHandle?(ctx: AuthRequestContext): boolean;
  authenticate(ctx: AuthRequestContext): AuthResolution<TSubject> | Promise<AuthResolution<TSubject>>;
}

// 2. Authority Resolution Contract (Optional — live membership/roles/scope, NOT action permission check)
export type AuthorityResolution<
  TRole extends string = string,
  TPermission extends string = string,
> =
  | {
      readonly status: 'active';
      readonly roles: readonly TRole[];
      readonly permissions: readonly TPermission[];
      readonly entitlements?: readonly string[];
      readonly activeScope: ActiveScope;
      readonly authzVersion?: string;
    }
  | { readonly status: 'inactive'; readonly reason?: string; readonly revokedAt?: number }
  | { readonly status: 'not_member'; readonly reason?: string };

export interface AuthorityResolver<
  TSubject extends AuthSubject = AuthSubject,
  TRole extends string = string,
  TPermission extends string = string,
> {
  readonly name: string;
  resolve(
    ctx: AuthRequestContext,
    subject: TSubject,
    requestedScope?: Partial<TenantScope>,
  ): AuthorityResolution<TRole, TPermission> | Promise<AuthorityResolution<TRole, TPermission>>;
}

// 3. Authorization Evaluation Contract (Local callback OR async external provider)
/**
 * Declarative data hint for repository/RLS query pushdown — NEVER a trusted SQL instruction.
 * Applications MUST validate `field` against an explicit allowlist, reject unsupported operators,
 * and never allow a user-supplied predicate to override the authoritative `tenantId` constraint.
 */
export type ScopeConstraint =
  | { readonly kind: 'deny' }
  | { readonly kind: 'all_within_tenant'; readonly tenantId: string }
  | { readonly kind: 'in_branches'; readonly tenantId: string; readonly branchIds: readonly string[] }
  | { readonly kind: 'in_scope_nodes'; readonly tenantId: string; readonly nodeKind: string; readonly nodeIds: readonly string[] }
  | { readonly kind: 'predicate'; readonly tenantId: string; readonly field: string; readonly op: 'eq' | 'in'; readonly value: unknown };

export type AuthorizationDecision =
  | { readonly allow: true; readonly matchedRuleId?: string; readonly constraint?: ScopeConstraint }
  | {
      readonly allow: false;
      readonly code?: string;
      readonly reason?: string;
      readonly matchedRuleId?: string;
      readonly crossTenant?: boolean;
    };

export type AuthorizationEvaluator<
  TSubject extends AuthSubject = AuthSubject,
  TResource = unknown,
> = (input: {
  readonly ctx: AuthRequestContext;
  readonly auth: AuthenticatedAuthContext<TSubject>;
  readonly subject: TSubject;
  readonly resource?: TResource;
  /** Composed from incoming request cancellation and optional AuthorizeOptions.timeoutMs. */
  readonly signal: AbortSignal;
}) => boolean | AuthorizationDecision | Promise<boolean | AuthorizationDecision>;

// 4. Enforcement & Audit Contract
export interface AuthDecisionEvent {
  readonly timestamp: number;
  readonly requestId?: string;
  readonly decision: 'allow' | 'deny';
  readonly reasonCode: string;
  readonly matchedRuleId?: string;
  readonly subjectId: string | null;
  readonly principalKind: PrincipalKind | null;
  readonly actorId: string | null;
  readonly effectiveScope: TenantScope | null;
  readonly action?: string;
  readonly resourceType?: string;
  readonly resourceId?: string;
  readonly purpose?: string;
  readonly evaluationMs: number;
}

export interface AuthorizeOptions<TSubject extends AuthSubject = AuthSubject, TResource = unknown> {
  readonly name?: string;
  readonly action?: string;
  readonly resourceType?: string;
  readonly loadResource?: (
    ctx: AuthRequestContext,
    auth: AuthenticatedAuthContext<TSubject>,
    signal: AbortSignal,
  ) => TResource | Promise<TResource>;
  /** Optional evaluator deadline (ms). Exceeding timeout aborts signal and fails closed with 503 AUTHZ_EVALUATOR_TIMEOUT. No default retries. */
  readonly timeoutMs?: number;
  readonly allowImpersonation?: boolean;
  readonly crossTenantDenialMode?: '403' | '404';
  readonly onDecision?: (event: AuthDecisionEvent) => void | Promise<void>;
  /** When true, requires `onDecision` (throws synchronously at construction time if omitted) and fails closed on audit callback errors. */
  readonly mandatoryAudit?: boolean;
  /** Optional data minimization: omits sensitive business identifiers (`subjectId`, `actorId`, `resourceId`) from emitted events when true. */
  readonly minimizeAuditIdentifiers?: boolean;
}

// Storage-neutral atomic replay protection port for ./webhook (application supplies storage)
export interface ReplayStore {
  /** Returns true on first atomic claim, false if deliveryId was already seen within its window. */
  claim(input: {
    readonly provider: string;
    readonly deliveryId: string;
    readonly expiresAt: number;
  }): boolean | Promise<boolean>;
}

// Dedicated non-user Webhook Contract (./webhook)
export interface WebhookVerificationContext {
  readonly verified: true;
  readonly provider: string;
  readonly scheme: 'webhook-hmac';
  readonly verifiedAt: number;
  readonly timestamp?: number;
  readonly deliveryId?: string;
  readonly keyIndex: number;
}
```

### 8.2 Internal components and responsibilities

1. **`packages/stage-meta/src/symbols.ts`** (`M-00`, done): owns `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY`.
2. **`packages/errors/src/middleware.ts`** (`M-00`, done): `errorHandler({ logMinStatus })`.
3. **`packages/class/src/`** (`M-01`):
   - `@AuthPolicy(policy)` and `@Public()` in `decorators.ts` + `route-doc-metadata.ts`:
     - **Precedence:** `Base Controller -> Child Controller -> Base Method -> Child Method` (following `getControllerMetadata()` prototype merge in `decorators.ts:765-865`).
     - **Conflict handling:** Stacking two conflicting `@AuthPolicy` / `@Public` decorators on the **same** class or method throws a fail-closed `ClassError` at decoration time.
     - **Default policy:** `absent` (AX profile decides whether unauthenticated mutations warn).
     - **Runtime semantics of `@Public()`:** Declares static `authPolicy: 'public'` for AX and opt-in `@nextrush/auth` global/controller `AuthGuard`s; does **not** magically bypass arbitrary third-party `@UseGuard` or middleware.
   - `compileGuards()` (`pipeline-stages.ts`): single `extractGuardSecurityMeta()` reading constructor, `prototype.canActivate`, and instance for `effects`, `securityCapabilities`, and `denyStatus` (`[GUARD_DENY_STATUS_KEY]` -> else `401` if `ENFORCES_AUTHN && !ENFORCES_AUTHZ` -> else `403`).
   - `direct-handler-compiler.ts`: single per-guard loop emitting named `StageKind.GUARD` stages (`MIDDLEWARE_NAME_KEY`, `effects`, `securityCapabilities`); delete dead `continuePreGuardsAsync` in `route-async-helpers.ts`.
   - `route-compiler.ts`: forward both `compiledGuards` and `compiledMiddlewares` effects + `SecurityCapabilities` on the `!lowerToStageIr` path.
   - Shared `denyGuardResponse(ctx, denyStatus, shortCircuit)` across all 4 mirrored sites (`direct-handler-compiler.ts`, `route-async-helpers.ts`, `pipeline-stages.ts`, and `telemetry-stages.ts` capturing `deniedStatus = g.denyStatus` before `break`).
4. **`packages/identity/auth/src/`** (`M-02`–`M-04`):
   - `.` (core): `types.ts`, `context.ts`, `errors.ts`, `provider.ts` (`composeProviders` waterfall + tenant-aware `selectProvider`), `authority.ts` (`resolveAuthority`), `authorize.ts` (`authorize`, `requireRole`, `requirePermission`, `requireScope`, `forbidImpersonation`), `index.ts`.
   - `./class`: thin `createAuthGuard`, `createAuthorityGuard`, `createAuthorizeGuard`, `@CurrentAuth`, `@CurrentScope` (zero duplication — delegates to core functions).
   - `./cls`: opt-in `@nextrush/cls` `AsyncLocalStorage` mirror (`clsStore.run(...)`, fails closed outside active scope).
   - `./better-auth`: `betterAuthProvider(auth, opts?)` (session resolution only -> `AuthContext`) + separate `mountBetterAuth(app, auth, prefix)` (endpoint mounting helper).
   - `./jwks`: Web Crypto `crypto.subtle` JWT/JWKS verifier enforcing signature, strict algorithm allowlist (`RS256`, `ES256`, `EdDSA`; `alg: none` rejected), `iss`, `aud` (string or `string[]`), `exp`, `nbf`, `iat` + optional `maxTokenAgeMs`, configurable `clockSkewSeconds`, JWK `use === 'sig'` / `key_ops` / `alg` compatibility, **rejection of unsupported `crit` JOSE headers** (RFC 7515 §4.1.11), **access-token vs ID-token confusion rejection** (`expectedTokenUse: 'access'`), bounded LRU/TTL single-flight key cache with `kid` rotation and unknown-`kid` handling, plus claim mappers for Keycloak, Okta, Auth0, and Clerk.
   - `./webhook`: Web Crypto constant-time HMAC-SHA256/512 verifier enforcing timestamp validation, replay window, **optional atomic `ReplayStore.claim()` deduplication inside the window**, raw-body integrity, multi-secret rotation (`secrets: readonly string[]`), tagged with `StageKind.GUARD`, `StageEffects.READS_BODY`, and `tagSecurityCapabilities(mw, ['webhook-hmac'])`, returning non-user `WebhookVerificationContext`.
   - `./testing`: `mockAuthProvider`, `mockAuthorityResolver`, `createTestAuthContext`, `asImpersonator`.

### 8.3 Execution / lifecycle flow

1. `authenticate(provider, { mode = 'required' })` calls `provider.authenticate(ctx)` (sync fast-path via `isThenable`). On `'authenticated'`, validates required finite `impersonation.expiresAt` and `reason` (forbidding nested impersonation by default), freezes normalized fields (leaving `raw` untouched), and writes non-enumerable `ctx.state[AUTH_CONTEXT_KEY]`. On `'unauthenticated'`, **always** throws `UnauthorizedError` (`401`) in both `'required'` and `'optional'` modes. On `'abstain'`, `'required'` throws `401` while `'optional'` attaches a frozen `UnauthenticatedAuthContext` (`authenticated: false`) and proceeds (stamping `PARSES_IDENTITY` only).
2. Optional `resolveAuthority(resolver, extractRequestedScope?)` runs live membership check (`'active' | 'inactive' | 'not_member'`), canonically **replaces** (never silently merges) `roles`, `permissions`, `entitlements`, `activeScope`, and `authzVersion` on a new frozen `AuthenticatedAuthContext` via explicit `{ replace: true }`. Fails closed (`403`) on `'inactive'` / `'not_member'`.
3. `authorize(evaluator, options?)` validates `mandatoryAudit` + `onDecision` at construction time, composes `AbortSignal` from request cancellation and optional `timeoutMs`, checks impersonation policy (`allowImpersonation`, `allowedActions` ceiling), runs local callback or async external evaluator (no default retries), distinguishes denial (`allow: false` -> `403` / masked `404`), timeout (`503 AUTHZ_EVALUATOR_TIMEOUT`), and unexpected throw (`500 AUTHZ_EVALUATION_FAILED`), and emits redacted `AuthDecisionEvent` to `onDecision` (failing closed if `mandatoryAudit: true` throws).

### 8.4 Data structures and state ownership

- Request `AuthContext` is owned exclusively by per-request `ctx.state[AUTH_CONTEXT_KEY]`.
- `./jwks` key cache is bounded (`maxEntries`, `ttlMs`) with single-flight fetch deduplication.

### 8.5 Error handling and failure semantics

- Missing/invalid/expired auth or expired impersonation -> `UnauthorizedError` (`401`, `AUTH_*`).
- Inactive/non-member authority or authorization denial -> `ForbiddenError` (`403`, `AUTHZ_*`), or `NotFoundError` (`404`) when `crossTenant && crossTenantDenialMode === '404'` (while `onDecision` still logs `CROSS_TENANT_ACCESS_DENIED`).
- External `AuthorizationEvaluator` deadline exceeded -> `ServiceUnavailableError` (`503`, `AUTHZ_EVALUATOR_TIMEOUT`), aborting `signal` with no default retries.
- Unexpected throw inside `AuthProvider`, `AuthorityResolver`, `AuthorizationEvaluator`, `ReplayStore`, or `mandatoryAudit` hook -> fails closed (`500` via `errorHandler`, `AUTHZ_EVALUATION_FAILED`, never mislabeled as a normal `403` denial).
- Invalid configuration (`mandatoryAudit: true` without `onDecision`) -> throws synchronously at construction time.
- Zero secrets, tokens, cookies, or HMAC signatures ever appear in error envelopes or `AuthDecisionEvent`.

### 8.6 Edge cases and boundaries

- `raw` vendor object with `Proxy` traps or getters never throws during `attachAuthContext()`.
- Multi-guard `@UseGuard(AuthNGuard, UntypedGuard)` emits two distinct named `StageKind.GUARD` stages so `UntypedGuard` is reported by `NR_SEC_OPAQUE_GUARD`.
- Observed routes in `telemetry-stages.ts` capture `deniedStatus = g.denyStatus` before `break` so `401` vs `403` matches unobserved routes.
- Rotating webhook secret (`secrets: [newSecret, oldSecret]`) verifies against active secrets in order using constant-time comparison and reports `keyIndex`.

### 8.7 Usage examples

*Proposed* (Functional — `validatedHandler` is shipped in `@nextrush/validation`, commit `2e8491b4`):

```ts
app.post(
  '/branches/:branchId/students',
  authenticate(betterAuthProvider(auth)),
  resolveAuthority(schoolMembershipAuthority, (ctx) => ({ branchId: ctx.params.branchId })),
  authorize(
    ({ auth, subject, ctx }) =>
      subject.permissions.includes('students:write') &&
      auth.activeScope?.authorized.branchId === ctx.params.branchId,
    { name: 'students:write', crossTenantDenialMode: '404', onDecision: emitAudit },
  ),
  validatedHandler({ body: createStudentSchema }, (ctx, { body }) => {
    const scope = requireActiveScope(ctx);
    ctx.status = 201;
    ctx.json({ branchId: scope.authorized.branchId, body });
  }),
);
```

*Proposed* (Async External Authorization Provider — e.g. Better Auth `hasPermission` or Permit.io):

```ts
app.delete(
  '/records/:id',
  authenticate(jwksProvider({ jwksUri, issuer, audience })),
  authorize(async ({ subject, ctx }) => {
    const allowed = await externalAuthz.check({ subject: subject.id, action: 'record:delete', resource: ctx.params.id });
    return allowed ? { allow: true } : { allow: false, code: 'AUTHZ_POLICY_DENIED', crossTenant: true };
  }, { crossTenantDenialMode: '404', allowImpersonation: false }),
  handler,
);
```

*Proposed* (Class):

```ts
@Controller('/branches/:branchId/students')
@AuthPolicy('authorized')
class StudentController {
  @Post()
  @UseGuard(AuthGuard, MembershipGuard, WriteStudentGuard)
  create(@CurrentAuth() auth: AuthContext) {
    return { actorId: auth.actorId, branchId: auth.activeScope?.authorized.branchId };
  }

  @Get('/health')
  @Public()
  health() {
    return { ok: true };
  }
}
```

### 8.8 Resource and performance considerations

- Sync providers, sync authority resolvers, and sync authorization callbacks avoid intermediate Promise allocations via `isThenable` from `@nextrush/http-codec/thenable`.
- Compile-time guard metadata extraction runs once at route registration (`O(G)`), making request-time `denyStatus` `O(1)`.

### 8.9 Algorithm and complexity assessment (when relevant)

- Guard metadata extraction: `O(G)` at compile time; `O(1)` per request.
- Hierarchical `TenantScope` / `scopePath` matching: `O(D)` where `D` is depth (typically `<= 8`).
- `./jwks` lookup: `O(1)` bounded Map with single-flight deduplication on cache miss / unknown `kid`.

### 8.10 Architecture and design anti-pattern review (when relevant)

- Avoided **IAM reinvention** (no password/session/API-key/ReBAC/cache engine in `@nextrush/auth`).
- Avoided **Conflated authority vs permission** (`AuthorityResolver` resolves live membership/scope; `authorize()` evaluates action permissions).
- Avoided **Conflated Better Auth concerns** (session provider vs endpoint mounting).
- Avoided **Webhook-as-user confusion** (dedicated `WebhookVerificationContext`).
- Avoided **Mirrored-twin drift** (all 4 `@nextrush/class` guard denial sites share `denyGuardResponse()`).

### 8.11 Determinism and execution semantics (when relevant)

Provider waterfall order, `@Public`/`@AuthPolicy` inheritance (`Base Controller -> Child Controller -> Base Method -> Child Method`), and fail-closed conflict detection are 100% deterministic.

### 8.12 Data consistency and distributed behaviour (when relevant)

`@nextrush/auth` is stateless per request; live revocation consistency is delegated to `AuthorityResolver` (`authzVersion` / DB / IdP lookup), and `./jwks` handles key rotation via single-flight refresh with bounded TTL.

---

## 9. Alternatives Considered

### 9.1 Full-featured IAM / Policy Engine inside `@nextrush/auth` (v0.3 draft)

Rejected: Duplicated Better Auth (`apiKey`, RBAC DB) and Permit.io/Keycloak (ReBAC graphs, distributed decision caches, shadow canary rollout), inflating maintenance burden outside a web framework's job.

### 9.2 Auth helpers inside `@nextrush/core`

Rejected: `class-di` has only `3 B` of headroom (`250,997 / 251,000 B`), and core must stay domain-agnostic.

### 9.3 Status quo / do nothing

Rejected: Leaves 5 verified `@nextrush/class` guard/AX bugs open and forces multi-tenant SaaS apps to maintain ad-hoc opaque auth wrappers.

---

## 10. Rejected Ideas

| Idea | Reason Rejected |
|---|---|
| Store `AUTH_CONTEXT_KEY` on `ctx[AUTH_CONTEXT_KEY]` | `LazyGuardContext` wraps `_ctx` privately and only exposes `state`. |
| Deep-freeze `AuthContext.raw` | Throws `TypeError` on vendor `Proxy`/getter/private-slot objects. |
| Treat webhooks as normal user `AuthSubject` | Breaks user/machine principal boundaries and audit trails. |
| Arbitrary 50–100 LOC cap on adapters | Correctness, key rotation, replay protection, and testability take priority over line count. |
| Claim AX proves business-logic authorization correctness | False security guarantee (`authorize(() => true)` has metadata without real checks). |

---

## 11. Risks & Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| `class-di` crosses `251,000 B` during `M-01` | Medium | Medium | Delete dead `continuePreGuardsAsync` and share `denyGuardResponse()` first; if readable security code legitimately needs `+1–3 KB`, record measured bump in `ADR-0049` rather than code-golfing security paths. |
| L1 `node:*` import leaks into `@nextrush/auth` | Low | High | Register `'packages/identity/auth/src'` in `PORTABLE_DIRS` (`scripts/validate-v5-invariants.ts`). |
| JWKS thundering herd or `alg: none` bypass | Low | Critical | Strict algorithm allowlist, mandatory `iss`/`aud`/`exp`/`nbf`, single-flight bounded cache, adversarial JWT tests. |
| Developers misunderstand `@Public()` as bypassing custom `@UseGuard` | Medium | High | Explicit contract in RFC, ADR, `packages/class/README.md`, and `skills/nextrush-auth/SKILL.md`, plus conflict-throw tests. |

### 11.1 Failure analysis

- `AuthProvider`, `AuthorityResolver`, `AuthorizationEvaluator`, or `mandatoryAudit` throws -> fails closed (`500` via `errorHandler`, never falls through or returns `allow`).
- Unknown `kid` in `./jwks` -> triggers at most one single-flight JWKS refresh (rate-limited by cooldown) before rejecting `401`.

---

## 12. Backward Compatibility & Migration

### 12.1 Compatibility assessment

Fully **non-breaking** across all existing packages.

### 12.2 Legacy and deprecated behaviour

- `@nextrush/core` `createGuard()` remains untouched (`void`-throw and boolean predicates both supported).
- Untagged and AuthZ `@UseGuard` implementations continue returning `403`.

### 12.3 Compatibility strategy

Additive exports, opt-in `logMinStatus` (default `undefined`), and opt-in `@nextrush/auth` + `nextrush/auth`.

### 12.4 Upgrade, downgrade, and version-skew behaviour

Minor prerelease additions; downgrading removes only newly opted-in APIs.

### 12.5 Migration safety (when data or state changes)

Not applicable — no persistent storage or wire-format migration.

### 12.6 Breaking-change approval gate

Not applicable — no breaking change is proposed.

---

## 13. Cross-Cutting Concerns

### 13.1 Security and privacy

Fail-closed defaults across all 4 contracts; constant-time HMAC verification; strict JWT algorithm allowlist (`RS256`/`ES256`/`EdDSA`); mandatory `iss`/`aud`/`exp`/`nbf`; timestamp + replay protection + secret rotation on webhooks; impersonation expiry + nested prohibition + deny-by-default `allowedActions`; redacted `onDecision` audit events; anti-enumeration `404` masking option.

### 13.2 Reliability and concurrency

Zero module-level mutable request state; immutable frozen normalized `AuthContext`; explicit `{ replace: true }`; opt-in CLS isolation; single-flight bounded JWKS cache.

### 13.3 Performance and scalability

Sync fast-paths (`isThenable`) allocate zero intermediate Promises; compile-time guard security extraction keeps per-request overhead `O(1)`.

### 13.4 Runtime, portability and dependencies

Pure L1 Web-standard ESM (`crypto.subtle`, `Headers`, `TextEncoder`); Node `>=24`, Bun, Deno, and Workers compatible; zero third-party runtime dependencies at root (`better-auth` is optional `peerDependency`).

### 13.5 Observability and operability

Per-guard `MIDDLEWARE_NAME_KEY`, `StageEffects`, and `SecurityCapabilities` surface exact culprit names in `ax.trace()` and accurate declared coverage in `ax.doctor()` / `ax.matrix()`. `errorHandler({ logMinStatus: 500 })` eliminates `4xx` log noise.

### 13.6 Dependency and supply-chain impact (when relevant)

Zero new third-party runtime dependencies (`better-auth` is strictly optional peer).

### 13.7 Accessibility, usability, and developer experience (when relevant)

Machine-readable `AUTH_*` / `AUTHZ_*` error codes with `.fix` guidance; standalone `skills/nextrush-auth/SKILL.md` so agents load auth patterns on demand without bloating core skills.

---

## 14. Success Metrics

### 14.1 Outcome measures

- `@nextrush/core` bundle delta = `0 B`.
- All 5 `@nextrush/class` gaps (`G1–G5`) closed across all 4 mirrored guard execution paths.
- `0` `NR_SEC_OPAQUE_GUARD` warnings on routes protected by `@nextrush/auth` in both Functional and Class tracks.
- `100%` differential parity (status, error `.code`, `AuthContext`, `ax.analyzeSecurityPolicy()`) between Functional and Class tracks.

### 14.2 Benchmark protocol (when relevant)

Bundle and cold-start route-table gates verified via `pnpm validate:bundle-size --json` at every milestone.

### 14.3 Operational objectives (when relevant)

`errorHandler({ logMinStatus: 500 })` suppresses `100%` of expected `4xx` logs while retaining `100%` of `5xx` logs (verified in `M-00`).

---

## 15. Implementation Plan & Testing

### Agent execution contract

Execute milestones strictly in order (`M-00` -> `M-05`), executing `M-01` independently before `M-02`. Every milestone follows `RED -> GREEN -> Refactor -> Attack` TDD, updates §15 and the Progress Tracker upon completion, and passes all listed exit conditions before moving on.

### 15.1 Milestones

| ID | Milestone | Status | Exit Condition & Evidence |
|---|---|---|---|
| `M-00` | Phase 0: RFC-063 v2.0, ADR-0049 v2.0, canonical symbols (`@nextrush/stage-meta`), `errorHandler({ logMinStatus })` | ✅ Done | `stage-meta` (`9/9` files), `errors` (`26/26` files, `317` tests incl. seeded `fast-check`), `typecheck` (`0` errors), `oxlint` (`0` warnings/errors), `validate:v5-invariants`, `validate:ax-errors`, `validate:doc-links`, `validate:bundle-size` (`core-only: 138,981 B`, `class-di: 250,997 B`). |
| `M-01` | Phase 1: `@nextrush/class` all 5 guard/AX parity fixes (`G1–G5`) | ✅ Done | Commits `8ac343c4`, `dfdaf481`: `@AuthPolicy`/`@Public`, `GuardUnauthorizedError`, constructor/prototype/instance `StageEffects` + `SecurityCapabilities`, per-guard named stages, `denyGuardResponse()` across all 4 mirrored sites, telemetry-observed route effects/caps, and `guard-ax-parity.test.ts`. |
| `M-02` | Phase 2: `@nextrush/auth` core (4 separated contracts + security invariants) | ✅ Done | Commits `3aafe4a9`, `b9826c33`: pure L1 `packages/identity/auth` (`createAuth`, `authenticate`, `composeProviders`, `resolveAuthority`, `authorize`, `validateScopeConstraints`, `buildScopedFilter`, `onDecision` + construction-validated `mandatoryAudit`, `./testing`); L2-J2 P1/P2 security and contract findings resolved. |
| `M-03` | Phase 3: `@nextrush/auth/class` & `./cls` track symmetry | ✅ Done | Commit `55241e12`: `./class` (`createClassAuthGuard`, `createAuthGuard`, `createAuthorityGuard`, `createAuthorizeGuard`, `CurrentAuth`, `CurrentScope`), `./cls` (`createAuthClsStore`, `authClsMiddleware`), `class-track-parity.test.ts`, and `cls-concurrency-isolation.test.ts`. |
| `M-04` | Phase 4: Production adapters (`./better-auth`, `./jwks`, `./webhook`) + optional `nextrush/auth` subpath | ✅ Done | Commits `4581eef7`, `a714a48d`: `./better-auth` (session vs `mountBetterAuth` with `trustProxy: false` default and URL hygiene), `./jwks` (Web Crypto, `minRefreshIntervalMs` cooldown, `expectedTokenUse` ID-token confusion check, `crit` rejection, 4 claim mappers), `./webhook` (constant-time HMAC, `ReplayStore.claim()`, secret rotation, non-user `WebhookVerificationContext`), and optional `nextrush/auth` peer subpath (`AUTH_PEER_MISSING`). |
| `M-05` | Phase 5: Dedicated `skills/nextrush-auth/SKILL.md`, docs, manifests, full workspace & CodeQL gate | ✅ Done | `packages/identity/auth/{README,ARCHITECTURE}.md`, `skills/nextrush-auth/SKILL.md` + cross-links in `skills/nextrush*/SKILL.md`, `packages/class/README.md`, public-package counts (`47` -> `48`, `39` -> `40`), engineering journey entry, and `.changeset/decoupled-identity-auth-and-class-guard-parity.md`. Doc links, ASCII check, and `validate:v5-invariants` verified locally (full workspace/CodeQL release gate runs at coordinator integration). |

### 15.2 Delivery sequence

`M-00` (foundation, done) -> `M-01` (`@nextrush/class` `G1–G5`) -> `M-02` (`@nextrush/auth` 4 core contracts) -> `M-03` (`./class` & `./cls` parity) -> `M-04` (`./better-auth`, `./jwks`, `./webhook` + `nextrush/auth`) -> `M-05` (dedicated skill, docs, CodeQL).

### 15.3 Testing and verification strategy

- Unit + integration tests per package (`vitest`).
- Seeded `fast-check` property tests: `logMinStatus`, `AuthContext` immutability + proxy/getter `raw`, `abstain` vs `unauthenticated`, multi-tenant revocation (`Tenant A 200` vs `Tenant B 403` on same token), cross-tenant anti-enumeration (`404` + audit `CROSS_TENANT_ACCESS_DENIED`), scope-switcher tampering, impersonation expiry/nested/ceiling, and `mandatoryAudit` fail-closed.
- Adversarial JWT (`alg: none`, wrong `iss`/`aud`, expired `exp`/`nbf`, unknown `kid` rotation) and webhook (tampered body, stale timestamp, replay, rotated secret) suites.
- Differential Functional-vs-Class parity suite and 50-request concurrent CLS storm test.

### 15.4 Backward-compatibility and regression test plan

- Existing `packages/core/src/__tests__/create-guard.test.ts` and `packages/errors/src/__tests__/middleware.test.ts` remain green unmodified.
- Regression tests verify untagged `@UseGuard` returns `403`, `errorHandler()` without `logMinStatus` logs unconditionally, and `@Public()` does not silently bypass custom non-auth `@UseGuard`s.

### 15.5 Rollout, release, and adoption plan (when relevant)

Ship under `5.0.0-beta.*` via Changesets after `M-05` passes all workspace gates and `pnpm security:codeql`.

### 15.6 Verification coverage and completion gate

```bash
pnpm validate:v5-invariants
pnpm validate:architecture-boundaries
pnpm validate:manifest-composition
pnpm validate:package-registry
pnpm validate:ax-errors
pnpm validate:security-hygiene
pnpm validate:bundle-size --json
pnpm validate:doc-links
pnpm validate:bins
pnpm security:codeql
```

### 15.7 Agent handoff and execution record

- **2026-12-29 (`M-00`):** Added `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` to `packages/stage-meta/src/symbols.ts`; implemented `errorHandler({ logMinStatus })` in `packages/errors/src/middleware.ts` via RED-GREEN TDD; finalized clean-slate `RFC-063` v2.0 and `ADR-0049` v2.0. Next action: begin `M-01`.

---

## 16. Rollback & Recovery

Each milestone lands as an atomic commit. Reverting any milestone cleanly restores the prior state with zero data migration or core impact.

---

## 17. Pre-Auth Multi-Tenancy Layer (`@nextrush/tenancy`, v2.2) & Future Work

> [!NOTE]
> **Superseded by [`RFC-064`](064-multi-tenant-architecture.md):** The pre-release `@nextrush/tenancy` specification and nested scoped-role binding contract originally drafted in this section have graduated into dedicated **RFC-064** (Architecture Freeze v1.0). Section 17 is preserved below as historical context.

### 17.1 Two-Stage Multi-Tenant Boundary

Multi-tenant SaaS applications separate two orthogonal concerns that must stay loosely coupled:

1. **Stage 1 — Pre-Auth Tenant Resolution (`@nextrush/tenancy`, L3):** Answers *"which tenant owns this incoming HTTP request?"* before authentication runs (public white-label storefronts, tenant-branded login pages, custom domains, per-tenant rate limiting, cache key namespacing). Stores a deeply frozen `Tenant<TData>` at `ctx.state[TENANT_CONTEXT_KEY]`.
2. **Stage 2 — Post-Auth Membership Verification (`@nextrush/auth`, L3):** Answers *"is this authenticated principal an active member of the requested tenant?"*. `resolveAuthority()` uses the ambient tenant as the untrusted `requested` hint.

The two packages share only L1 contracts and do not depend on each other at runtime.

### 17.2 L1 Tenant Model and Binding Invariant

`@nextrush/types` owns the pure types. `TData` has no `Record<string, unknown>` constraint, so interface types are accepted.

```ts
interface ScopeNode<K extends string = string> { readonly kind: K; readonly id: string }
interface TenantScopePath<K extends string = string> { readonly tenantId: string; readonly path: readonly ScopeNode<K>[] }
interface Tenant<TData = Record<string, unknown>, K extends string = string> {
  readonly tenantId: string;
  readonly path: readonly ScopeNode<K>[];
  readonly data: Readonly<TData>;
  readonly source: string;
}
type TenantContext<TData = Record<string, unknown>, K extends string = string> = Tenant<TData, K>;
```

`path` is an ordered list of application-named `ScopeNode`s (for example `[{ kind: 'org', id: 'o1' }, { kind: 'branch', id: 'b7' }]`). The tenant model has no fixed `orgId`/`branchId`/`workspaceId` fields and no built-in lifecycle status.

`@nextrush/stage-meta` owns `TENANT_CONTEXT_KEY` and the single binding implementation:

- `readAmbientTenantBinding(state)` reads only an own `TENANT_CONTEXT_KEY` property with validated own fields (`tenantId` + bounded `path` nodes) and returns `{ tenantId, path }`. A present but unreadable slot fails closed.
- `checkTenantAuthScopeBinding(ambient, authScope)` reports `tenant_mismatch` when the tenant IDs differ, `path_mismatch` when both paths are non-empty and neither is a prefix of the other (or when legacy `orgId`/`branchId`/`workspaceId` restrictions conflict with `ambient.path`), and `invalid_scope` when `authScope` has a non-string `tenantId` or invalid `path`.

**Invariant:** an ambient tenant and an authenticated scope on the same request must agree, whichever is established first.

| Setup | Enforcing side |
|---|---|
| `auth.protect()` / `auth.optional()` with `authority` | `@nextrush/auth` checks the canonical scope returned by the resolver |
| `auth.protect()` / `auth.optional()` without `authority` | `@nextrush/auth` checks the provider-supplied `auth.scope` |
| Standalone `authenticate()`, `authorize()`, or `setAuth()` | `@nextrush/auth` checks `auth.scope` against the ambient tenant |
| Partial `extractRequestedScope` (returns `undefined` or omits `tenantId`) | `@nextrush/auth` still enforces the ambient `tenantId` |
| Authority reused from an earlier `auth.optional()` or router guard | `@nextrush/auth` rechecks the reused scope |
| Auth mounted before tenancy | `@nextrush/tenancy` checks the existing `AUTH_CONTEXT_KEY` scope (including legacy fields) before storing the tenant |

`@nextrush/auth` fails with `403 AUTHZ_SCOPE_DENIED`, or `404 NOT_FOUND` under `crossTenantDenialMode: '404'`. `@nextrush/tenancy` fails with `403 TENANT_AUTH_MISMATCH`, or `404 NOT_FOUND` under `denyMode: '404'`. The only opt-out is `allowCrossTenantAmbient: true` on `ResolveAuthorityOptions`, `AuthProtectOptions`, `AuthOptionalOptions`, `AuthenticateOptions`, `AuthorizeOptions`, and `SetAuthOptions`, for explicit cross-tenant admin routes. It disables only the `@nextrush/auth` check, so tenancy must run once, before auth, on those routes.

`TenantScope` in `@nextrush/auth` gains an additive `path?: readonly ScopeNode[]` and keeps its existing fields. `normalizeScope()` rejects unknown and inherited scope keys; `requireScope()` enforces one-way ancestor containment (`grant` equal to or ancestor of `target`) and requires `tenantId` alongside `path`; `buildScopedFilter()` accepts `pathFieldMap` to anchor `path` nodes into query filters.

### 17.3 `@nextrush/tenancy` Package Contract (Shape C)

- **Portability and boundary:** Zero `node:*`, `process`, `Buffer`, `Deno`, or `Bun` imports (enforced by `PORTABLE_DIRS` in `validate:v5-invariants`). No database or ORM helpers; RLS, ORM transactions, and per-tenant pools stay in application code. The optional `nextrush/tenancy` peer subpath re-exports the root API and stays out of the `nextrush` root bundle.
- **Root exports:** `TENANT_CONTEXT_KEY`, `TenantError`, `isTenantError`, `createTenancy`, `fromSubdomain`, `fromCustomDomain`, `fromPath`, `fromHeader`, `firstOf`, `composite`, `tenantKey`, `getTenant`, `requireTenant`.
- **Factory:** `createTenancy<TData>({ select, resolve, schema?, admit?, cache?, coalesce?, timeoutMs?, denyMode?, skip?, onEvent? })`.
- **Selectors:** A `TenantSelector` maps a `TenantRequest` to `TenantRef { source, value, sub? }` or `undefined`. `firstOf()` returns the first match and requires unique selector names. `composite(primary, children)` attaches child `ScopeNode` hints as `ref.sub`. Host parsing checks ASCII before lowercasing, ignores canonical IPv4/bracketed-IPv6 literals (returning `undefined` so IP health checks do not 400), rejects non-canonical IP encodings and invalid DNS labels, and fails closed with `400 TENANT_INVALID_IDENTIFIER` on malformed hosts. Invalid selector configuration throws `TENANT_CONFIG_INVALID` at construction.
- **Resolution:** `resolve(ref, signal)` is required and returns `{ status: 'ok', tenantId, path?, data }`, `{ status: 'not_found' }`, or `{ status: 'denied', code, httpStatus?, message? }`.
- **`schema`:** Any Standard Schema v1 validator, run through `@nextrush/schema` once per cache miss inside the timeout budget (and re-validated when restoring entries from an external custom `TenantCacheStore`). Invalid `data`, `tenantId`, or `path` produces an unexposed `500 TENANT_INVALID_RECORD`.
- **`admit(tenant, req)`:** Runs on every request, including cache hits, and returns `true` or `{ allow: false, code, httpStatus?, message? }` (trials, maintenance `503`, IP allowlists, region checks).
- **`denyMode`:** `'403'` (default) maps `not_found` to `404 TENANT_NOT_FOUND` and denials to their `httpStatus` (default `403`) and `code`. `'404'` returns a byte-identical generic `NotFoundError` (`code: 'NOT_FOUND'`) for `not_found`, `denied`, `admit` denials, and cross-tenant auth mismatches. `onEvent` receives the internal reason.
- **Cache and resilience:** `cache` accepts `{ ttlMs, negativeTtlMs?, maxEntries?, maxInFlight? }` or a custom `TenantCacheStore<TData>`. Cache and in-flight keys frame `(source, value, sub)`. `invalidate(tenantId?)` advances a generation counter so an earlier in-flight lookup cannot repopulate the cache. Excess distinct misses fail with `503 TENANT_RESOLVER_OVERLOADED`; timeouts fail with `503 TENANT_RESOLVER_TIMEOUT`. `coalesce` defaults to `true` and can be disabled for `workerd` cross-request I/O isolation.
- **Instance API:** `middleware({ optional? })`, `resolve(ref, signal?)` for background jobs and webhooks (same lookup, `schema`, and cache; `admit` does not run), instance-scoped `get(ctx)` / `require(ctx)`, and `invalidate(tenantId?)`. In optional mode only an absent selector result continues without a tenant; a supplied but unknown or denied tenant fails closed. `require()` without mounted middleware throws `500 TENANT_NOT_MOUNTED`. String `skip` rules match an exact path; a trailing `/*` opts in to descendants.
- **Keys:** `tenantKey(tenantId, namespace, key)` produces length-prefixed `t:<len>:<tenantId>:<len>:<namespace>:<key>`.

### 17.4 Subpaths

- **`@nextrush/tenancy/class`:** `createTenantGuard` and `CurrentTenant`. The primary path is `@UseMiddleware(tenancy.middleware())` with `@CurrentTenant()`. `LazyGuardContext` in `@nextrush/class` forwards `raw` and `ip` so `createTenantGuard` sees the same host and client IP.
- **`@nextrush/tenancy/cls`:** `createTenantClsStore` and `tenantClsMiddleware`. The store holds the request carrier and reads the tenant through it on access, so a tenant resolved by later route-level middleware or a guard is visible. `store.run(tenant, fn)` binds an explicit tenant for background jobs. Requires `AsyncLocalStorage` (Bun, Node >= 24, Deno).
- **`@nextrush/tenancy/testing`:** `createTestTenant`.

### 17.5 Rejected Pre-Release Design

An unpublished prototype was replaced before release. Removed: `rateLimitKey` (X-Forwarded-For bypass), `postgresRlsSetter`, `withTenantTx`, `assertTenantMatch` (database coupling), `RequireTenantGuard`, `mockTenantResolver`, `hasTenant`, public `setTenant`, `composeExtractors`, `TenantStatus`, fixed hierarchy fields, and 11 exported error factories. The prototype's rule that an explicit `extractRequestedScope` overrides the ambient tenant was rejected because it allowed auth and tenancy to disagree on one request.

### 17.6 Remaining Future Work

- Optional opt-in `"sideEffects": false` scale subpaths if real consumer demand proves they belong in the framework rather than app/IdP code: `@nextrush/auth/scope` (hierarchical `scopePath` & `ScopeConstraint` builders), `@nextrush/auth/audit` (buffered audit sinks).
- First-class provider adapter if a standalone NextRush identity library is built in the future (implements `AuthProvider` with zero changes to `@nextrush/auth`).

---

## 18. Open Questions

| ID | Question | Owner | Target Milestone |
|---|---|---|---|
| `OQ-01` | Resolved (`2026-12-29`): **Yes** — expose optional `nextrush/auth` peer subpath (`0 B` root impact) in `M-04`. | Project maintainer | Resolved |
| `OQ-02` | Resolved (`2026-12-29`): **Yes** — create dedicated standalone `skills/nextrush-auth/SKILL.md` in `M-05`. | Project maintainer | Resolved |

---

## 19. Decisions Log

| Date | Decision | Reference |
|---|---|---|
| `2026-12-29` | Adopted thin, high-integrity 4-contract `@nextrush/auth` architecture (zero IAM duplication), strict JWKS/webhook security, honest AX capability boundary, and explicit `@Public`/`@AuthPolicy` semantics. | [ADR-0049](../../adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md) (v2.0) |
| `2026-12-31` | Extended RFC-063 in place (v2.2) with standalone L3 `@nextrush/tenancy` (plus optional `nextrush/tenancy`), L1 `TENANT_CONTEXT_KEY` + `TenantContext`, and zero-glue auto-read in `@nextrush/auth`'s `resolveAuthority()` (Issue `#178`). | [ADR-0050](../../adr/package-governance/ADR-0050-five-layer-independent-package-architecture.md) |
| `2026-12-31` | Adopted the Shape C tenancy contract before first release: `Tenant<TData>` with `ScopeNode[]` paths, required `resolve`, Standard Schema `schema`, per-request `admit`, `denyMode` masking, read-through CLS, and no database helpers (§17.3–§17.5). | [ADR-0044](../../adr/governance/ADR-0044-v5-hardened-product-call-register.md) (Call 2, `v4`) |
| `2026-12-31` | Made tenant/auth scope agreement an L1 invariant in `@nextrush/stage-meta`, enforced by both packages in every mount order and authority setup. Supersedes explicit `extractRequestedScope` override; opt-out is `allowCrossTenantAmbient: true` (§17.2). | `packages/stage-meta/src/tenancy-binding.ts` |

### 19.1 Final decision record

Approved by project maintainer on `2026-12-29`; `M-00` verified complete; cleared to execute `M-01` through `M-05`.

---

## 20. References

### Repository sources
- [packages/stage-meta/src/symbols.ts](../../../packages/stage-meta/src/symbols.ts)
- [packages/stage-meta/src/auth-policy.ts](../../../packages/stage-meta/src/auth-policy.ts)
- [packages/errors/src/middleware.ts](../../../packages/errors/src/middleware.ts)
- [packages/core/src/guard.ts](../../../packages/core/src/guard.ts)
- [packages/class/src/decorators.ts](../../../packages/class/src/decorators.ts)
- [packages/class/src/guard-context.ts](../../../packages/class/src/guard-context.ts)
- [packages/class/src/pipeline-stages.ts](../../../packages/class/src/pipeline-stages.ts)
- [packages/class/src/direct-handler-compiler.ts](../../../packages/class/src/direct-handler-compiler.ts)
- [packages/class/src/route-compiler.ts](../../../packages/class/src/route-compiler.ts)
- [packages/class/src/route-async-helpers.ts](../../../packages/class/src/route-async-helpers.ts)
- [packages/class/src/telemetry-stages.ts](../../../packages/class/src/telemetry-stages.ts)

### Related engineering records
- [ADR-0049](../../adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md)
- [RFC-060](060-ir-platform-lock.md)
- [ADR-0047](../../adr/framework-composition/ADR-0047-monotone-plan-builder-and-frozen-manifest.md)

### External specifications and prior art
- Better Auth (`organization`, `teams`, `admin`, `apiKey`, `hasPermission`, Web Standard handler)
- Keycloak (Organizations, Authorization Services, FGAP)
- OIDC / JWKS (RFC 7517, RFC 7519)

### Verification artefacts
- `pnpm --filter @nextrush/stage-meta test` (`9/9` files pass)
- `pnpm --filter @nextrush/errors test` (`26/26` files, `317/317` tests pass)
- `pnpm validate:v5-invariants`, `pnpm validate:ax-errors`, `pnpm validate:doc-links`, `pnpm validate:bundle-size --json`
