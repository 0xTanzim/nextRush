import { describe, expect, it } from 'vitest';
import { abstain, createAuth, okAuth, requireAuth, setAuth, type TenantScope } from '@nextrush/auth';
import { toFetchHandler } from '@nextrush/runtime/web';
import { AUTH_CONTEXT_KEY } from '@nextrush/stage-meta';
import type { Context, Middleware } from '@nextrush/types';
import { defineTenancy, getTenant, okTenant, subdomain, tenantNotFound, type TenantEvent } from '../index.js';
import { MASKED, failure, hostReq, makeApp, run } from './_helpers.js';

const MISMATCH = { status: 403, code: 'TENANT_AUTH_MISMATCH' };
const AUTH_DENIED = { status: 403, code: 'AUTHZ_SCOPE_DENIED' };

function build(denyMode: '403' | '404' = '403', events: TenantEvent[] = []) {
  return defineTenancy('auth-bind')
    .from(subdomain({ rootDomain: 'app.test' }))
    .denyMode(denyMode)
    .onEvent((e) => {
      events.push(e);
    })
    .resolve(({ value }) =>
      value === 'ghost'
        ? tenantNotFound()
        : okTenant(value, {}, { path: [{ kind: 'team', id: 'core' }] })
    )
    .build();
}

const provider = {
  name: 'jwt',
  authenticate: () => okAuth({ id: 'u1', scope: { tenantId: 'acme', path: [] } }),
};

function serve(...chain: Middleware[]) {
  const app = makeApp();
  for (const mw of chain) app.use(mw);
  app.get('/', (ctx: Context) => {
    ctx.json({ tenantId: getTenant(ctx)?.tenantId, scope: requireAuth(ctx).scope?.tenantId });
  });
  const fetchApp = toFetchHandler(app);
  return (host: string) => fetchApp(new Request(`http://${host}.app.test/`));
}

function authed(host: string, scope?: TenantScope) {
  const req = hostReq(`${host}.app.test`);
  setAuth(req, okAuth({ id: 'u1', provider: 'jwt', scope }).auth);
  return req;
}

describe('tenant and auth scope binding', () => {
  it('lets auth enforce the binding when tenancy runs first', async () => {
    const bare = serve(build().middleware(), createAuth({ provider }).protect());
    expect(await (await bare('acme')).json()).toEqual({ tenantId: 'acme', scope: 'acme' });
    const denied = await bare('other');
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject(AUTH_DENIED);
  });

  it('feeds the resolved tenant to authority resolution', async () => {
    const seen: (Partial<TenantScope> | undefined)[] = [];
    const auth = createAuth({
      provider: { name: 'jwt', authenticate: () => okAuth({ id: 'u1' }) },
      authority: ({ requested }) => {
        seen.push(requested);
        return {
          status: 'active',
          scope: { tenantId: 'acme', path: [] },
          grants: [{ tenantId: 'acme', path: [], roles: [], permissions: [] }],
        };
      },
    });
    const fetchApp = serve(build().middleware(), auth.protect());
    expect((await fetchApp('acme')).status).toBe(200);
    expect((await fetchApp('other')).status).toBe(403);
    expect(seen[0]).toMatchObject({ tenantId: 'acme', path: [{ kind: 'team', id: 'core' }] });
  });

  it('enforces the binding from the tenancy side when auth runs first', async () => {
    const fetchApp = serve(createAuth({ provider }).protect(), build().middleware());
    expect((await fetchApp('acme')).status).toBe(200);
    const denied = await fetchApp('other');
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject(MISMATCH);
  });

  it('denies divergent paths and unscoped authenticated principals while ignoring anonymous auth', async () => {
    const events: TenantEvent[] = [];
    const mw = build('403', events).middleware();
    const req = authed('acme', { tenantId: 'acme', path: [{ kind: 'team', id: 'sales' }] });
    expect(await failure(() => run(mw, req))).toMatchObject(MISMATCH);
    expect(getTenant(req)).toBeUndefined();
    expect(events).toMatchObject([
      { type: 'denied', stage: 'auth', code: 'TENANT_AUTH_MISMATCH', reason: 'path_mismatch', tenantId: 'acme' },
    ]);

    expect(await failure(() => run(mw, authed('acme')))).toMatchObject({
      status: 403,
      code: 'TENANT_AUTH_MISMATCH',
      message: 'Tenant does not match the authenticated scope',
    });

    const anonymous = createAuth({ provider: { name: 'jwt', authenticate: () => abstain() } });
    const app = makeApp();
    app.get('/', anonymous.optional(), mw, (ctx) => {
      ctx.json({ tenantId: getTenant(ctx)?.tenantId });
    });
    const res = await toFetchHandler(app)(new Request('http://acme.app.test/'));
    expect(await res.json()).toEqual({ tenantId: 'acme' });
  });

  it('honors allowCrossTenantAmbient symmetrically when auth runs before tenancy', async () => {
    const adminAuth = createAuth({
      provider: {
        name: 'jwt',
        authenticate: () => okAuth({ id: 'root', roles: ['PLATFORM_ADMIN'] }),
      },
    });
    const authFirst = serve(
      adminAuth.protect(() => true, { allowCrossTenantAmbient: true }),
      build().middleware()
    );
    expect((await authFirst('acme')).status).toBe(200);
  });

  it.each(['path', 'orgId', 'branchId', 'workspaceId'])('fails closed on an inherited %s scope field', async (field) => {
    const events: TenantEvent[] = [];
    const req = hostReq('acme.app.test');
    const scope: unknown = Object.assign(Object.create({ [field]: field === 'path' ? [] : 'x' }) as object, {
      tenantId: 'acme',
    });
    req.state[AUTH_CONTEXT_KEY] = { status: 'authenticated', scope };
    expect(await failure(() => run(build('403', events).middleware(), req))).toMatchObject(MISMATCH);
    expect(events).toMatchObject([{ stage: 'auth', reason: 'invalid_scope' }]);
  });

  it('fails closed on an unreadable auth scope', async () => {
    const req = hostReq('acme.app.test');
    req.state[AUTH_CONTEXT_KEY] = { status: 'authenticated', scope: { tenantId: 42 } };
    expect(await failure(() => run(build().middleware(), req))).toMatchObject(MISMATCH);
  });

  it('rechecks the binding when the same instance runs again after auth', async () => {
    const tenancy = build();
    const req = hostReq('acme.app.test');
    await run(tenancy.middleware(), req);
    req.state[AUTH_CONTEXT_KEY] = okAuth({
      id: 'u1',
      provider: 'jwt',
      scope: { tenantId: 'other', path: [] },
    }).auth;
    expect(await failure(() => run(tenancy.middleware(), req))).toMatchObject(MISMATCH);
  });

  it('masks mismatches identically to unknown tenants in both orders', async () => {
    const auth = createAuth({ provider, defaults: { crossTenantDenialMode: '404' } });
    const tenantFirst = serve(build('404').middleware(), auth.protect());
    const authFirst = serve(auth.protect(), build('404').middleware());
    const bodies = await Promise.all(
      [tenantFirst('ghost'), tenantFirst('other'), authFirst('ghost'), authFirst('other')].map(
        async (pending) => (await pending).text()
      )
    );
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(bodies[0] ?? '')).toMatchObject(MASKED);
  });

  it('rejects Tenant A grants on Tenant B and empty grants in both mount orders, and rebinds auth-first grants on matching tenant', async () => {
    const grantsAuth = createAuth({
      provider: {
        name: 'grants',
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
    const rootTenancy = defineTenancy('root-grants')
      .from(subdomain({ rootDomain: 'app.test' }))
      .resolve(({ value }) => okTenant(value, { secret: `${value}-data` }))
      .build();

    const makeSrv = (...chain: Middleware[]) => {
      const app = makeApp();
      for (const mw of chain) app.use(mw);
      app.get('/', (ctx: Context) => {
        ctx.json({
          tenantId: getTenant(ctx)?.tenantId,
          roles: requireAuth(ctx).roles,
        });
      });
      const fetchApp = toFetchHandler(app);
      return (host: string) => fetchApp(new Request(`http://${host}.app.test/`));
    };

    const tenancyFirst = makeSrv(rootTenancy.middleware(), grantsAuth.protect());
    const authFirst = makeSrv(grantsAuth.protect(), rootTenancy.middleware());
    const emptyTenancyFirst = makeSrv(rootTenancy.middleware(), emptyAuth.protect());
    const emptyAuthFirst = makeSrv(emptyAuth.protect(), rootTenancy.middleware());

    expect((await tenancyFirst('tenant-b')).status).toBe(403);
    expect((await authFirst('tenant-b')).status).toBe(403);
    expect((await emptyTenancyFirst('acme')).status).toBe(403);
    expect((await emptyAuthFirst('acme')).status).toBe(403);

    const matchedAuthFirst = await authFirst('tenant-a');
    expect(matchedAuthFirst.status).toBe(200);
    expect(await matchedAuthFirst.json()).toEqual({ tenantId: 'tenant-a', roles: ['ADMIN'] });
  });
});
