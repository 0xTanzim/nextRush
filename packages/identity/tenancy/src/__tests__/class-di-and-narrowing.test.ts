import {
  Controller,
  Get,
  Injectable,
  Module,
  ROUTE_CONTEXT,
  Repository,
  Service,
  UseGuard,
  UseMiddleware,
  registerModule,
  type CanActivate,
  type GuardContext,
  type RouteContext,
} from '@nextrush/class';
import { toFetchHandler } from '@nextrush/runtime/web';
import { StageEffects, StageKind, tagStage, tagStageEffects } from '@nextrush/stage-meta';
import type { Middleware } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { defineClassTenancy } from '../class.js';
import { defineTenancy, header, okTenant, subdomain, type InferTenant } from '../index.js';
import { makeApp, tick } from './_helpers.js';

@Service()
class ConfigService {
  readonly env = 'prod';
}

@Service()
class DbService {
  readonly calls: string[] = [];

  async findTenant(env: string, source: string, value: string) {
    this.calls.push(`${env}:${source}:${value}`);
    const delayMs = Number(value.replace(/\D/g, '')) % 5;
    if (delayMs > 0) await tick(delayMs);
    return okTenant(value, { env, slug: value }, { version: 1 });
  }

  async resolveScope<K extends string>(
    tenant: { readonly tenantId: string; readonly path: readonly { readonly kind: K; readonly id: string }[] },
    kind: K,
    value: string
  ) {
    return [...tenant.path, { kind, id: value }];
  }
}

@Module({
  providers: [ConfigService, DbService],
  exports: [ConfigService, DbService],
})
class DatabaseModule {}

describe('@nextrush/tenancy/class — defineClassTenancy() DI parity', () => {
  it('injects DI services, isolates concurrent request-scoped TENANT via ROUTE_CONTEXT (0 ALS), runs hierarchical @Narrow before AuthGuard, and supports @Skip/@Optional', async () => {
    const erp = defineClassTenancy('erp-di')
      .from(header('x-tenant-id'), subdomain({ rootDomain: 'erp.test' }))
      .scopes('company', 'branch')
      .inject(DbService, ConfigService)
      .resolve((db, cfg) => async ({ source, value }) => {
        const res = await db.findTenant(cfg.env, source, value);
        return okTenant(res.tenantId, res.data, { version: res.version });
      })
      .resolveScope((db) => ({ tenant, kind, value }) => db.resolveScope(tenant, kind, value))
      .cache({ ttlMs: 30_000 })
      .build();

    type ErpTenant = InferTenant<typeof erp>;

    @Repository()
    class PayrollRepository {
      static readonly inject = [erp.TENANT, DbService] as const;
      private readonly tenant: ErpTenant;
      private readonly db: DbService;
      constructor(tenant: ErpTenant, db: DbService) {
        this.tenant = tenant;
        this.db = db;
      }

      summary() {
        return {
          tenantId: this.tenant.tenantId,
          path: this.tenant.path,
          env: this.tenant.data.env,
          dbSeen: this.db.calls.length,
        };
      }
    }

    const seenDuringAuth: unknown[] = [];

    @Injectable()
    class FakeAuthGuard implements CanActivate {
      static readonly inject = [erp.TENANT] as const;
      private readonly tenant: ErpTenant;
      constructor(tenant: ErpTenant) {
        this.tenant = tenant;
      }
      canActivate(): boolean {
        seenDuringAuth.push({
          tenantId: this.tenant.tenantId,
          path: this.tenant.path,
        });
        return true;
      }
    }
    tagStage(FakeAuthGuard as unknown as Middleware, StageKind.GUARD);
    tagStageEffects(FakeAuthGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHZ);

    @Controller('/companies/:companyId')
    @UseGuard(erp.Guard)
    @erp.Narrow('company', 'companyId')
    class PayrollController {
      static readonly inject = [PayrollRepository] as const;
      private readonly repo: PayrollRepository;
      constructor(repo: PayrollRepository) {
        this.repo = repo;
      }

      @Get('/branches/:branchId/runs')
      @erp.Narrow('branch', 'branchId')
      @UseGuard(FakeAuthGuard)
      async list(@erp.CurrentTenant() tenant: ErpTenant) {
        const before = tenant.tenantId;
        await tick(Number(before.replace(/\D/g, '')) % 6);
        return { before, ...this.repo.summary() };
      }
    }

    @Controller('/companies/:companyId')
    @UseGuard(erp.Guard)
    class OpsController {
      @Get('/health')
      @erp.Skip()
      health() {
        return { ok: true };
      }

      @Get('/maybe')
      @erp.Optional()
      maybe(@erp.CurrentTenant({ required: false }) tenant: ErpTenant | undefined) {
        return { tenantId: tenant?.tenantId ?? null };
      }
    }

    @Module({
      imports: [DatabaseModule, erp.module({ imports: [DatabaseModule] })],
      controllers: [PayrollController, OpsController],
      providers: [PayrollRepository, FakeAuthGuard],
    })
    class AppModule {}

    const app = makeApp();
    registerModule(app, AppModule);
    await app.ready();
    const fetchApp = toFetchHandler(app);

    const ids = Array.from({ length: 20 }, (_, i) => `t-${i}`);
    const results = await Promise.all(
      ids.map(async (id) => {
        const res = await fetchApp(
          new Request(`http://localhost/companies/comp-${id}/branches/br-${id}/runs`, {
            headers: { 'x-tenant-id': id },
          })
        );
        expect(res.status).toBe(200);
        return (await res.json()) as {
          before: string;
          tenantId: string;
          env: string;
          path: readonly { kind: string; id: string }[];
        };
      })
    );

    for (const [i, id] of ids.entries()) {
      const body = results[i]!;
      expect(body.before).toBe(id);
      expect(body.tenantId).toBe(id);
      expect(body.env).toBe('prod');
      expect(body.path).toEqual([
        { kind: 'company', id: `comp-${id}` },
        { kind: 'branch', id: `br-${id}` },
      ]);
    }
    expect(seenDuringAuth).toHaveLength(20);

    const health = await fetchApp(new Request('http://localhost/companies/c1/health'));
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ ok: true });

    const maybe = await fetchApp(new Request('http://localhost/companies/c1/maybe'));
    expect(maybe.status).toBe(200);
    expect(await maybe.json()).toEqual({ tenantId: null });
  });

  it('supports singleton erp.CURRENT CLS bridge across async service calls', async () => {
    const erp = defineClassTenancy('erp-cls')
      .from(header('x-tenant-id'))
      .resolve(() => async ({ value }) => okTenant(value, { plan: 'pro' }))
      .build();

    @Service()
    class BillingService {
      async currentId() {
        await tick(2);
        return erp.CURRENT.require().tenantId;
      }
    }

    @Controller('/billing')
    @UseGuard(erp.Guard)
    class BillingController {
      static readonly inject = [BillingService] as const;
      private readonly billing: BillingService;
      constructor(billing: BillingService) {
        this.billing = billing;
      }

      @Get('/')
      async show() {
        return { tenantId: await this.billing.currentId() };
      }
    }

    @Module({
      imports: [erp.module()],
      controllers: [BillingController],
      providers: [BillingService],
    })
    class ClsAppModule {}

    const app = makeApp();
    app.use(erp.clsMiddleware());
    registerModule(app, ClsAppModule);
    await app.ready();
    const fetchApp = toFetchHandler(app);

    const res = await fetchApp(
      new Request('http://localhost/billing', { headers: { 'x-tenant-id': 'acme-cls' } })
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tenantId: 'acme-cls' });
  });

  it('rejects AuthGuard registered before erp.Guard at compile time with TENANT_CONFIG_INVALID', async () => {
    const erp = defineClassTenancy('erp-order')
      .from(header('x-tenant-id'))
      .resolve(() => ({ value }) => okTenant(value, {}))
      .build();

    const AuthGuard = (_ctx: GuardContext) => true;
    tagStage(AuthGuard as unknown as Middleware, StageKind.GUARD);
    tagStageEffects(AuthGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

    @Controller('/bad')
    class BadOrderController {
      @Get('/')
      @UseGuard(AuthGuard, erp.Guard)
      index() {
        return { ok: true };
      }
    }

    @Module({
      imports: [erp.module()],
      controllers: [BadOrderController],
    })
    class BadAppModule {}

    const app = makeApp();
    expect(() => registerModule(app, BadAppModule)).toThrow(
      expect.objectContaining({ code: 'TENANT_CONFIG_INVALID' })
    );
  });

  it('rejects request-scoped resolver dependencies with TENANT_CONFIG_INVALID', async () => {
    @Injectable({ scope: 'request' })
    class ReqScopedDep {
      static readonly inject = [ROUTE_CONTEXT] as const;
      readonly ctx: RouteContext;
      constructor(ctx: RouteContext) {
        this.ctx = ctx;
      }
    }

    const erp = defineClassTenancy('erp-req-dep')
      .from(header('x-tenant-id'))
      .inject(ReqScopedDep)
      .resolve((_dep) => ({ value }) => okTenant(value, {}))
      .build();

    @Controller('/req-dep')
    @UseGuard(erp.Guard)
    class ReqDepController {
      @Get('/')
      index() {
        return { ok: true };
      }
    }

    @Module({
      providers: [ReqScopedDep],
      exports: [ReqScopedDep],
    })
    class ReqDepModule {}

    @Module({
      imports: [ReqDepModule, erp.module({ imports: [ReqDepModule] })],
      controllers: [ReqDepController],
    })
    class ReqDepAppModule {}

    const app = makeApp();
    registerModule(app, ReqDepAppModule);
    await expect(app.ready()).rejects.toThrow(
      expect.objectContaining({ code: 'TENANT_CONFIG_INVALID' })
    );
  });

  it('rejects post-DI-read narrow() with 500 TENANT_STATE_CONFLICT', async () => {
    const erp = defineClassTenancy('erp-sealed')
      .from(header('x-tenant-id'))
      .scopes('company')
      .resolve(() => ({ value }) => okTenant(value, {}))
      .resolveScope(() => ({ tenant, kind, value }) => [...tenant.path, { kind, id: value }])
      .build();

    @Injectable()
    class EarlyReaderGuard implements CanActivate {
      static readonly inject = [erp.TENANT] as const;
      readonly tenant: unknown;
      constructor(tenant: unknown) {
        this.tenant = tenant;
      }
      canActivate() {
        return true;
      }
    }

    @Controller('/sealed/:companyId')
    @UseGuard(erp.Guard, EarlyReaderGuard)
    class SealedController {
      @Get('/')
      index() {
        return { ok: true };
      }
    }

    @Module({
      imports: [erp.module()],
      controllers: [SealedController],
      providers: [EarlyReaderGuard],
    })
    class SealedModule {}

    const app = makeApp();
    app.get('/sealed-direct/:companyId', async (ctx) => {
      ctx.json({ ok: true });
    });
    registerModule(app, SealedModule);
    await app.ready();
    const fetchApp = toFetchHandler(app);
    const res = await fetchApp(
      new Request('http://localhost/sealed/c1', { headers: { 'x-tenant-id': 'acme' } })
    );
    expect(res.status).toBe(200);

    // Explicitly verify post-DI-read narrow() fails with 500 TENANT_STATE_CONFLICT
    const req = {
      method: 'GET',
      path: '/sealed/c1',
      params: { companyId: 'c1' },
      query: {},
      headers: { 'x-tenant-id': 'acme' },
      state: {},
      get: (n: string) => (n.toLowerCase() === 'x-tenant-id' ? 'acme' : undefined),
    };
    const rootMw = erp.middleware();
    const narrowMw = erp.narrow('company', 'companyId');
    await rootMw(req as never, () => Promise.resolve());
    const { sealTenantDiRead } = await import('../context.js');
    sealTenantDiRead(req);
    expect(() => narrowMw(req as never, () => Promise.resolve())).toThrow(
      expect.objectContaining({
        status: 500,
        code: 'TENANT_STATE_CONFLICT',
      })
    );
  });

  it('accepts @UseMiddleware(tenancy.middleware()) with zero casts under strict TS', async () => {
    const tenancy = defineTenancy('mw-strict')
      .from(header('x-tenant-id'))
      .resolve(({ value }) => okTenant(value, { ok: true }))
      .build();

    @Controller('/strict-mw')
    @UseMiddleware(tenancy.middleware())
    class StrictMwController {
      @Get('/')
      show() {
        return { ok: true };
      }
    }

    @Module({ controllers: [StrictMwController] })
    class StrictMwModule {}

    const app = makeApp();
    registerModule(app, StrictMwModule);
    await app.ready();
    const res = await toFetchHandler(app)(
      new Request('http://localhost/strict-mw', { headers: { 'x-tenant-id': 'acme' } })
    );
    expect(res.status).toBe(200);
  });

  it('rejects cyclic resolver DI dependencies with CircularDependencyError and keeps @erp.Skip() independent of AuthGuard', async () => {
    const { CircularDependencyError } = await import('@nextrush/class');

    class CycleA {
      static inject: readonly unknown[] = [];
      readonly b: unknown;
      constructor(b: unknown) {
        this.b = b;
      }
    }
    class CycleB {
      static readonly inject = [CycleA] as const;
      readonly a: unknown;
      constructor(a: unknown) {
        this.a = a;
      }
    }
    CycleA.inject = [CycleB];

    @Module({ providers: [CycleA, CycleB], exports: [CycleA] })
    class CycleModule {}

    const cyclicErp = defineClassTenancy('erp-cycle')
      .from(header('x-tenant-id'))
      .inject(CycleA)
      .resolve(() => ({ value }) => okTenant(value, {}))
      .build();

    @Controller('/cyc')
    @UseGuard(cyclicErp.Guard)
    class CycController {
      @Get('/')
      index() {
        return { ok: true };
      }
    }

    @Module({
      imports: [CycleModule, cyclicErp.module({ imports: [CycleModule] })],
      controllers: [CycController],
    })
    class CycleAppModule {}

    const cyclicApp = makeApp();
    expect(() => registerModule(cyclicApp, CycleAppModule)).toThrow(CircularDependencyError);

    const skipErp = defineClassTenancy('erp-skip-auth')
      .from(header('x-tenant-id'))
      .resolve(() => ({ value }) => okTenant(value, {}))
      .build();

    let authCalls = 0;
    const AuthGuard = (_ctx: GuardContext) => {
      authCalls += 1;
      return true;
    };
    tagStage(AuthGuard as unknown as Middleware, StageKind.GUARD);
    tagStageEffects(AuthGuard as unknown as Middleware, StageEffects.ENFORCES_AUTHN);

    @Controller('/ops')
    @UseGuard(skipErp.Guard, AuthGuard)
    class SkipAuthController {
      @Get('/health')
      @skipErp.Skip()
      health() {
        return { ok: true };
      }
    }

    @Module({ imports: [skipErp.module()], controllers: [SkipAuthController] })
    class SkipAuthModule {}

    const skipApp = makeApp();
    registerModule(skipApp, SkipAuthModule);
    await skipApp.ready();
    const res = await toFetchHandler(skipApp)(new Request('http://localhost/ops/health'));
    expect(res.status).toBe(200);
    expect(authCalls).toBe(1);
  });
});
