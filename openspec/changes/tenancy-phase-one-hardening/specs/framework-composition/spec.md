## ADDED Requirements

### Requirement: Multi-tenant testing helpers preserve scoped grants and dynamic module imports
`@nextrush/auth/testing` `createTestAuthContext(overrides)` SHALL preserve `overrides.grants` on normalized `AuthenticatedAuthContext` objects. `@nextrush/testing` `createTestModule(config)` SHALL accept `imports?: readonly ModuleImport[]`, resolve imported module providers and controllers via canonical `@nextrush/class` semantics before applying `.override(...)` bindings, and reject invalid or cyclic imports fail-fast.

#### Scenario: `createTestAuthContext({ grants })` enforces one-way scoped grants against an ambient narrowed tenant
- **GIVEN** a route guarded by `@nextrush/auth` with an ambient tenant `{ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }, { kind: 'branch', id: 'b1' }] }`
- **WHEN** tests construct auth contexts via `createTestAuthContext({ grants: [{ tenantId: 'acme', path: [{ kind: 'company', id: 'c1' }], roles: ['manager'], permissions: ['payroll:read'] }] })` and a sibling-branch grant for `c2`
- **THEN** `auth.grants` is preserved and frozen on the returned context, the `c1` ancestor grant authorizes the `c1/b1` route, and the `c2` grant fails closed (`403`) without falling back to unscoped top-level roles

#### Scenario: `createTestModule({ imports: [erp.module()] })` boots `defineClassTenancy()` and honors `.override()` precedence
- **GIVEN** `defineClassTenancy('erp').inject(DbService)...` and a controller decorated with `@UseGuard(erp.Guard)` and `@erp.CurrentTenant()`
- **WHEN** a test executes `await createTestModule({ imports: [DatabaseModule, erp.module({ imports: [DatabaseModule] })], controllers: [PayrollController] }).override(DbService).useValue(fakeDb).compile()` and sends a request via `ref.get(...)`
- **THEN** `erp.module()` registers `erp.TENANCY` and `erp.TENANT`, `.override(DbService).useValue(fakeDb)` replaces the imported `DbService` before `container.bootstrap()`, `TenancyGuard` resolves the tenant using `fakeDb`, and `@erp.CurrentTenant()` injects the isolated `Tenant`

#### Scenario: `createTestModule()` rejects invalid or cyclic `imports` fail-fast without partial container corruption
- **GIVEN** a `createTestModule({ imports: [CyclicModuleA] })` where `CyclicModuleA` and `CyclicModuleB` have an unresolvable provider cycle (or a null/non-module entry)
- **WHEN** `.compile()` is called
- **THEN** `.compile()` rejects fail-fast with a deterministic DI/module error rather than silently skipping imported providers

### Requirement: Tenant CLS stores and scheduled tenant bindings preserve full scope metadata
`@nextrush/tenancy/cls` `TenantClsStore<TData, K>` and `createTenantClsStore<TData, K>()` SHALL preserve the literal scope-kind generic `K extends string = string` through `run()`, `get()`, `require()`, and `defineClassTenancy().CURRENT`. `@nextrush/extensions/schedule` `ScheduleTenant` SHALL declare optional `path`, `version`, `region`, and `cell` fields via `@nextrush/types` with zero runtime dependency on `@nextrush/tenancy`.

#### Scenario: `TenantClsStore<TData, K>` and `ScheduleTenant` type-check strictly with narrow ERP scope kinds and preserve runtime metadata
- **GIVEN** `defineClassTenancy('erp').scopes('company', 'branch')...` and a scheduled tenant job binding `tenants: { resolve: (id, signal) => erp.load(id, { signal }), run: (t, fn) => t ? erp.CURRENT.run(t, fn) : fn() }`
- **WHEN** type-checked under `tsc --strict` and executed in a tenant-scoped schedule run
- **THEN** `erp.CURRENT.require().path[number]['kind']` infers `'company' | 'branch'` (not widened `string`), `erp.load()`'s `Tenant` is assignable to `ScheduleTenant` without type assertions, and `@nextrush/extensions/schedule` retains zero dependency on `@nextrush/tenancy`
