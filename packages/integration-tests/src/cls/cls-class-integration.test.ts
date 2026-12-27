import { describe, expect, it } from 'vitest';
import {
  Controller,
  Get,
  Module,
  Service,
  registerControllers,
  registerModule,
  type AppLike,
  type HttpMethod,
  type RouteContext,
  type RouteHandler,
} from '@nextrush/class';
import {
  CLS_STORE,
  ClsModule,
  clsMiddleware,
  createClsDecorator,
  createClsStore,
  type ClsStore,
} from '@nextrush/cls';

interface ReqStore extends Record<string, unknown> {
  traceId: string;
  tenantId: string;
  userId?: string;
}

describe('@nextrush/cls integration with @nextrush/class', () => {
  it('extracts typed keys and full snapshots on @Controller methods', async () => {
    const store = createClsStore<{ requestId: string; tenant: string }>({
      keys: ['requestId', 'tenant'],
    });
    const Cls = createClsDecorator(store);

    @Controller('/cls-demo')
    class ClsDemoController {
      @Get('/key')
      byKey(@Cls('requestId') reqId: string) {
        return { reqId };
      }

      @Get('/all')
      allValues(@Cls() all: { requestId?: string; tenant?: string }) {
        return all;
      }
    }

    const routes = new Map<string, RouteHandler>();
    const app: AppLike = {
      route(method: HttpMethod, path: string, handler: RouteHandler) {
        routes.set(`${method} ${path}`, handler);
      },
    };
    registerControllers(app, [ClsDemoController]);

    const makeCtx = (): { ctx: RouteContext; body: () => unknown } => {
      let result: unknown;
      const ctx: RouteContext = {
        method: 'GET',
        path: '/cls-demo/key',
        params: {},
        query: {},
        headers: {},
        state: {},
        status: 200,
        get: () => undefined,
        readBody: async () => undefined,
        set() {
          return this;
        },
        json(v: unknown) {
          result = v;
          return new Response(JSON.stringify(v));
        },
        send(v: unknown) {
          result = v;
          return new Response(String(v));
        },
        redirect() {
          return new Response(null, { status: 302 });
        },
      };
      return { ctx, body: () => result };
    };

    const h1 = makeCtx();
    await store.run({ requestId: 'cls-req-1', tenant: 'acme' }, () =>
      routes.get('GET /cls-demo/key')!(h1.ctx),
    );
    expect(h1.body()).toEqual({ reqId: 'cls-req-1' });

    const h2 = makeCtx();
    await store.run({ requestId: 'cls-req-2', tenant: 'beta' }, () =>
      routes.get('GET /cls-demo/all')!(h2.ctx),
    );
    expect(h2.body()).toEqual({ requestId: 'cls-req-2', tenant: 'beta' });
  });

  it('isolates 50 concurrent interleaved async requests inside pure singleton services (0 DI slots, allocationPlan="none")', async () => {
    const store = createClsStore<ReqStore>();

    @Service()
    class AuditLogger {
      static readonly inject = [CLS_STORE] as const;
      private readonly cls: ClsStore<ReqStore>;
      constructor(cls: ClsStore<ReqStore>) {
        this.cls = cls;
      }
      async logStep(step: string): Promise<string> {
        const delayMs = Math.floor(Math.random() * 8) + 1;
        await new Promise((r) => setTimeout(r, delayMs));
        return `${this.cls.getOrThrow('traceId')}:${this.cls.getOrThrow('tenantId')}:${step}`;
      }
    }

    @Controller('/cls-orders')
    class OrdersCtrl {
      static readonly inject = [AuditLogger, CLS_STORE] as const;
      private readonly logger: AuditLogger;
      private readonly cls: ClsStore<ReqStore>;
      constructor(logger: AuditLogger, cls: ClsStore<ReqStore>) {
        this.logger = logger;
        this.cls = cls;
      }

      @Get('/')
      async handle() {
        const a = await this.logger.logStep('start');
        this.cls.set('userId', `u-${this.cls.getOrThrow('traceId')}`);
        const b = await this.logger.logStep('end');
        return {
          a,
          b,
          userId: this.cls.get('userId'),
          all: this.cls.all(),
        };
      }
    }

    @Module({
      imports: [ClsModule.forRoot({ store, global: true })],
      providers: [AuditLogger],
      controllers: [OrdersCtrl],
    })
    class AppModule {}

    const routes = new Map<string, RouteHandler>();
    const app: AppLike = {
      route(m, p, h) {
        routes.set(`${m} ${p}`, h);
      },
    };
    const reg = registerModule(app, AppModule);

    const route = reg.graph.routes.find((r) => r.key === 'GET /cls-orders')!;
    expect(route.effectiveScope).toBe('singleton');
    expect(route.allocationPlan).toBe('none');
    expect(route.localSlotCount).toBe(0);

    const mw = clsMiddleware<ReqStore, RouteContext>(store, (ctx) => ({
      traceId: String(ctx.headers['x-trace-id']),
      tenantId: String(ctx.headers['x-tenant-id']),
    }));
    const handler = routes.get('GET /cls-orders')!;

    const results = await Promise.all(
      Array.from({ length: 50 }, async (_, i) => {
        const traceId = `tr-${i}`;
        const tenantId = `ten-${i % 7}`;
        let body: unknown;
        const ctx: RouteContext = {
          method: 'GET',
          path: '/cls-orders',
          params: {},
          query: {},
          headers: { 'x-trace-id': traceId, 'x-tenant-id': tenantId },
          state: {},
          status: 200,
          responded: false,
          set() {},
          json(d) {
            body = d;
            return d;
          },
          send(d) {
            return d;
          },
          redirect() {},
        };
        await mw(ctx, () => handler(ctx));
        return { traceId, tenantId, body: body as Record<string, unknown> };
      }),
    );

    for (const r of results) {
      expect(r.body.a).toBe(`${r.traceId}:${r.tenantId}:start`);
      expect(r.body.b).toBe(`${r.traceId}:${r.tenantId}:end`);
      expect(r.body.userId).toBe(`u-${r.traceId}`);
      expect(r.body.all).toEqual({
        traceId: r.traceId,
        tenantId: r.tenantId,
        userId: `u-${r.traceId}`,
      });
    }
  });
});
