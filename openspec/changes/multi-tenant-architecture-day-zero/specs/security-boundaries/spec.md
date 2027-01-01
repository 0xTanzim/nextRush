# security-boundaries

## MODIFIED Requirements

### Requirement: Strict scope-identifier validation and fail-closed `requireScope()`
`normalizeScope()`, `assertRequestedMatchesCanonical()`, and `requireScope()` SHALL enforce the
single canonical `TenantScope` shape `{ tenantId, path, metadata? }` (removing `orgId`, `branchId`,
`workspaceId`, `isLegacyCompatible()`, and two-way `isPrefixCompatible()`). Every `tenantId` and
`ScopeNode` MUST be an own, non-empty, non-whitespace, non-proto string (`<= 128` chars, depth
`<= 16`), and `requireScope()` MUST enforce strictly one-way ancestor containment.

#### Scenario: Empty, whitespace, prototype-pollution, and missing-param scope targets all fail closed
- **GIVEN** routes using `resolveAuthority({ extractRequestedScope })` and `auth.protect(requireScope(fn))`
- **WHEN** inputs supply `{ tenantId: '' }`, `{ tenantId: '   ' }`, `{ tenantId: '__proto__' }`, `{ tenantId: 't1', path: [{ kind: 'constructor', id: 'x' }] }`, an object inheriting `tenantId` or `path` from its prototype, or `{ tenantId: undefined }` (e.g. missing route parameter)
- **THEN** every invalid or empty scope input fails closed with `AUTHZ_SCOPE_DENIED` (or masked `404` under `crossTenantDenialMode: '404'`) without mutating `Object.prototype` and without ever allowing access by empty-loop fallthrough

#### Scenario: Removed legacy scope fields and narrow-to-broad scope targets fail closed
- **GIVEN** a principal authorized for `{ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }, { kind: 'branch', id: 'london' }] }`
- **WHEN** (a) a scope carries removed legacy fields (`{ tenantId: 'acme', orgId: 'o1' }`), or (b) the principal requests a route enforcing `requireScope({ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }] })` or `{ tenantId: 'acme', path: [] }`
- **THEN** both (a) and (b) fail closed with `403 AUTHZ_SCOPE_DENIED` (or masked `404`)

## ADDED Requirements

### Requirement: Single multi-tenant `ScopedGrant` model with strictly one-way containment and fail-closed unscoped boundary
Multi-tenant authorization in `@nextrush/auth` (`0.3.0-beta.0`) SHALL use `grants: readonly ScopedGrant[]`
(`<= 256`, requiring `tenantId` and explicit `path`; mixing `roles` and `grants` throws
`AUTH_CONFIG_INVALID`). Effective `roles`/`permissions` SHALL project one-way via
`bindingCoversPath()`, `grantedScopes()` SHALL list matching paths, JWKS SHALL emit `ScopeNode[]`,
and unscoped auth SHALL fail closed on ambient tenants unless `allowCrossTenantAmbient: true`.

#### Scenario: Multi-company ERP principal never bleeds roles across sibling companies or upward to parent routes
- **GIVEN** an authenticated ERP principal with two `ScopedGrant` entries:
  1. `{ tenantId: 'acme', path: [{ kind: 'company', id: 'comp-a' }], roles: ['HR_ADMIN'], permissions: ['hr:write'], inherit: true }`
  2. `{ tenantId: 'acme', path: [{ kind: 'company', id: 'comp-b' }, { kind: 'branch', id: 'london' }], roles: ['PAYROLL_VIEWER'], permissions: ['payroll:read'], inherit: false }`
- **WHEN** the principal sends requests to:
  (a) `/companies/comp-a/branches/berlin/employees` guarded by `requireRole('HR_ADMIN')`,
  (b) `/companies/comp-a/branches/berlin/payroll` guarded by `requireRole('PAYROLL_VIEWER')`,
  (c) `/companies/comp-b/branches/london/payroll` guarded by `requireRole('PAYROLL_VIEWER')`,
  (d) `/companies/comp-b/branches/london/teams/t1` guarded by `requireRole('PAYROLL_VIEWER')` (`inherit: false`),
  (e) `/companies/comp-b/branches/paris/payroll` guarded by `requireRole('PAYROLL_VIEWER')`, and
  (f) `/tenant-settings` (`path: []`) guarded by `requireRole('HR_ADMIN')`
- **THEN** (a) and (c) succeed (`200`), while (b), (d), (e), and (f) ALL fail closed with `403` (or byte-identical `404` under `crossTenantDenialMode: '404'`), and `grantedScopes(auth, { permission: 'payroll:read' })` returns exclusively `[{ tenantId: 'acme', path: [{ kind: 'company', id: 'comp-b' }, { kind: 'branch', id: 'london' }] }]`

#### Scenario: Grant bound to Tenant A is never matched on Tenant B even when `path` nodes are identical
- **GIVEN** a principal holding `{ tenantId: 'tenant-a', path: [{ kind: 'company', id: 'hq' }], roles: ['ADMIN'], permissions: ['*'] }`
- **WHEN** the principal calls `tenant-b.erp.com/companies/hq/settings` (ambient `tenantId: 'tenant-b'`, `path: [{ kind: 'company', id: 'hq' }]`)
- **THEN** `bindingCoversPath()` rejects the grant and the request fails closed with `403` (or masked `404`)

#### Scenario: Unscoped single-tenant auth works standalone but fails closed when an ambient tenant is mounted
- **GIVEN** a provider returning `okAuth({ principal, roles: ['admin'], permissions: ['posts:write'] })` with no `grants`
- **WHEN** (a) mounted in a single-tenant app without `@nextrush/tenancy`, (b) mounted in a multi-tenant app with `@nextrush/tenancy` resolving `acme` and default options, and (c) mounted on a platform-admin route with `allowCrossTenantAmbient: true`
- **THEN** (a) and (c) succeed (`200`), while (b) fails closed with `403 AUTHZ_SCOPE_DENIED` (or masked `404`), and supplying both top-level `roles` and `grants` throws `AUTH_CONFIG_INVALID`

### Requirement: Deterministic tenancy-before-auth ordering, narrowing rebind hook, and symmetric cross-tenant opt-out
On `@nextrush/class` routes, registering an auth guard ahead of a tenancy guard SHALL fail at route
compilation (`TENANT_CONFIG_INVALID`). When functional `narrow()` runs after auth, it SHALL invoke
`AUTH_REBIND_HOOK_KEY` to recompute effective roles from `grants` synchronously (or fail closed `500`
if absent). `allowCrossTenantAmbient: true` SHALL use `ALLOW_CROSS_TENANT_AMBIENT_KEY` symmetrically
in both tenancy-first and auth-first mount orders.

#### Scenario: Inverted Class guard ordering fails at route compilation instead of mid-request
- **GIVEN** a `@Controller('/companies/:companyId')` declaring `@UseGuard(AuthGuard)` before `@UseGuard(erp.Guard)`
- **WHEN** `registerModule()` / `app.compile()` compiles the route
- **THEN** compilation throws `TENANT_CONFIG_INVALID` naming the route and the inverted guard order before any HTTP request is served

#### Scenario: Functional route narrowing after prior auth rebinds effective grants and fails closed if rebind is absent
- **GIVEN** (a) global `erp.middleware()` -> `auth.protect()` (with `grants` for `comp-a` only) -> sub-router `erp.narrow('company', 'companyId')` -> `auth.protect(requireRole('HR_ADMIN'))`, and (b) a synthetic pre-authenticated `AUTH_CONTEXT_KEY` with no `AUTH_REBIND_HOOK_KEY`
- **WHEN** requests hit `/companies/comp-a/hr`, `/companies/comp-b/hr`, and case (b)
- **THEN** `comp-a` rebinds synchronously and passes (`200`), `comp-b` rebinds to empty roles and denies (`403` / masked `404`), and case (b) fails closed with `500`

#### Scenario: `allowCrossTenantAmbient: true` succeeds identically in both tenancy-first and auth-first mount orders
- **GIVEN** an admin route configured with `allowCrossTenantAmbient: true` where an admin authenticated in `platform-tenant` inspects `customer-acme`
- **WHEN** mounted as (a) `tenancy -> auth` and (b) `auth -> tenancy`
- **THEN** both mount orders honor `ALLOW_CROSS_TENANT_AMBIENT_KEY` and succeed (`200`), while routes without `allowCrossTenantAmbient: true` fail closed (`403` / masked `404`) in both orders
