# `@nextrush/auth` — Architecture

> Runtime-independent L1 hexagonal integration layer separating authentication, authority resolution, authorization evaluation, and HTTP enforcement across Functional and Class tracks.

For installation, quick-start recipes, and public API usage, see [README.md](./README.md).

## At a glance

| | |
| --- | --- |
| **Package** | `@nextrush/auth` |
| **Version** | `0.1.0` (`sideEffects: false`, ESM-only) |
| **Architectural layer** | L1 portable core (`packages/identity/auth/src` in `PORTABLE_DIRS`) |
| **Direct dependencies** | `@nextrush/errors`, `@nextrush/http-codec`, `@nextrush/stage-meta`, `@nextrush/types` |
| **Optional peers** | `@nextrush/class` (`./class`), `@nextrush/cls` (`./cls`) |
| **Public subpaths** | `.`, `./class`, `./cls`, `./better-auth`, `./jwks`, `./webhook`, `./testing` |
| **State slots** | `ctx.state[AUTH_CONTEXT_KEY]` (`@nextrush/stage-meta`), `ctx.state[WEBHOOK_CONTEXT_KEY]` (`./webhook`) |
| **Core bundle delta** | `0 B` (`@nextrush/core` does not depend on `@nextrush/auth`) |
| **Governing records** | [RFC-063](../../../docs/RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md), [ADR-0049](../../../docs/adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md) |

## 1. Purpose and system context

External identity providers and policy engines (Better Auth, Keycloak, Okta, Auth0, Clerk, Permit.io, OPA) own login UI, credentials, session storage, and IAM consoles. `@nextrush/auth` owns only the **framework-side boundary**: verifying credentials via portable ports, propagating immutable per-request identity and scope, enforcing `401`/`403`/`404`/`500`/`503` decisions consistently across Functional and Class tracks, and emitting canonical `@nextrush/stage-meta` metadata for `@nextrush/ax`.

Dependencies point strictly inward: neither `@nextrush/core`, `@nextrush/class`, nor `@nextrush/ax` depends on `@nextrush/auth`.

```mermaid
flowchart TD
  subgraph Foundation["L0 / L1 Foundation"]
    Types["@nextrush/types"]
    Codec["@nextrush/http-codec"]
    Meta["@nextrush/stage-meta\n(AUTH_CONTEXT_KEY, GUARD_DENY_STATUS_KEY)"]
    Errors["@nextrush/errors\n(NextRushError, logMinStatus)"]
  end

  subgraph Core["@nextrush/auth (Pure L1, 4 Separated Contracts)"]
    Facade["facade.ts\ncreateAuth()"]
    C1["1. provider.ts\nauthenticate() / composeProviders()"]
    C2["2. authority.ts\nresolveAuthority() / validateImpersonation()"]
    C3["3. authorize.ts\nauthorize() / validateScopeConstraints()"]
    C4["4. audit.ts + errors.ts + context.ts\nEnforcement, Audit & Frozen AuthContext"]
  end

  subgraph Subpaths["Optional Subpaths & Adapters"]
    ClassSub["./class\ncreateClassAuthGuard, @CurrentAuth, @CurrentScope"]
    ClsSub["./cls\ncreateAuthClsStore, authClsMiddleware"]
    BASub["./better-auth\nbetterAuthProvider, mountBetterAuth"]
    JWKSSub["./jwks\ncreateJwksVerifier, jwksAuthProvider"]
    WHSub["./webhook\nverifyWebhook (non-user context)"]
    TestSub["./testing\nmocks & createMemoryReplayStore"]
  end

  subgraph Consumers["Tracks & Verification"]
    FnApp["Functional App (nextrush / nextrush/auth)"]
    ClsApp["Class App (@nextrush/class)"]
    AX["@nextrush/ax\n(reads StageEffects, capabilities, names)"]
  end

  Types --> Codec --> Meta --> Errors --> Core
  Facade --> C1
  Facade --> C2
  Facade --> C3
  C1 --> C4
  C2 --> C4
  C3 --> C4

  Core --> ClassSub
  Core --> ClsSub
  Core --> BASub
  Core --> JWKSSub
  Core --> WHSub
  Core --> TestSub

  FnApp --> Facade
  FnApp --> BASub
  FnApp --> JWKSSub
  FnApp --> WHSub
  ClsApp --> ClassSub
  Core -.->|"StageKind.GUARD, StageEffects,\nMIDDLEWARE_NAME_KEY, GUARD_DENY_STATUS_KEY"| AX
  WHSub -.->|"READS_BODY, webhook-hmac"| AX
```

## 2. Responsibilities and non-goals

### Owns
- Four separated runtime-independent contracts (`AuthProvider`, `AuthorityResolver`, `PolicyEvaluator`, enforcement/audit).
- Deep-frozen normalized `AuthContext` stored non-enumerably at `ctx.state[AUTH_CONTEXT_KEY]` (excluding vendor `raw`).
- Canonical `401` / `403` / `404` / `409` / `500` / `503` error mapping via `AuthError` (`NextRushError`).
- Portable Web Crypto adapters (`./jwks`, `./webhook`), Better Auth session/mount split (`./better-auth`), and track adapters (`./class`, `./cls`).

### Does not own
- Password hashing, login UI, OAuth/MFA flows, session/organization/API-key databases (owned by IdP or app).
- SQL/ORM query generation or database-level Row-Level Security (owned by app and database adapter).
- Mathematical proof of authorization callback correctness (`@nextrush/ax` certifies structural metadata only).

## 3. Request execution flow

`createAuth()` and the low-level primitives share identical execution, audit, and sync fast-path (`isThenable`) semantics.

```mermaid
sequenceDiagram
  autonumber
  participant Client
  participant AuthN as authenticate(provider)
  participant AuthR as resolveAuthority(resolver)
  participant AuthZ as authorize(evaluator)
  participant Audit as onDecision (optional/mandatory)
  participant Handler as Route Handler

  Client->>AuthN: HTTP request
  AuthN->>AuthN: provider.authenticate(ctx, ctx.signal)
  alt status === 'unauthenticated'
    AuthN->>Audit: deny (AUTH_INVALID_CREDENTIALS, 401)
    AuthN-->>Client: 401 (even in mode: 'optional')
  else status === 'abstain' and mode === 'required'
    AuthN->>Audit: deny (AUTH_REQUIRED, 401)
    AuthN-->>Client: 401 AUTH_REQUIRED
  else status === 'abstain' and mode === 'optional'
    AuthN->>AuthN: setAuth(UnauthenticatedAuthContext)
    AuthN->>Audit: abstain (200)
    AuthN->>Handler: next() (skips resolveAuthority)
  else status === 'authenticated'
    AuthN->>AuthN: validateImpersonation() + freeze + setAuth(ctx.state[AUTH_CONTEXT_KEY])
    AuthN->>Audit: allow (AUTH_AUTHENTICATED)
    AuthN->>AuthR: next()
    opt AuthorityResolver configured
      AuthR->>AuthR: resolve({ ctx, auth, requested, signal })
      alt status !== 'active' or scope hint mismatch
        AuthR->>Audit: deny (AUTHZ_SCOPE_DENIED, 403)
        AuthR-->>Client: 403 AUTHZ_SCOPE_DENIED
      else status === 'active'
        AuthR->>AuthR: canonical replace via setAuth(..., { replace: true })
        AuthR->>Audit: allow (AUTHZ_SCOPE_RESOLVED)
        AuthR->>AuthZ: next()
      end
    end
    opt PolicyEvaluator configured
      AuthZ->>AuthZ: validateImpersonation() + compose AbortSignal + timeoutMs
      alt timeout exceeded
        AuthZ->>Audit: error (AUTHZ_EVALUATOR_TIMEOUT, 503)
        AuthZ-->>Client: 503 AUTHZ_EVALUATOR_TIMEOUT
      else evaluator threw
        AuthZ->>Audit: error (AUTHZ_EVALUATION_FAILED, 500)
        AuthZ-->>Client: 500 AUTHZ_EVALUATION_FAILED
      else allow: false
        AuthZ->>Audit: deny (reasonCode, 403 or 404)
        AuthZ-->>Client: 403 AUTHZ_DENIED (or masked 404 NOT_FOUND)
      else allow: true (+ validateScopeConstraints if configured)
        AuthZ->>Audit: allow (reasonCode, 200)
        AuthZ->>Handler: next()
      end
    end
  end
  Handler-->>Client: HTTP response
```

### Mandatory audit fail-closed rule
- `assertMandatoryAuditConfig()` runs synchronously when constructing `authenticate()`, `resolveAuthority()`, `authorize()`, or `createAuth()` and throws `AUTHZ_AUDIT_REQUIRED` if `mandatoryAudit: true` without `onDecision`.
- Route-level options passed to `auth.optional()` or `auth.protect()` cannot downgrade `defaults.mandatoryAudit: true`.
- Any synchronous throw or rejected Promise from a mandatory `onDecision` hook aborts the request with `500 AUTHZ_AUDIT_FAILED`.

## 4. Trust boundaries: `ScopeConstraint` allowlist and `ReplayStore`

Two trust boundaries are deliberately kept outside `@nextrush/auth`'s storage layer so the package remains ORM- and database-free.

```mermaid
flowchart LR
  subgraph Untrusted["Untrusted / External Input"]
    ReqBody["User filter / evaluator constraints"]
    WHReq["Incoming webhook POST\n(timestamp, signature, deliveryId, rawBody)"]
  end

  subgraph AuthBoundary["@nextrush/auth Validation Boundaries"]
    SCV["validateScopeConstraints() /\nbuildScopedFilter()\n- reject __proto__/constructor/prototype\n- require field in allowedFields\n- require op in allowedOps\n- require Array for in/not_in\n- forbid overriding canonical tenantId"]
    WHV["verifyWebhook()\n- parse & check timestamp tolerance\n- decode sig & read unconsumed rawBody\n- constantTimeEqualBytes() across secrets[]\n- require deliveryId when replayStore set"]
    RS["ReplayStore.claim({ provider, deliveryId, expiresAt })\n(atomic port supplied by app)"]
  end

  subgraph AppBoundary["Application / Infrastructure Layer"]
    Repo["Repository / SQL builder / RLS\n(tenantId anchored by caller)"]
    Store["Shared atomic store\n(Redis / DB / MemoryReplayStore for tests)"]
    WHCtx["ctx.state[WEBHOOK_CONTEXT_KEY]\n(WebhookVerificationContext, never AuthContext)"]
  end

  ReqBody --> SCV -->|"frozen ScopeConstraint[]"| Repo
  SCV -.->|"403 AUTHZ_CONSTRAINT_INVALID"| ReqBody
  WHReq --> WHV -->|"after valid HMAC"| RS
  RS <--> Store
  RS -.->|"false -> 409 AUTH_WEBHOOK_REPLAYED\nthrow -> 500 AUTH_WEBHOOK_REPLAY_STORE_FAILED"| WHReq
  RS -->|"true"| WHCtx
```

### Ordering guarantees in `./webhook`
1. Timestamp syntax and `toleranceSeconds` window are checked before reading the body.
2. Signature header decoding and constant-time HMAC verification run across all configured `secrets` (recording the first `matchedIndex` without short-circuiting the loop).
3. `replayStore.claim()` runs **only after** HMAC verification succeeds so unauthenticated attackers cannot poison the replay store with forged delivery IDs.
4. `WebhookVerificationContext` is defined non-enumerably and non-writably on `ctx.state[WEBHOOK_CONTEXT_KEY]`, keeping machine webhook identity isolated from human `AuthContext`.

## 5. Adapter internals

### `./jwks`
- Pure Web Crypto `crypto.subtle` verification for `RS256`, `ES256`, and `EdDSA` (`alg: none` and unknown algorithms rejected).
- Validates `crit` headers (rejects empty arrays, duplicates, reserved JOSE params, or entries absent from `understoodCritHeaders`).
- Enforces `iss`, `aud` (string or array), `exp` (`requireExp: true` default), `nbf`, `iat`, `maxTokenAgeMs`, `clockSkewSeconds`, and JWK `use === 'sig'` / `key_ops` / `alg`.
- Enforces ID-token confusion guard: when `expectedTokenUse === 'access'`, rejects tokens with mismatched `token_use` or any `nonce` claim.
- Key cache is a bounded LRU `Map` (`maxKeys: 64`, `ttlMs: 300_000`) with single-flight `inFlight` deduplication and `minRefreshIntervalMs: 30_000` cooldown recorded before fetching so failing refreshes cannot amplify load.

### `./better-auth`
- `betterAuthProvider()` handles session lookup only; it abstains when no credential header is present (configurable via `credentialHeaders` and `requireCredentialHeader`) or when `getSession()` yields no user ID.
- `mountBetterAuth()` mounts `auth.handler(request)` on both `prefix` and `prefix/*`. It defaults to `trustProxy: false` (ignoring `x-forwarded-proto` unless opted in), rejects control characters and unsafe `Host` characters, and verifies `resolved.origin === origin` when constructing relative URLs.

### `./class` and `./cls`
- `./class` delegates directly to `authenticate()`, `resolveAuthority()`, `authorize()`, and `createAuth()`. `wrapMiddlewareAsGuard()` preserves `MIDDLEWARE_NAME_KEY`, `StageEffects`, and `GUARD_DENY_STATUS_KEY`, and sets `canActivate` as a non-enumerable own property so `isGuardClass()` in `@nextrush/class` keeps treating it as a named `GuardFn`.
- `./cls` wraps `@nextrush/cls` `clsMiddleware.slotted()` with a single `'auth'` slot. Reading auth outside an active CLS scope fails closed with `500 AUTH_CLS_CONTEXT_NOT_ACTIVE`.

## 6. Architectural invariants and enforcement

| ID | Invariant | Mechanism | Evidence |
| --- | --- | --- | --- |
| `INV-01` | `@nextrush/core` delta is `0 B` | No dependency from `core` to `auth`; `nextrush/auth` is optional peer | `packages/nextrush/src/__tests__/auth-peer-guard.test.ts` |
| `INV-02` | Pure L1 portability (no `node:*`, `process`, `Buffer`, `Deno`, `Bun`) | `PORTABLE_DIRS` static check on source and `dist/` | `pnpm validate:v5-invariants` |
| `INV-03` | Normalized `AuthContext` deep-frozen; `raw` never frozen; overwrite requires `{ replace: true }` | `normalizeAuthContext()` + `setAuth()` descriptor check | `src/__tests__/context-and-immutability.test.ts` |
| `INV-04` | `composeProviders()` advances only on `'abstain'`; `'unauthenticated'` always fails `401` | 3-way `AuthResolution` in `provider.ts` | `src/__tests__/authenticate-and-compose.test.ts` |
| `INV-05` | `resolveAuthority()` canonically replaces token roles/permissions and validates requested hints | `setAuth(ctx, nextAuth, { replace: true })` + `assertRequestedMatchesCanonical()` | `src/__tests__/authority-and-scope.test.ts` |
| `INV-06` | `authorize()` separates denial (`403`/`404`), timeout (`503`), and eval error (`500`) | `runWithSignalAndTimeout()` + `handleFailure()` | `src/__tests__/authorize-and-audit.test.ts` |
| `INV-07` | `mandatoryAudit: true` requires `onDecision` at construction and fails closed on hook error | `assertMandatoryAuditConfig()` + `emitAudit()` | `src/__tests__/authorize-and-audit.test.ts` |
| `INV-08` | `./webhook` isolates non-user context and checks HMAC before `replayStore.claim()` | `verifyWebhook()` + `WEBHOOK_CONTEXT_KEY` | `src/__tests__/webhook.test.ts` |
| `INV-09` | Functional and Class tracks share identical context, status codes, error `.code`, and AX metadata | `wrapMiddlewareAsGuard()` + `GUARD_DENY_STATUS_KEY` | `src/__tests__/class-track-parity.test.ts` |
| `INV-10` | Concurrent requests cannot leak auth context across CLS scopes | Slotted `AsyncLocalStorage` in `cls.ts` | `src/__tests__/cls-concurrency-isolation.test.ts` |
| `INV-11` | A scoped auth context agrees with the ambient tenant; scope grants cover only equal or descendant paths | `findAmbientTenantFailure()` + `grantCoversScopePath()` | `src/__tests__/tenant-context-auto-read.test.ts` |
