---
name: nextrush-auth
description: >
  Decoupled L1 authentication, authority resolution, authorization, and guard-parity skill for NextRush
  (`@nextrush/auth` and optional `nextrush/auth`). Covers `createAuth`, `getAuth`, `AuthenticatedAuth`,
  `auth.optional()`, `auth.protect()`, `createClassAuthGuard`, Better Auth, JWKS/OIDC, Webhook HMAC,
  `ReplayStore.claim()`, `@Public()`/`@AuthPolicy()`, `ScopeConstraint` allowlists, CLS isolation, and
  honest AX security boundaries.
license: MIT
compatibility: Bun 1.1+ (recommended), Node.js 24+, Deno, Cloudflare Workers, Vercel/Netlify Edge, AWS Lambda. TypeScript 5+.
metadata:
  framework: nextrush
  author: "0xTanzim"
  area: auth
---

# NextRush Auth (`@nextrush/auth`)

Runtime-independent L1 identity integration, context propagation, route enforcement, and AX metadata for NextRush. Zero `node:*`, `process`, `Buffer`, `Deno`, or `Bun` imports. Optional `nextrush/auth` peer subpath re-exports the root API (throws `AUTH_PEER_MISSING` if `@nextrush/auth` is not installed).

Hub: [nextrush.dev/skills/nextrush](https://nextrush.dev/skills/nextrush) | Functional: [nextrush-functional](../nextrush-functional/SKILL.md) | Class: [nextrush-class](../nextrush-class/SKILL.md)

## Install

```bash
bun add @nextrush/auth
# Optional peers only if you use ./class or ./cls:
# bun add @nextrush/class @nextrush/cls
```

## Golden Path First (`createAuth`, `getAuth`, `AuthenticatedAuth`)

Start with `createAuth()` before reaching for low-level primitives. It composes authentication, optional live authority resolution, and authorization behind `auth.optional()` and `auth.protect()`.

### Functional Track

```typescript
import { createApp, errorHandler } from 'nextrush';
import {
  createAuth,
  getAuth,
  requirePermission,
  type AuthenticatedAuth,
  type AuthProvider,
} from '@nextrush/auth';

const auth = createAuth({
  provider: myProvider, // AuthProvider
  authority: ({ auth: current }) => ({
    status: 'active',
    scope: { tenantId: 'tenant-1' },
    roles: current.roles,
    permissions: current.permissions,
  }),
  defaults: {
    onDecision: (event) => auditSink(event),
    mandatoryAudit: true, // cannot be downgraded by route-level options
    minimizeAuditIdentifiers: true,
    crossTenantDenialMode: '404',
  },
});

const app = createApp();
app.use(errorHandler({ logMinStatus: 500 }));

app.get('/public', auth.optional(), (ctx) => {
  const current = getAuth(ctx);
  ctx.json({ userId: current?.status === 'authenticated' ? current.principal.id : null });
});

app.get('/orders', auth.protect(requirePermission('orders:read')), (ctx) => {
  const current = getAuth(ctx) as AuthenticatedAuth;
  ctx.json({ userId: current.principal.id, tenantId: current.scope?.tenantId });
});
```

### Class Track (`@nextrush/auth/class`)

```typescript
import { Controller, Get, UseGuard } from 'nextrush/class';
import { requirePermission, type AuthenticatedAuth, type TenantScope } from '@nextrush/auth';
import { createClassAuthGuard, CurrentAuth, CurrentScope } from '@nextrush/auth/class';

const ordersGuard = createClassAuthGuard(auth, requirePermission('orders:read'));
const optionalGuard = createClassAuthGuard(auth, { mode: 'optional' });

@Controller('/orders')
class OrdersController {
  @Get('/public')
  @UseGuard(optionalGuard)
  publicSummary(@CurrentAuth({ required: false }) current: AuthenticatedAuth | undefined) {
    return { userId: current?.status === 'authenticated' ? current.principal.id : null };
  }

  @Get()
  @UseGuard(ordersGuard)
  list(@CurrentAuth() current: AuthenticatedAuth, @CurrentScope() scope: TenantScope) {
    return { userId: current.principal.id, tenantId: scope.tenantId };
  }
}
```

Note: `auth.optional()` and `createClassAuthGuard(auth, { mode: 'optional' })` allow `'abstain'` to proceed as `UnauthenticatedAuthContext`, but **still reject invalid credentials (`'unauthenticated'`) with `401`**. Passing `evaluate` together with `mode: 'optional'` throws `AUTH_CONFIG_INVALID`.

## Four Low-Level Contracts

Drop down to the four separated primitives when composing custom pipelines:

1. **Authenticate (`authenticate`, `composeProviders`)**
   - `AuthProvider`: `{ name, authenticate(ctx, signal?) }` returning `{ status: 'authenticated', auth }`, `{ status: 'unauthenticated', ... }`, or `{ status: 'abstain', ... }`.
   - `composeProviders(providers, { selectProvider? })` advances **only** on `'abstain'`; `'unauthenticated'` fails closed with `401`.
   - Stores frozen normalized `AuthContext` non-enumerably at `ctx.state[AUTH_CONTEXT_KEY]`. Vendor `raw` is never frozen. Overwriting requires `{ replace: true }` or throws `AUTH_STATE_MUTATION_ERROR`.
2. **Resolve Authority (`resolveAuthority`, `validateImpersonation`)**
   - Optional live check returning `'active' | 'inactive' | 'not_member'`.
   - On `'active'`, returned `scope`, `roles`, `permissions`, `entitlements`, `authorityVersion`, and `claims` **canonically replace** token-derived values (`setAuth(ctx, nextAuth, { replace: true })`). Never merges stale token roles/permissions.
   - `ImpersonationContext` requires finite future `expiresAt` (epoch ms), non-empty `actorId` and `reason`, forbids nested impersonation, and enforces `allowedActions`.
3. **Authorize (`authorize`, `requireRole`, `requirePermission`, `requireScope`, `forbidImpersonation`)**
   - `PolicyEvaluator`: `(ctx, auth, signal) => boolean | AuthorizationDecision | Promise<...>` or `{ name?, evaluate }`.
   - Distinguishes denial (`403 AUTHZ_DENIED` or masked `404 NOT_FOUND`), timeout (`503 AUTHZ_EVALUATOR_TIMEOUT`, `retryable: true`, no default retries), and unexpected throw (`500 AUTHZ_EVALUATION_FAILED`).
4. **Enforcement & Audit (`AuthAuditOptions`)**
   - `mandatoryAudit: true` without `onDecision` throws `AUTHZ_AUDIT_REQUIRED` synchronously at construction time.
   - A throwing/rejecting mandatory `onDecision` fails closed with `500 AUTHZ_AUDIT_FAILED`.
   - `minimizeAuditIdentifiers: true` redacts `principalId`, `tenantId`, `sessionId`, and `impersonatorId`.

## Adapters

### Better Auth (`@nextrush/auth/better-auth`)

Keep session resolution and HTTP endpoint mounting separate:

```typescript
import { betterAuthProvider, mountBetterAuth } from '@nextrush/auth/better-auth';

const auth = createAuth({
  provider: betterAuthProvider(betterAuthInstance, {
    mapRoles: (p) => (p.user?.role ? [String(p.user.role)] : []),
    mapScope: (p) =>
      typeof p.session?.activeOrganizationId === 'string'
        ? { tenantId: p.session.activeOrganizationId }
        : undefined,
  }),
});

// Separate endpoint mount. Default trustProxy is false (ignores x-forwarded-proto).
mountBetterAuth(app, betterAuthInstance, '/api/auth', { trustProxy: false });
```

Enable `trustProxy: true` only behind a trusted reverse proxy that strips client-supplied `x-forwarded-proto`.

### JWKS / OIDC (`@nextrush/auth/jwks`)

```typescript
import { jwksAuthProvider, keycloakClaimMapper } from '@nextrush/auth/jwks';

const provider = jwksAuthProvider({
  jwksUri: 'https://sso.example.com/realms/main/protocol/openid-connect/certs',
  issuer: 'https://sso.example.com/realms/main',
  audience: 'my-api',
  algorithms: ['RS256', 'ES256', 'EdDSA'], // alg: none rejected
  expectedTokenUse: 'access', // rejects mismatched token_use and ID tokens with nonce
  clockSkewSeconds: 30,
  maxTokenAgeMs: 3600_000,
  ttlMs: 300_000,
  minRefreshIntervalMs: 30_000, // cooldown enforced even on failed refreshes
  maxKeys: 64,
  timeoutMs: 5_000,
  mapClaims: keycloakClaimMapper({ clientId: 'my-api' }),
});
```

Also provides `oktaClaimMapper`, `auth0ClaimMapper`, `clerkClaimMapper`, and standalone `createJwksVerifier()`. Validates `iss`, `aud` (string or array), `exp` (`requireExp: true`), `nbf`, `iat`, JWK `use`/`key_ops`/`alg`, and rejects unsupported `crit` JOSE headers.

### Webhook HMAC (`@nextrush/auth/webhook`)

```typescript
import { verifyWebhook, requireWebhookContext } from '@nextrush/auth/webhook';

app.post(
  '/webhooks/provider',
  verifyWebhook({
    provider: 'stripe',
    secrets: [currentSecret, previousSecret], // zero-downtime secret rotation
    algorithm: 'SHA-256',
    toleranceSeconds: 300,
    replayStore, // atomic claim({ provider, deliveryId, expiresAt })
  }),
  (ctx) => {
    const wh = requireWebhookContext(ctx); // non-user WebhookVerificationContext
    ctx.json({ ok: true, keyIndex: wh.keyIndex });
  },
);
```

- Mount **before** `bodyParser()` (or supply `getRawBody`), otherwise throws `500 AUTH_WEBHOOK_BODY_CONSUMED`.
- `replayStore.claim()` runs **only after** constant-time HMAC verification succeeds. Duplicates return `409 AUTH_WEBHOOK_REPLAYED`; missing delivery IDs return `401 AUTH_WEBHOOK_DELIVERY_ID_MISSING`; store failures fail closed with `500 AUTH_WEBHOOK_REPLAY_STORE_FAILED`.
- Use a shared atomic store (e.g. Redis/DB) in multi-instance production; use `createMemoryReplayStore()` from `@nextrush/auth/testing` only in tests or single-process demos.
- Never store webhook identity in `AUTH_CONTEXT_KEY`; it lives at `WEBHOOK_CONTEXT_KEY`.

## `@Public()` and `@AuthPolicy()` Precedence and Conflict Rules

In `@nextrush/class` (`nextrush/class`):

- Valid policy values: `'public' | 'authenticated' | 'authorized' | 'webhook-hmac'` (`CLASS_INVALID_AUTH_POLICY` otherwise).
- `@Public()` is shorthand for `@AuthPolicy('public')`.
- **Inheritance precedence:** `Base Controller -> Child Controller -> Base Method -> Child Method` (method overrides controller; child overrides base).
- **Conflict rule:** Stacking two different `@AuthPolicy` / `@Public` decorators on the **same** class or method throws `CLASS_CONFLICTING_AUTH_POLICY` at decoration time. Repeating the identical policy is idempotent.
- **Runtime caveat:** `@Public()` sets static metadata for `@nextrush/ax` and auth-aware global guards. It does **not** magically bypass arbitrary custom `@UseGuard` or middleware.
- **401 vs 403 parity:** `ENFORCES_AUTHN`-only guards (without `ENFORCES_AUTHZ`) return `401 GuardUnauthorizedError` on `false`; untagged and `ENFORCES_AUTHZ` guards return `403 GuardForbiddenError`.

## ActiveScope and `ScopeConstraint` Allowlist Rules

In source, the canonical scope type is `TenantScope` (`{ tenantId, orgId?, branchId?, workspaceId?, metadata? }`), representing the verified half of the conceptual `ActiveScope` pair (`requested` hint vs canonical authorized scope):

- Pass untrusted client hints via `resolveAuthority(resolver, { extractRequestedScope })`. Any mismatch between `requested` and the canonical `TenantScope` (`tenantId`, `orgId`, `branchId`, `workspaceId`) fails with `403 AUTHZ_SCOPE_DENIED`.
- `ScopeConstraint` (`{ field, op: 'eq' | 'neq' | 'in' | 'not_in' | 'exists', value? }`) is a declarative hint, **never** trusted SQL.
- Always pass user- or evaluator-supplied constraints through `validateScopeConstraints()` or `buildScopedFilter(tenantScope, userConstraints, { allowedFields, allowedOps? })`. They reject prototype-pollution keys (`__proto__`, `constructor`, `prototype`), non-allowlisted fields/operators, non-array values for `in`/`not_in`, and any attempt to override `tenantId`.
- Enforce data-layer tenant isolation in your repository query builder or database RLS.

## CLS Isolation (`@nextrush/auth/cls`)

```typescript
import { createAuthClsStore, authClsMiddleware } from '@nextrush/auth/cls';

export const authCls = createAuthClsStore();
app.use(auth.optional());
app.use(authClsMiddleware(authCls));

// Inside services:
const current = authCls.require();
const scope = authCls.requireScope();
```

Reading outside an active CLS scope throws `500 AUTH_CLS_CONTEXT_NOT_ACTIVE`.

## Honest AX Security Boundary

`@nextrush/auth` emits `StageKind.GUARD`, `StageEffects`, `MIDDLEWARE_NAME_KEY`, `GUARD_DENY_STATUS_KEY`, and `'webhook-hmac'` capability tags. `@nextrush/ax` certifies **declared security capabilities, missing coverage, opaque guards (`NR_SEC_OPAQUE_GUARD`), individual guard trace names, and Functional-vs-Class parity**. It does **not** mathematically prove that authorization callback business logic is correct (for example, `authorize(() => true)` declares `ENFORCES_AUTHZ` while allowing every request).

## Anti-Patterns (Avoid)

| Avoid | Use Instead |
|---|---|
| Downgrading `'unauthenticated'` to anonymous in optional mode | Let `auth.optional()` / `authenticate(..., { mode: 'optional' })` return `401` on invalid credentials |
| Merging stale JWT roles/permissions with live authority results | Let `resolveAuthority()` canonically replace via `{ replace: true }` |
| Setting `trustProxy: true` in `mountBetterAuth()` without a trusted proxy | Keep default `trustProxy: false` unless your proxy strips `x-forwarded-proto` |
| Accepting `alg: 'none'` or skipping `expectedTokenUse: 'access'` in JWKS | Keep `algorithms: ['RS256', 'ES256', 'EdDSA']` and set `expectedTokenUse: 'access'` |
| Mounting `verifyWebhook()` after `bodyParser()` | Mount `verifyWebhook()` before `bodyParser()` or pass `getRawBody` |
| Using `createMemoryReplayStore()` in multi-instance production | Pass a shared atomic `ReplayStore.claim()` backed by Redis or your database |
| Treating webhook deliveries as human `AuthContext` | Read `requireWebhookContext(ctx)` from `WEBHOOK_CONTEXT_KEY` |
| Passing raw `ScopeConstraint[]` straight into SQL | Validate with `validateScopeConstraints()` or `buildScopedFilter()` with an explicit `allowedFields` allowlist |
| Assuming `@Public()` disables unrelated custom `@UseGuard`s | Remove or guard-scope custom guards explicitly |
| Assuming green `@nextrush/ax` proves policy logic is bug-free | Write unit, property, and adversarial tests for every policy evaluator |
