import { describe, expect, it } from 'vitest';
import { Controller, Get, UseGuard, UseMiddleware, registerControllers } from '@nextrush/class';
import { toFetchHandler } from '@nextrush/runtime/web';
import { MIDDLEWARE_NAME_KEY } from '@nextrush/stage-meta';
import * as classApi from '../class.js';
import { createTenantGuard, CurrentTenant } from '../class.js';
import { createTenantClsStore, tenantClsMiddleware, type TenantClsStore } from '../cls.js';
import { defineTenancy, header, okTenant, pathParam, pathSegment, subdomain, type Tenant } from '../index.js';
import * as testingApi from '../testing.js';
import { INVALID_CONFIG, INVALID_RECORD, NOT_MOUNTED, makeApp, thrown, tick } from './_helpers.js';

interface Data {
  slug: string;
}

function subTenancy(name?: string) {
  return defineTenancy(name)
    .from(subdomain({ rootDomain: 'app.test' }))
    .resolve(({ value }) => okTenant(value, { slug: value }))
    .build();
}

describe('@nextrush/tenancy/class', () => {
  it('exports createTenantGuard, CurrentTenant, and defineClassTenancy alongside testing helpers', () => {
    expect(Object.keys(classApi).sort()).toEqual([
      'CurrentTenant',
      'createTenantGuard',
      'defineClassTenancy',
    ]);
    expect(Object.keys(testingApi).sort()).toEqual([
      'createMemoryTenantStore',
      'createTestTenant',
      'seedTestTenant',
    ]);
  });

  it('resolves subdomains from the Request URL through @UseMiddleware and createTenantGuard', async () => {
    const tenancy = subTenancy();
    const guard = createTenantGuard(tenancy);
    const optionalGuard = createTenantGuard(tenancy, { optional: true });

    @Controller('/mw')
    @UseMiddleware(tenancy.middleware())
    class MiddlewareController {
      @Get('/')
      show(@CurrentTenant() tenant: Tenant<Data>) {
        return { tenantId: tenant.tenantId };
      }
    }

    @Controller('/guard')
    class GuardController {
      @Get('/')
      @UseGuard(guard)
      show(@CurrentTenant() tenant: Tenant<Data>) {
        return { tenantId: tenant.tenantId };
      }

      @Get('/composed')
      @UseMiddleware((_ctx, next) => next())
      @UseGuard(guard)
      composed(@CurrentTenant() tenant: Tenant<Data>) {
        return { tenantId: tenant.tenantId };
      }

      @Get('/optional')
      @UseGuard(optionalGuard)
      optional(@CurrentTenant({ required: false }) tenant: Tenant<Data> | undefined) {
        return { tenantId: tenant?.tenantId ?? null };
      }

      @Get('/unmounted')
      unmounted(@CurrentTenant() tenant: Tenant<Data>) {
        return { tenantId: tenant.tenantId };
      }
    }

    const app = makeApp();
    registerControllers(app, [MiddlewareController, GuardController]);
    await app.ready();
    const fetchApp = toFetchHandler(app);

    for (const path of ['/mw', '/guard', '/guard/composed']) {
      const res = await fetchApp(new Request(`http://acme.app.test${path}`));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ tenantId: 'acme' });
      const missing = await fetchApp(new Request(`http://app.test${path}`));
      expect(missing.status).toBe(404);
      expect(await missing.json()).toMatchObject({ code: 'TENANT_NOT_FOUND' });
    }
    const optional = await fetchApp(new Request('http://app.test/guard/optional'));
    expect(await optional.json()).toEqual({ tenantId: null });
    expect((await fetchApp(new Request('http://acme.app.test/guard/unmounted'))).status).toBe(500);
  });

  it('keeps path segment case through global middleware and a guard', async () => {
    const tenancy = defineTenancy('seg')
      .from(pathSegment(0, { prefix: '/t' }))
      .resolve(({ value }) => okTenant(value, { slug: value }))
      .build();

    @Controller('/t/:id')
    @UseGuard(createTenantGuard(tenancy))
    class SegmentController {
      @Get('/')
      show(@CurrentTenant() tenant: Tenant<Data>) {
        return { tenantId: tenant.tenantId };
      }
    }

    const guarded = makeApp();
    registerControllers(guarded, [SegmentController]);
    await guarded.ready();
    const global = makeApp();
    global.use(tenancy.middleware());
    global.get('/t/:id', (ctx) => {
      ctx.json({ tenantId: tenancy.require(ctx).tenantId });
    });
    for (const app of [guarded, global]) {
      for (const id of ['Acme', '%41cme']) {
        const res = await toFetchHandler(app)(new Request(`http://localhost/T/${id}`));
        expect(await res.json()).toEqual({ tenantId: 'Acme' });
      }
    }
  });

  it('preserves the instance name on the guard', () => {
    const guard = createTenantGuard(subTenancy('billing'));
    expect(guard.name).toBe('billing');
    expect((guard as unknown as Record<symbol, unknown>)[MIDDLEWARE_NAME_KEY]).toBe('billing');
    expect(guard.canActivate).toBe(guard);
    expect(createTenantGuard(subTenancy()).name).toBe('tenancy');
  });
});

describe('@nextrush/tenancy/cls', () => {
  it('reads a tenant set by a later route guard across 50 interleaved requests', async () => {
    const store = createTenantClsStore<Data>();
    const tenancy = defineTenancy('cls-work')
      .from(header())
      .resolve(async ({ value }) => {
        await tick(Number(value.slice(2)) % 5);
        return okTenant(value, { slug: value });
      })
      .build();
    const seenBefore: unknown[] = [];

    @Controller('/work')
    @UseMiddleware((_ctx, next) => {
      seenBefore.push(store.get());
      return next();
    })
    @UseGuard(createTenantGuard(tenancy))
    class WorkController {
      @Get('/')
      async work() {
        const before = store.require().tenantId;
        await tick(Number(before.slice(2)) % 7);
        return { before, after: store.get()?.tenantId };
      }
    }

    const app = makeApp();
    app.use(tenantClsMiddleware(store));
    registerControllers(app, [WorkController]);
    await app.ready();
    const fetchApp = toFetchHandler(app);

    const ids = Array.from({ length: 50 }, (_, i) => `t-${String(i)}`);
    const bodies = await Promise.all(
      ids.map(async (id) => {
        const res = await fetchApp(new Request('http://localhost/work', { headers: { 'x-tenant-id': id } }));
        return (await res.json()) as unknown;
      })
    );
    expect(bodies).toEqual(ids.map((id) => ({ before: id, after: id })));
    expect(seenBefore).toEqual(ids.map(() => undefined));
    expect(store.get()).toBeUndefined();
  });

  it('reads through to route-level functional middleware using a path param', async () => {
    const store = createTenantClsStore<Data>();
    const tenancy = defineTenancy('cls-param')
      .from(pathParam('org'))
      .resolve(({ value }) => okTenant(value, { slug: value }))
      .build();
    const app = makeApp();
    app.use(tenantClsMiddleware(store));
    app.get('/o/:org', tenancy.middleware(), (ctx) => {
      ctx.json({ tenantId: store.require().tenantId });
    });
    const res = await toFetchHandler(app)(new Request('http://localhost/o/Acme'));
    expect(await res.json()).toEqual({ tenantId: 'Acme' });
  });

  it('scopes background jobs with run() and validates the tenant', async () => {
    const store = createTenantClsStore<Data>();
    const tenant = testingApi.createTestTenant<Data>({ tenantId: 'job', data: { slug: 'job' } });
    expect('store' in store).toBe(false);
    expect(thrown(() => store.require())).toMatchObject({ status: 500, code: 'TENANT_CLS_NOT_ACTIVE' });
    const seen = await store.run(tenant, async () => {
      await tick(1);
      const inner = store.run({ ...tenant, tenantId: 'inner' }, () => store.require().tenantId);
      return [inner, store.require().tenantId];
    });
    expect(seen).toEqual(['inner', 'job']);
    expect(thrown(() => store.run({ ...tenant, tenantId: '' }, () => 1))).toMatchObject(INVALID_RECORD);
    expect(thrown(() => tenantClsMiddleware({} as TenantClsStore))).toMatchObject(INVALID_CONFIG);
  });

  it('surfaces an unmounted tenancy inside an active scope', async () => {
    const store = createTenantClsStore();
    let caught: unknown;
    const app = makeApp();
    app.use(tenantClsMiddleware(store));
    app.get('/', (ctx) => {
      caught = thrown(() => store.require());
      ctx.json({});
    });
    await toFetchHandler(app)(new Request('http://localhost/'));
    expect(caught).toMatchObject(NOT_MOUNTED);
  });
});
