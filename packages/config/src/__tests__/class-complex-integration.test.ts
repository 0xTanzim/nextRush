import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type } from 'arktype';
import {
  Catch,
  Config,
  Controller,
  Get,
  Header,
  Module,
  ModuleVisibilityError,
  Param,
  Post,
  Query,
  Repository,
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
} from '@nextrush/class';
import { createTestModule } from '@nextrush/testing';
import { defineConfig, DI_TOKEN, env, loadConfig, parseEnvBool, parseEnvPort } from '../index';
import { ConfigModule, createConfigToken, provideConfig } from '../class';
import { createTestConfig } from '../testing';

describe('@nextrush/config — complex class-based DI, encapsulation, async bootstrap, and Standard Schema vendors', () => {
  it('validates with real Zod and ArkType Standard Schema v1 libraries', () => {
    const zodCfg = defineConfig(
      z.object({
        PORT: z.string().transform(parseEnvPort),
        DEBUG: z.string().default('false').transform(parseEnvBool),
        API_KEY: z.string().min(8),
      }),
      { from: { PORT: '4040', DEBUG: 'yes', API_KEY: 'zod_secret_12345' } }
    );
    expect(zodCfg.PORT).toBe(4040);
    expect(zodCfg.DEBUG).toBe(true);
    expect(JSON.stringify(zodCfg)).not.toContain('zod_secret_12345');

    const arkCfg = defineConfig(
      type({
        PORT: 'string',
        API_KEY: 'string >= 8',
      }),
      { from: { PORT: '5050', API_KEY: 'ark_secret_12345' } }
    );
    expect(arkCfg.PORT).toBe('5050');
    expect(JSON.stringify(arkCfg)).not.toContain('ark_secret_12345');
  });

  it('strictly enforces module encapsulation for multiple non-global ConfigModule.forRoot() imports', () => {
    const billingCfg = defineConfig(
      { STRIPE_KEY: env.secret() },
      { prefix: 'BILLING_', from: { BILLING_STRIPE_KEY: 'sk_live_billing_secret' } }
    );
    const usersCfg = defineConfig(
      { MAX_USERS: env.int({ default: 100 }) },
      { prefix: 'USERS_', from: { USERS_MAX_USERS: '250' } }
    );

    @Service()
    class BillingService {
      static readonly inject = [billingCfg] as const;
      readonly cfg: typeof billingCfg;
      constructor(cfg: typeof billingCfg) {
        this.cfg = cfg;
      }
    }

    @Service()
    class SneakyUsersService {
      static readonly inject = [usersCfg, billingCfg] as const;
      readonly u: typeof usersCfg;
      readonly stolen: typeof billingCfg;
      constructor(u: typeof usersCfg, stolen: typeof billingCfg) {
        this.u = u;
        this.stolen = stolen;
      }
    }

    @Module({
      imports: [ConfigModule.forRoot([billingCfg], { global: false })],
      providers: [BillingService],
      exports: [BillingService],
    })
    class BillingModule {}

    @Module({
      imports: [ConfigModule.forRoot([usersCfg], { global: false })],
      providers: [SneakyUsersService],
    })
    class UsersModule {}

    @Module({
      imports: [BillingModule, UsersModule],
    })
    class RootIsolationModule {}

    const host = { route() {} };
    expect(() => registerModule(host as never, RootIsolationModule)).toThrow(
      ModuleVisibilityError
    );
  });

  it('keeps local (global: false) ConfigModule slices encapsulated even when a root global ConfigModule exists', () => {
    const appCfg = defineConfig({ APP_NAME: env.string({ default: 'core' }) }, { from: {} });
    const vaultCfg = defineConfig(
      { MASTER_KEY: env.secret() },
      { from: { MASTER_KEY: 'top-secret-master-key' } }
    );

    @Service()
    class PublicSneakService {
      static readonly inject = [appCfg, vaultCfg] as const;
      readonly a: typeof appCfg;
      readonly v: typeof vaultCfg;
      constructor(a: typeof appCfg, v: typeof vaultCfg) {
        this.a = a;
        this.v = v;
      }
    }

    @Module({
      imports: [ConfigModule.forRoot([vaultCfg], { global: false })],
    })
    class VaultModule {}

    @Module({
      providers: [PublicSneakService],
    })
    class PublicModule {}

    @Module({
      imports: [ConfigModule.forRoot([appCfg], { global: true }), VaultModule, PublicModule],
    })
    class MixedGlobalLocalModule {}

    const host = { route() {} };
    expect(() => registerModule(host as never, MixedGlobalLocalModule)).toThrow(
      ModuleVisibilityError
    );
  });

  it('supports deferred async bootstrap via createConfigToken + loadConfig({ token }) + ConfigModule.forRootAsync + registerModuleAsync', async () => {
    const dbSchema = {
      URL: env.url({ secret: true }),
      POOL_SIZE: env.int({ default: 8 }),
    };
    type DbConfig = Readonly<{ URL: string; POOL_SIZE: number }>;

    const DB_CONFIG = createConfigToken<DbConfig>('DB_CONFIG');

    @Config()
    class DbSettings {
      static readonly inject = [DB_CONFIG] as const;
      private readonly cfg: DbConfig;
      constructor(cfg: DbConfig) {
        this.cfg = cfg;
      }
      maxConnections() {
        return this.cfg.POOL_SIZE * 2;
      }
    }

    @Module({
      providers: [DbSettings],
      exports: [DbSettings],
    })
    class FeatureDbModule {}

    const host = { route() {} };
    const reg = await registerModuleAsync(host as never, {
      module: class AsyncRootModule {},
      imports: [
        await ConfigModule.forRootAsync(async () => {
          const loaded = await loadConfig(dbSchema, {
            token: DB_CONFIG,
            from: {
              name: 'remote-db-vault',
              kind: 'remote',
              secret: true,
              async load() {
                await new Promise((r) => setTimeout(r, 5));
                return { URL: 'postgres://svc:remoteSecret@pg/app', POOL_SIZE: '12' };
              },
            },
          });
          expect(loaded[DI_TOKEN]).toBe(DB_CONFIG);
          return [loaded];
        }),
        FeatureDbModule,
      ],
    });

    await reg.init();
    const settings = reg.compiled.getSingleton(DbSettings);
    expect(settings.maxConnections()).toBe(24);
    await reg.shutdown();

    const testDb = createTestConfig(
      dbSchema,
      { URL: 'postgres://test:pw@localhost/test', POOL_SIZE: '3' },
      { token: DB_CONFIG }
    );
    expect(testDb[DI_TOKEN]).toBe(DB_CONFIG);
  });

  it('runs a full complex multi-layer class HTTP app under 50 concurrent requests with guards, interceptors, @Catch filters, request-scoped services, and lifecycle hooks', async () => {
    const appCfg = defineConfig(
      {
        SERVICE_NAME: env.string({ default: 'orders-api' }),
      },
      { from: { SERVICE_NAME: 'orders-prod' } }
    );
    const dbCfg = defineConfig(
      {
        URL: env.url({ secret: true }),
        POOL_SIZE: env.int({ default: 8 }),
      },
      {
        prefix: 'DB_',
        from: {
          DB_URL: 'postgres://svc:superDbSecret@pg.internal/orders',
          DB_POOL_SIZE: '16',
        },
      }
    );
    const authCfg = await loadConfig(
      { API_KEY: env.secret({ minLength: 12 }) },
      {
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

    let dbInitialized = false;
    let dbShutdown = false;
    let requestDisposals = 0;

    @Repository()
    class OrderRepository implements OnInit, OnShutdown {
      static readonly inject = [dbCfg] as const;
      private readonly cfg: typeof dbCfg;
      constructor(cfg: typeof dbCfg) {
        this.cfg = cfg;
      }
      onInit() {
        dbInitialized = true;
      }
      onShutdown() {
        dbShutdown = true;
      }
      record(tenant: string, id: string, amount: number) {
        return { tenant, id, amount, pool: this.cfg.POOL_SIZE };
      }
    }

    @Service({ scope: 'request' })
    class RequestAuditService implements OnRequestEnd {
      static readonly inject = [appCfg] as const;
      private readonly cfg: typeof appCfg;
      constructor(cfg: typeof appCfg) {
        this.cfg = cfg;
      }
      onRequestEnd() {
        requestDisposals++;
      }
      tag(requestId: string) {
        return `${this.cfg.SERVICE_NAME}:${requestId}`;
      }
    }

    @Service()
    class ApiKeyGuard implements CanActivate {
      static readonly inject = [authCfg] as const;
      private readonly cfg: typeof authCfg;
      constructor(cfg: typeof authCfg) {
        this.cfg = cfg;
      }
      canActivate(ctx: GuardContext): boolean {
        return ctx.get('x-api-key') === this.cfg.API_KEY;
      }
    }

    @Service()
    class ServiceHeaderInterceptor implements Interceptor {
      static readonly inject = [appCfg] as const;
      private readonly cfg: typeof appCfg;
      constructor(cfg: typeof appCfg) {
        this.cfg = cfg;
      }
      async intercept(ctx: RouteContext, next: () => unknown) {
        ctx.set('x-service', this.cfg.SERVICE_NAME);
        return await next();
      }
    }

    class OrderDomainError extends Error {
      constructor(message: string) {
        super(message);
        this.name = 'OrderDomainError';
      }
    }

    @Service()
    @Catch(OrderDomainError)
    class SafeOrderFilter implements ExceptionFilter<OrderDomainError> {
      static readonly inject = [appCfg] as const;
      private readonly cfg: typeof appCfg;
      constructor(cfg: typeof appCfg) {
        this.cfg = cfg;
      }
      catch(error: OrderDomainError, ctx: RouteContext) {
        return ctx.json({ error: error.message, service: this.cfg.SERVICE_NAME }, 422);
      }
    }

    @Controller('/orders')
    @UseGuard(ApiKeyGuard)
    @UseInterceptor(ServiceHeaderInterceptor)
    @UseFilter(SafeOrderFilter)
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
        @Header('x-req-id') reqId: string,
        @Query('amount') amountStr: string
      ) {
        const amount = Number(amountStr);
        if (amount <= 0) throw new OrderDomainError('amount must be positive');
        let mutated = false;
        try {
          (this.db as unknown as { POOL_SIZE: number }).POOL_SIZE = 9999;
          mutated = true;
        } catch {
          // frozen
        }
        return {
          saved: this.repo.record(tenant || 'default', id, amount),
          audit: this.audit.tag(reqId || 'anon'),
          mutated,
          safeDb: JSON.parse(JSON.stringify(this.db)) as Record<string, unknown>,
        };
      }

      @Get('/health')
      health() {
        return { ok: true };
      }
    }

    const live = await createTestModule({
      providers: [
        ...provideConfig(appCfg, dbCfg, authCfg),
        OrderRepository,
        RequestAuditService,
        ApiKeyGuard,
        ServiceHeaderInterceptor,
        SafeOrderFilter,
      ],
      controllers: [OrdersController],
    }).compile();

    const denied = await live.request('POST', '/orders/1', undefined, {
      headers: { 'x-api-key': 'wrong-key' },
      query: { amount: '10' },
    });
    expect(denied.status).toBe(403);

    const domainErr = await live.request<{ error: string; service: string }>(
      'POST',
      '/orders/1',
      undefined,
      {
        headers: { 'x-api-key': 'kms_live_secret_token_999', 'x-req-id': 'err-req' },
        query: { amount: '-5' },
      }
    );
    expect(domainErr.status).toBe(422);
    expect(domainErr.body).toEqual({ error: 'amount must be positive', service: 'orders-prod' });

    const results = await Promise.all(
      Array.from({ length: 50 }, (_, idx) =>
        live.request<{
          saved: { tenant: string; id: string; amount: number; pool: number };
          audit: string;
          mutated: boolean;
          safeDb: Record<string, unknown>;
        }>('POST', `/orders/ord-${String(idx)}`, undefined, {
          headers: {
            'x-api-key': 'kms_live_secret_token_999',
            'x-tenant': `tenant-${String(idx)}`,
            'x-req-id': `req-${String(idx)}`,
          },
          query: { amount: String(idx + 1) },
        })
      )
    );

    for (let i = 0; i < 50; i++) {
      const r = results[i];
      expect(r?.status).toBe(200);
      expect(r?.headers.get('x-service')).toBe('orders-prod');
      expect(r?.body.audit).toBe(`orders-prod:req-${String(i)}`);
      expect(r?.body.saved.tenant).toBe(`tenant-${String(i)}`);
      expect(r?.body.saved.pool).toBe(16);
      expect(r?.body.mutated).toBe(false);
      expect(r?.body.safeDb.URL).toBe('[REDACTED]');
    }

    await live.close();
    expect(dbInitialized).toBe(true);
    expect(dbShutdown).toBe(true);
    expect(requestDisposals).toBe(51);
  });
});
