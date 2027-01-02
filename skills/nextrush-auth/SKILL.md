---
name: nextrush-auth
description: >
  Decoupled L1 authentication, authority resolution, authorization, and guard-parity playbook for NextRush
  (`@nextrush/auth` and optional `nextrush/auth`). Covers `createAuth<Role, Permission>()`, `okAuth`,
  `unauthenticated`, `abstain`, `isAuthenticated`, `getAuth`, `AuthenticatedAuth`, `isAuthError`,
  canonical `@nextrush/errors` subclasses, `forwardStageMeta` from `'nextrush'`, `auth.optional()`,
  `auth.protect(evaluator, options)`, `createClassAuthGuard`, `@CurrentAuth`, `@CurrentScope`,
  `composeProviders`, multi-tenant SaaS (`Tenant -> Org -> Branch`), Better Auth, JWKS/OIDC, Webhook HMAC,
  `ReplayStore.claim()`, external async policy evaluators, impersonation, `@Public()`/`@AuthPolicy()`,
  `ScopeConstraint` allowlists, `auditHashSalt`/`hashIdentifier`, CLS isolation, `@nextrush/auth/testing`,
  error codes, and honest AX boundaries.
license: MIT
compatibility: Bun 1.1+ (recommended), Node.js 24+, Deno, Cloudflare Workers, Vercel/Netlify Edge, AWS Lambda. TypeScript 5+.
metadata:
  framework: nextrush
  author: "0xTanzim"
  area: auth
---

# NextRush Auth (`@nextrush/auth`)

Runtime-independent L1 identity integration, canonical authority resolution, authorization, context propagation, and AX security metadata for NextRush. Zero `node:*`, `process`, `Buffer`, `Deno`, or `Bun` imports.

Optional `nextrush/auth` re-exports the root API and throws `500 AUTH_PEER_MISSING` if `@nextrush/auth` is not installed.

Hub: [nextrush](../nextrush/SKILL.md) | Functional: [nextrush-functional](../nextrush-functional/SKILL.md) | Class: [nextrush-class](../nextrush-class/SKILL.md)

## Install & Runtime Matrix

```bash
bun add @nextrush/auth
# Optional peer packages (only if you import ./class or ./cls):
bun add @nextrush/class @nextrush/cls
```

| Subpath | Runtime Status | Requires Peer | Primary Exports |
|---|---|---|---|
| `@nextrush/auth` (or `nextrush/auth`) | Bun -> Node >= 24 -> Edge -> Lambda -> Deno | — | `createAuth`, `okAuth`, `unauthenticated`, `abstain`, `isAuthenticated`, `getAuth`, `requireAuth`, `setAuth`, `authenticate`, `composeProviders`, `resolveAuthority`, `validateImpersonation`, `authorize`, `validateScopeConstraints`, `buildScopedFilter`, `requireRole`, `requirePermission`, `requireScope`, `buildScopePath`, `getScopeId`, `grantedScopes`, `forbidImpersonation`, `isAuthError`, `AuthError` |
| `@nextrush/auth/better-auth` | Portable (Fetch `Headers`/`Request`/`Response`) | — | `betterAuthProvider`, `mountBetterAuth` |
| `@nextrush/auth/jwks` | Portable (`crypto.subtle`, `fetch`) | — | `jwksAuthProvider`, `createJwksVerifier`, `keycloakClaimMapper`, `oktaClaimMapper`, `auth0ClaimMapper`, `clerkClaimMapper` |
| `@nextrush/auth/webhook` | Portable (`crypto.subtle`) | — | `verifyWebhook`, `getWebhookContext`, `requireWebhookContext`, `constantTimeEqualBytes`, `WEBHOOK_CONTEXT_KEY` |
| `@nextrush/auth/class` | Portable | `@nextrush/class` | `createClassAuth`, `createClassAuthGuard`, `createAuthGuard`, `createAuthorityGuard`, `createAuthorizeGuard`, `CurrentAuth`, `CurrentScope`, `Public`, `AuthPolicy` |
| `@nextrush/auth/cls` | AsyncLocalStorage-backed runtimes | `@nextrush/cls` | `createAuthClsStore`, `authClsMiddleware` |
| `@nextrush/auth/testing` | Portable | — | `mockAuthProvider`, `mockAuthorityResolver`, `createTestAuthContext`, `asImpersonator`, `createMemoryReplayStore` |

> In Functional handlers, `ctx.json()` returns `void` — **never** write `return ctx.json(...)`. In Class controller methods, return plain data (or call `ctx.json()` without returning it).

---

## 1. Quickstart Golden Path (`createAuth<Role, Permission>`, `okAuth`, `isAuthenticated`)

Start with `createAuth<Role, Permission>()`. It composes authentication, optional live authority resolution, and authorization behind `auth.optional()` and `auth.protect()` with zero-cast role/permission typing while locking audit defaults so routes cannot downgrade `mandatoryAudit: true`.

### Shared Setup (`src/auth.ts`)

```typescript
import {
  abstain,
  createAuth,
  okAuth,
  unauthenticated,
  type AuthProvider,
  type TenantScope,
} from '@nextrush/auth';

type Role = 'admin' | 'member';
type Permission = 'orders:read' | 'orders:write';

const myProvider: AuthProvider<Role, Permission> = {
  name: 'session',
  authenticate(ctx) {
    const token = ctx.get('authorization');
    if (!token) return abstain('No Authorization header');
    if (token !== 'Bearer demo-token') {
      return unauthenticated('Invalid bearer token');
    }
    return okAuth<Role, Permission>({
      id: 'user-1',
      method: 'bearer',
      roles: ['member'],
      permissions: ['orders:read'],
    });
  },
};

export const auth = createAuth<Role, Permission>({
  provider: myProvider,
  authority: ({ auth: current }) => ({
    status: 'active',
    scope: { tenantId: 'tenant-1' } satisfies TenantScope,
    roles: current.roles,
    permissions: current.permissions,
    authorityVersion: 1,
  }),
  defaults: {
    onDecision: (event) => {
      console.log(JSON.stringify(event));
    },
    mandatoryAudit: true, // locked: route-level options cannot downgrade to false
    minimizeAuditIdentifiers: true,
    auditHashSalt: process.env.AUDIT_HASH_SALT, // >= 16 non-whitespace chars; sync pure-JS SHA-256 -> redacted:<32-hex>
    crossTenantDenialMode: '404',
  },
});
```

### Functional Track (`src/app.ts`)

```typescript
import { createApp, errorHandler } from 'nextrush';
import { getAuth, isAuthenticated, requirePermission, type AuthenticatedAuth } from '@nextrush/auth';
import { auth } from './auth.js';

export const app = createApp();
app.use(errorHandler({ logMinStatus: 500 }));

app.get('/public', auth.optional(), (ctx) => {
  const current = getAuth(ctx);
  ctx.json({ userId: isAuthenticated(current) ? current.principal.id : null });
});

app.get(
  '/orders',
  auth.protect(requirePermission('orders:read'), { timeoutMs: 1_500 }),
  (ctx) => {
    const current = getAuth(ctx) as AuthenticatedAuth;
    ctx.json({
      userId: current.principal.id,
      tenantId: current.scope?.tenantId,
    });
  },
);

// Bun entrypoint:
// import { serve } from '@nextrush/adapter-bun';
// await serve(app, { port: 8080 });
```

### Class Track (`src/orders.controller.ts`)

```typescript
import { Controller, Get, UseGuard } from 'nextrush/class';
import {
  isAuthenticated,
  requirePermission,
  type AuthContext,
  type AuthenticatedAuth,
  type TenantScope,
} from '@nextrush/auth';
import { createClassAuthGuard, CurrentAuth, CurrentScope } from '@nextrush/auth/class';
import { auth } from './auth.js';

const optionalGuard = createClassAuthGuard(auth, { mode: 'optional' });
const ordersGuard = createClassAuthGuard(auth, requirePermission('orders:read'));

@Controller('/orders')
export class OrdersController {
  @Get('/public')
  @UseGuard(optionalGuard)
  publicSummary(@CurrentAuth({ required: false }) current: AuthContext | undefined) {
    return { userId: isAuthenticated(current) ? current.principal.id : null };
  }

  @Get()
  @UseGuard(ordersGuard)
  list(@CurrentAuth() current: AuthenticatedAuth, @CurrentScope() scope: TenantScope) {
    return { userId: current.principal.id, tenantId: scope.tenantId };
  }
}
```

Key contract details:
- `okAuth(input)` builds a full `{ status: 'authenticated', auth }` resolution with `authenticated: true`, `authoritySource: 'token'`, default empty `roles`/`permissions`/`claims`, and mirrored `principal` fields.
- `unauthenticated(reason?, options?)` and `abstain(reason?)` build typed failure and pass-through resolutions without repeating object literals.
- `isAuthenticated(auth)` narrows `AuthContext<TRole, TPermission> | undefined` to `AuthenticatedAuth<TRole, TPermission>`.
- `auth.optional()` and `createClassAuthGuard(auth, { mode: 'optional' })` let `'abstain'` pass through as a frozen `UnauthenticatedAuthContext`, but **still reject `'unauthenticated'` with `401`**.
- When `authority` is configured on `createAuth()`, `auth.optional()` runs `resolveAuthority` only if `authenticate` succeeded.
- Passing `evaluate` together with `mode: 'optional'` in `createClassAuthGuard()` throws `500 AUTH_CONFIG_INVALID`.
- `@CurrentAuth()` throws `401 AUTH_REQUIRED` if unauthenticated. `@CurrentScope()` throws `401 AUTH_REQUIRED` if unauthenticated or `403 AUTHZ_SCOPE_DENIED` if no canonical `scope` is attached.
- `auth.optional()` tags `StageEffects.PARSES_IDENTITY` only (never `StageEffects.ENFORCES_AUTHZ`). `auth.protect()` composes cleanly after `auth.optional()`, after an earlier `auth.protect()` (reusing same-provider auth state), or across a second step-up provider with `{ reauthenticate: true }`. Direct `setAuth()` without `{ replace: true }` still fails closed with `AUTH_STATE_MUTATION_ERROR`.
- `getAuth<TRole, TPermission>(ctx)` and `requireAuth<TRole, TPermission>(ctx)` accept optional type parameters (defaulting to `string`).
- `resolveAuthority()` honors `crossTenantDenialMode: '404'` identically to `authorize()` for `not_member`, `inactive`, and `tenantId` scope mismatches.
- `requireScope()` and `normalizeScope()` fail closed (`AUTHZ_SCOPE_DENIED`) on empty, whitespace, non-string, inherited, prototype-pollution (`__proto__`, `constructor`, `prototype`), and zero-field scope objects. `requireScope()` also fails closed on unknown scope keys.
- `auditHashSalt`, when provided (`!== undefined`), must have at least 16 non-whitespace characters or construction throws `AUTH_CONFIG_INVALID`.
- `verifyWebhook()` reads `ctx.rawBody` (`Uint8Array`) when `bodySource` was already consumed by global `bodyParser({ rawBody: true })`.
- `auth.protect()` accepts:
  - a single `PolicyEvaluator` function or `{ name?, evaluate }` object (without protect-option keys),
  - 2-arg `auth.protect(evaluator, options)` where `options` is `Omit<AuthProtectOptions<TRole, TPermission>, 'evaluate'>`, or
  - a single `AuthProtectOptions` object (`{ evaluate?, name?, timeoutMs?, action?, allowImpersonation?, crossTenantDenialMode?, extractRequestedScope?, allowCrossTenantAmbient?, constraintValidation?, reauthenticate?, refreshAuthority?, onDecision?, mandatoryAudit?, minimizeAuditIdentifiers?, hashIdentifier?, auditHashSalt?, clock? }`).
- For **brownfield middleware wrappers**, import `forwardStageMeta` from `'nextrush'` (also exported from `@nextrush/core` and `@nextrush/stage-meta`) so wrapped auth middleware preserves `GUARD_DENY_STATUS_KEY`, `STAGE_SECURITY_CAPABILITIES`, `STAGE_KIND`, `STAGE_EFFECTS`, `MIDDLEWARE_NAME_KEY`, and wrapped-origin metadata:

```typescript
import { forwardStageMeta } from 'nextrush';
import type { Middleware } from '@nextrush/types';

function withTiming(inner: Middleware): Middleware {
  const wrapped: Middleware = async (ctx, next) => {
    const start = performance.now();
    try {
      await inner(ctx, next);
    } finally {
      ctx.set('x-auth-ms', String(Math.round(performance.now() - start)));
    }
  };
  return forwardStageMeta(inner, wrapped);
}
```

---

## 2. Progressive Disclosure: `createAuth` vs Low-Level Primitives

Use `createAuth()` for standard routes and controllers. Drop to the three sequential middleware primitives when you need different middleware placement (for example, running a rate limiter or route-level CLS store between `authenticate` and `resolveAuthority`, or reusing one `authenticate` middleware across an entire router while adding per-route `authorize`).

```text
authenticate(provider)  ──▶  resolveAuthority(resolver)  ──▶  authorize(evaluator)
   PARSES_IDENTITY              ENFORCES_AUTHZ                   ENFORCES_AUTHZ
   + ENFORCES_AUTHN             canonical replace                AbortSignal + timeout
   (if mode: 'required')        ({ replace: true })              403 or masked 404
```

| Need | Use |
|---|---|
| Standard protected/optional routes & controllers | `createAuth()` + `auth.protect()` / `auth.optional()` / `createClassAuthGuard()` |
| Mount auth once globally, authorize per route | `authenticate()` + per-route `authorize()` (or `createAuthGuard` / `createAuthorizeGuard`) |
| Insert custom work between authn and tenant lookup | `authenticate()` -> custom mw -> `resolveAuthority()` -> `authorize()` |
| Compose multiple credentials (API key, JWT, cookie) | `composeProviders()` passed into `createAuth({ provider })` or `authenticate()` |
| Pre-auth subdomain/custom-domain tenant resolution | `defineTenancy().from(subdomain(...), customDomain()).resolve(...).build()` (`@nextrush/tenancy`) |
| Enforce tenant-scoped DB filters from untrusted hints | `resolveAuthority({ extractRequestedScope })` (or the tenant resolved by `@nextrush/tenancy`) + `buildScopedFilter()` |

Low-level Functional example:

```typescript
import { createRouter } from 'nextrush';
import {
  authenticate,
  authorize,
  requirePermission,
  resolveAuthority,
} from '@nextrush/auth';

const api = createRouter();
api.use(authenticate(provider, { mode: 'required' }));
api.use(resolveAuthority(resolver, { extractRequestedScope }));

api.get('/invoices', authorize(requirePermission('invoices:read')), (ctx) => {
  ctx.json({ ok: true });
});
```

Storage invariants:
- `setAuth()` attaches the frozen normalized `AuthContext` non-enumerably at `ctx.state[AUTH_CONTEXT_KEY]`.
- `raw` is **never** frozen so adapters can preserve Proxy/getter payloads.
- Overwriting an existing `AUTH_CONTEXT_KEY` without `{ replace: true }` throws `500 AUTH_STATE_MUTATION_ERROR`.
- `sanitizeClaims()` uses null-prototype objects, strips `__proto__`, `constructor`, and `prototype`, skips circular references, and deeply freezes claims.

---

## 3. `composeProviders` Waterfall & `selectProvider`

Every `AuthProvider.authenticate(ctx, signal?)` returns a 3-way `AuthResolution`:

- `{ status: 'authenticated', auth }` — stop immediately, validate impersonation if present, store context, proceed.
- `{ status: 'unauthenticated', reason?, code?, statusCode?, fix?, cause?, provider? }` — **stop immediately and fail closed with `401`** (do **not** fall through to the next provider or anonymous mode).
- `{ status: 'abstain', reason?, provider? }` — continue to the next provider; if all abstain, `mode: 'required'` throws `401 AUTH_REQUIRED`, `mode: 'optional'` stores `UnauthenticatedAuthContext` and continues.

```typescript
import { composeProviders, createAuth, type AuthProvider } from '@nextrush/auth';

const provider = composeProviders(
  [apiKeyProvider, jwksProvider, sessionCookieProvider],
  {
    name: 'edge-waterfall',
    selectProvider(ctx) {
      // Return a provider name, an AuthProvider instance, or undefined to run the waterfall.
      if (ctx.get('x-api-key')) return 'api-key';
      if (ctx.get('authorization')?.toLowerCase().startsWith('bearer ')) return 'jwks';
      return undefined;
    },
  },
);

export const auth = createAuth({ provider });
```

Downgrade-prevention rules enforced by `composeProviders()`:
- Returning `null`, an unknown provider name, or an invalid object from `selectProvider()` fails closed with `{ status: 'unauthenticated', code: 'AUTH_INVALID_CREDENTIALS', statusCode: 401 }`.
- Empty or invalid provider arrays throw `500 AUTH_CONFIG_INVALID` synchronously at construction time.
- If a chosen provider returns `'abstain'`, `selectProvider()` does **not** fall back to the remaining waterfall. Return `undefined` from `selectProvider()` when you want waterfall behavior.

---

## 4. Multi-Tenant SaaS (`Tenant -> Org -> Branch`) Recipe

Canonical scope uses `TenantScope<TMeta>` (`{ tenantId, path?, metadata? }`). `path` is an ordered list of `{ kind, id }` nodes, read cleanly via `getScopeId(scope, 'branch')`. Legacy `orgId`, `branchId`, and `workspaceId` fields were removed in `@nextrush/auth` `0.2.0` (upgrade note from `0.2.0-beta.2`: move `orgId`/`branchId` into `path: [{ kind: 'org', id }, { kind: 'branch', id }]`, read with `getScopeId(scope, 'branch')`, and type custom attributes via `TenantScope<MyMeta>`). Client-supplied headers, params, or query values are **untrusted `requested` hints** — never copy them directly into `auth.scope` or SQL.

### Pre-Auth Multi-Tenancy (`@nextrush/tenancy`)

For public storefronts, subdomain or custom-domain routing, and hierarchical ERPs, load the dedicated [nextrush-tenancy](../nextrush-tenancy/SKILL.md) skill (`https://nextrush.dev/docs/tenancy`) and mount `tenancy.middleware()` from `@nextrush/tenancy` (or `nextrush/tenancy`) before `auth.protect()`. It stores a frozen strict-JSON `Tenant<TData, K>` (`{ tenantId, path, data, region?, cell?, version? }`) at `ctx.state[TENANT_CONTEXT_KEY]`.

```typescript
import { customDomain, defineTenancy, okTenant, subdomain, tenantDenied, tenantNotFound } from '@nextrush/tenancy';

const tenancy = defineTenancy('app')
  .from(subdomain({ rootDomain: 'example.com' }), customDomain({ ignoreDomains: ['example.com'] }))
  .denyMode('404')
  .cache({ ttlMs: 30_000, negativeTtlMs: 5_000 })
  .resolve(async ({ source, value, signal }) => {
    const row = await findTenant(source, value, signal);
    if (!row) return tenantNotFound();
    if (row.suspended) return tenantDenied('TENANT_SUSPENDED', 423);
    return okTenant(row.id, { plan: row.plan }, { path: [{ kind: 'org', id: row.orgId }] });
  })
  .build();

app.use(tenancy.middleware());
```

- **One-way scoped grants (`@nextrush/auth` `0.2.0+`):** Multi-tenant roles and permissions live in `grants: readonly ScopedGrant[]` (`<= 256` cap; legacy `orgId`/`branchId`/`workspaceId` removed). `bindingCoversPath()` checks strictly one-way ancestor-to-descendant containment (`inherit: false` = exact node). Unscoped authenticated principals fail closed when an ambient tenant is present unless `allowCrossTenantAmbient: true`.
- **Rebind & order parity:** `narrow()` invokes `AUTH_REBIND_HOOK_KEY` synchronously if auth ran first (failing closed `500` if missing). `ALLOW_CROSS_TENANT_AMBIENT_KEY` makes `allowCrossTenantAmbient: true` symmetric in both mount orders. Use `grantedScopes(auth, filter?)` to list authorized scopes.
- **Subpaths:** `@nextrush/tenancy/class` (`defineClassTenancy`, `createTenantGuard`, `CurrentTenant`), `@nextrush/tenancy/propagation` (`createTenantSigner`, `createTenantVerifier`, `trustSigned`, queue envelopes), `@nextrush/tenancy/cls` (`createTenantClsStore`, `tenantClsMiddleware`), `@nextrush/tenancy/testing` (`createTestTenant`, `seedTestTenant`, `createMemoryTenantStore`).
- Database isolation such as Postgres RLS stays in your repository code.

### Authority Resolution Without `@nextrush/tenancy`

```typescript
import {
  buildScopedFilter,
  createAuth,
  getScopeId,
  requireAuth,
  type AuthorityResolution,
  type ScopeConstraint,
  type ScopeNode,
  type TenantScope,
} from '@nextrush/auth';
import { createApp, errorHandler } from 'nextrush';

interface MembershipRecord {
  active: boolean;
  tenantId: string;
  orgId: string;
  branchId: string;
  roles: string[];
  permissions: string[];
  entitlements: string[];
  version: number;
}

declare function lookupMembership(
  userId: string,
  hint: Partial<TenantScope> | undefined,
  signal: AbortSignal | undefined,
): Promise<MembershipRecord | null>;

export const auth = createAuth({
  provider: jwksProvider,
  defaults: {
    crossTenantDenialMode: '404', // masks cross-tenant policy denials to generic 404 NOT_FOUND
    extractRequestedScope(ctx) {
      const tenantId = ctx.get('x-tenant-id');
      const orgId = ctx.get('x-org-id');
      const branchId = ctx.get('x-branch-id');
      if (!tenantId && !orgId && !branchId) return undefined;
      const path: ScopeNode[] = [
        ...(orgId ? [{ kind: 'org', id: orgId }] : []),
        ...(branchId ? [{ kind: 'branch', id: branchId }] : []),
      ];
      return {
        ...(tenantId ? { tenantId } : {}),
        ...(path.length > 0 ? { path } : {}),
      };
    },
    constraintValidation: {
      allowedFields: ['tenantId', 'orgId', 'branchId', 'status', 'ownerId'],
      allowedOps: ['eq', 'neq', 'in', 'not_in', 'exists'],
      pathFieldMap: { org: 'orgId', branch: 'branchId' },
    },
  },
  async authority({ auth: current, requested, signal }): Promise<AuthorityResolution> {
    const member = await lookupMembership(current.principal.id, requested, signal);
    if (!member) return { status: 'not_member', reason: 'No membership for requested scope' };
    if (!member.active) return { status: 'inactive', reason: 'Membership suspended' };

    // Canonical replacement: overwrites stale token roles, permissions, entitlements, and version.
    return {
      status: 'active',
      scope: {
        tenantId: member.tenantId,
        path: [
          { kind: 'org', id: member.orgId },
          { kind: 'branch', id: member.branchId },
        ],
      },
      roles: member.roles,
      permissions: member.permissions,
      entitlements: member.entitlements,
      authorityVersion: member.version,
    };
  },
});

const app = createApp();
app.use(errorHandler());

app.get(
  '/tenants/:tenantId/orders',
  auth.protect({
    evaluate(ctx, current) {
      if (ctx.params.tenantId !== current.scope?.tenantId) {
        // Masked to generic 404 NOT_FOUND by crossTenantDenialMode: '404'
        // while audit retains crossTenant: true and real reasonCode.
        return { allow: false, crossTenant: true, reasonCode: 'AUTHZ_CROSS_TENANT_DENIED' };
      }
      return current.permissions.includes('orders:read');
    },
  }),
  (ctx) => {
    const current = requireAuth(ctx);
    const scope = current.scope as TenantScope;
    const branchId = getScopeId(scope, 'branch');

    // Validate any user-supplied query/filter constraints against an explicit allowlist.
    const userFilters: ScopeConstraint[] = [
      ...(branchId ? [{ field: 'branchId', op: 'eq' as const, value: branchId }] : []),
      { field: 'status', op: 'in', value: ['open', 'paid'] },
    ];
    const safeFilter = buildScopedFilter(scope, userFilters, {
      allowedFields: ['tenantId', 'orgId', 'branchId', 'status', 'ownerId'],
      allowedOps: ['eq', 'neq', 'in', 'not_in', 'exists'],
      pathFieldMap: { org: 'orgId', branch: 'branchId' },
    });
    // safeFilter[0] is always { field: 'tenantId', op: 'eq', value: scope.tenantId }.
    ctx.json({ scope, filter: safeFilter });
  },
);
```

What `resolveAuthority()` and `buildScopedFilter()` enforce:
- **Canonical replacement:** On `'active'`, `roles`, `permissions`, `entitlements`, `authorityVersion`, `scope`, and `claims` replace token values via `setAuth(ctx, nextAuth, { replace: true })` and set `authoritySource: 'authority'`. Stale token roles/permissions are **never** merged.
- **Untrusted `requested` check:** If `tenantId` or `path` in `requested` disagrees with the canonical scope (or if any unknown/legacy field such as `orgId`/`branchId`/`workspaceId` is present), `resolveAuthority()` throws `403 AUTHZ_SCOPE_DENIED` and audits `crossTenant: true`.
- **Constraint defense:** `validateScopeConstraints()` and `buildScopedFilter()` throw `403 AUTHZ_CONSTRAINT_INVALID` on prototype-pollution keys (`__proto__`, `constructor`, `prototype`), non-allowlisted fields/ops, non-array values for `in`/`not_in`, or any attempt to override `tenantId`.
- **Masked 404:** When `authorize()` sees `{ allow: false, crossTenant: true }` with `crossTenantDenialMode: '404'`, the HTTP response is a generic `404 NOT_FOUND` (no fix hint or internal reason leaked), and `GUARD_DENY_STATUS_KEY` is set to `404`.
- **Data layer:** Always apply the returned `safeFilter` inside your repository query builder or database RLS policy.

---

## 5. Better Auth Recipe (`@nextrush/auth/better-auth`)

Keep session resolution (`betterAuthProvider`) separate from HTTP endpoint mounting (`mountBetterAuth`).

```typescript
import { createApp, errorHandler } from 'nextrush';
import { createAuth, requireAuth } from '@nextrush/auth';
import { betterAuthProvider, mountBetterAuth } from '@nextrush/auth/better-auth';
import { betterAuth } from 'better-auth';

const betterAuthInstance = betterAuth({
  // ...your Better Auth config
});

export const auth = createAuth({
  provider: betterAuthProvider(betterAuthInstance, {
    // Defaults: credentialHeaders: ['cookie', 'authorization'], requireCredentialHeader: true
    mapRoles: (payload) => {
      const role = payload.user?.role;
      if (typeof role === 'string') return [role];
      return Array.isArray(role) ? role.filter((r): r is string => typeof r === 'string') : [];
    },
    mapScope: (payload) =>
      typeof payload.session?.activeOrganizationId === 'string'
        ? { tenantId: payload.session.activeOrganizationId }
        : undefined,
  }),
});

export const app = createApp();
app.use(errorHandler());

// Option A: Session-only API backend (Better Auth runs on another origin/service).
app.get('/me', auth.protect(), (ctx) => {
  const current = requireAuth(ctx);
  ctx.json({ id: current.principal.id, email: current.principal.email });
});

// Option B: Co-hosted Better Auth endpoints on the same app.
// Default trustProxy is false (ignores client-supplied x-forwarded-proto).
mountBetterAuth(app, betterAuthInstance, '/api/auth', { trustProxy: false });
```

Security invariants:
- Only set `trustProxy: true` behind a trusted reverse proxy that strips client-supplied `x-forwarded-proto`.
- `mountBetterAuth()` validates `prefix` (must start with `/`, no `*`, `?`, or `#`) and forwards multi-value `Set-Cookie` headers via `getSetCookie()`.
- Missing credential headers or empty `getSession()` results return `'abstain'`; thrown errors from `getSession()` fail closed as `'unauthenticated'` (`401 AUTH_INVALID_CREDENTIALS`) without leaking internal details.

---

## 6. JWKS / OIDC Recipe (`@nextrush/auth/jwks`)

Portable WebCrypto JWT verification with LRU key caching, refresh cooldown, strict claim validation, and provider claim mappers.

```typescript
import { createAuth } from '@nextrush/auth';
import {
  createJwksVerifier,
  jwksAuthProvider,
  keycloakClaimMapper,
} from '@nextrush/auth/jwks';

export const auth = createAuth({
  provider: jwksAuthProvider({
    jwksUri: 'https://sso.example.com/realms/main/protocol/openid-connect/certs',
    issuer: 'https://sso.example.com/realms/main',
    audience: 'my-api',
    algorithms: ['RS256', 'ES256', 'EdDSA'], // rejects alg: 'none' and unsupported algs
    expectedTokenUse: 'access', // rejects mismatched token_use and ID tokens containing nonce
    clockSkewSeconds: 30, // default: 0
    maxTokenAgeMs: 3_600_000, // requires finite iat claim when set
    ttlMs: 300_000, // default: 5 min
    minRefreshIntervalMs: 30_000, // cooldown enforced even after failed fetches
    maxKeys: 64, // LRU CryptoKey cache cap
    timeoutMs: 5_000, // fetch AbortController timeout
    requireExp: true, // default: true
    understoodCritHeaders: [], // reject any unknown/reserved `crit` header parameter
    mapClaims: keycloakClaimMapper({ clientId: 'my-api' }),
  }),
});

// Standalone verifier (useful for WebSockets, queues, or unit tests):
export const verifier = createJwksVerifier({
  jwksUri: 'https://sso.example.com/.well-known/jwks.json',
  issuer: ['https://sso.example.com'],
  audience: ['my-api'],
});
// await verifier.verify(token, signal);
// verifier.clearCache();
```

Built-in claim mappers:

| Mapper | Options | Maps From |
|---|---|---|
| `keycloakClaimMapper` | `{ clientId? }` | `sub`, `realm_access.roles`, `resource_access[clientId].roles`, `scope`, `tenant_id`/`org_id`, `sid` |
| `oktaClaimMapper` | `{ rolesClaim?: 'groups', permissionsClaim?: 'scp' }` | `sub`, `groups`, `scp`/`scope`, `tenant_id`/`org_id` |
| `auth0ClaimMapper` | `{ namespace?: '' }` | `sub`, `${ns}roles`/`roles`, `permissions` + `scope`, `${ns}org_id`/`org_id`/`${ns}tenant_id`/`tenant_id` |
| `clerkClaimMapper` | `()` | `sub`, `org_role` + `roles`, `org_permissions` + `permissions`, `org_id`/`tenant_id`, `sid` |

Hard rules enforced by `createJwksVerifier()`:
- Only `RS256` (`RSA`), `ES256` (`EC` `P-256`, 64-byte raw signature), and `EdDSA` (`OKP` `Ed25519`, 64-byte signature) are allowed.
- JWK checks: `use` (if set) must be `'sig'`; `key_ops` (if set) must contain `'verify'`; `alg` (if set) must match the JWT header `alg`.
- `crit` header: must be a non-empty array of unique non-empty strings, cannot contain reserved JOSE params (`alg`, `kid`, `typ`, `crit`, `jku`, `jwk`, `x5u`, `x5c`, `x5t`, `x5t#S256`, `cty`), must exist in the header, and must be listed in `understoodCritHeaders`.
- `minRefreshIntervalMs` is recorded **before** awaiting the HTTP fetch so repeated unknown `kid` attacks cannot flood the IdP even when refreshes fail.
- Network errors, non-2xx responses, invalid JSON, or missing `keys` array throw `503 AUTH_PROVIDER_FAILED`.

---

## 7. Webhook HMAC Recipe (`@nextrush/auth/webhook`)

Webhook deliveries are machine-to-machine signatures, **not** human users. Verified metadata lives at `ctx.state[WEBHOOK_CONTEXT_KEY]` (never `AUTH_CONTEXT_KEY`).

```typescript
import { createApp, errorHandler } from 'nextrush';
import { bodyParser } from '@nextrush/body-parser';
import {
  requireWebhookContext,
  verifyWebhook,
  type WebhookReplayStore,
} from '@nextrush/auth/webhook';

// Production Redis-shaped atomic replay store skeleton (bring your Redis client):
interface RedisSetClient {
  set(
    key: string,
    value: string,
    options: { PX: number; NX: true },
  ): Promise<'OK' | null>;
}

function createRedisReplayStore(redis: RedisSetClient): WebhookReplayStore {
  return {
    async claim({ provider, deliveryId, expiresAt }) {
      const ttlMs = expiresAt - Date.now();
      if (ttlMs <= 0) return false;
      const key = `webhook:replay:${provider}:${deliveryId}`;
      const result = await redis.set(key, '1', { PX: ttlMs, NX: true });
      return result === 'OK';
    },
  };
}

export function createWebhookApp(
  redis: RedisSetClient,
  currentSecret: string,
  previousSecret: string,
) {
  const app = createApp();
  app.use(errorHandler());

  // Mount verifyWebhook() BEFORE bodyParser() so raw bytes stay intact!
  app.post(
    '/webhooks/billing',
    verifyWebhook({
      provider: 'billing',
      secrets: [currentSecret, previousSecret], // rotate zero-downtime: [new, old]
      algorithm: 'SHA-256', // or 'SHA-512'
      signatureHeader: 'x-webhook-signature',
      signatureEncoding: 'hex', // 'hex' | 'base64' | 'base64url'
      timestampHeader: 'x-webhook-timestamp',
      deliveryIdHeader: 'x-webhook-delivery-id',
      toleranceSeconds: 300,
      replayStore: createRedisReplayStore(redis),
    }),
    bodyParser(),
    (ctx) => {
      const wh = requireWebhookContext(ctx);
      ctx.json({
        received: true,
        provider: wh.provider,
        deliveryId: wh.deliveryId,
        keyIndex: wh.keyIndex, // index in `secrets` that matched
      });
    },
  );

  return app;
}
```

Verification order and guarantees:
1. Validate integer timestamp header and `toleranceSeconds` window (`401 AUTH_WEBHOOK_TIMESTAMP_INVALID` / `401 AUTH_WEBHOOK_TIMESTAMP_EXPIRED`).
2. Decode signature header with optional `signaturePrefix` (`401 AUTH_WEBHOOK_SIGNATURE_INVALID`).
3. Read raw bytes from `ctx.bodySource` (or `getRawBody`); if already consumed, throw `500 AUTH_WEBHOOK_BODY_CONSUMED`.
4. Verify HMAC against every secret in `secrets` using `constantTimeEqualBytes()` (`secrets: [new, old]` enables zero-downtime rotation).
5. **Only after HMAC succeeds**, require delivery ID (`401 AUTH_WEBHOOK_DELIVERY_ID_MISSING`) and call atomic `replayStore.claim({ provider, deliveryId, expiresAt })`:
   - `false` -> `409 AUTH_WEBHOOK_REPLAYED`
   - thrown/rejected -> `500 AUTH_WEBHOOK_REPLAY_STORE_FAILED` (fail closed)
6. Attach frozen `WebhookVerificationContext` (`{ kind: 'webhook', verified: true, provider, deliveryId?, timestamp, algorithm, keyIndex, rawBody }`) non-enumerably at `WEBHOOK_CONTEXT_KEY`.
7. Tags middleware with `StageEffects.READS_BODY` and capability `'webhook-hmac'`.

Use `createMemoryReplayStore()` from `@nextrush/auth/testing` only in tests or single-process demos.

---

## 8. External Async Policy Evaluator (Permit.io / OPA / DB)

`authorize()` passes a composed `AbortSignal` (combining `ctx.signal` and `timeoutMs`), performs **zero default retries**, and separates timeouts from unexpected errors.

```typescript
import { authorize, type AuthAuditEvent } from '@nextrush/auth';

const sendToAuditSink = async (event: AuthAuditEvent): Promise<void> => {
  // Persist immutable audit event. Throwing here triggers 500 AUTHZ_AUDIT_FAILED.
  console.log(JSON.stringify(event));
};

export const opaGuard = authorize(
  {
    name: 'opa-orders',
    async evaluate(ctx, auth, signal) {
      const res = await fetch('https://opa.internal/v1/data/orders/allow', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          input: {
            user: auth.principal.id,
            tenantId: auth.scope?.tenantId,
            roles: auth.roles,
            method: ctx.method,
            path: ctx.path,
          },
        }),
        signal, // abort cleanly when timeoutMs fires or client disconnects
      });
      if (!res.ok) {
        throw new Error(`OPA HTTP ${res.status}`); // becomes 500 AUTHZ_EVALUATION_FAILED
      }
      const data = (await res.json()) as { result?: boolean };
      return data.result === true
        ? { allow: true, reasonCode: 'AUTHZ_OPA_ALLOW' }
        : { allow: false, reasonCode: 'AUTHZ_OPA_DENY', reason: 'Policy denied request' };
    },
  },
  {
    timeoutMs: 250, // aborts signal -> 503 AUTHZ_EVALUATOR_TIMEOUT (retryable: true, 0 retries)
    mandatoryAudit: true, // missing onDecision throws 500 AUTHZ_AUDIT_REQUIRED at startup
    minimizeAuditIdentifiers: true, // defaults to '[REDACTED]'; pass auditHashSalt or hashIdentifier to pseudonymize
    auditHashSalt: process.env.AUDIT_HASH_SALT, // >= 16 non-whitespace chars; sync pure-JS SHA-256 -> redacted:<32-hex>
    onDecision: sendToAuditSink,
  },
);
```

Audit minimization and event fields:
- `AuthAuditEvent` records `durationMs` (non-negative elapsed ms from `clock ?? Date.now`) and `requestId` (from `ctx.requestId` or the `x-request-id` header) across `authenticate`, `authority`, and `authorize` stages.
- `minimizeAuditIdentifiers: true` drops `reason` and `metadata`, sets `minimized: true`, keeps `requestId` and `durationMs`, and redacts `principalId`, `tenantId`, `sessionId`, and `impersonatorId` in this precedence order:
  1. Custom `hashIdentifier(value)` callback when provided.
  2. Synchronous pure-JS SHA-256 (`redacted:<32-hex>`, first 128 bits of `SHA-256("${salt.length}:${salt}\0${value}")`) when an `auditHashSalt` with at least 16 non-whitespace characters is provided.
  3. Literal `'[REDACTED]'` by default when neither `hashIdentifier` nor `auditHashSalt` is configured.
- `mandatoryAudit: true` fails closed: missing `onDecision` throws `500 AUTHZ_AUDIT_REQUIRED` synchronously; throwing/rejecting `onDecision` throws `500 AUTHZ_AUDIT_FAILED`.

---

## 9. Impersonation Controls

`ImpersonationContext` is validated automatically in `authenticate()`, `resolveAuthority()`, and `authorize()` (and callable directly via `validateImpersonation()`).

```typescript
import {
  authorize,
  forbidImpersonation,
  validateImpersonation,
  type ImpersonationContext,
} from '@nextrush/auth';

const imp: ImpersonationContext = {
  actorId: 'support-42',
  reason: 'Investigating invoice discrepancy',
  expiresAt: Date.now() + 15 * 60_000, // finite future UTC epoch ms
  allowedActions: ['invoices:read', 'orders:read'],
  ticketId: 'SUP-1042',
};

// Manual validation helper:
validateImpersonation(imp, { requiredAction: 'invoices:read' });

// 1) Action ceiling (fails with 403 AUTH_IMPERSONATION_FORBIDDEN if action missing from allowedActions):
export const readInvoiceGuard = authorize(() => true, { action: 'invoices:read' });

// 2) Endpoint opt-out via option:
export const deleteAccountGuard = authorize(() => true, { allowImpersonation: false });

// 3) Endpoint opt-out via policy evaluator helper:
export const changePasswordGuard = authorize(forbidImpersonation());
```

Validation rules:
- Missing/non-object -> `401 AUTH_IMPERSONATION_INVALID`
- Empty `actorId` or `reason` -> `401 AUTH_IMPERSONATION_INVALID`
- Non-finite or past/equal `expiresAt` -> `401 AUTH_IMPERSONATION_EXPIRED`
- Nested `impersonation` field -> `403 AUTH_IMPERSONATION_NESTED`
- `allowImpersonation: false`, `forbidImpersonation()`, or `action` not in `allowedActions` -> `403 AUTH_IMPERSONATION_FORBIDDEN`

---

## 10. `@Public()` / `@AuthPolicy()` Precedence, Inheritance & Guard Parity

In `@nextrush/class` (`nextrush/class` and re-exported from `@nextrush/auth/class`):

- Valid policies: `'public' | 'authenticated' | 'authorized' | 'webhook-hmac'` (any other value throws `ClassError` with `CLASS_INVALID_AUTH_POLICY`).
- `@Public()` is shorthand for `@AuthPolicy('public')`.

### Five-Case Inheritance & Conflict Rules

| # | Scenario | Result |
|---|---|---|
| 1 | `@Public()` + `@AuthPolicy('authorized')` on the **same** class or method | Throws `ClassError` (`CLASS_CONFLICTING_AUTH_POLICY`) at decoration time |
| 2 | Identical policy repeated on the **same** class or method (e.g. `@Public() @Public()`) | Idempotent — allowed |
| 3 | Base Controller vs Child Controller | Child Controller overrides Base Controller |
| 4 | Base Method vs Child Method (overriding same handler name) | Child Method overrides Base Method |
| 5 | Child Controller policy vs inherited Base Method policy | Method overrides Controller (`route.authPolicy ?? route.doc?.authPolicy ?? controllerMeta.authPolicy`) |

### `401` vs `403` Guard Parity & Runtime Caveat

- **Guard deny status parity:** In `packages/class/src/pipeline-stages.ts`, guards carrying `ENFORCES_AUTHN` **without** `ENFORCES_AUTHZ` return `401 GuardUnauthorizedError` on `false`. Untagged guards and guards carrying `ENFORCES_AUTHZ` return `403 GuardForbiddenError` (unless overridden via `GUARD_DENY_STATUS_KEY`, such as masked `404`).
- **Runtime caveat:** `@Public()` and `@AuthPolicy()` record **static metadata** for `@nextrush/ax` and OpenAPI inspection, and **automatically elide global app-level auth guards** registered via `registerModule(app, AppModule, { guards: [SessionGuard] })` when the guard carries `GUARD_SKIP_ON_PUBLIC_KEY` (enabled by default on `createClassAuth().SessionGuard`, `createClassAuthGuard()`, and `createAuthGuard()`, or opt-in on DI guards via `@GuardEffects('authn', { skipOnPublic: true })`). They do **not** bypass explicit controller-level or method-level `@UseGuard(...)` or middleware attached directly to a route.

---

## 11. CLS Propagation (`@nextrush/auth/cls`)

Expose the active request's `AuthContext` and canonical `TenantScope` to deep services without threading `ctx` through every function parameter.

```typescript
import { createApp, errorHandler } from 'nextrush';
import { createAuthClsStore, authClsMiddleware } from '@nextrush/auth/cls';
import { auth } from './auth.js';

export const authCls = createAuthClsStore();

export const app = createApp();
app.use(errorHandler());
app.use(auth.optional()); // runs BEFORE authClsMiddleware so getAuth(ctx) is populated
app.use(authClsMiddleware(authCls));

// Inside a service or repository:
export function getCurrentTenantOrders() {
  const current = authCls.require(); // AuthenticatedAuthContext (401 if unauthenticated)
  const scope = authCls.requireScope(); // TenantScope (403 if no canonical scope)
  return { userId: current.principal.id, tenantId: scope.tenantId };
}
```

Methods on `AuthClsStore`: `run(auth, fn)`, `get()`, `getOrThrow()`, `require()`, `getScope()`, `requireScope()`, `isActive()`, and underlying `store`. Calling `getOrThrow()`, `require()`, or `requireScope()` outside an active CLS scope throws `500 AUTH_CLS_CONTEXT_NOT_ACTIVE`.

---

## 12. Complete Testing Recipe (`@nextrush/auth/testing`)

Always test the full middleware pipeline via `toFetchHandler(app)` from `'nextrush/fetch'` (`app.fetch` was removed in v5).

```typescript
import { describe, expect, it } from 'vitest';
import { createApp, errorHandler } from 'nextrush';
import { toFetchHandler } from 'nextrush/fetch';
import {
  createAuth,
  forbidImpersonation,
  getAuth,
  requirePermission,
  type AuthenticatedAuth,
} from '@nextrush/auth';
import {
  asImpersonator,
  createMemoryReplayStore,
  createTestAuthContext,
  mockAuthProvider,
  mockAuthorityResolver,
} from '@nextrush/auth/testing';
import { verifyWebhook } from '@nextrush/auth/webhook';

describe('auth pipeline', () => {
  it('enforces canonical authority and blocks impersonation on sensitive routes', async () => {
    const baseUser = createTestAuthContext({
      principal: { id: 'u-1', email: 'ada@example.com' },
      roles: ['member'],
      permissions: ['orders:read'],
    });
    const impersonated = asImpersonator(baseUser, {
      actorId: 'support-9',
      reason: 'ticket-42',
      allowedActions: ['orders:read'],
    });

    const auth = createAuth({
      provider: mockAuthProvider({ status: 'authenticated', auth: impersonated }),
      authority: mockAuthorityResolver({
        status: 'active',
        scope: { tenantId: 't-1', path: [{ kind: 'org', id: 'o-1' }] },
        roles: ['billing-admin'],
        permissions: ['orders:read', 'billing:write'],
      }),
    });

    const app = createApp();
    app.use(errorHandler());
    app.get('/orders', auth.protect(requirePermission('orders:read')), (ctx) => {
      const current = getAuth(ctx) as AuthenticatedAuth;
      ctx.json({
        userId: current.principal.id,
        tenantId: current.scope?.tenantId,
        roles: current.roles, // canonically replaced by authority resolver
      });
    });
    app.delete('/account', auth.protect(forbidImpersonation()), (ctx) => {
      ctx.json({ deleted: true });
    });

    const handler = toFetchHandler(app);
    const ordersRes = await handler(new Request('http://localhost/orders'));
    expect(ordersRes.status).toBe(200);
    expect(await ordersRes.json()).toEqual({
      userId: 'u-1',
      tenantId: 't-1',
      roles: ['billing-admin'],
    });
    expect((await handler(new Request('http://localhost/account', { method: 'DELETE' }))).status).toBe(403);
  });

  it('rejects replayed webhook deliveries using createMemoryReplayStore', async () => {
    const now = 1_700_000_000_000;
    const replayStore = createMemoryReplayStore({ clock: () => now, maxEntries: 100 });
    const app = createApp();
    app.use(errorHandler());
    app.post(
      '/wh',
      verifyWebhook({
        provider: 'stripe',
        secrets: ['whsec_test'],
        replayStore,
        clock: () => now,
      }),
      (ctx) => {
        ctx.json({ ok: true });
      },
    );

    const ts = String(Math.floor(now / 1000));
    const body = '{"event":"paid"}';
    const key = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('whsec_test'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${ts}.${body}`));
    const sig = Array.from(new Uint8Array(mac))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const req = () =>
      new Request('http://localhost/wh', {
        method: 'POST',
        headers: {
          'x-webhook-timestamp': ts,
          'x-webhook-signature': sig,
          'x-webhook-delivery-id': 'deliv-1',
        },
        body,
      });

    const handler = toFetchHandler(app);
    expect((await handler(req())).status).toBe(200);
    const replay = await handler(req());
    expect(replay.status).toBe(409);
    expect(await replay.json()).toMatchObject({ code: 'AUTH_WEBHOOK_REPLAYED' });
  });
});
```

---

## 13. Error Handling & Complete Error Code Table

Verified from `packages/identity/auth/src/{errors,cls,webhook}.ts` and `packages/nextrush/src/auth-peer-guard.ts`.

`@nextrush/auth` throws canonical `@nextrush/errors` subclasses (`HttpError` hierarchy) carrying `AUTH_*` or `AUTHZ_*` `.code` values, instead of wrapping every failure in a single `AuthError` class:
- `401` -> `UnauthorizedError`
- `403` -> `ForbiddenError`
- `404` -> `NotFoundError` (masked cross-tenant denial uses `code: 'NOT_FOUND'`, no `fix` hint)
- `409` -> `ConflictError`
- `503` -> `ServiceUnavailableError` (`retryable: true` by default)
- `>= 500` -> `InternalServerError`

Use `isAuthError(err)` to detect auth failures in catch blocks or custom error handlers. It returns `true` for `AuthError` instances and any `HttpError` whose `.code` starts with `'AUTH_'` or `'AUTHZ_'`. It returns `false` for masked cross-tenant `NotFoundError` (`code: 'NOT_FOUND'`). `AuthError` remains exported for backwards compatibility and custom non-standard status codes.

```typescript
import { isAuthError } from '@nextrush/auth';
import { ForbiddenError, UnauthorizedError } from '@nextrush/errors';

if (isAuthError(err)) {
  if (err instanceof UnauthorizedError) {
    // 401 AUTH_REQUIRED / AUTH_INVALID_CREDENTIALS / impersonation / webhook auth
  } else if (err instanceof ForbiddenError) {
    // 403 AUTHZ_DENIED / AUTHZ_SCOPE_DENIED / AUTHZ_CONSTRAINT_INVALID
  }
}
```

| Code | Class | Status | Cause | Fix |
|---|---|---|---|---|
| `AUTH_REQUIRED` | `UnauthorizedError` | 401 | Missing credentials or unauthenticated context in `requireAuth()` / `authCls.require()` | Provide valid credentials (`Authorization` header or session cookie) and retry |
| `AUTH_INVALID_CREDENTIALS` | `UnauthorizedError` | 401 | Rejected/expired token, invalid `selectProvider()` return, or failed JWT/Better Auth verification | Refresh or re-issue valid credentials and verify `iss`/`aud`/`exp`/`token_use` |
| `AUTH_IMPERSONATION_EXPIRED` | `UnauthorizedError` | 401 | Impersonation `expiresAt` missing, non-finite, or `<= now` | Start a new impersonation session with a finite future UTC epoch ms `expiresAt` |
| `AUTH_IMPERSONATION_INVALID` | `UnauthorizedError` | 401 | Non-object impersonation context or empty `actorId`/`reason` | Provide non-empty `actorId`, non-empty `reason`, and finite future `expiresAt` |
| `AUTH_IMPERSONATION_NESTED` | `ForbiddenError` | 403 | Nested `impersonation` field detected | End the active impersonation session before starting another |
| `AUTH_IMPERSONATION_FORBIDDEN` | `ForbiddenError` | 403 | Endpoint sets `allowImpersonation: false`, uses `forbidImpersonation()`, or lacks `action` in `allowedActions` | Perform action directly as the principal or add it to `impersonation.allowedActions` |
| `AUTH_STATE_MUTATION_ERROR` | `InternalServerError` | 500 | `setAuth()` called on an already-set `AUTH_CONTEXT_KEY` without `{ replace: true }`, or non-object/immutable `ctx.state` | Remove duplicate `authenticate()` middleware or pass `{ replace: true }` only from canonical authority resolution |
| `AUTH_PROVIDER_FAILED` | `InternalServerError` / `ServiceUnavailableError` | 500 (503 JWKS) | Provider threw unexpectedly, or JWKS fetch failed/non-2xx/invalid JSON | Inspect server logs for `cause`; verify provider returns `AuthResolution` and JWKS endpoint is reachable |
| `AUTH_CONFIG_INVALID` | `InternalServerError` | 500 | Invalid config passed to `createAuth`, `composeProviders`, `authorize`, `createJwksVerifier`, `verifyWebhook`, `mountBetterAuth`, or `createClassAuthGuard` | Fix the startup option reported in the error message |
| `AUTH_PEER_MISSING` | `InternalServerError` | 500 | Imported `nextrush/auth` without installing `@nextrush/auth` | Install `@nextrush/auth` (`bun add @nextrush/auth`) |
| `AUTH_CLS_CONTEXT_NOT_ACTIVE` | `InternalServerError` | 500 | `authCls.getOrThrow()` / `require()` / `requireScope()` called outside an active CLS scope | Mount `authClsMiddleware(store)` before routes/services or wrap execution in `store.run(auth, fn)` |
| `AUTHZ_DENIED` | `ForbiddenError` | 403 | Policy evaluator, `requireRole()`, or `requirePermission()` denied access | Grant required role/permission or satisfy the policy evaluator |
| `AUTHZ_SCOPE_DENIED` | `ForbiddenError` | 403 | Inactive/non-member authority result, mismatched `requested` scope hint, mismatch with the `@nextrush/tenancy` tenant, unknown scope key, or missing canonical scope | Verify active membership and match requested tenant/org/branch/workspace IDs and `path` to canonical scope |
| `AUTHZ_CONSTRAINT_INVALID` | `ForbiddenError` | 403 | `ScopeConstraint` uses forbidden proto key, non-allowlisted field/op, non-array for `in`/`not_in`, or overrides `tenantId` | Restrict constraints to `allowedFields`/`allowedOps` and keep canonical `tenantId` anchored via `buildScopedFilter()` |
| `AUTHZ_EVALUATOR_TIMEOUT` | `ServiceUnavailableError` | 503 (`retryable: true`) | Async policy evaluator exceeded `timeoutMs` (0 default retries) | Reduce evaluator latency, honor `AbortSignal`, or raise `timeoutMs` intentionally |
| `AUTHZ_EVALUATION_FAILED` | `InternalServerError` | 500 | Policy evaluator threw/rejected unexpectedly | Fix the throwing evaluator or return `{ allow: false, reasonCode }` for expected denials |
| `AUTHZ_AUTHORITY_FAILED` | `InternalServerError` | 500 | Authority resolver threw/rejected unexpectedly | Inspect server logs for `cause` and return an `AuthorityResolution` |
| `AUTHZ_AUDIT_REQUIRED` | `InternalServerError` | 500 | `mandatoryAudit: true` without an `onDecision` hook | Provide `onDecision` or set `mandatoryAudit: false` |
| `AUTHZ_AUDIT_FAILED` | `InternalServerError` | 500 | Mandatory `onDecision` hook threw or rejected | Restore audit sink or handle transient sink errors inside `onDecision` |
| `NOT_FOUND` | `NotFoundError` | 404 | Cross-tenant denial masked by `crossTenantDenialMode: '404'` | Expected anti-enumeration response; inspect audit event for `crossTenant: true` and true `reasonCode` |
| `AUTH_WEBHOOK_TIMESTAMP_INVALID` | `UnauthorizedError` | 401 | Missing or non-integer timestamp header | Send a Unix epoch seconds integer in `timestampHeader` |
| `AUTH_WEBHOOK_TIMESTAMP_EXPIRED` | `UnauthorizedError` | 401 | Timestamp outside `±toleranceSeconds` | Re-sign with a current Unix timestamp inside `toleranceSeconds` |
| `AUTH_WEBHOOK_SIGNATURE_INVALID` | `UnauthorizedError` | 401 | Missing/malformed signature, HMAC mismatch, or missing `requireWebhookContext()` | Verify `verifyWebhook()` is mounted and sender signs `<timestamp>.<rawBody>` with an active secret |
| `AUTH_WEBHOOK_DELIVERY_ID_MISSING` | `UnauthorizedError` | 401 | `replayStore` configured but delivery ID header missing/empty | Send a unique delivery ID in `deliveryIdHeader` |
| `AUTH_WEBHOOK_REPLAYED` | `ConflictError` | 409 | `replayStore.claim()` returned `false` (duplicate delivery) | Ignore duplicate deliveries or send a new unique delivery ID |
| `AUTH_WEBHOOK_BODY_CONSUMED` | `InternalServerError` | 500 | `ctx.bodySource` missing or already consumed | Mount `verifyWebhook()` **before** `bodyParser()` or supply `getRawBody` |
| `AUTH_WEBHOOK_REPLAY_STORE_FAILED` | `InternalServerError` | 500 | `replayStore.claim()` threw or rejected | Restore the backing `ReplayStore` (fails closed by design) |

Class decorator errors (`@nextrush/class`): `CLASS_INVALID_AUTH_POLICY`, `CLASS_CONFLICTING_AUTH_POLICY`.

---

## 14. Honest AX Boundary & Anti-Patterns

`@nextrush/auth` tags middlewares and guards with `StageKind.GUARD`, `StageEffects`, `MIDDLEWARE_NAME_KEY`, `GUARD_DENY_STATUS_KEY`, and `'webhook-hmac'` capability tags.

**What `@nextrush/ax` certifies:** declared security capabilities (`ENFORCES_AUTHN`, `ENFORCES_AUTHZ`, `'webhook-hmac'`), missing route coverage (`NR_SEC_UNAUTHENTICATED_MUTATION`, `NR_SEC_UNAUTHORIZED_MUTATION`, `NR_SEC_BODY_BEFORE_AUTH`, `NR_SEC_UNVALIDATED_BODY`, `NR_SEC_MISSING_ERROR_HANDLER`), opaque untagged guards (`NR_SEC_OPAQUE_GUARD`), individual guard trace names, and Functional-vs-Class parity.

**What `@nextrush/ax` does NOT prove:** mathematical correctness of your callback business logic. For example, `authorize(() => true)` declares `ENFORCES_AUTHZ` and silences static warnings while allowing every request. Write unit, property, and adversarial tests for every policy evaluator and authority resolver.

### Anti-Patterns Table

| Avoid | Use Instead |
|---|---|
| `return ctx.json(...)` in Functional handlers | Call `ctx.json(...)` (returns `void`) |
| Downgrading `'unauthenticated'` to anonymous in optional mode | Let `auth.optional()` / `authenticate(..., { mode: 'optional' })` return `401` on invalid credentials |
| Merging stale JWT roles/permissions with live authority results | Let `resolveAuthority()` canonically replace via `{ replace: true }` |
| Trusting `x-tenant-id` or route params as `auth.scope` | Pass them as untrusted `requested` hints via `extractRequestedScope` |
| Passing raw `ScopeConstraint[]` straight into SQL | Validate with `validateScopeConstraints()` or `buildScopedFilter()` with explicit `allowedFields` |
| Expecting `selectProvider()` to fall back to the waterfall on `'abstain'` | Return `undefined` from `selectProvider()` to use the waterfall |
| Setting `trustProxy: true` in `mountBetterAuth()` without a trusted proxy | Keep default `trustProxy: false` unless your proxy strips `x-forwarded-proto` |
| Allowing `alg: 'none'` or skipping `expectedTokenUse: 'access'` in JWKS | Keep `algorithms: ['RS256', 'ES256', 'EdDSA']` and set `expectedTokenUse: 'access'` |
| Mounting `verifyWebhook()` after `bodyParser()` | Mount `verifyWebhook()` before `bodyParser()` or pass `getRawBody` |
| Using `createMemoryReplayStore()` in multi-instance production | Pass a shared atomic `ReplayStore.claim()` backed by Redis or your database |
| Treating webhook deliveries as human `AuthContext` | Read `requireWebhookContext(ctx)` from `WEBHOOK_CONTEXT_KEY` |
| Ignoring `AbortSignal` inside async policy evaluators | Pass `signal` into `fetch()` / DB calls and set `timeoutMs` |
| Assuming `@Public()` disables unrelated custom `@UseGuard`s | Remove or guard-scope custom guards explicitly |
| Assuming green `@nextrush/ax` proves policy logic is bug-free | Write unit, property, and adversarial tests for every evaluator |
