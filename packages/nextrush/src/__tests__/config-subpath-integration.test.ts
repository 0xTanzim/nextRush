import { describe, expect, it } from 'vitest';
import { createApp } from '../index';
import { toFetchHandler } from '../fetch';
import {
  Catch,
  Controller,
  Header,
  Module,
  Param,
  Post,
  Query,
  Repository,
  ROUTE_CONTEXT,
  Service,
  UseFilter,
  UseGuard,
  UseInterceptor,
  registerModule,
  registerModuleAsync,
  type CanActivate,
  type ExceptionFilter,
  type GuardContext,
  type Interceptor,
  type OnInit,
  type OnRequestEnd,
  type OnShutdown,
  type RouteContext,
} from '../class';
import {
  ConfigModule,
  createConfigToken,
  defineConfig,
  describeConfig,
  env,
  loadConfig,
} from '../config';

describe('nextrush/config — umbrella subpath and full multi-module class HTTP integration', () => {
  it('runs a multi-module class app with ROUTE_CONTEXT, guards, interceptors, filters, remote async config, and 50 concurrent HTTP requests', async () => {
    const APP_CFG_TOKEN = createConfigToken<Readonly<{ SERVICE_NAME: string }>>('APP_CFG');

    const appCfg = defineConfig(
      { SERVICE_NAME: env.string({ default: 'orders-api' }) },
      { from: { SERVICE_NAME: 'orders-prod' }, token: APP_CFG_TOKEN }
    );
    const dbCfg = defineConfig(
      { URL: env.url({ secret: true }), POOL_SIZE: env.int({ default: 8 }) },
      {
        prefix: 'DB_',
        from: {
          DB_URL: 'postgres://svc:superDbSecret@pg.internal/orders',
          DB_POOL_SIZE: '16',
        },
      }
    );

    const AUTH_TOKEN = createConfigToken<Readonly<{ API_KEY: string }>>('AUTH_CFG');

    let initialized = false;
    let shutdownCalled = false;
    let requestDisposals = 0;

    @Repository()
    class OrderRepository implements OnInit, OnShutdown {
      static readonly inject = [dbCfg] as const;
      private readonly cfg: typeof dbCfg;
      constructor(cfg: typeof dbCfg) {
        this.cfg = cfg;
      }
      onInit() {
        initialized = true;
      }
      onShutdown() {
        shutdownCalled = true;
      }
      record(tenant: string, id: string, amount: number) {
        return { tenant, id, amount, pool: this.cfg.POOL_SIZE };
      }
    }

    @Service({ scope: 'request' })
    class RequestAuditService implements OnRequestEnd {
      static readonly inject = [ROUTE_CONTEXT, APP_CFG_TOKEN] as const;
      private readonly reqId: string;
      private readonly cfg: Readonly<{ SERVICE_NAME: string }>;
      constructor(ctx: RouteContext, cfg: Readonly<{ SERVICE_NAME: string }>) {
        this.cfg = cfg;
        this.reqId = String(ctx.headers['x-req-id'] ?? 'anon');
      }
      onRequestEnd() {
        requestDisposals++;
      }
      tag() {
        return `${this.cfg.SERVICE_NAME}:${this.reqId}`;
      }
    }

    @Service()
    class ApiKeyGuard implements CanActivate {
      static readonly inject = [AUTH_TOKEN] as const;
      private readonly cfg: Readonly<{ API_KEY: string }>;
      constructor(cfg: Readonly<{ API_KEY: string }>) {
        this.cfg = cfg;
      }
      canActivate(ctx: GuardContext): boolean {
        return ctx.get('x-api-key') === this.cfg.API_KEY;
      }
    }

    @Service()
    class ServiceHeaderInterceptor implements Interceptor {
      static readonly inject = [APP_CFG_TOKEN] as const;
      private readonly cfg: Readonly<{ SERVICE_NAME: string }>;
      constructor(cfg: Readonly<{ SERVICE_NAME: string }>) {
        this.cfg = cfg;
      }
      async intercept(ctx: RouteContext, next: () => unknown) {
        ctx.set('x-service', this.cfg.SERVICE_NAME);
        return await next();
      }
    }

    class DomainError extends Error {
      constructor(message: string) {
        super(message);
        this.name = 'DomainError';
      }
    }

    @Service()
    @Catch(DomainError)
    class SafeFilter implements ExceptionFilter<DomainError> {
      static readonly inject = [APP_CFG_TOKEN] as const;
      private readonly cfg: Readonly<{ SERVICE_NAME: string }>;
      constructor(cfg: Readonly<{ SERVICE_NAME: string }>) {
        this.cfg = cfg;
      }
      catch(err: DomainError, ctx: RouteContext) {
        return ctx.json({ error: err.message, service: this.cfg.SERVICE_NAME }, 422);
      }
    }

    @Controller('/orders')
    @UseGuard(ApiKeyGuard)
    @UseInterceptor(ServiceHeaderInterceptor)
    @UseFilter(SafeFilter)
    class OrdersController {
      static readonly inject = [
        OrderRepository,
        RequestAuditService,
        dbCfg,
      ] as const;
      private readonly repo: OrderRepository;
      private readonly audit: RequestAuditService;
      private readonly db: typeof dbCfg;
      constructor(repo: OrderRepository, audit: RequestAuditService, db: typeof dbCfg) {
        this.repo = repo;
        this.audit = audit;
        this.db = db;
      }

      @Post('/:id')
      create(
        @Param('id') id: string,
        @Header('x-tenant') tenant: string,
        @Query('amount') amountStr: string
      ) {
        const amount = Number(amountStr);
        if (amount <= 0) throw new DomainError('amount must be positive');
        return {
          saved: this.repo.record(tenant || 'default', id, amount),
          audit: this.audit.tag(),
          manifestSchema: describeConfig(this.db).schema,
          safeDb: JSON.parse(JSON.stringify(this.db)) as Record<string, unknown>,
        };
      }
    }

    @Module({
      providers: [OrderRepository],
      exports: [OrderRepository],
    })
    class DatabaseModule {}

    @Module({
      imports: [DatabaseModule],
      providers: [RequestAuditService, ApiKeyGuard, ServiceHeaderInterceptor, SafeFilter],
      controllers: [OrdersController],
    })
    class OrdersModule {}

    const app = createApp();
    const reg = await registerModuleAsync(app as never, {
      module: class FullAppModule {},
      imports: [
        ConfigModule.forRoot([appCfg, dbCfg]),
        await ConfigModule.forRootAsync(async () => {
          const authCfg = await loadConfig(
            { API_KEY: env.secret({ minLength: 12 }) },
            {
              token: AUTH_TOKEN,
              from: {
                name: 'remote-kms',
                kind: 'remote',
                secret: true,
                async load() {
                  return { API_KEY: 'kms_live_secret_token_999' };
                },
              },
            }
          );
          return [authCfg];
        }),
        OrdersModule,
      ],
    });
    await reg.init();

    const handler = toFetchHandler(app);

    const denied = await handler(
      new Request('http://localhost/orders/1?amount=10', {
        method: 'POST',
        headers: { 'x-api-key': 'bad-key' },
      })
    );
    expect(denied.status).toBe(403);

    const domainErr = await handler(
      new Request('http://localhost/orders/1?amount=-2', {
        method: 'POST',
        headers: { 'x-api-key': 'kms_live_secret_token_999', 'x-req-id': 'err-1' },
      })
    );
    expect(domainErr.status).toBe(422);
    expect(await domainErr.json()).toEqual({
      error: 'amount must be positive',
      service: 'orders-prod',
    });

    const responses = await Promise.all(
      Array.from({ length: 50 }, async (_, idx) => {
        const res = await handler(
          new Request(`http://localhost/orders/ord-${String(idx)}?amount=${String(idx + 1)}`, {
            method: 'POST',
            headers: {
              'x-api-key': 'kms_live_secret_token_999',
              'x-tenant': `tenant-${String(idx)}`,
              'x-req-id': `req-${String(idx)}`,
            },
          })
        );
        return {
          status: res.status,
          serviceHeader: res.headers.get('x-service'),
          body: (await res.json()) as {
            saved: { tenant: string; id: string; amount: number; pool: number };
            audit: string;
            manifestSchema: string;
            safeDb: Record<string, unknown>;
          },
        };
      })
    );

    for (let i = 0; i < 50; i++) {
      const r = responses[i];
      expect(r?.status).toBe(200);
      expect(r?.serviceHeader).toBe('orders-prod');
      expect(r?.body.audit).toBe(`orders-prod:req-${String(i)}`);
      expect(r?.body.saved.tenant).toBe(`tenant-${String(i)}`);
      expect(r?.body.saved.pool).toBe(16);
      expect(r?.body.manifestSchema).toBe('nextrush.config.v1');
      expect(r?.body.safeDb.URL).toBe('[REDACTED]');
    }

    await reg.shutdown();
    expect(initialized).toBe(true);
    expect(shutdownCalled).toBe(true);
    expect(requestDisposals).toBe(51);

    // Sync registerModule smoke check too
    const app2 = createApp();
    const syncReg = registerModule(app2 as never, {
      module: class SyncCheckModule {},
      imports: [ConfigModule.forRoot([appCfg])],
    });
    expect(syncReg.compiled.getSingleton(APP_CFG_TOKEN)).toBe(appCfg);
    await syncReg.shutdown();
  });
});
