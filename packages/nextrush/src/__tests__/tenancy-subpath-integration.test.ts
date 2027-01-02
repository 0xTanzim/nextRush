import * as tenancyPkg from '@nextrush/tenancy';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { createAuth, okAuth } from '../auth.js';
import { toFetchHandler } from '../fetch.js';
import { createApp, errorHandler, type Middleware } from '../index.js';
import * as umbrella from '../tenancy.js';
import {
  TENANT_CONTEXT_KEY,
  TenantError,
  customDomain,
  defineTenancy,
  getTenant,
  isTenantError,
  okTenant,
  requireTenant,
  subdomain,
  tenantDenied,
  tenantKey,
  tenantNotFound,
  type CustomDomainSelectorOptions,
  type ExactSkipRule,
  type HeaderSelectorOptions,
  type InferTenant,
  type NamedSelector,
  type NarrowOptions,
  type PathParamSelectorOptions,
  type PathSegmentSelectorOptions,
  type ScopeNode,
  type StateCarrier,
  type StoreErrorPolicy,
  type SubdomainSelectorOptions,
  type Tenancy,
  type TenancyCacheDescription,
  type TenancyCacheStoreDescription,
  type TenancyDescription,
  type TenancyLimitsDescription,
  type TenancyMiddlewareOptions,
  type TenancySelectorDescription,
  type Tenant,
  type TenantAdmission,
  type TenantCacheConfig,
  type TenantCacheStoreOptions,
  type TenantErrorCode,
  type TenantErrorOptions,
  type TenantEvent,
  type TenantLimitsConfig,
  type TenantLoadOptions,
  type TenantLookupInput,
  type TenantLookupResult,
  type TenantRef,
  type TenantRequest,
  type TenantResourcePool,
  type TenantScopePath,
  type TenantSelector,
  type TenantStore,
} from '../tenancy.js';
import { describeMissingTenancyPeerError } from '../tenancy-peer-guard.js';

interface Plan {
  plan: string;
}

const ROOT_EXPORTS = [
  'TENANT_CONTEXT_KEY',
  'TenantError',
  'createTenantResourcePool',
  'customDomain',
  'customSource',
  'defineTenancy',
  'getTenant',
  'header',
  'isTenantError',
  'okTenant',
  'pathParam',
  'pathSegment',
  'requireTenant',
  'subdomain',
  'tenantDenied',
  'tenantKey',
  'tenantNotFound',
];

const ORG: ScopeNode = { kind: 'org', id: 'o-1' };

function lookup(value: string): TenantLookupResult<Plan> {
  switch (value) {
    case 'acme':
      return okTenant('t-acme', { plan: 'pro' }, { path: [ORG] });
    case 'beta':
      return okTenant('t-beta', { plan: 'free' });
    case 'frozen':
      return tenantDenied('TENANT_SUSPENDED', 403);
    case 'down':
      return okTenant('t-down', { plan: 'maintenance' });
    default:
      return tenantNotFound();
  }
}

function buildTenancy(opts?: { denyMode?: '403' | '404'; cache?: TenantCacheConfig }): Tenancy<Plan> {
  let builder = defineTenancy('umbrella-test')
    .from(subdomain({ rootDomain: 'saas.test' }), customDomain({ ignoreDomains: ['saas.test'] }))
    .resolve(({ value }) => lookup(value))
    .admit((tenant): TenantAdmission =>
      tenant.data.plan === 'maintenance' ? tenantDenied('TENANT_LOCKED', 423) : true
    );
  if (opts?.denyMode !== undefined) builder = builder.denyMode(opts.denyMode);
  if (opts?.cache !== undefined) builder = builder.cache(opts.cache);
  return builder.build();
}

function authFor(tenantId: string) {
  return createAuth({
    provider: {
      name: 'test',
      authenticate: () => okAuth({ id: 'u-1', scope: { tenantId, path: [] } }),
    },
  });
}

function serve(...middleware: Middleware[]) {
  const app = createApp();
  app.use(errorHandler({ logMinStatus: 599 }));
  for (const mw of middleware) app.use(mw);
  app.get('/whoami', (ctx) => {
    ctx.json({ tenantId: getTenant(ctx)?.tenantId ?? null });
  });
  const handler = toFetchHandler(app);
  return (host: string) => handler(new Request(`http://${host}/whoami`));
}

describe('nextrush/tenancy umbrella subpath', () => {
  it('re-exports exactly the @nextrush/tenancy root runtime API by identity', () => {
    expect(Object.keys(umbrella).sort()).toEqual([...ROOT_EXPORTS].sort());
    expect(Object.keys(tenancyPkg).sort()).toEqual([...ROOT_EXPORTS].sort());
    const source: Record<string, unknown> = { ...tenancyPkg };
    for (const [name, value] of Object.entries(umbrella)) {
      expect(value).toBe(source[name]);
    }
  });

  it('preserves the unique symbol and public type exports', () => {
    type Surface = [
      CustomDomainSelectorOptions,
      ExactSkipRule,
      HeaderSelectorOptions,
      InferTenant<Tenancy<Plan>>,
      NamedSelector,
      NarrowOptions,
      PathParamSelectorOptions,
      PathSegmentSelectorOptions,
      StateCarrier,
      StoreErrorPolicy,
      SubdomainSelectorOptions,
      TenancyCacheDescription,
      TenancyCacheStoreDescription,
      TenancyDescription,
      TenancyLimitsDescription,
      TenancyMiddlewareOptions,
      TenancySelectorDescription,
      TenantCacheConfig,
      TenantCacheStoreOptions,
      TenantErrorCode,
      TenantErrorOptions,
      TenantEvent,
      TenantLimitsConfig,
      TenantLoadOptions,
      TenantLookupInput,
      TenantRequest,
      TenantResourcePool<Plan, string, unknown>,
      TenantScopePath,
      TenantSelector,
      TenantStore,
    ];
    expectTypeOf<Surface>().not.toBeNever();
    expectTypeOf<typeof TENANT_CONTEXT_KEY>().toEqualTypeOf<typeof tenancyPkg.TENANT_CONTEXT_KEY>();
    expectTypeOf<symbol extends typeof TENANT_CONTEXT_KEY ? true : false>().toEqualTypeOf<false>();
    expectTypeOf<Tenant<Plan>['data']>().toEqualTypeOf<Readonly<Plan>>();
  });

  it('resolves a frozen Day-Zero tenant through the fetch pipeline', async () => {
    const tenancy = buildTenancy();
    const app = createApp();
    app.use(errorHandler());
    app.use(tenancy.middleware());
    app.get('/whoami', (ctx) => {
      const tenant = tenancy.require(ctx);
      ctx.json({
        tenant,
        frozen: Object.isFrozen(tenant),
        stored: ctx.state[TENANT_CONTEXT_KEY] === tenant,
        sameAsGlobal: requireTenant(ctx) === tenant,
        cacheKey: tenantKey(tenant.tenantId, 'items', '1'),
      });
    });

    const res = await toFetchHandler(app)(new Request('http://acme.saas.test/whoami'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      tenant: { tenantId: 't-acme', path: [ORG], data: { plan: 'pro' } },
      frozen: true,
      stored: true,
      sameAsGlobal: true,
      cacheKey: 't:6:t-acme:5:items:1',
    });
  });

  it('maps missing, denied, and refused tenants to distinct errors by default', async () => {
    const request = serve(buildTenancy().middleware());
    const cases = [
      ['ghost.saas.test', 404, 'TENANT_NOT_FOUND'],
      ['frozen.saas.test', 403, 'TENANT_SUSPENDED'],
      ['down.saas.test', 423, 'TENANT_LOCKED'],
    ] as const;
    for (const [host, status, code] of cases) {
      const res = await request(host);
      expect(res.status).toBe(status);
      expect(await res.json()).toMatchObject({ status, code });
    }
  });

  it('returns identical 404 bodies for every denial under denyMode 404', async () => {
    const tenancy = buildTenancy({ denyMode: '404' });
    const request = serve(tenancy.middleware());
    const authFirst = serve(authFor('t-other').protect(), tenancy.middleware());
    const responses = [
      await request('ghost.saas.test'),
      await request('frozen.saas.test'),
      await request('down.saas.test'),
      await authFirst('acme.saas.test'),
    ];
    expect(responses.map((res) => res.status)).toEqual([404, 404, 404, 404]);
    const bodies = new Set(await Promise.all(responses.map((res) => res.text())));
    expect(bodies.size).toBe(1);
    expect(JSON.parse([...bodies][0] ?? '')).toMatchObject({ code: 'NOT_FOUND' });
  });

  it('rejects a cross-tenant auth scope in either mount order', async () => {
    const tenancy = buildTenancy();
    const auth = authFor('t-acme');
    const tenancyFirst = serve(tenancy.middleware(), auth.protect());
    const authFirst = serve(auth.protect(), tenancy.middleware());

    expect((await tenancyFirst('acme.saas.test')).status).toBe(200);
    expect((await authFirst('acme.saas.test')).status).toBe(200);

    const authDenied = await tenancyFirst('beta.saas.test');
    expect(authDenied.status).toBe(403);
    expect(await authDenied.json()).toMatchObject({ code: 'AUTHZ_SCOPE_DENIED' });

    const tenancyDenied = await authFirst('beta.saas.test');
    expect(tenancyDenied.status).toBe(403);
    expect(await tenancyDenied.json()).toMatchObject({ code: 'TENANT_AUTH_MISMATCH' });
  });

  it('lets only requests without a tenant identifier through in optional mode', async () => {
    const request = serve(buildTenancy().middleware({ optional: true }));
    const absent = await request('saas.test');
    expect(absent.status).toBe(200);
    expect(await absent.json()).toEqual({ tenantId: null });
    expect((await request('ghost.saas.test')).status).toBe(404);
  });

  it('reuses cached lookups outside HTTP until invalidated', async () => {
    let lookups = 0;
    const tenancy = defineTenancy('cache-umbrella')
      .from(subdomain({ rootDomain: 'saas.test' }))
      .resolve(({ value }) => {
        lookups += 1;
        return lookup(value);
      })
      .cache({ ttlMs: 60_000 })
      .build();
    const ref: TenantRef = { source: 'subdomain', value: 'acme' };
    expect((await tenancy.resolve(ref)).tenantId).toBe('t-acme');
    await tenancy.resolve(ref);
    expect(lookups).toBe(1);
    await tenancy.invalidate('t-acme');
    await tenancy.resolve(ref);
    expect(lookups).toBe(2);
  });

  it('keeps TenantError usable as both a constructor and a type', () => {
    const err: TenantError = new TenantError('boom', { status: 404, code: 'TENANT_NOT_FOUND' });
    expect(err).toBeInstanceOf(TenantError);
    expect(err.code).toBe('TENANT_NOT_FOUND');
    expect(isTenantError(err)).toBe(true);
    expect(isTenantError(new Error('boom'))).toBe(false);
  });

  it('explains how to install a missing @nextrush/tenancy peer', () => {
    const peerMsg = describeMissingTenancyPeerError(
      new Error("Cannot find package '@nextrush/tenancy' imported from /app/index.js"),
      { env: { npm_config_user_agent: 'pnpm/10.0.0' } }
    );
    expect(peerMsg).toContain('TENANCY_PEER_MISSING');
    expect(peerMsg).toContain('pnpm add @nextrush/tenancy');
    expect(describeMissingTenancyPeerError(new Error('unrelated error'))).toBeNull();
  });
});
