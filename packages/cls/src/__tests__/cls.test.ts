import { describe, expect, it } from 'vitest';
import {
  Controller,
  Get,
  Module,
  Service,
  registerModule,
  type AppLike,
  type RouteContext,
  type RouteHandler,
} from '@nextrush/class';
import {
  CLS_STORE,
  ClsContextNotActiveError,
  ClsError,
  ClsModule,
  ClsUnsupportedRuntimeError,
  clsMiddleware,
  createClsStore,
  type ClsStore,
} from '../index.js';

interface ReqStore extends Record<string, unknown> {
  traceId: string;
  tenantId: string;
  userId?: string;
}

describe('@nextrush/cls — Zero-Bubbling Ambient Context Adversarial Suite', () => {
  it('isolates 50 concurrent interleaved async requests inside pure singleton services (0 DI slots, allocationPlan="none")', async () => {
    const store = createClsStore<ReqStore>();

    @Service()
    class AuditLogger {
      static readonly inject = [CLS_STORE] as const;
      constructor(private readonly cls: ClsStore<ReqStore>) {}
      async logStep(step: string): Promise<string> {
        const delayMs = Math.floor(Math.random() * 8) + 1;
        await new Promise((r) => setTimeout(r, delayMs));
        return `${this.cls.getOrThrow('traceId')}:${this.cls.getOrThrow('tenantId')}:${step}`;
      }
    }

    @Controller('/cls-orders')
    class OrdersCtrl {
      static readonly inject = [AuditLogger, CLS_STORE] as const;
      constructor(
        private readonly logger: AuditLogger,
        private readonly cls: ClsStore<ReqStore>,
      ) {}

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

    // Prove ZERO scope bubbling: route stays pure singleton ('none', 0 slots)!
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
          setHeader() {},
          json(d) {
            body = d;
            return d;
          },
          text(d) {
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

  it('restores outer store after nested run() shadowing (on return and throw) and enforces typed errors', () => {
    const store = createClsStore<ReqStore>();

    expect(store.isActive()).toBe(false);
    expect(store.get('traceId')).toBeUndefined();
    expect(store.has('traceId')).toBe(false);
    expect(store.all()).toBeUndefined();

    expect(() => store.getOrThrow('traceId')).toThrowError(ClsContextNotActiveError);
    try {
      store.set('traceId', 'x');
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ClsContextNotActiveError);
      expect((err as ClsContextNotActiveError).code).toBe('CLS_CONTEXT_NOT_ACTIVE');
    }

    store.run({ traceId: 'outer', tenantId: 't0' }, () => {
      expect(store.isActive()).toBe(true);
      expect(store.has('traceId')).toBe(true);
      try {
        store.getOrThrow('userId');
        expect.unreachable('should throw');
      } catch (err) {
        expect(err).toBeInstanceOf(ClsError);
        expect(err).not.toBeInstanceOf(ClsContextNotActiveError);
        expect((err as ClsError).code).toBe('CLS_KEY_NOT_FOUND');
        expect((err as ClsError).message).toContain('"userId"');
        expect((err as ClsError).message).not.toContain('outside an active');
      }

      const inner = store.run({ traceId: 'inner', tenantId: 't1' }, () => {
        expect(store.get('traceId')).toBe('inner');
        return 'ok';
      });
      expect(inner).toBe('ok');
      expect(store.get('traceId')).toBe('outer');

      expect(() =>
        store.run({ traceId: 'boom', tenantId: 't2' }, () => {
          expect(store.get('traceId')).toBe('boom');
          throw new Error('inner-fail');
        }),
      ).toThrow('inner-fail');
      expect(store.get('traceId')).toBe('outer');
    });

    expect(store.isActive()).toBe(false);

    // Unsupported runtime diagnostic
    try {
      createClsStore({ storage: null });
      expect.unreachable('should throw');
    } catch (err) {
      expect(err).toBeInstanceOf(ClsUnsupportedRuntimeError);
      expect((err as ClsUnsupportedRuntimeError).code).toBe('CLS_UNSUPPORTED_RUNTIME');
    }

    // Default middleware (no setup) & ClsModule.forRoot() defaults
    const defaultMod = ClsModule.forRoot();
    expect(defaultMod.global).toBe(true);
    const defaultMw = clsMiddleware(store);
    const mwRes = defaultMw({}, () => store.isActive());
    expect(mwRes).toBe(true);
  });
});
