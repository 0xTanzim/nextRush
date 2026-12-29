## ADDED Requirements

### Requirement: Normalized authentication context is a frozen discriminated union on request state
`@nextrush/auth` SHALL represent request auth state as a discriminated union (`authenticated: true` with non-null `subject`/`provider`/`scheme`/`actorId`, or `authenticated: false` with null fields) stored at non-enumerable `ctx.state[AUTH_CONTEXT_KEY]`. Normalized fields SHALL be deep-frozen, untrusted claims MUST strip prototype-pollution keys, vendor `raw` SHALL NOT be frozen, and overwrites without `{ replace: true }` SHALL fail with `500`.

#### Scenario: Vendor raw session containing Proxy traps and getters attaches cleanly while normalized fields stay immutable
- **GIVEN** an authentication provider returning a normalized subject plus a vendor `raw` object backed by a `Proxy` with throwing `defineProperty` traps and getter properties, alongside hostile claims containing `{"__proto__": {"polluted": true}}`
- **WHEN** `authenticate(provider)` executes on a request across either Functional `Context` or Class `LazyGuardContext`
- **THEN** attachment SHALL succeed without throwing, `Object.prototype` SHALL remain unpolluted, `Object.keys(ctx.state)` and `JSON.stringify(ctx.state)` SHALL omit the auth context, attempting to mutate `auth.subject.roles` or `auth.scope` SHALL throw in strict mode, and `auth.raw` SHALL remain accessible untouched

#### Scenario: Silent context overwrite without explicit replacement fails closed
- **GIVEN** a request that already has an attached `AuthContext`
- **WHEN** downstream middleware attempts to attach a second `AuthContext` without passing `{ replace: true }`
- **THEN** the framework SHALL throw a `NextRushError` with status `500` and code `AUTH_STATE_MUTATION_ERROR`, and the original `AuthContext` SHALL remain intact

---

### Requirement: Authentication separates required vs optional modes and blocks silent fallback downgrade
`AuthProvider.authenticate()` SHALL return `'authenticated' | 'unauthenticated' | 'abstain'`. `composeProviders()` SHALL advance ONLY on `'abstain'`; `'unauthenticated'` MUST reject immediately with HTTP `401`. `authenticate()` SHALL default to `mode: 'required'` (rejecting `'unauthenticated'` and `'abstain'` with `401`); in `mode: 'optional'`, `'abstain'` SHALL attach an unauthenticated context while `'unauthenticated'` SHALL STILL reject with `401`.

#### Scenario: Expired Bearer JWT in a multi-provider chain never falls through to cookie session or anonymous access
- **GIVEN** `composeProviders([jwksProvider, sessionProvider])` mounted in `authenticate(composed, { mode: 'optional' })` and a request carrying both an expired `Authorization: Bearer <expired>` header and a valid session cookie
- **WHEN** `jwksProvider` returns `{ status: 'unauthenticated', reason: 'Token expired' }`
- **THEN** `sessionProvider` SHALL NOT be invoked, the request SHALL fail with HTTP `401` (`schema: 'nextrush.error.v1'`), and the response envelope SHALL omit raw token values

#### Scenario: Public personalized route allows unauthenticated abstain in optional mode and enriches authenticated callers
- **GIVEN** a `GET /catalog` route using `authenticate(provider, { mode: 'optional' })`
- **WHEN** a request arrives with no credentials (`provider` returns `'abstain'`) followed by a second concurrent request with valid credentials (`'authenticated'`)
- **THEN** the first request SHALL observe `auth.authenticated === false` and `auth.subject === null`, while the second concurrent request SHALL observe `auth.authenticated === true` with its own frozen `subject` and zero cross-request leakage

---

### Requirement: Live authority resolution is separate from authentication and canonically replaces token permissions
Optional `resolveAuthority(resolver, extractRequestedScope?)` SHALL run after `authenticate()`, returning `'active' | 'inactive' | 'not_member'`. On `'inactive'` or `'not_member'`, it SHALL fail closed with `403`. On `'active'`, its returned roles, permissions, entitlements, `activeScope`, and `authzVersion` SHALL canonically replace token-derived permissions on a new frozen context (never silently merging stale claims), and `requested` hints MUST NOT override `authorized` scope.

#### Scenario: Same valid session token succeeds in active tenant and fails closed in suspended tenant without merging stale token claims
- **GIVEN** a user holding an unexpired JWT claiming `permissions: ['students:delete']` who is `'active'` with `['students:read']` in Tenant A and `'inactive'` (suspended) in Tenant B
- **WHEN** the user requests Tenant A then Tenant B with the same token through `authenticate()` -> `resolveAuthority()`
- **THEN** the Tenant A request SHALL observe `subject.permissions` strictly equal to `['students:read']` (excluding stale `'students:delete'`), and the Tenant B request SHALL fail with HTTP `403` (`AUTHZ_MEMBERSHIP_INACTIVE`)

#### Scenario: Tampered branch-switcher header is rejected against authorized ActiveScope
- **GIVEN** a single-branch user authorized only for `branchId: 'branch-1'`
- **WHEN** the client sends `X-Active-Branch: branch-2` or `?branchId=all` as a `requested` scope hint
- **THEN** `resolveAuthority()` SHALL fail closed with HTTP `403` (`AUTHZ_SCOPE_DENIED`) and no route handler SHALL execute

---

### Requirement: Authorization separates evaluation, timeouts, failures, and anti-enumeration enforcement
`authorize(evaluator, options?)` SHALL accept `{ evaluate }` or a plain function with a composed `AbortSignal`. Denials SHALL emit `403` (or `404` when `crossTenant` and `crossTenantDenialMode === '404'`), timeouts `503` (`AUTHZ_EVALUATOR_TIMEOUT`, no retries), and throws `500` (`AUTHZ_EVALUATION_FAILED`). `ScopeConstraint` MUST be validated against application field allowlists.

#### Scenario: Hung external authorization provider times out with 503 and aborts signal without retrying
- **GIVEN** an async external evaluator that awaits `signal` and never resolves on its own, configured with `timeoutMs: 50`
- **WHEN** an authenticated request reaches `authorize(externalEval, { timeoutMs: 50 })`
- **THEN** `signal.aborted` SHALL become `true`, the evaluator SHALL be invoked exactly once (zero automatic retries), and the request SHALL fail with HTTP `503` and error code `AUTHZ_EVALUATOR_TIMEOUT`

#### Scenario: Cross-tenant object denial masks HTTP response as 404 while emitting accurate internal audit event
- **GIVEN** a route configured with `crossTenantDenialMode: '404'` and an `onDecision` audit hook
- **WHEN** a Tenant A user requests a Tenant B resource ID and the evaluator returns `{ allow: false, code: 'CROSS_TENANT_ACCESS_DENIED', crossTenant: true }`
- **THEN** the HTTP client SHALL receive status `404` (preventing resource-ID enumeration), while `onDecision` SHALL receive `decision: 'deny'` and `reasonCode: 'CROSS_TENANT_ACCESS_DENIED'` with zero raw tokens or secrets

#### Scenario: Unexpected evaluator failure fails closed as 500 instead of 403 or allow
- **GIVEN** an external authorization client that throws `new Error('ECONNREFUSED')`
- **WHEN** `authorize(externalEval)` executes
- **THEN** the request SHALL fail closed with HTTP `500` (`AUTHZ_EVALUATION_FAILED`), never returning `403` and never invoking the downstream route handler

---

### Requirement: Impersonation enforces fail-closed expiry, non-nesting, and permission ceilings
`ImpersonationContext` SHALL require a finite UTC epoch `expiresAt` and non-empty `reason`; missing, non-finite, or expired `expiresAt` SHALL fail with `401` (`AUTH_IMPERSONATION_EXPIRED`). Nested impersonation SHALL fail closed (`403`) by default, and `allowedActions` SHALL be deny-by-default unless explicit `'*'` or `mode: 'full'` is declared.

#### Scenario: Expired, nested, or out-of-ceiling impersonation fails closed
- **GIVEN** an impersonated session with (a) `expiresAt: Date.now() - 1000`, (b) omitted `allowedActions` attempting a write action, or (c) `allowImpersonation: false` on a billing route
- **WHEN** each request passes through `authenticate()` and `authorize()`
- **THEN** (a) SHALL fail with HTTP `401` (`AUTH_IMPERSONATION_EXPIRED`), and (b) and (c) SHALL fail with HTTP `403` (`AUTHZ_IMPERSONATION_BLOCKED`)

---

### Requirement: Minimal `createAuth` facade preserves identical fail-closed invariants without duplicating logic
`createAuth({ provider, authority?, defaults? })` SHALL compose `authenticate`, `resolveAuthority`, and `authorize` without duplicating logic, exposing `auth.optional()`, `auth.protect(...)`, and `auth.guard(...)`. `getAuth(ctx)` SHALL return `AuthContext` without exposing `AUTH_CONTEXT_KEY`, and `AuthenticatedAuth` SHALL alias `AuthenticatedAuthContext`. All fail-closed checks SHALL match the primitives.

#### Scenario: `createAuth` facade matches low-level primitive behavior on optional invalid credentials, canonical replacement, and mandatory audit
- **GIVEN** `createAuth({ provider, authority, defaults: { mandatoryAudit: true, onDecision } })` and a second instance configured with `mandatoryAudit: true` and no `onDecision`
- **WHEN** the second instance is constructed and the first handles an `optional` request with an expired token plus a `protect` request for a user with stale token permissions
- **THEN** constructing the second instance SHALL throw synchronously, the `optional` request with an expired token SHALL return HTTP `401`, `getAuth(ctx)` on an `abstain` optional request SHALL return `{ authenticated: false, subject: null, ... }`, and the `protect` request SHALL canonically replace stale token permissions identically to composing the primitives directly

---

### Requirement: Mandatory audit fails fast at construction and fails closed at runtime
Configuring `mandatoryAudit: true` without an `onDecision` callback SHALL throw synchronously at middleware construction time. When `mandatoryAudit: true` is configured and `onDecision` throws at runtime, the request SHALL fail closed (`500`) without executing downstream handlers, and emitted events SHALL never leak raw secrets.

#### Scenario: Mandatory audit fails fast at construction and fails closed at runtime
- **GIVEN** `authorize(check, { mandatoryAudit: true })` without `onDecision`, and a second middleware with `mandatoryAudit: true` whose `onDecision` throws
- **WHEN** the first middleware is constructed and the second handles a request
- **THEN** construction of the first SHALL throw synchronously, and the second SHALL deny the request with HTTP `500` without executing the downstream handler

---

### Requirement: JWKS/OIDC adapter enforces strict Web Crypto token profile and key rotation
`@nextrush/auth/jwks` SHALL verify JWTs via Web Crypto enforcing signature validation, strict asymmetric algorithm allowlist (`RS256`, `ES256`, `EdDSA`; rejecting `alg: 'none'`), `iss`, `aud` (string or `string[]`), `exp`/`nbf`/`iat`/`maxTokenAgeMs`/`clockSkewSeconds`, JWK `use`/`key_ops`/`alg` checks, unsupported `crit` header rejection, ID-token confusion rejection, and bounded single-flight key rotation.

#### Scenario: Adversarial JWT attacks (alg none, unsupported crit, wrong aud, ID-token confusion) are rejected with 401
- **GIVEN** a `./jwks` provider configured with `issuer`, `audience: 'api://nextrush'`, and `expectedTokenUse: 'access'`
- **WHEN** requests arrive with (a) `alg: 'none'`, (b) an unsupported `crit: ['x-ext']` JOSE header, (c) a valid signature carrying an OIDC ID token (`nonce` / `token_use: 'id'`), or (d) an `aud` array excluding `'api://nextrush'`
- **THEN** every request SHALL be rejected with HTTP `401` and zero raw token material in the error envelope

---

### Requirement: Webhook adapter enforces HMAC, atomic replay protection, secret rotation, and non-user isolation
`@nextrush/auth/webhook` SHALL verify raw-body constant-time HMAC-SHA256/512 with timestamp validation, replay window, optional atomic `ReplayStore.claim()` deduplication inside the window, and multi-secret rotation (`secrets: readonly string[]`). It SHALL tag `['webhook-hmac']` and emit a dedicated non-user `WebhookVerificationContext` rather than a human `AuthSubject`.

#### Scenario: Webhook replay within timestamp window is rejected atomically while rotated secrets verify cleanly
- **GIVEN** a `./webhook` guard configured with `secrets: ['new-secret', 'old-secret']`, `toleranceSeconds: 300`, and a `ReplayStore`
- **WHEN** a valid webhook signed with `'old-secret'` arrives twice within 2 seconds with the same `deliveryId`, followed by a third request where `ReplayStore.claim()` throws
- **THEN** the first request SHALL pass with `WebhookVerificationContext` (`keyIndex: 1`, not an `AuthSubject`), the second duplicate SHALL be rejected (`AUTH_WEBHOOK_REPLAYED`) because `claim()` returns `false`, and the third SHALL fail closed (`500`)

---

### Requirement: `@nextrush/class` `@Public` and `@AuthPolicy` enforce deterministic inheritance and conflict checks
`@nextrush/class` SHALL provide dual Legacy + Stage 3 `@AuthPolicy(policy)` and `@Public()` decorators with `Base Controller -> Child Controller -> Base Method -> Child Method` precedence, idempotent identical repeats, and fail-closed `ClassError` on same-target conflict. `@Public()` SHALL declare static `authPolicy: 'public'` without bypassing arbitrary custom `@UseGuard` middleware.

#### Scenario: Five-case `@Public` and `@AuthPolicy` inheritance and conflict matrix resolves deterministically
- **GIVEN** inherited class controllers testing (1) Base `authorized` overridden by Child `public`, (2) Controller `public` overridden by Method `authorized`, (3) Base method `public` overridden by Child method `authorized`, (4) repeated `@Public()` + `@Public()` on one method, and (5) conflicting `@Public()` + `@AuthPolicy('authorized')` on one method
- **WHEN** controller metadata is resolved and compiled
- **THEN** cases (1)–(3) SHALL emit the most-specific `authPolicy` as a plain own data property on `ROUTE_METADATA`, case (4) SHALL resolve cleanly to `'public'`, and case (5) SHALL throw a `ClassError` fail-closed at decoration time

---

### Requirement: `@nextrush/class` guards propagate security metadata and enforce 401/403 parity across all paths
`@nextrush/class` guard compilation SHALL propagate `StageEffects` and `SecurityCapabilities` from constructors, `prototype.canActivate`, and instances across singleton, request-scoped, lowered, and non-lowered (`!lowerToStageIr`, including `compiledMiddlewares`) paths. Returning `false` SHALL emit `401` (`GuardUnauthorizedError`) for `ENFORCES_AUTHN`-only or `[GUARD_DENY_STATUS_KEY] = 401` guards, and `403` otherwise across all four execution paths.

#### Scenario: Request-scoped AuthN class guard and webhook capability guard behave identically across unobserved and telemetry-observed paths
- **GIVEN** a request-scoped `CanActivate` class tagged on its constructor with `StageEffects.ENFORCES_AUTHN` returning `false`, and a route with a guard tagged `['webhook-hmac']` alongside an interceptor (`!lowerToStageIr`)
- **WHEN** both routes execute with and without telemetry observation enabled
- **THEN** the AuthN-only guard SHALL return HTTP `401` on all four execution paths (`direct`, `async`, `composed`, `telemetry-observed`), and the compiled route IR SHALL expose both `ENFORCES_AUTHN` and `webhook-hmac` to `@nextrush/ax`
