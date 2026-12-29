# Design: Decoupled Multi-Tenant `@nextrush/auth` (`packages/identity/auth`) & `@nextrush/class` Guard/AX Parity

Governing records: [RFC-063 v2.1](../../../docs/RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md) · [ADR-0049 v2.1](../../../docs/adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md).

## Context

- `M-00` (Phase 0) is already committed locally (`4176dea4`): `AUTH_CONTEXT_KEY` and `GUARD_DENY_STATUS_KEY` exist in `packages/stage-meta/src/symbols.ts`, and `errorHandler({ logMinStatus })` is implemented and verified in `packages/errors/src/middleware.ts`.
- `class-di` sits at `250,997 / 251,000 B` (`3 B` headroom); `@nextrush/core` must add `0 B`.
- `LazyGuardContext` (`packages/class/src/guard-context.ts:5-68`) hides `_ctx` privately and exposes only `state`.
- `getControllerMetadata()` (`packages/class/src/decorators.ts:765-865`) merges controller prototype chains from base to child (`chain.reverse()`).
- `@nextrush/class` guard denial (`403`) is mirrored across 4 files: `direct-handler-compiler.ts`, `route-async-helpers.ts`, `pipeline-stages.ts`, and `telemetry-stages.ts`.
- Workspace grouping convention in `pnpm-workspace.yaml` uses domain family globs (`packages/middleware/*`, `packages/adapters/*`, `packages/interop/*`); this change introduces `packages/identity/*` with `@nextrush/auth` at `packages/identity/auth`.

## Goals / Non-Goals

**Goals:**
1. Close all 5 verified `@nextrush/class` guard/AX parity defects (`G1–G5`) cleanly across all 4 mirrored execution paths with exact `@Public`/`@AuthPolicy` inheritance and conflict semantics.
2. Ship `@nextrush/auth` at `packages/identity/auth` as a pure L1 (`sideEffects: false`, zero external runtime deps at root) 4-contract framework integration and enforcement layer (`AuthProvider`, optional `AuthorityResolver`, `AuthorizationEvaluator`, Enforcement).
3. Achieve 100% Functional/Class/AX symmetry without `@nextrush/class` importing `@nextrush/auth` and with `0 B` added to `@nextrush/core`.
4. Harden against JavaScript/TypeScript and protocol vulnerabilities (prototype pollution, Proxy/getter traps, `alg: none`, `crit` headers, ID-token confusion, webhook replay inside window, fallback downgrade, hung external evaluator, cross-request CLS leakage).
5. Deliver optional `nextrush/auth` peer subpath (`0 B` root delta) and standalone `skills/nextrush-auth/SKILL.md`.

**Non-Goals:**
- Rebuilding IdP/IAM infrastructure owned by Better Auth, Keycloak, Okta, Auth0, Clerk, or Permit.io/OPA (no login UI, password/session/org/API-key DBs, ReBAC graph engine, distributed decision cache, or shadow canary rollout engine).
- Coupling any ORM or SQL query builder into `@nextrush/auth`.

---

## Execution Path & Package Boundaries

### End-to-End Request Execution Trace

```text
Incoming Request
  │
  ▼
1. authenticate(provider, { mode })               [StageKind.GUARD, PARSES_IDENTITY | (ENFORCES_AUTHN if required)]
   ├─ Sync fast-path via isThenable (0 Promise alloc on sync providers)
   ├─ composeProviders(): 'abstain' -> next; 'unauthenticated' -> 401 IMMEDIATELY (no fallback!)
   ├─ Validate ImpersonationContext (finite expiresAt, non-empty reason, no nested impersonation)
   ├─ Sanitize claims (null-prototype copy stripping __proto__/constructor/prototype via Object.hasOwn)
   ├─ Deep-freeze normalized fields ONLY (NEVER freeze vendor `raw`!)
   └─ Object.defineProperty(ctx.state, AUTH_CONTEXT_KEY, { value: authCtx, enumerable: false, configurable: true })
  │
  ▼
2. resolveAuthority(resolver, extractRequested?)  [Optional, StageKind.GUARD, PARSES_IDENTITY]
   ├─ Extracts untrusted `requested` scope hint; calls resolver.resolve(ctx, subject, requested)
   ├─ 'inactive' | 'not_member' -> 403 fail-closed (AUTHZ_MEMBERSHIP_INACTIVE / AUTHZ_NOT_MEMBER)
   └─ 'active' -> canonically REPLACES roles, permissions, entitlements, activeScope, authzVersion
      via attachAuthContext(ctx, nextAuth, { replace: true }) (never silently merges stale token perms)
  │
  ▼
3. authorize(evaluator, options?)                 [StageKind.GUARD, ENFORCES_AUTHZ]
   ├─ Construction-time guard: mandatoryAudit: true without onDecision -> throws synchronously
   ├─ Enforces allowImpersonation & deny-by-default allowedActions intersection ceiling
   ├─ Composes AbortSignal from incoming ctx signal + optional timeoutMs (AbortController + clearTimeout in finally)
   ├─ Runs local callback OR async external evaluator (0 default retries)
   ├─ Timeout -> abort signal -> 503 AUTHZ_EVALUATOR_TIMEOUT (ServiceUnavailableError)
   ├─ Thrown error -> 500 AUTHZ_EVALUATION_FAILED (distinct from 403 denial!)
   ├─ Emit redacted AuthDecisionEvent to onDecision (mandatoryAudit: true error -> 500 fail-closed)
   └─ allow: false -> 404 (if crossTenant && crossTenantDenialMode === '404') else 403 ForbiddenError
  │
  ▼
4. Handler (Functional `requireAuth(ctx)` / Class `@CurrentAuth()`)
   └─ Reads non-enumerable ctx.state[AUTH_CONTEXT_KEY] (identical across Context, RouteContext, LazyGuardContext)
  │
  ▼
5. errorHandler({ logMinStatus })                 [@nextrush/errors, M-00 done]
   └─ Emits nextrush.error.v1 envelope (0 secret leakage) and suppresses logs below logMinStatus
```

### Modular Chunk Layout (`packages/identity/auth/src/`)

Every file is a small, single-responsibility, tree-shakeable ESM chunk (`"sideEffects": false`):

| Subpath | Source Files | Responsibility | External Deps |
|---|---|---|---|
| `.` | `types.ts`, `errors.ts`, `context.ts`, `provider.ts`, `authority.ts`, `authorize.ts`, `helpers.ts`, `facade.ts`, `index.ts` | 4 core contracts, discriminated-union `AuthContext` + `AuthenticatedAuth` alias, `getAuth(ctx)`/`requireAuth(ctx)`, claim sanitizer, `composeProviders`, `resolveAuthority`, `authorize` (object or function form), `createAuth` progressive-disclosure facade, `requireRole`/`requirePermission`/`requireScope`/`forbidImpersonation` | None (`@nextrush/{errors,http-codec,stage-meta,types}` only) |
| `./class` | `class.ts` | `createAuthGuard`, `createAuthorityGuard`, `createAuthorizeGuard`, `createClassAuthGuard` (backs `auth.guard(...)`), `@CurrentAuth`, `@CurrentScope` (delegates to core; zero duplicated logic) | Optional peer `@nextrush/class` |
| `./cls` | `cls.ts` | `createAuthClsStore`, `authClsMiddleware` (wraps `clsStore.run(...)`, fails closed outside active scope) | Optional peer `@nextrush/cls` |
| `./better-auth` | `better-auth.ts` | `betterAuthProvider(auth, opts?)` (session resolution ONLY) + separate `mountBetterAuth(app, auth, prefix)` | Optional peer `better-auth` |
| `./jwks` | `jwks.ts` | Web Crypto (`crypto.subtle`) JWT/JWKS verifier, bounded LRU/TTL single-flight key cache, Keycloak/Okta/Auth0/Clerk claim mappers | None (Web Crypto) |
| `./webhook` | `webhook.ts` | Web Crypto constant-time HMAC-SHA256/512, timestamp + replay window + `ReplayStore.claim()`, multi-secret rotation, non-user `WebhookVerificationContext` | None (Web Crypto) |
| `./testing` | `testing.ts` | `mockAuthProvider`, `mockAuthorityResolver`, `createTestAuthContext`, `asImpersonator`, `createMemoryReplayStore` | None |

---

## JavaScript / TypeScript & Protocol Security Hardening Matrix

Drawing directly on NextRush's prior IR/runtime security audit history, every implementation slice MUST defend against these concrete JS/protocol vulnerability classes:

| Vulnerability Class | Concrete Threat | Mandatory Defense in Design |
|---|---|---|
| **Prototype Pollution** | Hostile JWT claims or scope attributes containing `__proto__`, `constructor`, or `prototype` keys | `sanitizePlainRecord()` uses `Object.create(null)` + `Object.hasOwn()` + explicit key denylist (`__proto__`, `constructor`, `prototype`); never `for..in` or naive spread of untrusted JSON. |
| **Proxy / Getter Traps** | Vendor `raw` object or metadata carrying throwing getters or non-configurable traps | Never deep-freeze `raw`; read `authPolicy` only via `readCanonicalAuthPolicy()` / plain own data properties (`Object.defineProperty`). |
| **Timing Side-Channels** | String `===` comparison on HMAC signatures | Constant-time XOR byte comparison over fixed-length `Uint8Array` digests (with cheap length/hex shape pre-check before `crypto.subtle`). |
| **JWT Algorithm & Header Confusion** | `alg: 'none'`, HS256-with-RSA-pubkey confusion, unsupported `crit` JOSE header (RFC 7515 §4.1.11), JWK `use: 'enc'` | Strict asymmetric allowlist (`RS256`, `ES256`, `EdDSA`), verify `jwk.use === 'sig'`, verify `jwk.alg === header.alg` when present, reject ANY `header.crit` containing unsupported extension names. |
| **OIDC ID-Token Confusion** | Submitting an ID token (`nonce` / `token_use: 'id'`) to an API endpoint expecting an access token | `expectedTokenUse: 'access'` (default) rejects tokens with `token_use === 'id'` or ID-token-only markers (`nonce` without access-token `typ`/`scope`). |
| **Replay Inside Timestamp Window** | Re-sending a valid signed webhook 2 seconds later while timestamp is still fresh | Storage-neutral `ReplayStore.claim({ provider, deliveryId, expiresAt })`; `false` -> `409`/`401` `AUTH_WEBHOOK_REPLAYED`; store throw -> `500` fail-closed. |
| **Silent Fallback Downgrade** | Expired Bearer JWT falling through to cookie session or anonymous in `optional` mode | 3-way `AuthResolution`: only `'abstain'` advances; `'unauthenticated'` always throws `401`. |
| **Hung External AuthZ / Resource Leak** | 30s hung Permit.io/OPA call exhausting workers or leaking `setTimeout` timers | `AbortController` + `timeoutMs` with `clearTimeout` in `finally`; timeout throws `503 AUTHZ_EVALUATOR_TIMEOUT` (0 default retries). |
| **Error & Audit Secret Leakage** | Raw JWTs, cookies, HMAC secrets, or signatures logged in `nextrush.error.v1` or `onDecision` | `AuthError` factories accept only safe codes/messages/fixes; `onDecision` emits structured IDs only (and supports `minimizeAuditIdentifiers: true`). |
| **Mirrored Guard Drift (`@nextrush/class`)** | Fixing `401` in `direct-handler-compiler.ts` while leaving `telemetry-stages.ts` hardcoded to `403` | Single shared `denyGuardResponse(ctx, denyStatus, shortCircuit)` called by all 4 sites (`direct-handler-compiler.ts`, `route-async-helpers.ts`, `pipeline-stages.ts`, `telemetry-stages.ts` capturing `deniedStatus` before `break`). |
| **Hot-Path Allocation Tax** | Creating `async` wrapper Promises or per-request closures on sync guards | Sync `isThenable` fast-path (`@nextrush/http-codec/thenable`), compile-time `extractGuardSecurityMeta()` (`O(G)`), `O(1)` request-time `denyStatus`, zero `delete` on hot objects (`validate:v5-invariants`). |

---

## Risk-Based Scenario & Test Mapping Matrix

| Risk Dimension | Concrete Scenario | Test Layer & Real Boundary | Expected Failure Signal (RED) |
|---|---|---|---|
| **Normal / Happy Path** | Functional + Class routes with `createAuth` (`auth.optional()`, `auth.protect()`, `auth.guard()`) and low-level `authenticate` -> `resolveAuthority` -> `authorize` + `validatedHandler` | Integration (`toFetchHandler(app)` + `ax.doctor()` + `ax.matrix()`) | `NR_SEC_OPAQUE_GUARD` or `404`/`500` before impl |
| **Facade vs Primitive Parity** | `createAuth` defaults (`mandatoryAudit`, `timeoutMs`, `crossTenantDenialMode`, `optional` invalid token, `getAuth`) vs direct primitive composition | Differential parity unit + integration test | Divergent status, error `.code`, or skipped check |
| **Boundary / Decoration** | 5-case `@Public` / `@AuthPolicy` inheritance & conflict matrix | Unit + E2E (`packages/class/src/__tests__/guard-ax-parity.test.ts`) | Missing `authPolicy` or silent override on conflict |
| **Invalid / Hostile Input** | `alg: none`, `crit`, ID-token confusion, wrong `iss`/`aud`, `__proto__` claims, `Proxy` `raw`, invalid `ImpersonationContext` | Adversarial + `fast-check` (`packages/identity/auth/src/__tests__/`) | Bypass (`200`) or crash (`TypeError`) before fix |
| **Ordering & State Interaction** | Multi-guard `@UseGuard(AuthNGuard, UntypedGuard)`, `composeProviders` downgrade, `resolveAuthority` canonical replacement | E2E + `ax.doctor()` + `ax.trace()` | Hidden `UntypedGuard`, fallback to cookie, or stale token perm leak |
| **Concurrency** | 50 interleaved concurrent requests across tenants/branches on `ctx.state` and `@nextrush/auth/cls` | Async concurrency storm test | Cross-request `tenantId` / `actorId` bleed |
| **Duplicates / Replay** | Duplicate webhook `deliveryId` within 2s window + rotated secrets `[new, old]` | `./webhook` security suite with `ReplayStore` | Second duplicate passes (`200`) instead of reject |
| **Timeout / Cancellation** | Hung async external `AuthorizationEvaluator` (`timeoutMs: 50`) + aborted request `signal` | Unit + integration timeout test | Hangs or returns `500`/`403` instead of `503` + `signal.aborted === true` |
| **Partial Failure** | `ReplayStore.claim()` throws, `AuthorityResolver` throws, `mandatoryAudit` `onDecision` throws | Fault-injection tests | Fails open (`200`) or leaks internal stack |
| **Resource Exhaustion** | `./jwks` 100 concurrent cold misses + `maxEntries` eviction + unknown-`kid` refresh storm | Bounded-cache & single-flight test | >1 outbound JWKS fetch per rotation or unbounded Map growth |
| **Runtime Differences** | Node `>=24` vs Bun Web Crypto (`RS256`/`ES256`/`EdDSA`, `HMAC-SHA256`), `validate:v5-invariants` L1 scan; Cloudflare `workerd` explicitly disclosed `UNMEASURED` | Multi-runtime test execution (`vitest` on Node + `bun test` / `bun`) | `node:*` import violation or Web Crypto mismatch |
| **Startup / Shutdown** | N/A — `@nextrush/auth` owns no background timers or sockets (JWKS cache uses lazy timestamp expiry, zero `setInterval` leaks). | Verified by inspecting zero open handles after tests | N/A |

---

## 3-Level Orchestration Execution Graph (`L1 -> L2 -> L3`)

When the user triggers `/openspec-apply-change`, execution runs as a strict **3-Level DAG** with isolated worktrees for every L3 worker and mandatory fresh-context L2 Judge interrogation before L1 integrates and unlocks the next wave:

```mermaid
flowchart TD
  L1["L1 Coordinator (Primary Orchestrator)\nOwns integration, shared manifests, final CodeQL & handoff"]

  subgraph Wave1 ["Wave 1 — Class Guard & AX Parity (M-01)"]
    W1["L3-W1 (worktree): @nextrush/class G1-G5 fixes\n+ RFC/ADR path sync (packages/identity/auth)"]
    J1["L2-J1 (independent judge): Adversarial audit of W1\n4-path 401/403, 5-case inheritance, AX doctor/trace, class-di bundle"]
    W1 --> J1
  end

  subgraph Wave2 ["Wave 2 — @nextrush/auth Core (M-02)"]
    W2["L3-W2 (worktree): packages/identity/auth core\n4 contracts, fast-check security invariants, PORTABLE_DIRS"]
    J2["L2-J2 (independent judge): Security & JS-vuln audit of W2\nproto-pollution, Proxy raw, downgrade, timeout 503, L1 purity"]
    W2 --> J2
  end

  subgraph Wave3 ["Wave 3 — Parallel Seam Fan-Out (M-03 & M-04)"]
    W3A["L3-W3A (worktree): ./class & ./cls symmetry\nDifferential parity + 50-req CLS storm"]
    W3B["L3-W3B (worktree): ./better-auth, ./jwks, ./webhook\n+ nextrush/auth optional peer subpath"]
    J3A["L2-J3A (independent judge): Track parity & concurrency audit"]
    J3B["L2-J3B (independent judge): Crypto/JWT/Webhook Red-Team audit\nNode >=24 + Bun + alg:none/crit/ID-token/replay/rotation"]
    W3A --> J3A
    W3B --> J3B
  end

  subgraph Wave4 ["Wave 4 — Dedicated Skill, Docs & Final Gate (M-05)"]
    W4["L3-W4 (worktree): skills/nextrush-auth/SKILL.md\nREADMEs, ARCHITECTURE.md, journey log, changeset"]
    J4["L2-J4 (final integrated judge): Full workspace validators\n+ pnpm security:codeql + tarball smoke on integrated HEAD"]
    W4 --> J4
  end

  L1 --> Wave1
  J1 -->|"PASS -> L1 integrates"| Wave2
  J2 -->|"PASS -> L1 integrates"| Wave3
  J3A -->|"PASS"| L1
  J3B -->|"PASS"| L1
  L1 -->|"Both PASS -> L1 integrates"| Wave4
  J4 -->|"PASS -> Ready for user push approval"| L1
```

### L1 / L2 / L3 Governance Rules
- **L3 Workers** run in isolated git worktrees with explicit disjoint write ownership (zero concurrent edits to shared files), strict `RED -> GREEN -> REFACTOR -> ATTACK` TDD, and commit locally without pushing.
- **L2 Independent Judges** run read-only in fresh contexts against each L3 worker's exact commit SHA, executing adversarial repro scripts, verifying RED->GREEN mutation strength, checking JS/TS security pitfalls (`__proto__`, `Object.hasOwn`, `Proxy`, `alg: none`, `crit`, replay, `401`/`403`/`503`), and issuing a binary **`PASS`** or **`FAIL`** (with concrete repro commands).
- **L1 Coordinator** NEVER merges a `FAIL` worker; it sends findings back to the L3 worker for root-cause fix + L2 re-check until `PASS`, then integrates cleanly, runs cross-package verification, and advances to the next wave.
