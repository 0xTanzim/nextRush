import { describe, expect, it } from 'vitest';
import { BODY_READER } from '../types.js';
import { compileValidator, normalizeValidationSpec, ValidationError } from '../validation.js';
import {
  CONTAINER,
  Service,
  createContainer,
  createToken,
  delay,
  type Container,
  type OnRequestEnd,
} from '@nextrush/di';
import {
  Body,
  Catch,
  ClassError,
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
  SetMetadata,
  UseFilter,
  UseGuard,
  UseInterceptor,
  Validate,
  createMetadataDecorator,
  createParamDecorator,
  defineController,
  formatInspectionMermaid,
  formatInspectionText,
  isDynamicModule,
  registerControllers,
  registerModule,
  registerModuleAsync,
  type DynamicModule,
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
  type MutableCtx = Omit<RouteContext, 'responded'> & {
    responded: boolean;
    text(data: string, status?: number): unknown;
    _jsonCalls: { body: unknown; status?: number }[];
  };
  const ctx: MutableCtx = {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    headers: {},
    state: {},
    status: 200,
    responded: false,
    _jsonCalls,
    set() {},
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
            const o = v as { name?: string } | null | undefined;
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
        @Post('/things')
        override list() {
          return { source: 'child' };
        }
      }

      const { app, routes } = createHarness();
      registerControllers(app, [ChildOvrCtrl]);
      const ctx = makeCtx({ method: 'POST' });
      await routes.get('POST /child-ovr/things')!(ctx);
      expect(ctx._jsonCalls[0]?.body).toEqual({ source: 'child' });
      expect(routes.has('GET /child-ovr/items')).toBe(false);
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
        providers: [{ provide: 'DB_URL', useValue: 'postgres://a' }],
        controllers: [CtrlA],
      })
      class ModA {}

      @Module({
        providers: [{ provide: 'DB_URL', useValue: 'postgres://b' }],
        controllers: [CtrlB],
      })
      class ModB {}

      @Module({ imports: [ModA, ModB] })
      class RootMod {}

      const { app } = createHarness();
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

  describe('7. P0 AX-First Core: Flat Providers, createToken, @SetMetadata RBAC & App Cohesion', () => {
    it('supports flat providers (useValue/useClass/useFactory/multi/scope) and rejects legacy nested or malformed objects', async () => {
      const DB_A = createToken<string>('DB_URL');
      const DB_B = createToken<string>('DB_URL');
      const PLUGINS = createToken<string>('PLUGINS');
      const GREETER = createToken<{ greet(): string }>('GREETER');

      class GreeterImpl {
        static readonly inject = [DB_A] as const;
        constructor(readonly url: string) {}
        greet() {
          return `hello:${this.url}`;
        }
      }

      @Controller('/flat')
      class FlatCtrl {
        static readonly inject = [DB_A, DB_B, GREETER] as const;
        constructor(
          readonly a: string,
          readonly b: string,
          readonly greeter: { greet(): string },
        ) {}
        @Get('/')
        get() {
          return { a: this.a, b: this.b, g: this.greeter.greet() };
        }
      }

      @Module({
        providers: [
          { provide: DB_A, useValue: 'pg://a' },
          { provide: GREETER, useClass: GreeterImpl },
          { provide: PLUGINS, useValue: 'p1', multi: true },
          { provide: PLUGINS, useValue: 'p2', multi: true },
        ],
        exports: [DB_A, GREETER],
      })
      class ModA {}

      @Module({
        imports: [ModA],
        providers: [
          { provide: DB_B, inject: [DB_A], useFactory: (a: string) => `${a}->b` },
        ],
        controllers: [FlatCtrl],
      })
      class ModB {}

      const { app, routes } = createHarness();
      const reg = registerModule(app, ModB);
      const ctx = makeCtx();
      await routes.get('GET /flat')!(ctx);
      expect(ctx._jsonCalls[0]).toEqual({
        status: 200,
        body: { a: 'pg://a', b: 'pg://a->b', g: 'hello:pg://a' },
      });
      expect(reg.container.resolveAll(PLUGINS)).toEqual(['p1', 'p2']);

      const { app: badApp1 } = createHarness();
      expect(() =>
        registerControllers(badApp1, [], {
          providers: [{ provide: 'OLD', provider: { useValue: 1 } } as never],
        }),
      ).toThrow(ClassError);
      try {
        registerControllers(badApp1, [], {
          providers: [{ provide: 'OLD', provider: { useValue: 1 } } as never],
        });
      } catch (err) {
        expect((err as ClassError).code).toBe('CLASS_INVALID_PROVIDER');
      }

      const { app: badApp2 } = createHarness();
      try {
        registerControllers(badApp2, [], {
          providers: [{ provide: 'MIX', useValue: 1, useClass: GreeterImpl } as never],
        });
        expect.unreachable('should have thrown CLASS_INVALID_PROVIDER');
      } catch (err) {
        expect(err).toBeInstanceOf(ClassError);
        expect((err as ClassError).code).toBe('CLASS_INVALID_PROVIDER');
      }
    });

    it('enforces @SetMetadata & createMetadataDecorator RBAC, inheritance isolation, prototype-pollution keys & defineController under 30 concurrent requests', async () => {
      const ROLES_KEY = Symbol('roles');
      const PUBLIC_KEY = 'isPublic';
      const Roles = createMetadataDecorator<string[]>(ROLES_KEY, (...r) => r);
      const Public = createMetadataDecorator<[]>(PUBLIC_KEY, () => true);

      const rbacGuard = (gctx: GuardContext): boolean => {
        if (gctx.getMetadata(PUBLIC_KEY) === true) return true;
        const required = gctx.getMetadata(ROLES_KEY) as readonly string[] | undefined;
        if (!required || required.length === 0) return true;
        const userRole = gctx.get('x-role') ?? '';
        return required.includes(userRole);
      };

      @Controller('/base-rbac')
      @Roles('user')
      @UseGuard(rbacGuard)
      class BaseRbacCtrl {
        @Get('/profile')
        profile() {
          return { route: 'profile' };
        }

        @Get('/health')
        @Public()
        health() {
          return { ok: true };
        }
      }

      @Controller('/admin-rbac')
      @Roles('admin')
      class AdminRbacCtrl extends BaseRbacCtrl {
        @Get('/secret')
        @SetMetadata('__proto__', 'safe-proto-val')
        @SetMetadata('constructor', 'safe-ctor-val')
        secret() {
          return { secret: true };
        }
      }

      @Controller('/guest-rbac')
      class GuestRbacCtrl extends BaseRbacCtrl {}

      const protoGuard = (gctx: GuardContext): boolean => {
        return (
          gctx.hasMetadata('__proto__') &&
          gctx.getMetadata('__proto__') === 'safe-proto-val' &&
          gctx.getMetadata('constructor') === 'safe-ctor-val' &&
          gctx.metadata.size >= 3
        );
      };

      const CurrentTenant = createParamDecorator<string>((headerName, ctx) =>
        ctx.get?.(headerName) ?? 'none',
      );
      class DefMetaCtrl {
        info(tenant: string) {
          return { tenant };
        }
      }
      defineController({
        target: DefMetaCtrl,
        prefix: '/def-meta',
        guards: [rbacGuard],
        metadata: { [ROLES_KEY]: ['ops'] },
        routes: [
          {
            method: 'GET',
            path: '/info',
            handler: 'info',
            params: [
              {
                source: 'custom',
                customFn: (data, ctx) => ctx.get?.(String(data)) ?? 'none',
                customData: 'x-tenant',
              },
            ],
          },
        ],
      });
      expect(CurrentTenant).toBeTypeOf('function');

      const { app, routes } = createHarness();
      const reg = registerControllers(app, [AdminRbacCtrl, GuestRbacCtrl, DefMetaCtrl], {
        guards: [],
      });

      const secretRoute = reg.graph.routes.find((r) => r.key === 'GET /admin-rbac/secret')!;
      expect(secretRoute.metadataKeys).toContain('__proto__');
      expect(secretRoute.metadataKeys).toContain('constructor');
      expect(({} as Record<string, unknown>)['safe-proto-val']).toBeUndefined();

      const results = await Promise.all(
        Array.from({ length: 30 }, async (_, i) => {
          const isAdmin = i % 3 === 0;
          const isOps = i % 3 === 1;
          const cAdmin = makeCtx({ headers: { 'x-role': isAdmin ? 'admin' : 'user' } });
          await routes.get('GET /admin-rbac/profile')!(cAdmin);

          const cGuest = makeCtx({ headers: { 'x-role': 'user' } });
          await routes.get('GET /guest-rbac/profile')!(cGuest);

          const cPub = makeCtx();
          await routes.get('GET /admin-rbac/health')!(cPub);

          const cDef = makeCtx({
            headers: { 'x-role': isOps ? 'ops' : 'user', 'x-tenant': `t-${i}` },
          });
          await routes.get('GET /def-meta/info')!(cDef);

          return {
            adminStatus: cAdmin._jsonCalls[0]?.status,
            guestStatus: cGuest._jsonCalls[0]?.status,
            pubStatus: cPub._jsonCalls[0]?.status,
            defStatus: cDef._jsonCalls[0]?.status,
            defBody: cDef._jsonCalls[0]?.body,
            expectedAdmin: isAdmin ? 200 : 403,
            expectedDef: isOps ? 200 : 403,
          };
        }),
      );

      for (const r of results) {
        expect(r.adminStatus).toBe(r.expectedAdmin);
        expect(r.guestStatus).toBe(200);
        expect(r.pubStatus).toBe(200);
        expect(r.defStatus).toBe(r.expectedDef);
      }

      const { app: pApp, routes: pRoutes } = createHarness();
      registerControllers(pApp, [AdminRbacCtrl], { guards: [protoGuard] });
      const pCtx = makeCtx({ headers: { 'x-role': 'admin' } });
      await pRoutes.get('GET /admin-rbac/secret')!(pCtx);
      expect(pCtx._jsonCalls[0]).toEqual({ status: 200, body: { secret: true } });

      const s3Meta: Record<PropertyKey, unknown> = {};
      class Stage3MetaCtrl {
        ping() {
          return { stage3: true };
        }
      }
      SetMetadata('s3Method', 'm-val')(Stage3MetaCtrl.prototype.ping, {
        kind: 'method',
        name: 'ping',
        metadata: s3Meta,
      });
      Get('/ping')(Stage3MetaCtrl.prototype.ping, {
        kind: 'method',
        name: 'ping',
        metadata: s3Meta,
      });
      SetMetadata('s3Class', 'c-val')(Stage3MetaCtrl, {
        kind: 'class',
        name: 'Stage3MetaCtrl',
        metadata: s3Meta,
      });
      Controller('/s3-meta')(Stage3MetaCtrl, {
        kind: 'class',
        name: 'Stage3MetaCtrl',
        metadata: s3Meta,
      });

      class MapDefCtrl {
        ok() {
          return { ok: true };
        }
      }
      defineController({
        target: MapDefCtrl,
        prefix: '/map-def',
        metadata: new Map([['scope', 'ctrl']]),
        routes: [
          {
            method: 'GET',
            path: '/ok',
            handler: 'ok',
            metadata: new Map([['scope', 'route']]),
          },
        ],
      });

      const seenMeta: { cls?: unknown; method?: unknown; scope?: unknown }[] = [];
      const { app: s3App, routes: s3Routes } = createHarness();
      registerControllers(s3App, [Stage3MetaCtrl, MapDefCtrl], {
        guards: [
          (gctx) => {
            seenMeta.push({
              cls: gctx.getMetadata('s3Class'),
              method: gctx.getMetadata('s3Method'),
              scope: gctx.getMetadata('scope'),
            });
            return true;
          },
        ],
      });
      await s3Routes.get('GET /s3-meta/ping')!(makeCtx());
      await s3Routes.get('GET /map-def/ok')!(makeCtx());
      expect(seenMeta).toEqual([
        { cls: 'c-val', method: 'm-val', scope: undefined },
        { cls: undefined, method: undefined, scope: 'route' },
      ]);
    });

    it('reuses app.container across multiple registerControllers() calls and detects cross-call duplicate routes', async () => {
      let created = 0;
      @Service()
      class SharedCounter {
        readonly id = ++created;
      }

      @Controller('/cohesion-a')
      class CtrlA {
        static readonly inject = [SharedCounter] as const;
        constructor(readonly counter: SharedCounter) {}
        @Get('/')
        get() {
          return { id: this.counter.id };
        }
      }

      @Controller('/cohesion-b')
      class CtrlB {
        static readonly inject = [SharedCounter] as const;
        constructor(readonly counter: SharedCounter) {}
        @Get('/')
        get() {
          return { id: this.counter.id };
        }
      }

      @Controller('/cohesion-a')
      class DupCtrl {
        @Get('/')
        dup() {
          return { dup: true };
        }
      }

      const sharedContainer = createContainer();
      sharedContainer.register(SharedCounter, { useClass: SharedCounter });
      const routes = new Map<string, RouteHandler>();
      const app: AppLike = {
        container: sharedContainer,
        route(method, path, handler) {
          routes.set(`${method} ${path}`, handler);
        },
      };

      const regA = registerControllers(app, [CtrlA]);
      const regB = registerControllers(app, [CtrlB]);
      expect(regA.container).toBe(sharedContainer);
      expect(regB.container).toBe(sharedContainer);

      const ctxA = makeCtx();
      const ctxB = makeCtx();
      await routes.get('GET /cohesion-a')!(ctxA);
      await routes.get('GET /cohesion-b')!(ctxB);
      expect(ctxA._jsonCalls[0]?.body).toEqual({ id: 1 });
      expect(ctxB._jsonCalls[0]?.body).toEqual({ id: 1 });

      expect(() => registerControllers(app, [DupCtrl])).toThrow(DuplicateRouteError);
    });
  });

  describe('8. P1 Enterprise: DynamicModule (forRoot/forRootAsync/forFeature), Global Modules & reg.inspect()', () => {
    it('wires a complex 6-module DynamicModule graph with global config, async forRootAsync DB factory, additive forFeature, and circular Auth<->Audit modules', async () => {
      const CONFIG_TOK = createToken<{ dsn: string; env: string }>('APP_CONFIG');
      const DB_TOK = createToken<{ query(sql: string): string }>('DB_CLIENT');
      const FEATURE_A = createToken<string>('FEATURE_A');
      const FEATURE_B = createToken<string>('FEATURE_B');

      class ConfigModule {
        static forRoot(cfg: { dsn: string; env: string }): DynamicModule {
          return {
            module: ConfigModule,
            global: true,
            providers: [{ provide: CONFIG_TOK, useValue: cfg }],
            exports: [CONFIG_TOK],
          };
        }
      }

      class DatabaseModule {
        static forRootAsync(): DynamicModule {
          return {
            module: DatabaseModule,
            global: true,
            providers: [
              {
                provide: DB_TOK,
                inject: [CONFIG_TOK],
                useFactory: async (cfg: { dsn: string; env: string }) => {
                  await new Promise((r) => setTimeout(r, 2));
                  return { query: (sql: string) => `[${cfg.env}:${cfg.dsn}] ${sql}` };
                },
              },
            ],
            exports: [DB_TOK],
          };
        }
      }

      class FeatureModule {
        static forFeature(token: ReturnType<typeof createToken<string>>, name: string): DynamicModule {
          return {
            module: FeatureModule,
            providers: [{ provide: token, useValue: `feat:${name}` }],
            exports: [token],
          };
        }
      }

      class AuditService {
        static readonly inject = [delay(() => AuthService), DB_TOK] as const;
        constructor(
          readonly auth: AuthService,
          readonly db: { query(sql: string): string },
        ) {}
        record(action: string) {
          return this.db.query(`AUDIT(${this.auth.realm}):${action}`);
        }
      }

      class AuthService {
        static readonly inject = [AuditService] as const;
        readonly realm = 'enterprise';
        constructor(readonly audit: AuditService) {}
      }

      @Controller('/orders')
      class OrdersCtrl {
        static readonly inject = [AuthService, FEATURE_A, FEATURE_B] as const;
        constructor(
          readonly auth: AuthService,
          readonly fa: string,
          readonly fb: string,
        ) {}
        @Get('/')
        list() {
          return {
            audit: this.auth.audit.record('list'),
            features: [this.fa, this.fb],
          };
        }
      }

      @Module({
        imports: [FeatureModule.forFeature(FEATURE_A, 'orders')],
        providers: [AuthService, AuditService],
        exports: [AuthService, AuditService],
      })
      class SecurityModule {}

      const asyncAppModule: Promise<DynamicModule> = Promise.resolve({
        module: class RootEnterpriseModule {},
        imports: [
          ConfigModule.forRoot({ dsn: 'pg://prod', env: 'prod' }),
          DatabaseModule.forRootAsync(),
          SecurityModule,
          FeatureModule.forFeature(FEATURE_B, 'billing'),
        ],
        controllers: [OrdersCtrl],
      });

      expect(isDynamicModule(ConfigModule.forRoot({ dsn: 'x', env: 'y' }))).toBe(true);
      expect(isDynamicModule(SecurityModule)).toBe(false);

      const { app, routes } = createHarness();
      const reg = await registerModuleAsync(app, asyncAppModule);
      const ctx = makeCtx();
      await routes.get('GET /orders')!(ctx);
      expect(ctx._jsonCalls[0]).toEqual({
        status: 200,
        body: {
          audit: '[prod:pg://prod] AUDIT(enterprise):list',
          features: ['feat:orders', 'feat:billing'],
        },
      });

      const inspection = reg.inspect();
      const roundTripped = JSON.parse(JSON.stringify(inspection));
      expect(roundTripped.modules.some((m: { name: string; global: boolean }) => m.name === 'ConfigModule' && m.global)).toBe(true);
      expect(roundTripped.routes).toHaveLength(1);
      expect(roundTripped.routes[0].allocationPlan).toBe('none');
      expect(formatInspectionText(inspection)).toContain('GET    /orders');
      expect(formatInspectionMermaid(inspection)).toContain('flowchart TD');
    });

    it('emits Django-style boot system checks (NR_CHECK_SCOPE_BUBBLED, NR_CHECK_UNUSED_PROVIDER, NR_CHECK_FULL_PLAN_FALLBACK, NR_CHECK_UNWIRED_LIFECYCLE)', () => {
      @Service({ scope: 'request' })
      class ReqId {}

      class BubbledSvc {
        static readonly inject = [ReqId] as const;
        constructor(readonly req: ReqId) {}
      }

      class OrphanSvc {}

      class LifecycleSvc {
        onInit() {}
      }

      @Controller('/insp')
      class InspCtrl {
        static readonly inject = [BubbledSvc, CONTAINER] as const;
        constructor(
          readonly b: BubbledSvc,
          readonly c: Container,
        ) {}
        @Get('/')
        run() {
          return { ok: true };
        }
      }

      const { app } = createHarness();
      const reg = registerControllers(app, [InspCtrl], {
        providers: [ReqId, BubbledSvc, OrphanSvc, LifecycleSvc],
      });
      const inspection = reg.inspect();
      const ids = inspection.checks.map((c) => c.id);
      expect(ids).toContain('NR_CHECK_SCOPE_BUBBLED');
      expect(ids).toContain('NR_CHECK_UNUSED_PROVIDER');
      expect(ids).toContain('NR_CHECK_FULL_PLAN_FALLBACK');
      expect(ids).toContain('NR_CHECK_UNWIRED_LIFECYCLE');
      expect(formatInspectionText(inspection)).toContain('NR_CHECK_SCOPE_BUBBLED');
    });

    it('preserves this === ~standard across single and multi-target validators, handles malformed results, single-reads proto getters, and supports BODY_READER fallback', async () => {
      const seenThis: boolean[] = [];
      let getterHits = 0;
      const makeThisBoundSchema = (vendor: string) => {
        const std = {
          version: 1 as const,
          vendor,
          validate(this: unknown, input: unknown) {
            seenThis.push(this === std);
            return { value: input };
          },
        };
        class ProtoSchema {
          get ['~standard']() {
            getterHits += 1;
            return std;
          }
        }
        return new ProtoSchema() as unknown as StandardSchemaV1;
      };

      const spec = normalizeValidationSpec({
        body: makeThisBoundSchema('zod'),
        query: makeThisBoundSchema('valibot'),
        params: makeThisBoundSchema('arktype'),
        headers: makeThisBoundSchema('effect'),
      });
      const validator = compileValidator(spec);
      expect(getterHits).toBe(4);

      const ctx = {
        body: undefined,
        query: { q: '1' },
        params: { id: '2' },
        headers: { 'x-a': '3' },
        state: {},
        [BODY_READER]: { read: async () => ({ name: 'lazy' }) },
      } as unknown as RouteContext;

      await validator(ctx);
      expect(seenThis).toEqual([true, true, true, true]);
      expect(ctx.body).toEqual({ name: 'lazy' });

      const queryOnly = compileValidator(normalizeValidationSpec({ query: makeThisBoundSchema('valibot') }));
      const qCtx = { query: { a: '1' }, state: {} } as unknown as RouteContext;
      await queryOnly(qCtx);
      expect(seenThis[seenThis.length - 1]).toBe(true);

      const malformedSchema: StandardSchemaV1 = {
        '~standard': {
          version: 1,
          vendor: 'malformed',
          validate: () => null as never,
        },
      };
      const badValidator = compileValidator(normalizeValidationSpec({ query: malformedSchema }));
      expect(() => badValidator({ query: {}, state: {} } as unknown as RouteContext)).toThrow(ValidationError);

      const arrayResultSchema: StandardSchemaV1 = {
        '~standard': {
          version: 1,
          vendor: 'malformed-array',
          validate: () => [] as never,
        },
      };
      const badArrayValidator = compileValidator(normalizeValidationSpec({ params: arrayResultSchema }));
      expect(() => badArrayValidator({ params: {}, state: {} } as unknown as RouteContext)).toThrow(ValidationError);
    });
  });
});
