import { describe, expect, it } from 'vitest';
import { createApp } from '@nextrush/core';
import { errorHandler } from '@nextrush/errors';
import { createRouter } from '@nextrush/router';
import { toFetchHandler } from '@nextrush/runtime/web';
import {
  ALLOW_CROSS_TENANT_AMBIENT_KEY,
  AUTH_REBIND_HOOK_KEY,
  TENANT_CONTEXT_KEY,
} from '@nextrush/stage-meta';
import type { Context, Middleware, ScopeNode } from '@nextrush/types';
import {
  createAuth,
  grantedScopes,
  normalizeScope,
  okAuth,
  requireAuth,
  requirePermission,
  requireRole,
  requireScope,
  setAuth,
  type AuthProvider,
  type ScopedGrant,
  type TenantScope,
} from '../index.js';

function ambientMiddleware(tenantId: string, path: readonly ScopeNode[] = []): Middleware {
  return (ctx, next) => {
    (ctx.state as Record<string | symbol, unknown>)[TENANT_CONTEXT_KEY] = Object.freeze({
      tenantId,
      path: Object.freeze(path.map((n) => Object.freeze({ ...n }))),
      data: Object.freeze({}),
    });
    return next();
  };
}

function narrowAmbient(
  tenantId: string,
  path: readonly ScopeNode[]
): Middleware {
  return (ctx, next) => {
    const state = ctx.state as Record<string | symbol, unknown>;
    const nextTenant = Object.freeze({
      tenantId,
      path: Object.freeze(path.map((n) => Object.freeze({ ...n }))),
      data: Object.freeze({}),
    });
    state[TENANT_CONTEXT_KEY] = nextTenant;
    const rebind = state[AUTH_REBIND_HOOK_KEY];
    if (typeof rebind === 'function') {
      (rebind as (tenant: typeof nextTenant) => void)(nextTenant);
    }
    return next();
  };
}

describe('auth 0.3 scoped grants, one-way containment, and mount-order symmetry', () => {
  const companyA: ScopeNode = { kind: 'company', id: 'comp-a' };
  const companyB: ScopeNode = { kind: 'company', id: 'comp-b' };
  const london: ScopeNode = { kind: 'branch', id: 'london' };
  const berlin: ScopeNode = { kind: 'branch', id: 'berlin' };
  const paris: ScopeNode = { kind: 'branch', id: 'paris' };

  const erpGrants: readonly ScopedGrant[] = [
    {
      tenantId: 'acme',
      path: [companyA],
      roles: ['HR_ADMIN'],
      permissions: ['hr:write'],
      inherit: true,
    },
    {
      tenantId: 'acme',
      path: [companyB, london],
      roles: ['PAYROLL_VIEWER'],
      permissions: ['payroll:read'],
      inherit: false,
    },
  ];

  const erpProvider: AuthProvider = {
    name: 'erp',
    authenticate: () =>
      okAuth({
        id: 'usr-erp',
        grants: erpGrants,
      }),
  };

  it('prevents sibling-company bleed, inherit:false leakage, and branch-to-root escalation', async () => {
    const auth = createAuth({ provider: erpProvider });
    const app = createApp();
    app.use(errorHandler());
    const router = createRouter();

    router.get(
      '/companies/comp-a/branches/berlin/employees',
      ambientMiddleware('acme', [companyA, berlin]),
      auth.protect(requireRole('HR_ADMIN')),
      (ctx) => ctx.json({ ok: true, scopes: grantedScopes(requireAuth(ctx), { permission: 'payroll:read' }) })
    );
    router.get(
      '/companies/comp-a/branches/berlin/payroll',
      ambientMiddleware('acme', [companyA, berlin]),
      auth.protect(requireRole('PAYROLL_VIEWER')),
      (ctx) => ctx.json({ ok: true })
    );
    router.get(
      '/companies/comp-b/branches/london/payroll',
      ambientMiddleware('acme', [companyB, london]),
      auth.protect(requireRole('PAYROLL_VIEWER')),
      (ctx) => ctx.json({ ok: true })
    );
    router.get(
      '/companies/comp-b/branches/london/teams/t1',
      ambientMiddleware('acme', [companyB, london, { kind: 'team', id: 't1' }]),
      auth.protect(requireRole('PAYROLL_VIEWER')),
      (ctx) => ctx.json({ ok: true })
    );
    router.get(
      '/companies/comp-b/branches/paris/payroll',
      ambientMiddleware('acme', [companyB, paris]),
      auth.protect(requireRole('PAYROLL_VIEWER')),
      (ctx) => ctx.json({ ok: true })
    );
    router.get(
      '/tenant-settings',
      ambientMiddleware('acme', []),
      auth.protect(requireRole('HR_ADMIN')),
      (ctx) => ctx.json({ ok: true })
    );
    router.get(
      '/other-tenant/comp-a',
      ambientMiddleware('tenant-b', [companyA]),
      auth.protect(requirePermission('hr:write')),
      (ctx) => ctx.json({ ok: true })
    );

    app.route('/', router);
    const handler = toFetchHandler(app);

    const aRes = await handler(new Request('http://localhost/companies/comp-a/branches/berlin/employees'));
    expect(aRes.status).toBe(200);
    const aBody = (await aRes.json()) as { ok: boolean; scopes: unknown };
    expect(aBody.scopes).toEqual([{ tenantId: 'acme', path: [companyB, london] }]);

    expect((await handler(new Request('http://localhost/companies/comp-a/branches/berlin/payroll'))).status).toBe(403);
    expect((await handler(new Request('http://localhost/companies/comp-b/branches/london/payroll'))).status).toBe(200);
    expect((await handler(new Request('http://localhost/companies/comp-b/branches/london/teams/t1'))).status).toBe(403);
    expect((await handler(new Request('http://localhost/companies/comp-b/branches/paris/payroll'))).status).toBe(403);
    expect((await handler(new Request('http://localhost/tenant-settings'))).status).toBe(403);
    expect((await handler(new Request('http://localhost/other-tenant/comp-a'))).status).toBe(403);
  });

  it('rejects mixing top-level roles/permissions with grants and rejects removed legacy scope fields', () => {
    expect(() =>
      okAuth({
        id: 'u1',
        roles: ['ADMIN'],
        grants: erpGrants,
      })
    ).toThrow(/AUTH_CONFIG_INVALID|cannot combine/i);

    expect(() =>
      normalizeScope({ tenantId: 'acme', orgId: 'o1' } as unknown as TenantScope)
    ).toThrow();
  });

  it('rejects Tenant A grants on Tenant B and empty grants on an ambient tenant even for identity-only routes', async () => {
    const auth = createAuth({
      provider: {
        name: 'tenant-a-only',
        authenticate: () =>
          okAuth({
            id: 'usr-a',
            grants: [{ tenantId: 'tenant-a', path: [], roles: ['ADMIN'], permissions: ['*'] }],
          }),
      },
    });
    const emptyAuth = createAuth({
      provider: {
        name: 'empty-grants',
        authenticate: () => okAuth({ id: 'usr-empty', grants: [] }),
      },
    });
    const app = createApp();
    app.use(errorHandler());
    const router = createRouter();
    router.get('/secret', ambientMiddleware('tenant-b', []), auth.protect(), (ctx) =>
      ctx.json({ ok: true })
    );
    router.get('/empty', ambientMiddleware('acme', []), emptyAuth.protect(), (ctx) =>
      ctx.json({ ok: true })
    );
    app.route('/', router);
    const fetchApp = toFetchHandler(app);

    const crossRes = await fetchApp(new Request('http://localhost/secret'));
    expect(crossRes.status).toBe(403);
    expect(await crossRes.json()).toMatchObject({ code: 'AUTHZ_SCOPE_DENIED' });

    const emptyRes = await fetchApp(new Request('http://localhost/empty'));
    expect(emptyRes.status).toBe(403);
    expect(await emptyRes.json()).toMatchObject({ code: 'AUTHZ_SCOPE_DENIED' });
  });

  it('allows unscoped single-tenant auth standalone but fails closed when an ambient tenant is mounted', async () => {
    const singleTenant = createAuth({
      provider: {
        name: 'single',
        authenticate: () => okAuth({ id: 'u-single', roles: ['admin'], permissions: ['posts:write'] }),
      },
    });
    const app = createApp();
    app.use(errorHandler());
    const router = createRouter();
    router.get('/standalone', singleTenant.protect(requireRole('admin')), (ctx) => ctx.json({ ok: true }));
    router.get(
      '/ambient-denied',
      ambientMiddleware('acme', []),
      singleTenant.protect(requireRole('admin')),
      (ctx) => ctx.json({ ok: true })
    );
    router.get(
      '/ambient-allowed',
      ambientMiddleware('acme', []),
      singleTenant.protect(requireRole('admin'), { allowCrossTenantAmbient: true }),
      (ctx) => ctx.json({ ok: true })
    );
    app.route('/', router);
    const handler = toFetchHandler(app);

    expect((await handler(new Request('http://localhost/standalone'))).status).toBe(200);
    expect((await handler(new Request('http://localhost/ambient-denied'))).status).toBe(403);
    expect((await handler(new Request('http://localhost/ambient-allowed'))).status).toBe(200);
  });

  it('rebinds grants synchronously when narrowing runs after auth', async () => {
    const auth = createAuth({ provider: erpProvider });
    const app = createApp();
    app.use(errorHandler());
    const router = createRouter();
    router.get(
      '/companies/comp-a/hr',
      ambientMiddleware('acme', []),
      auth.protect(),
      narrowAmbient('acme', [companyA]),
      auth.protect(requireRole('HR_ADMIN')),
      (ctx) => ctx.json({ ok: true })
    );
    router.get(
      '/companies/comp-b/hr',
      ambientMiddleware('acme', []),
      auth.protect(),
      narrowAmbient('acme', [companyB]),
      auth.protect(requireRole('HR_ADMIN')),
      (ctx) => ctx.json({ ok: true })
    );
    app.route('/', router);
    const handler = toFetchHandler(app);

    expect((await handler(new Request('http://localhost/companies/comp-a/hr'))).status).toBe(200);
    expect((await handler(new Request('http://localhost/companies/comp-b/hr'))).status).toBe(403);
  });

  it('exposes ALLOW_CROSS_TENANT_AMBIENT_KEY symmetrically when auth runs before tenancy', async () => {
    const platformAuth = createAuth({
      provider: {
        name: 'platform',
        authenticate: () =>
          okAuth({
            id: 'ops-1',
            scope: { tenantId: 'platform-tenant', path: [] },
            roles: ['OPS'],
          }),
      },
    });
    const app = createApp();
    app.use(errorHandler());
    const router = createRouter();
    const checkOptOutFlag: Middleware = (ctx, next) => {
      const flagged = (ctx.state as Record<string | symbol, unknown>)[ALLOW_CROSS_TENANT_AMBIENT_KEY] === true;
      return flagged ? next() : ctx.json({ error: 'missing-flag' }, 403);
    };
    router.get(
      '/admin/inspect',
      platformAuth.protect({ allowCrossTenantAmbient: true }),
      ambientMiddleware('customer-acme', []),
      checkOptOutFlag,
      (ctx) => ctx.json({ ok: true })
    );
    app.route('/', router);
    const handler = toFetchHandler(app);
    expect((await handler(new Request('http://localhost/admin/inspect'))).status).toBe(200);
  });

  it('fails closed in requireScope on legacy fields and narrow-to-broad targets', async () => {
    const fakeCtx = { state: {} } as unknown as Context;
    const res = okAuth({
      id: 'u2',
      scope: { tenantId: 'acme', path: [companyB, london] },
      roles: ['ADMIN'],
    });
    setAuth(fakeCtx, res.auth);
    expect(
      await requireScope({ tenantId: 'acme', path: [] }).evaluate(fakeCtx, res.auth, new AbortController().signal)
    ).toMatchObject({ allow: false, reasonCode: 'AUTHZ_SCOPE_DENIED' });
    expect(
      await requireScope({ tenantId: 'acme', orgId: 'o1' } as unknown as TenantScope).evaluate(
        fakeCtx,
        res.auth,
        new AbortController().signal
      )
    ).toMatchObject({ allow: false, reasonCode: 'AUTHZ_SCOPE_DENIED' });
  });
});
