**NextRush - Package documentation**

# `@nextrush/auth`

> Runtime-independent L1 identity, authentication, authority resolution, and authorization core for NextRush.

Part of [NextRush](https://nextrush.dev/) - a TypeScript-first backend framework for explicit, composable HTTP APIs.

[Website](https://nextrush.dev/) | [Documentation](https://nextrush.dev/docs) | [Package catalogue](https://nextrush.dev/packages) | [Source](https://github.com/0xTanzim/nextRush)

- **Role:** L1 identity integration, context propagation, route enforcement, and AX security metadata
- **Release status:** `0.2.0-beta.2` (next changeset bumps to `0.3.0-beta.0`; `sideEffects: false`, ESM-only)
- **Runtime:** Node.js `>=24`, Bun, Deno, Cloudflare Workers, and Edge (Web Crypto `crypto.subtle` only; zero `node:*`, `process`, `Buffer`, `Deno`, or `Bun` imports)
- **Included in `nextrush`:** Optional peer subpath via `nextrush/auth` (install `@nextrush/auth` alongside `nextrush`; importing `nextrush/auth` without it throws `AUTH_PEER_MISSING`)

## Install

```bash
bun add @nextrush/auth
# pnpm add @nextrush/auth | npm install @nextrush/auth | yarn add @nextrush/auth
```

Optional peer packages are only needed for their corresponding subpaths:

- `@nextrush/class` for `@nextrush/auth/class`
- `@nextrush/cls` for `@nextrush/auth/cls`

## Quick start (golden path)

Start with `createAuth()` for the shortest path across both Functional and Class tracks. It composes authentication, optional live authority resolution, and authorization behind `auth.optional()` and `auth.protect()`.

### Functional track (`createAuth<Role, Permission>`, `okAuth`, `unauthenticated`, `isAuthenticated`)

```ts
import { createApp, errorHandler } from 'nextrush';
import {
  abstain,
  createAuth,
  getAuth,
  isAuthenticated,
  okAuth,
  requirePermission,
  unauthenticated,
  type AuthProvider,
} from '@nextrush/auth';

type Role = 'admin' | 'member';
type Permission = 'items:read' | 'items:write';

const provider: AuthProvider<Role, Permission> = {
  name: 'demo',
  authenticate(ctx) {
    const token = ctx.get('authorization');
    if (!token) return abstain('No Authorization header');
    if (token !== 'Bearer valid-token') {
      return unauthenticated('Invalid token');
    }
    return okAuth<Role, Permission>({
      id: 'user-1',
      method: 'bearer',
      roles: ['member'],
      permissions: ['items:read'],
    });
  },
};

const auth = createAuth<Role, Permission>({
  provider,
  // Optional: resolve live tenant membership, roles, and permissions per request.
  authority: ({ auth: current }) => ({
    status: 'active',
    scope: { tenantId: 'tenant-1', path: [] },
    grants: [
      {
        tenantId: 'tenant-1',
        path: [],
        roles: current.roles,
        permissions: current.permissions,
      },
    ],
  }),
});

const app = createApp();
app.use(errorHandler({ logMinStatus: 500 }));

app.get('/public', auth.optional(), (ctx) => {
  const current = getAuth(ctx);
  ctx.json({ userId: isAuthenticated(current) ? current.principal.id : null });
});

app.get(
  '/items',
  auth.protect(requirePermission('items:read'), { timeoutMs: 1_500 }),
  (ctx) => {
    const current = getAuth(ctx);
    ctx.json({
      userId: isAuthenticated(current) ? current.principal.id : null,
    });
  }
);
```

Key behavior:

- `okAuth(input)`, `unauthenticated(reason?, options?)`, and `abstain(reason?)` construct typed `AuthResolution` values without repeating object boilerplate.
- `isAuthenticated(auth)` narrows `AuthContext<TRole, TPermission> | undefined` to `AuthenticatedAuth<TRole, TPermission>`.
- `createAuth<Role, Permission>()` threads role and permission unions through `provider`, `authority`, `auth.optional()`, and `auth.protect()` without casts.
- `auth.optional()` allows `'abstain'` to continue with `UnauthenticatedAuthContext` (`status: 'unauthenticated'`, `authenticated: false`). Invalid credentials (`'unauthenticated'`) still fail with `401 AUTH_INVALID_CREDENTIALS`.
- `auth.protect()` rejects both `'abstain'` (`401 AUTH_REQUIRED`) and `'unauthenticated'` (`401 AUTH_INVALID_CREDENTIALS`).
- `auth.protect(evaluator)`, 2-arg `auth.protect(evaluator, options)`, or `auth.protect({ evaluate, timeoutMs, crossTenantDenialMode, ... })` adds authorization enforcement (`403` or masked `404`).
- `defaults.mandatoryAudit: true` cannot be downgraded by route-level options in `auth.optional()` or `auth.protect()`.
- When wrapping auth middleware in a brownfield adapter, call `forwardStageMeta(inner, wrapped)` (exported from `nextrush`, `@nextrush/core`, and `@nextrush/stage-meta`) so `GUARD_DENY_STATUS_KEY`, `STAGE_SECURITY_CAPABILITIES`, and stage metadata stay intact.

### Class track (`createClassAuthGuard`, `@CurrentAuth`, `@CurrentScope`)

```ts
import { Controller, Get, UseGuard } from 'nextrush/class';
import { requirePermission, type AuthenticatedAuth, type TenantScope } from '@nextrush/auth';
import {
  createClassAuthGuard,
  CurrentAuth,
  CurrentScope,
} from '@nextrush/auth/class';

const itemsGuard = createClassAuthGuard(auth, requirePermission('items:read'));
const optionalAuthGuard = createClassAuthGuard(auth, { mode: 'optional' });

@Controller('/items')
class ItemsController {
  @Get('/public')
  @UseGuard(optionalAuthGuard)
  publicInfo(@CurrentAuth({ required: false }) current: AuthenticatedAuth | undefined) {
    return { userId: current?.status === 'authenticated' ? current.principal.id : null };
  }

  @Get()
  @UseGuard(itemsGuard)
  list(@CurrentAuth() current: AuthenticatedAuth, @CurrentScope() scope: TenantScope) {
    return { userId: current.principal.id, tenantId: scope.tenantId };
  }
}
```

## Subpaths

| Subpath | Exports | Notes |
| --- | --- | --- |
| `@nextrush/auth` | `createAuth`, `okAuth`, `unauthenticated`, `abstain`, `isAuthenticated`, `authenticate`, `composeProviders`, `resolveAuthority`, `validateImpersonation`, `authorize`, `validateScopeConstraints`, `buildScopedFilter`, `requireRole`, `requirePermission`, `requireScope`, `forbidImpersonation`, `getAuth`, `requireAuth`, `setAuth`, `normalizeAuthContext`, `normalizePrincipal`, `normalizeScope`, `freezeStringList`, `sanitizeClaims`, `isAuthError`, `AuthError` and error factories | Pure L1 core; also re-exported from optional `nextrush/auth` peer subpath |
| `@nextrush/auth/class` | `createClassAuthGuard`, `createAuthGuard`, `createAuthorityGuard`, `createAuthorizeGuard`, `CurrentAuth`, `CurrentScope` | Optional peer `@nextrush/class` |
| `@nextrush/auth/cls` | `createAuthClsStore`, `authClsMiddleware` | Optional peer `@nextrush/cls` |
| `@nextrush/auth/better-auth` | `betterAuthProvider`, `mountBetterAuth` | Session resolution separated from endpoint mounting |
| `@nextrush/auth/jwks` | `createJwksVerifier`, `jwksAuthProvider`, `keycloakClaimMapper`, `oktaClaimMapper`, `auth0ClaimMapper`, `clerkClaimMapper` | Web Crypto (`crypto.subtle`) JWT/OIDC verifier |
| `@nextrush/auth/webhook` | `verifyWebhook`, `getWebhookContext`, `requireWebhookContext`, `constantTimeEqualBytes`, `WEBHOOK_CONTEXT_KEY` | Non-user `WebhookVerificationContext` HMAC verifier |
| `@nextrush/auth/testing` | `mockAuthProvider`, `mockAuthorityResolver`, `createTestAuthContext`, `asImpersonator`, `createMemoryReplayStore` | Unit and security testing helpers |

## The four separated contracts

`@nextrush/auth` intentionally avoids building an IdP, ORM, or IAM database. It owns the framework boundary across four explicit contracts:

1. **Authenticate (`AuthProvider`, `authenticate`, `composeProviders`)**
   - Returns a 3-way `AuthResolution`: `'authenticated'`, `'unauthenticated'`, or `'abstain'`.
   - `composeProviders(providers, { selectProvider? })` advances only on `'abstain'`. It fails closed (`401`) on `'unauthenticated'` so invalid credentials never downgrade to another provider or to anonymous access.
   - `authenticate(provider, { mode: 'required' | 'optional', replace?, ...audit })` stores a frozen normalized `AuthContext` non-enumerably at `ctx.state[AUTH_CONTEXT_KEY]`. The vendor `raw` payload is never frozen. Overwriting an existing context requires `{ replace: true }`.
2. **Resolve authority (`AuthorityResolver`, `resolveAuthority`, `validateImpersonation`)**
   - Optional post-AuthN stage returning `'active' | 'inactive' | 'not_member'`.
   - On `'active'`, returned `roles`, `permissions`, `entitlements`, `authorityVersion`, `claims`, and canonical `scope` (`TenantScope`) **replace** token-derived permissions via `setAuth(ctx, nextAuth, { replace: true })`. Stale token roles/permissions are never merged.
   - Requested scope hints from `extractRequestedScope(ctx, auth)` are checked against the canonical scope (`tenantId` and `path`) and rejected with `403 AUTHZ_SCOPE_DENIED` on mismatch or unknown/legacy keys. Use `getScopeId(scope, kind)` to read a node ID from `scope.path`.
   - Impersonation requires a finite future `expiresAt` (epoch ms), non-empty `actorId` and `reason`, forbids nested impersonation, and intersects `allowedActions`.
3. **Authorize (`PolicyEvaluator`, `authorize`, `validateScopeConstraints`, `buildScopedFilter`)**
   - Runs a local sync/async callback `(ctx, auth, signal)` or `{ name?, evaluate }` object.
   - Built-in policy helpers: `requireRole(roles, { mode: 'any' | 'all' })`, `requirePermission(perms, { mode: 'any' | 'all' })`, `requireScope(expectedOrFn)`, `forbidImpersonation()`.
   - Distinguishes denial (`403` or masked `404`), timeout (`503 AUTHZ_EVALUATOR_TIMEOUT` with `AbortSignal`, no default retries), and unexpected evaluator throw (`500 AUTHZ_EVALUATION_FAILED`).
   - `ScopeConstraint` (`{ field, op: 'eq' | 'neq' | 'in' | 'not_in' | 'exists', value? }`) is a declarative hint only. Use `validateScopeConstraints(constraints, { allowedFields, allowedOps?, tenantId? })` or `buildScopedFilter(tenantScope, userConstraints, options)` to reject forbidden prototype keys, non-allowlisted fields/operators, and any attempt to override `tenantId`.
4. **Enforce and audit (`AuthAuditOptions`)**
   - Emits `AuthAuditEvent` (including `durationMs` and `requestId` from `ctx.requestId` or `x-request-id`) to `onDecision` at `authenticate`, `authority`, and `authorize` stages.
   - `mandatoryAudit: true` without `onDecision` throws `AUTHZ_AUDIT_REQUIRED` synchronously at construction time.
   - If `mandatoryAudit: true` and `onDecision` throws or rejects, the request fails closed with `500 AUTHZ_AUDIT_FAILED`.
   - `minimizeAuditIdentifiers: true` drops `reason` and `metadata`, sets `minimized: true`, and redacts `principalId`, `tenantId`, `sessionId`, and `impersonatorId`: custom `hashIdentifier(value)` first, then synchronous pure-JS SHA-256 (`redacted:<32-hex>`) when `auditHashSalt` is provided (must be a string with at least 16 non-whitespace characters, or boot throws `AUTH_CONFIG_INVALID`), or `'[REDACTED]'` by default.
   - `getAuth<Role, Permission>(ctx)` and `requireAuth<Role, Permission>(ctx)` accept optional generic type arguments (defaulting to `string`) so typed consumers avoid casts.
   - `auth.optional()` tags `StageEffects.PARSES_IDENTITY` only (never `ENFORCES_AUTHZ`). `auth.protect()` composes cleanly after `auth.optional()` or an earlier `auth.protect()` without `AUTH_STATE_MUTATION_ERROR`, reusing same-provider auth state and supporting `{ reauthenticate: true, refreshAuthority: true }` for step-up auth.
   - `resolveAuthority()` honors `crossTenantDenialMode: '404'` identically to `authorize()`, masking `not_member`, `inactive`, and `tenantId` scope mismatches to a generic `404 NOT_FOUND` wire response while keeping exact internal `reasonCode` and `crossTenant: true` in audit events.
   - `verifyWebhook()` falls back to `ctx.rawBody` (`Uint8Array`) when `bodySource` is already consumed behind global `bodyParser({ rawBody: true })`.
   - `crossTenantDenialMode: '404'` masks cross-tenant denials (`decision.crossTenant === true`) to `404 NOT_FOUND` while keeping the real reason code in the audit event.

### Tenant binding and scope paths

- When `ctx.state[TENANT_CONTEXT_KEY]` holds a tenant, `authenticate()`, `setAuth()`, `resolveAuthority()`, `authorize()`, and `createAuth()` enforce strictly one-way binding via `bindingCoversPath()` and `checkTenantAuthScopeBinding()`.
- Multi-tenant authorization uses `grants: readonly ScopedGrant[]` (no legacy `orgId`, `branchId`, or `workspaceId` fields). A grant covers the ambient tenant only when `grant.tenantId === tenant.tenantId` and either `grant.path` equals `tenant.path` (`inherit: false`) or is an ancestor prefix (`inherit !== false`).
- Unscoped authenticated principals and `grants: []` or non-matching-tenant grants fail closed with `403 AUTHZ_SCOPE_DENIED` (or masked `404`) when an ambient tenant is present, unless `allowCrossTenantAmbient: true` is set explicitly (`ALLOW_CROSS_TENANT_AMBIENT_KEY`, symmetric in both mount orders).
- `TenantScope.path` is a required ordered list of `{ kind, id }` nodes (at most 16). `normalizeScope()` rejects unknown, legacy (`orgId`, `branchId`, `workspaceId`), and inherited scope fields.
- `buildScopedFilter(scope, constraints, { allowedFields, pathFieldMap: { org: 'org_id' } })` adds an `eq` anchor per path node. An unmapped kind throws `AUTHZ_CONSTRAINT_INVALID`.

## Adapters

### Better Auth (`@nextrush/auth/better-auth`)

Session verification and HTTP endpoint mounting are separate exports:

```ts
import { betterAuthProvider, mountBetterAuth } from '@nextrush/auth/better-auth';

const auth = createAuth({
  provider: betterAuthProvider(betterAuthInstance, {
    mapRoles: (payload) => (payload.user?.role ? [String(payload.user.role)] : []),
    mapScope: (payload) =>
      typeof payload.session?.activeOrganizationId === 'string'
        ? { tenantId: payload.session.activeOrganizationId }
        : undefined,
  }),
});

// Separate mount helper. Defaults to { trustProxy: false }.
mountBetterAuth(app, betterAuthInstance, '/api/auth', { trustProxy: false });
```

- `betterAuthProvider()` abstains when no credential header (`cookie`, `authorization` by default) is present or when `getSession()` returns null/no user id.
- `mountBetterAuth()` defaults to `trustProxy: false` (ignores `x-forwarded-proto` unless explicitly opted in), sanitizes `host` and control characters, and prevents origin confusion when constructing absolute `Request` URLs.

### JWKS / OIDC (`@nextrush/auth/jwks`)

```ts
import {
  jwksAuthProvider,
  keycloakClaimMapper,
} from '@nextrush/auth/jwks';

const provider = jwksAuthProvider({
  name: 'keycloak',
  jwksUri: 'https://sso.example.com/realms/main/protocol/openid-connect/certs',
  issuer: 'https://sso.example.com/realms/main',
  audience: 'my-api',
  algorithms: ['RS256', 'ES256', 'EdDSA'],
  expectedTokenUse: 'access',
  clockSkewSeconds: 30,
  maxTokenAgeMs: 3600_000,
  ttlMs: 300_000,
  minRefreshIntervalMs: 30_000,
  maxKeys: 64,
  timeoutMs: 5_000,
  mapClaims: keycloakClaimMapper({ clientId: 'my-api' }),
});
```

- Built on Web Crypto `crypto.subtle`; rejects `alg: none` and any algorithm outside `RS256`, `ES256`, `EdDSA`.
- Checks `iss`, `aud` (string or array), `exp` (`requireExp: true` by default), `nbf`, `iat`, optional `maxTokenAgeMs`, JWK `use === 'sig'` / `key_ops` / `alg`, and rejects unsupported `crit` JOSE headers.
- ID-token confusion guard: when `expectedTokenUse: 'access'`, rejects tokens with a different `token_use` or with a `nonce` claim.
- Single-flight bounded LRU key cache (`maxKeys: 64`, `ttlMs: 300_000`, `timeoutMs: 5_000`) with `minRefreshIntervalMs: 30_000` cooldown on unknown-`kid` refreshes (attempt timestamp is recorded before fetching so failing refreshes still respect the cooldown).
- Built-in claim mappers: `keycloakClaimMapper`, `oktaClaimMapper`, `auth0ClaimMapper`, `clerkClaimMapper`.

### Webhook HMAC (`@nextrush/auth/webhook`)

```ts
import { verifyWebhook, requireWebhookContext } from '@nextrush/auth/webhook';
import { createMemoryReplayStore } from '@nextrush/auth/testing';

const replayStore = createMemoryReplayStore(); // use a shared store (e.g. Redis) in multi-instance prod

app.post(
  '/webhooks/stripe',
  verifyWebhook({
    provider: 'stripe',
    secrets: [process.env.WEBHOOK_SECRET_CURRENT!, process.env.WEBHOOK_SECRET_PREVIOUS!],
    algorithm: 'SHA-256',
    signatureHeader: 'x-webhook-signature',
    timestampHeader: 'x-webhook-timestamp',
    deliveryIdHeader: 'x-webhook-delivery-id',
    toleranceSeconds: 300,
    replayStore,
  }),
  (ctx) => {
    const wh = requireWebhookContext(ctx);
    ctx.json({ received: true, keyIndex: wh.keyIndex, deliveryId: wh.deliveryId });
  }
);
```

- Produces a dedicated non-user `WebhookVerificationContext` (`kind: 'webhook'`, `verified: true`, `provider`, `deliveryId?`, `timestamp`, `algorithm`, `keyIndex`, `rawBody`) stored at `WEBHOOK_CONTEXT_KEY`. It is never stored in `AUTH_CONTEXT_KEY`.
- Verifies constant-time HMAC (`SHA-256` or `SHA-512`) over `<timestamp>.<rawBody>` (or custom `buildSignedPayload`) across multiple active secrets for zero-downtime secret rotation.
- Mount before `bodyParser()` so raw request bytes remain intact (otherwise throws `500 AUTH_WEBHOOK_BODY_CONSUMED`), or provide `getRawBody(ctx)`.
- When `replayStore` is configured, it must implement atomic `claim({ provider, deliveryId, expiresAt })`; duplicates fail with `409 AUTH_WEBHOOK_REPLAYED`, missing delivery IDs fail with `401 AUTH_WEBHOOK_DELIVERY_ID_MISSING`, and store failures fail closed with `500 AUTH_WEBHOOK_REPLAY_STORE_FAILED`.
- Tagged with `StageKind.GUARD`, `StageEffects.READS_BODY`, and capability `'webhook-hmac'`.

## CLS helper (`@nextrush/auth/cls`)

Propagate the request's `AuthContext` into services via `@nextrush/cls` without threading `ctx` through every function:

```ts
import { createAuthClsStore, authClsMiddleware } from '@nextrush/auth/cls';

export const authCls = createAuthClsStore();

app.use(auth.optional());
app.use(authClsMiddleware(authCls));

// Inside a service or repository called during the request:
const current = authCls.require();
const scope = authCls.requireScope();
```

Reading outside an active CLS scope (`getOrThrow()`, `require()`, `requireScope()`) fails closed with `500 AUTH_CLS_CONTEXT_NOT_ACTIVE`.

## Error codes (`nextrush.error.v1`)

Thrown errors use canonical `@nextrush/errors` subclasses (`UnauthorizedError` for `401`, `ForbiddenError` for `403`, `NotFoundError` for `404`, `ConflictError` for `409`, `ServiceUnavailableError` for `503`, and `InternalServerError` for `5xx`) with `AUTH_*` or `AUTHZ_*` `.code` values and actionable `fix` guidance. Use `isAuthError(err)` to match `AuthError` instances and any `HttpError` whose `.code` starts with `AUTH_` or `AUTHZ_` (masked cross-tenant `404 NOT_FOUND` returns `false`). `AuthError` remains exported for backwards compatibility and custom errors.

| Code | Class | HTTP | Meaning |
| --- | --- | --- | --- |
| `AUTH_REQUIRED` | `UnauthorizedError` | `401` | No provider claimed the request in required mode, or `requireAuth()` found no authenticated context |
| `AUTH_INVALID_CREDENTIALS` | `UnauthorizedError` | `401` | Invalid, malformed, or expired credentials (also thrown in `mode: 'optional'`) |
| `AUTH_IMPERSONATION_EXPIRED` | `UnauthorizedError` | `401` | Missing, non-finite, or expired `impersonation.expiresAt` |
| `AUTH_IMPERSONATION_INVALID` | `UnauthorizedError` | `401` | Invalid impersonation context (`actorId` or `reason` missing) |
| `AUTH_IMPERSONATION_NESTED` | `ForbiddenError` | `403` | Nested impersonation attempted |
| `AUTH_IMPERSONATION_FORBIDDEN` | `ForbiddenError` | `403` | Impersonation disabled or action absent from `allowedActions` |
| `AUTHZ_SCOPE_DENIED` | `ForbiddenError` | `403` | Inactive/non-member authority, missing scope, or mismatched requested scope hint |
| `AUTHZ_DENIED` | `ForbiddenError` | `403` | Authorization policy returned deny |
| `AUTHZ_CROSS_TENANT_DENIED` | `ForbiddenError` | `403` | Cross-tenant denial (default audit reason code; masked to `404 NOT_FOUND` when `crossTenantDenialMode: '404'`) |
| `AUTHZ_CONSTRAINT_INVALID` | `ForbiddenError` | `403` | `ScopeConstraint` used a forbidden key, non-allowlisted field/operator, or tried to override `tenantId` |
| `NOT_FOUND` | `NotFoundError` | `404` | Masked cross-tenant denial returned by `authMaskedNotFoundError()` when `crossTenantDenialMode: '404'` |
| `AUTHZ_EVALUATOR_TIMEOUT` | `ServiceUnavailableError` | `503` | Policy evaluator exceeded `timeoutMs` (`retryable: true`, no default retries) |
| `AUTHZ_EVALUATION_FAILED` | `InternalServerError` | `500` | Policy evaluator threw unexpectedly (`expose: false`) |
| `AUTHZ_AUTHORITY_FAILED` | `InternalServerError` | `500` | Authority resolver threw unexpectedly (`expose: false`) |
| `AUTH_PROVIDER_FAILED` | `InternalServerError` / `ServiceUnavailableError` | `500` (`503` JWKS) | Authentication provider or JWKS fetch threw unexpectedly (`expose: false`) |
| `AUTH_STATE_MUTATION_ERROR` | `InternalServerError` | `500` | Attempted to overwrite `ctx.state[AUTH_CONTEXT_KEY]` without `{ replace: true }` |
| `AUTHZ_AUDIT_REQUIRED` | `InternalServerError` | `500` | `mandatoryAudit: true` without `onDecision` |
| `AUTHZ_AUDIT_FAILED` | `InternalServerError` | `500` | Mandatory `onDecision` callback threw or rejected (`expose: false`) |
| `AUTH_CONFIG_INVALID` | `InternalServerError` | `500` | Invalid `@nextrush/auth` configuration passed at startup |
| `AUTH_CLS_CONTEXT_NOT_ACTIVE` | `InternalServerError` | `500` | CLS auth store read outside an active CLS request scope (`expose: false`) |
| `AUTH_WEBHOOK_TIMESTAMP_INVALID` | `UnauthorizedError` | `401` | Missing or non-integer webhook timestamp header |
| `AUTH_WEBHOOK_TIMESTAMP_EXPIRED` | `UnauthorizedError` | `401` | Webhook timestamp outside `toleranceSeconds` |
| `AUTH_WEBHOOK_SIGNATURE_INVALID` | `UnauthorizedError` | `401` | Missing, malformed, or mismatched webhook HMAC signature |
| `AUTH_WEBHOOK_DELIVERY_ID_MISSING` | `UnauthorizedError` | `401` | Missing delivery ID header while `replayStore` is enabled |
| `AUTH_WEBHOOK_REPLAYED` | `ConflictError` | `409` | Duplicate webhook delivery rejected by `ReplayStore.claim()` |
| `AUTH_WEBHOOK_BODY_CONSUMED` | `InternalServerError` | `500` | Request body was consumed before `verifyWebhook()` ran |
| `AUTH_WEBHOOK_REPLAY_STORE_FAILED` | `InternalServerError` | `500` | `ReplayStore.claim()` threw or rejected (`expose: false`) |
| `AUTH_PEER_MISSING` | `InternalServerError` | `500` | `nextrush/auth` imported without `@nextrush/auth` installed |

## Honest AX security boundary

`@nextrush/auth` tags every middleware and guard with canonical `@nextrush/stage-meta` metadata (`StageKind.GUARD`, `StageEffects.PARSES_IDENTITY`, `StageEffects.ENFORCES_AUTHN`, `StageEffects.ENFORCES_AUTHZ`, `MIDDLEWARE_NAME_KEY`, `GUARD_DENY_STATUS_KEY`, and `'webhook-hmac'` capability).

`@nextrush/ax` verifies:
- Declared security capabilities and stage effects
- Missing security coverage on protected or mutating routes
- Opaque, untagged guards (`NR_SEC_OPAQUE_GUARD`)
- Individual guard names in runtime traces
- Functional-vs-Class track parity

`@nextrush/ax` does **not** mathematically prove that authorization callback business logic is correct. For example, `authorize(() => true)` declares `ENFORCES_AUTHZ` while allowing every request. Treat AX output as structural verification, and cover policy logic with unit, property, and adversarial tests.

## Migration (`0.2.x -> 0.3.0-beta.0`)

`@nextrush/auth` `0.3.0-beta.0` removes legacy multi-tenant duality before `1.0`:

1. **`TenantScope` fields:** `orgId`, `branchId`, and `workspaceId` are removed. Replace them with `path: [{ kind: 'org', id }, { kind: 'branch', id }]`.
2. **Multi-tenant `grants[]`:** Move scoped `roles` and `permissions` into `grants: [{ tenantId, path: [], roles, permissions, inherit? }]` (`<= 256` entries). Combining top-level `roles`/`permissions` with `grants` throws `AUTH_CONFIG_INVALID`. Single-tenant apps without `@nextrush/tenancy` may continue using top-level `roles`/`permissions`.
3. **Fail-closed ambient tenant binding:** Unscoped authenticated principals now fail closed (`403 AUTHZ_SCOPE_DENIED` / masked `404`) whenever an ambient `@nextrush/tenancy` tenant is present unless `allowCrossTenantAmbient: true` is set explicitly.
4. **One-way containment:** `bindingCoversPath()` requires `grant.tenantId === targetTenantId` and either exact equality (`inherit: false`) or ancestor-to-descendant prefix (`inherit !== false`). Branch-only roles never escalate to tenant-root routes.
5. **JWKS mappers:** Replace hardcoded `orgId` mappings with `scopeClaims: [{ claim, kind }]` emitting `path: ScopeNode[]`.
6. **Helpers:** Use `grantedScopes(auth, { role?, permission? })` to list authorized scopes for multi-branch queries.

## Architecture and decisions

For internal module boundaries, 4-contract diagrams, request sequence flow, `ScopeConstraint` allowlist and `ReplayStore` boundaries, and invariants, see [ARCHITECTURE.md](./ARCHITECTURE.md).

- Governing RFC: [RFC-063](../../../docs/RFC/framework-composition/063-decoupled-auth-and-class-guard-parity.md)
- Governing ADR: [ADR-0049](../../../docs/adr/framework-composition/ADR-0049-hexagonal-auth-context-and-policy-engine.md)

## License

MIT - see [LICENSE](../../../LICENSE).
