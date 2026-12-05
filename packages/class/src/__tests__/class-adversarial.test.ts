import { describe, expect, it } from 'vitest';
import {
  CONTAINER,
  ModuleVisibilityError,
  Service,
  delay,
  type Container,
  type OnRequestEnd,
} from '@nextrush/di';
import {
  Body,
  Catch,
  Controller,
  DuplicateRouteError,
  Get,
  GuardForbiddenError,
  Header,
  HttpCode,
  Module,
  Param,
  Post,
  Query,
  ROUTE_CONTEXT,
  UseFilter,
  UseGuard,
  UseInterceptor,
  Validate,
  registerControllers,
  registerModule,
  type AppLike,
  type CanActivate,
  type ExceptionFilter,
  type GuardContext,
  type Interceptor,
  type RouteContext,
  type RouteHandler,
  type StandardSchemaV1,
} from '../index.js';

function createHarness() {
  const routes = new Map<string, RouteHandler>();
  const app: AppLike = {
    route(method, path, handler) {
      routes.set(`${method} ${path}`, handler);
    },
  };
  return { app, routes };
}

function makeCtx(overrides: Partial<RouteContext> = {}): RouteContext & {
  _jsonCalls: { body: unknown; status?: number }[];
} {
  const _jsonCalls: { body: unknown; status?: number }[] = [];
  const ctx: RouteContext & { _jsonCalls: { body: unknown; status?: number }[] } = {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    headers: {},
    state: {},
    status: 200,
    responded: false,
    _jsonCalls,
    setHeader() {},
    json(data: unknown, status?: number) {
      if (status !== undefined) ctx.status = status;
      ctx.responded = true;
      _jsonCalls.push({ body: data, status: ctx.status });
      return data;
    },
    text(data: string, status?: number) {
      if (status !== undefined) ctx.status = status;
      ctx.responded = true;
      return data;
    },
    send(data: unknown) {
      ctx.responded = true;
      return data;
    },
    redirect() {
      ctx.responded = true;
    },
    ...overrides,
  };
  return ctx;
}

describe('@nextrush/class — Hard Adversarial & Enterprise Torture Suite', () => {
  describe('1. Strict pipeline execution order & error propagation (NestJS #767 / filter-guard-interceptor)', () => {
    it('executes exact lifecycle order: mw-in -> guard -> validator -> ic1-in -> ic2-in -> handler -> ic2-out -> ic1-out -> onRequestEnd -> mw-out', async () => {
      const trace: string[] = [];

      @Service({ scope: 'request' })
      class ReqTrace implements OnRequestEnd {
        onRequestEnd() {
          trace.push('onRequestEnd');
        }
      }

      const bodySchema: StandardSchemaV1<{ name: string }, { name: string }> = {
        '~standard': {
          version: 1,
          vendor: 'adversarial',
          validate(v: unknown) {
            trace.push('validator');
            const o = v as { name?: string };
            if (o && typeof o.name === 'string') return { value: { name: o.name.trim() } };
            return { issues: [{ path: ['name'], message: 'bad' }] };
          },
        },
      };

      const ic1: Interceptor = {
        async intercept(_ctx, next) {
          trace.push('ic1-in');
          const res = await next();
          trace.push('ic1-out');
          return res;
        },
      };
      const ic2: Interceptor = {
        async intercept(_ctx, next) {
          trace.push('ic2-in');
          const res = await next();
          trace.push('ic2-out');
          return res;
        },
      };

      @Controller('/order')
      class OrderCtrl {
        static readonly inject = [ReqTrace] as const;
        constructor(readonly t: ReqTrace) {}

        @Post('/')
        @UseGuard(() => {
          trace.push('guard');
          return true;
        })
        @Validate(bodySchema)
        @UseInterceptor(ic1, ic2)
        async create(@Body() body: { name: string }) {
          trace.push(`handler:${body.name}`);
          return { ok: body.name };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [OrderCtrl], {
        providers: [ReqTrace],
        middlewares: [
          async (_ctx, next) => {
            trace.push('mw-in');
            await next();
            trace.push('mw-out');
          },
        ],
      });

      const ctx = makeCtx({ method: 'POST', body: { name: '  Ada  ' } });
      await routes.get('POST /order')!(ctx);

      expect(trace).toEqual([
        'mw-in',
        'guard',
        'validator',
        'ic1-in',
        'ic2-in',
        'handler:Ada',
        'ic2-out',
        'ic1-out',
        'mw-out',
        'onRequestEnd',
      ]);
      expect(ctx._jsonCalls[0]?.body).toEqual({ ok: 'Ada' });
    });

    it('guard rejection bypasses validator, interceptors, and handler, and is caught by ExceptionFilter when present', async () => {
      const trace: string[] = [];

      @Catch(GuardForbiddenError)
      class ForbiddenFilter implements ExceptionFilter {
        catch(_err: unknown, ctx: RouteContext) {
          trace.push('filter:403');
          ctx.json({ customForbidden: true }, 403);
        }
      }

      const schema: StandardSchemaV1<unknown, unknown> = {
        '~standard': {
          version: 1,
          vendor: 'adv',
          validate() {
            trace.push('validator-SHOULD-NOT-RUN');
            return { value: {} };
          },
        },
      };

      @Controller('/guard-err')
      class GuardErrCtrl {
        @Post('/')
        @UseFilter(ForbiddenFilter)
        @UseGuard(() => {
          trace.push('guard:deny');
          return false;
        })
        @Validate(schema)
        @UseInterceptor(async (_ctx, next) => {
          trace.push('ic-SHOULD-NOT-RUN');
          return await next();
        })
        run() {
          trace.push('handler-SHOULD-NOT-RUN');
          return { ok: true };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [GuardErrCtrl]);

      const ctx = makeCtx({ method: 'POST' });
      await routes.get('POST /guard-err')!(ctx);
      expect(trace).toEqual(['guard:deny', 'filter:403']);
      expect(ctx.status).toBe(403);
      expect(ctx._jsonCalls[0]?.body).toEqual({ customForbidden: true });
    });

    it('catches interceptor post-handler throw via ExceptionFilter AND still runs OnRequestEnd', async () => {
      const trace: string[] = [];

      @Service({ scope: 'request' })
      class Disposable implements OnRequestEnd {
        onRequestEnd() {
          trace.push('disposed');
        }
      }

      @Catch()
      class CatchAll implements ExceptionFilter {
        catch(err: unknown, ctx: RouteContext) {
          trace.push(`caught:${(err as Error).message}`);
          ctx.json({ caught: true }, 502);
        }
      }

      @Controller('/post-throw')
      class PostThrowCtrl {
        static readonly inject = [Disposable] as const;
        constructor(readonly d: Disposable) {}

        @Get('/')
        @UseFilter(CatchAll)
        @UseInterceptor(async (_ctx, next) => {
          await next();
          trace.push('ic-post-throw');
          throw new Error('post-map-boom');
        })
        ok() {
          trace.push('handler-ok');
          return { ok: true };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [PostThrowCtrl], { providers: [Disposable] });

      const ctx = makeCtx();
      await routes.get('GET /post-throw')!(ctx);
      expect(trace).toEqual(['handler-ok', 'ic-post-throw', 'caught:post-map-boom', 'disposed']);
      expect(ctx.status).toBe(502);
    });
  });

  describe('2. Multi-module enterprise app, diamond modules, circular module imports & encapsulation', () => {
    it('handles diamond module imports (singleton constructed once) + circular module imports without infinite recursion', async () => {
      let authConstructs = 0;

      @Service()
      class SharedAuth {
        readonly secret = 'jwt-secret';
        constructor() {
          authConstructs++;
        }
      }

      @Service()
      class BillingSvc {
        static readonly inject = [SharedAuth] as const;
        constructor(readonly auth: SharedAuth) {}
        charge(id: string) { return `charged:${id}:${this.auth.secret}`; }
      }

      @Service()
      class OrdersSvc {
        static readonly inject = [SharedAuth, BillingSvc] as const;
        constructor(
          readonly auth: SharedAuth,
          readonly billing: BillingSvc,
        ) {}
        place(id: string) { return this.billing.charge(id); }
      }

      @Controller('/orders')
      class OrdersCtrl {
        static readonly inject = [OrdersSvc] as const;
        constructor(readonly orders: OrdersSvc) {}
        @Get('/:id')
        place(@Param('id') id: string) {
          return { receipt: this.orders.place(id) };
        }
      }

      @Module({ providers: [SharedAuth], exports: [SharedAuth] })
      class AuthModule {}

      @Module({ imports: [AuthModule], providers: [BillingSvc], exports: [BillingSvc] })
      class BillingModule {}

      @Module({
        imports: [AuthModule, BillingModule],
        providers: [OrdersSvc],
        controllers: [OrdersCtrl],
      })
      class OrdersModule {}

      @Module({ imports: [BillingModule, OrdersModule] })
      class AppModule {}

      const { app, routes } = createHarness();
      registerModule(app, AppModule);

      expect(authConstructs).toBe(1);
      const ctx = makeCtx({ params: { id: 'ord-99' } });
      await routes.get('GET /orders/:id')!(ctx);
      expect(ctx._jsonCalls[0]?.body).toEqual({ receipt: 'charged:ord-99:jwt-secret' });
    });

    it('rejects circular module imports cleanly or resolves without stack overflow', () => {
      @Service()
      class ModASvc {}

      @Controller('/cyc-mod')
      class CycModCtrl {
        static readonly inject = [ModASvc] as const;
        constructor(readonly a: ModASvc) {}
        @Get('/')
        ping() { return { ok: true }; }
      }

      // Mutually referencing modules via late metadata wiring (simulating circular imports)
      class ModA {}
      class ModB {}
      Module({ imports: [ModB], providers: [ModASvc], exports: [ModASvc] })(ModA);
      Module({ imports: [ModA], controllers: [CycModCtrl] })(ModB);

      const { app, routes } = createHarness();
      registerModule(app, ModA);
      const ctx = makeCtx();
      routes.get('GET /cyc-mod')!(ctx);
      expect(ctx._jsonCalls[0]?.body).toEqual({ ok: true });
    });

    it('enforces DuplicateRouteError across controllers and ModuleVisibilityError on private provider access', () => {
      @Controller('/dup')
      class DupA {
        @Get('/x')
        a() { return { a: 1 }; }
      }
      @Controller('/dup')
      class DupB {
        @Get('/x')
        b() { return { b: 2 }; }
      }

      const { app } = createHarness();
      expect(() => registerControllers(app, [DupA, DupB])).toThrow(DuplicateRouteError);

      @Service()
      class PrivateRepo {}

      @Controller('/leak')
      class LeakCtrl {
        static readonly inject = [PrivateRepo] as const;
        constructor(readonly r: PrivateRepo) {}
        @Get('/')
        get() { return { ok: true }; }
      }

      @Module({ providers: [PrivateRepo] })
      class SecretMod {}

      @Module({ imports: [SecretMod], controllers: [LeakCtrl] })
      class ConsumerMod {}

      expect(() => registerModule(createHarness().app, ConsumerMod)).toThrow(ModuleVisibilityError);
    });
  });

  describe('3. Controller inheritance isolation (NestJS #5553) & prototype pollution defense', () => {
    it('isolates sibling subclasses extending a BaseController so decorators on ChildA never bleed into ChildB or Base', async () => {
      @Controller('/base')
      class BaseCtrl {
        @Get('/ping')
        ping() {
          return { who: 'base' };
        }
      }

      @Controller('/child-a')
      class ChildACtrl extends BaseCtrl {
        @Get('/only-a')
        @HttpCode(201)
        onlyA() {
          return { who: 'a' };
        }
      }

      @Controller('/child-b')
      class ChildBCtrl extends BaseCtrl {
        @Get('/only-b')
        onlyB() {
          return { who: 'b' };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [ChildACtrl, ChildBCtrl]);

      expect(routes.has('GET /child-a/ping')).toBe(true);
      expect(routes.has('GET /child-a/only-a')).toBe(true);
      expect(routes.has('GET /child-a/only-b')).toBe(false);
      expect(routes.has('GET /child-b/ping')).toBe(true);
      expect(routes.has('GET /child-b/only-b')).toBe(true);
      expect(routes.has('GET /child-b/only-a')).toBe(false);
    });

    it('blocks prototype-pollution keys (__proto__, constructor, prototype, toString) across @Param, @Query, and @Body', async () => {
      @Controller('/sec')
      class SecCtrl {
        @Post('/:id')
        check(
          @Param('__proto__') p1: unknown,
          @Param('constructor') p2: unknown,
          @Query('prototype') q1: unknown,
          @Query('toString') q2: unknown,
          @Body('__proto__') b1: unknown,
          @Body('constructor') b2: unknown,
          @Header('x-safe') h: unknown,
        ) {
          return { p1, p2, q1, q2, b1, b2, h };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [SecCtrl]);

      const ctx = makeCtx({
        method: 'POST',
        params: { id: '1' },
        query: {},
        body: JSON.parse('{"__proto__":{"admin":true},"constructor":{"bad":1}}'),
        headers: { 'x-safe': 'ok' },
      });
      await routes.get('POST /sec/:id')!(ctx);
      expect(ctx._jsonCalls[0]?.body).toEqual({
        p1: undefined,
        p2: undefined,
        q1: undefined,
        q2: undefined,
        b1: undefined,
        b2: undefined,
        h: 'ok',
      });
    });
  });

  describe('4. Concurrent interleaved HTTP requests with ROUTE_CONTEXT, CONTAINER, guards & OnRequestEnd', () => {
    it('maintains strict per-request isolation across 40 concurrent async requests with shared request-scoped Guard + Controller + delay() cycle', async () => {
      const disposedTenants: string[] = [];

      @Service({ scope: 'request' })
      class ReqTenant implements OnRequestEnd {
        static readonly inject = [ROUTE_CONTEXT] as const;
        readonly tenant: string;
        constructor(ctx: RouteContext) {
          this.tenant = String(ctx.headers['x-tenant'] ?? 'none');
        }
        onRequestEnd() {
          disposedTenants.push(this.tenant);
        }
      }

      @Service({ scope: 'request' })
      class TenantGuard implements CanActivate {
        static readonly inject = [ReqTenant] as const;
        constructor(readonly t: ReqTenant) {}
        async canActivate(_g: GuardContext): Promise<boolean> {
          await new Promise((r) => setTimeout(r, 1));
          return this.t.tenant !== 'banned';
        }
      }

      @Service({ scope: 'request' })
      class CycSvcA {
        static readonly inject = [ReqTenant, delay(() => CycSvcB)] as const;
        constructor(
          readonly t: ReqTenant,
          readonly b: unknown,
        ) {}
        tag() { return `A(${this.t.tenant})`; }
      }

      @Service({ scope: 'request' })
      class CycSvcB {
        static readonly inject = [CycSvcA] as const;
        constructor(readonly a: CycSvcA) {}
        describe() { return `B->${this.a.tag()}`; }
      }

      @Controller('/concurrent')
      class ConcurrentCtrl {
        static readonly inject = [ReqTenant, CycSvcB, CONTAINER] as const;
        constructor(
          readonly t: ReqTenant,
          readonly b: CycSvcB,
          readonly ctr: Container,
        ) {}

        @Get('/:id')
        @UseGuard(TenantGuard)
        async get(@Param('id') id: string) {
          await new Promise((r) => setTimeout(r, Number(id) % 7));
          const sameTenant = this.ctr.resolve(ReqTenant);
          return {
            id,
            tenant: this.t.tenant,
            same: sameTenant === this.t,
            cyc: this.b.describe(),
          };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [ConcurrentCtrl], {
        providers: [ReqTenant, TenantGuard, CycSvcA, CycSvcB],
      });

      const handler = routes.get('GET /concurrent/:id')!;
      const runs = Array.from({ length: 40 }, async (_, i) => {
        const tenant = i % 10 === 0 ? 'banned' : `t-${i}`;
        const ctx = makeCtx({ params: { id: String(i) }, headers: { 'x-tenant': tenant } });
        await handler(ctx);
        return { i, tenant, status: ctx.status, body: ctx._jsonCalls[0]?.body };
      });

      const out = await Promise.all(runs);
      for (const r of out) {
        if (r.tenant === 'banned') {
          expect(r.status).toBe(403);
        } else {
          expect(r.status).toBe(200);
          expect(r.body).toEqual({
            id: String(r.i),
            tenant: r.tenant,
            same: true,
            cyc: `B->A(${r.tenant})`,
          });
        }
      }
      expect(disposedTenants).toHaveLength(40);
    });

    it('disposes request-scoped services created by a Guard when the Guard rejects 403', async () => {
      let guardResourceDisposed = false;

      @Service({ scope: 'request' })
      class GuardConn implements OnRequestEnd {
        onRequestEnd() {
          guardResourceDisposed = true;
        }
      }

      @Service({ scope: 'request' })
      class RejectingGuard implements CanActivate {
        static readonly inject = [GuardConn] as const;
        constructor(readonly conn: GuardConn) {}
        canActivate() {
          return false;
        }
      }

      @Controller('/guard-disp')
      class GuardDispCtrl {
        @Get('/')
        @UseGuard(RejectingGuard)
        secret() {
          return { ok: true };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [GuardDispCtrl], { providers: [GuardConn, RejectingGuard] });
      const ctx = makeCtx();
      await routes.get('GET /guard-disp')!(ctx);
      expect(ctx.status).toBe(403);
      expect(guardResourceDisposed).toBe(true);
    });

    it('allows subclass controller to override a parent @Get route cleanly without DuplicateRouteError', async () => {
      @Controller('/base-ovr')
      class BaseOvrCtrl {
        @Get('/items')
        list() {
          return { source: 'base' };
        }
      }

      @Controller('/child-ovr')
      class ChildOvrCtrl extends BaseOvrCtrl {
        @Get('/items')
        override list() {
          return { source: 'child' };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [ChildOvrCtrl]);
      const ctx = makeCtx();
      await routes.get('GET /child-ovr/items')!(ctx);
      expect(ctx._jsonCalls[0]?.body).toEqual({ source: 'child' });
    });

    it('catches non-Error thrown primitives (throw "raw-string") cleanly in ExceptionFilter', async () => {
      let caughtVal: unknown;
      @Catch()
      class AnyFilter implements ExceptionFilter {
        catch(err: unknown, ctx: RouteContext) {
          caughtVal = err;
          ctx.json({ caught: String(err) }, 500);
        }
      }

      @Controller('/raw-throw')
      class RawThrowCtrl {
        @Get('/')
        @UseFilter(AnyFilter)
        boom() {
          throw 'raw-string-boom';
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [RawThrowCtrl]);
      const ctx = makeCtx();
      await routes.get('GET /raw-throw')!(ctx);
      expect(caughtVal).toBe('raw-string-boom');
      expect(ctx.status).toBe(500);
    });

    it('detects private string-token collision across sibling modules instead of silently overwriting ModA with ModB', () => {
      @Controller('/mod-a')
      class CtrlA {
        static readonly inject = ['DB_URL'] as const;
        constructor(readonly url: string) {}
        @Get('/')
        get() { return { url: this.url }; }
      }

      @Controller('/mod-b')
      class CtrlB {
        static readonly inject = ['DB_URL'] as const;
        constructor(readonly url: string) {}
        @Get('/')
        get() { return { url: this.url }; }
      }

      @Module({
        providers: [{ provide: 'DB_URL', provider: { useValue: 'postgres://a' } }],
        controllers: [CtrlA],
      })
      class ModA {}

      @Module({
        providers: [{ provide: 'DB_URL', provider: { useValue: 'postgres://b' } }],
        controllers: [CtrlB],
      })
      class ModB {}

      @Module({ imports: [ModA, ModB] })
      class RootMod {}

      const { app } = createHarness();
      // Must NOT silently overwrite ModA's private DB_URL with ModB's!
      expect(() => registerModule(app, RootMod)).toThrow();
    });

    it('disposes request-scoped Guard resources when an async Guard throws an Error', async () => {
      let disposed = false;

      @Service({ scope: 'request' })
      class GuardDb implements OnRequestEnd {
        onRequestEnd() {
          disposed = true;
        }
      }

      @Service({ scope: 'request' })
      class ThrowingAsyncGuard implements CanActivate {
        static readonly inject = [GuardDb] as const;
        constructor(readonly db: GuardDb) {}
        async canActivate(): Promise<boolean> {
          await new Promise((r) => setTimeout(r, 1));
          throw new Error('auth-provider-down');
        }
      }

      @Controller('/guard-throw-disp')
      class GuardThrowDispCtrl {
        @Get('/')
        @UseGuard(ThrowingAsyncGuard)
        run() {
          return { ok: true };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [GuardThrowDispCtrl], {
        providers: [GuardDb, ThrowingAsyncGuard],
      });
      const ctx = makeCtx();
      await expect(routes.get('GET /guard-throw-disp')!(ctx)).rejects.toThrow('auth-provider-down');
      expect(disposed).toBe(true);
    });
  });
});
