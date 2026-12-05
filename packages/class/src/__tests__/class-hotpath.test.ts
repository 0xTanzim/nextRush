import { describe, it } from 'vitest';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Body,
  Catch,
  ClassError,
  Controller,
  Ctx,
  Deprecated,
  DuplicateRouteError,
  Endpoint,
  Get,
  GuardForbiddenError,
  Header,
  HttpCode,
  Module,
  ModuleCollisionError,
  ModuleVisibilityError,
  Param,
  Post,
  Query,
  ROUTE_CONTEXT,
  ROUTE_METADATA,
  Redirect,
  Service,
  SetHeader,
  Summary,
  Tags,
  UseFilter,
  UseGuard,
  UseInterceptor,
  UseMiddleware,
  Validate,
  Validated,
  ValidationError,
  createParamDecorator,
  defineController,
  registerControllers,
  registerModule,
  type AppLike,
  type CanActivate,
  type ExceptionFilter,
  type ExtensionLike,
  type GuardContext,
  type HttpMethod,
  type Interceptor,
  type OnInit,
  type OnRequestEnd,
  type OnShutdown,
  type RouteContext,
  type RouteHandler,
  type StandardSchemaV1,
} from '../index.js';

interface MockResponse {
  status: number;
  headers: Record<string, string>;
  body: unknown;
  kind: 'json' | 'text' | 'redirect' | 'none';
}

function createMockApp() {
  const routes = new Map<string, RouteHandler>();
  const app: AppLike = {
    route(method: HttpMethod, path: string, handler: RouteHandler) {
      routes.set(`${method} ${path}`, handler);
    },
  };
  return {
    app,
    routes,
    dispatch(method: HttpMethod, path: string, ctx: RouteContext) {
      const handler = routes.get(`${method} ${path}`);
      if (!handler) {
        throw new Error(`Route not found: ${method} ${path}`);
      }
      return handler(ctx);
    },
  };
}

function createMockCtx(overrides: Partial<RouteContext> & {
  headersMap?: Record<string, string>;
  throwOnLazyHeaders?: boolean;
  throwOnLazyQuery?: boolean;
  throwOnLazyBody?: boolean;
} = {}): { ctx: RouteContext; res: MockResponse } {
  const res: MockResponse = {
    status: 200,
    headers: {},
    body: undefined,
    kind: 'none',
  };

  let sent = false;
  const headersMap = overrides.headersMap ?? {};

  const ctx: RouteContext = {
    method: overrides.method ?? 'GET',
    path: overrides.path ?? '/',
    url: overrides.url ?? overrides.path ?? '/',
    params: overrides.params ?? {},
    get query() {
      if (overrides.throwOnLazyQuery) {
        throw new Error('BUG: Lazy ctx.query was materialized eagerly!');
      }
      return overrides.query ?? {};
    },
    get headers() {
      if (overrides.throwOnLazyHeaders) {
        throw new Error('BUG: Lazy ctx.headers was materialized eagerly!');
      }
      return overrides.headers ?? headersMap;
    },
    get body() {
      if (overrides.throwOnLazyBody) {
        throw new Error('BUG: Lazy ctx.body was accessed eagerly!');
      }
      return overrides.body;
    },
    state: overrides.state ?? {},
    get responded() {
      return sent;
    },
    get(name: string) {
      return headersMap[name.toLowerCase()];
    },
    readBody: overrides.readBody,
    get status() {
      return res.status;
    },
    set status(code: number) {
      res.status = code;
    },
    set(name: string, value: string) {
      res.headers[name.toLowerCase()] = value;
      return this;
    },
    json(data: unknown, status?: number) {
      if (status !== undefined) res.status = status;
      res.body = data;
      res.kind = 'json';
      sent = true;
      return data;
    },
    send(data?: unknown, status?: number) {
      if (status !== undefined) res.status = status;
      res.body = data;
      res.kind = typeof data === 'string' ? 'text' : 'json';
      sent = true;
      return data;
    },
    redirect(url: string, status = 302) {
      res.status = status;
      res.headers['location'] = url;
      res.kind = 'redirect';
      sent = true;
      return url;
    },
  };

  return { ctx, res };
}

describe('@nextrush/class v4 — boot-compiled hot path', () => {
  it('supports zero-reflection defineController + static inject and executes sync fast path with 0 per-req DI lookups', () => {
    let controllerConstructs = 0;

    class UserRepo {
      find(id: string) {
        return { id, role: 'engineer' };
      }
    }

    class UserController {
      static readonly inject = [UserRepo] as const;
      constructor(private readonly repo: UserRepo) {
        controllerConstructs++;
      }

      ping() {
        return 'pong';
      }

      getUser(id: string) {
        return this.repo.find(id);
      }

      search(id: string, tab: string, auth: string) {
        return { id, tab, auth };
      }

      fourParams(a: string, b: string, c: string, ctx: RouteContext) {
        return { a, b, c, path: ctx.path };
      }
    }

    const WiredCtrl = defineController({
      target: UserController,
      prefix: '/users',
      routes: [
        { method: 'GET', path: '/ping', handler: 'ping' },
        {
          method: 'GET',
          path: '/:id',
          handler: 'getUser',
          params: [{ source: 'param', key: 'id' }],
        },
        {
          method: 'GET',
          path: '/:id/search',
          handler: 'search',
          params: [
            { source: 'param', key: 'id' },
            { source: 'query', key: 'tab' },
            { source: 'header', key: 'x-auth' },
          ],
        },
        {
          method: 'GET',
          path: '/:id/four',
          handler: 'fourParams',
          params: [
            { source: 'param', key: 'id' },
            { source: 'query', key: 'b' },
            { source: 'query', key: 'c' },
            { source: 'ctx' },
          ],
        },
      ],
    });

    const mock = createMockApp();
    const registered = registerControllers(mock.app, [WiredCtrl], {
      providers: [UserRepo],
    });

    assert.equal(controllerConstructs, 1);
    assert.equal(registered.graph.requestSlotCount, 0);
    assert.equal(Object.isFrozen(registered.graph), true);

    // Run 500 requests — singleton controller MUST NOT be constructed again,
    // and sync fast path returns non-Promise directly!
    for (let i = 0; i < 500; i++) {
      const { ctx, res } = createMockCtx({ params: { id: String(i) } });
      const returned = mock.dispatch('GET', '/users/:id', ctx);
      assert.equal(returned instanceof Promise, false);
      assert.deepEqual(res.body, { id: String(i), role: 'engineer' });
    }
    assert.equal(controllerConstructs, 1);

    // 0-param sync route
    const pingCall = createMockCtx();
    assert.equal(mock.dispatch('GET', '/users/ping', pingCall.ctx) instanceof Promise, false);
    assert.equal(pingCall.res.body, 'pong');

    // 3-param specialized route (header uses lazy ctx.get!)
    const threeCall = createMockCtx({
      params: { id: '7' },
      query: { tab: 'posts' },
      headersMap: { 'x-auth': 'tok-1' },
      throwOnLazyHeaders: true,
    });
    mock.dispatch('GET', '/users/:id/search', threeCall.ctx);
    assert.deepEqual(threeCall.res.body, { id: '7', tab: 'posts', auth: 'tok-1' });

    // 4-param fallback route
    const fourCall = createMockCtx({
      path: '/users/7/four',
      params: { id: '7' },
      query: { b: 'B', c: 'C' },
    });
    mock.dispatch('GET', '/users/:id/four', fourCall.ctx);
    assert.deepEqual(fourCall.res.body, {
      a: '7',
      b: 'B',
      c: 'C',
      path: '/users/7/four',
    });
  });

  it('uses LazyGuardContext without materializing unread ctx.headers, ctx.query, or ctx.body', async () => {
    class ApiKeyGuard implements CanActivate {
      canActivate(ctx: GuardContext): boolean {
        const key = ctx.get('x-api-key');
        if (key !== 'secret-123') return false;
        ctx.state['authenticated'] = true;
        return true;
      }
    }

    @Controller('/secure')
    @UseGuard(ApiKeyGuard)
    class SecureController {
      @Get('/info')
      info(@Ctx() ctx: RouteContext) {
        return { ok: true, auth: ctx.state['authenticated'] };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [SecureController]);

    // Allowed request: headers/query/body getters would THROW if touched!
    const ok = createMockCtx({
      headersMap: { 'x-api-key': 'secret-123' },
      throwOnLazyHeaders: true,
      throwOnLazyQuery: true,
      throwOnLazyBody: true,
    });
    await mock.dispatch('GET', '/secure/info', ok.ctx);
    assert.equal(ok.res.status, 200);
    assert.deepEqual(ok.res.body, { ok: true, auth: true });

    const denied = createMockCtx({
      headersMap: { 'x-api-key': 'wrong' },
      throwOnLazyHeaders: true,
    });
    await mock.dispatch('GET', '/secure/info', denied.ctx);
    assert.equal(denied.res.status, 403);
    assert.deepEqual(denied.res.body, { error: 'Forbidden' });
  });

  it('executes interceptors in onion order (app -> class -> method) with flat dispatch', async () => {
    const trace: string[] = [];

    const appInterceptor: Interceptor = {
      async intercept(_ctx, next) {
        trace.push('app:before');
        const out = await next();
        trace.push('app:after');
        return { wrappedByApp: true, data: out };
      },
    };

    class ClassInterceptor implements Interceptor {
      async intercept(_ctx, next) {
        trace.push('class:before');
        const out = await next();
        trace.push('class:after');
        return out;
      }
    }

    const methodInterceptor = async (_ctx: RouteContext, next: () => unknown) => {
      trace.push('method:before');
      const out = await next();
      trace.push('method:after');
      return out;
    };

    @Controller('/items')
    @UseInterceptor(ClassInterceptor)
    class ItemsController {
      @Get('/:id')
      @HttpCode(201)
      @SetHeader('X-Custom', 'nextrush')
      @UseInterceptor(methodInterceptor)
      getItem(@Param('id') id: string) {
        trace.push('handler');
        return { id };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [ItemsController], {
      interceptors: [appInterceptor],
    });

    const call = createMockCtx({ params: { id: '99' } });
    await mock.dispatch('GET', '/items/:id', call.ctx);

    assert.deepEqual(trace, [
      'app:before',
      'class:before',
      'method:before',
      'handler',
      'method:after',
      'class:after',
      'app:after',
    ]);
    assert.equal(call.res.status, 201);
    assert.equal(call.res.headers['x-custom'], 'nextrush');
    assert.deepEqual(call.res.body, { wrappedByApp: true, data: { id: '99' } });
  });

  it('matches exception filters by specificity (@Catch(Specific) > @Catch()) and precedence (method > class > app)', async () => {
    class DomainNotFoundError extends Error {}

    @Catch(DomainNotFoundError)
    class NotFoundFilter implements ExceptionFilter<DomainNotFoundError> {
      catch(err: DomainNotFoundError, ctx: RouteContext) {
        return ctx.json({ code: 'NOT_FOUND', message: err.message }, 404);
      }
    }

    @Catch()
    class FallbackFilter implements ExceptionFilter {
      catch(err: unknown, ctx: RouteContext) {
        return ctx.json({ code: 'FALLBACK', message: String(err) }, 500);
      }
    }

    @Catch(GuardForbiddenError)
    class CustomForbiddenFilter implements ExceptionFilter<GuardForbiddenError> {
      catch(_err: GuardForbiddenError, ctx: RouteContext) {
        return ctx.json({ code: 'CUSTOM_403' }, 403);
      }
    }

    @Controller('/err')
    @UseFilter(FallbackFilter)
    class ErrorController {
      @Get('/not-found')
      @UseFilter(NotFoundFilter)
      notFound() {
        throw new DomainNotFoundError('Item missing');
      }

      @Get('/boom')
      boom() {
        throw new Error('unexpected');
      }

      @Get('/guarded')
      @UseGuard(() => false)
      @UseFilter(CustomForbiddenFilter)
      guarded() {
        return 'never';
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [ErrorController]);

    const nf = createMockCtx();
    await mock.dispatch('GET', '/err/not-found', nf.ctx);
    assert.equal(nf.res.status, 404);
    assert.deepEqual(nf.res.body, { code: 'NOT_FOUND', message: 'Item missing' });

    const boom = createMockCtx();
    await mock.dispatch('GET', '/err/boom', boom.ctx);
    assert.equal(boom.res.status, 500);
    assert.deepEqual(boom.res.body, { code: 'FALLBACK', message: 'Error: unexpected' });

    const guarded = createMockCtx();
    await mock.dispatch('GET', '/err/guarded', guarded.ctx);
    assert.equal(guarded.res.status, 403);
    assert.deepEqual(guarded.res.body, { code: 'CUSTOM_403' });
  });

  it('isolates concurrent request-scoped controller & service slots while sharing singletons', async () => {
    let reqSeq = 0;
    let sharedConstructs = 0;

    @Service({ scope: 'singleton' })
    class SharedCounter {
      readonly id = ++sharedConstructs;
    }

    @Service({ scope: 'request' })
    class RequestTracker {
      readonly reqId = ++reqSeq;
    }

    @Controller('/concurrent')
    class ConcurrentController {
      static readonly inject = [SharedCounter, RequestTracker] as const;
      constructor(
        private readonly shared: SharedCounter,
        private readonly tracker: RequestTracker,
      ) {}

      @Get('/work')
      async work(@Query('delay') delayMs: string) {
        await new Promise((r) => setTimeout(r, Number(delayMs)));
        return { sharedId: this.shared.id, reqId: this.tracker.reqId };
      }
    }

    const mock = createMockApp();
    const reg = registerControllers(mock.app, [ConcurrentController], {
      providers: [SharedCounter, RequestTracker],
    });

    assert.equal(reg.graph.routes[0]?.effectiveScope, 'request');
    assert.equal(reg.graph.requestSlotCount, 2); // RequestTracker + bubbled ConcurrentController
    assert.equal(sharedConstructs, 1);

    const call1 = createMockCtx({ query: { delay: '20' } });
    const call2 = createMockCtx({ query: { delay: '5' } });

    await Promise.all([
      mock.dispatch('GET', '/concurrent/work', call1.ctx),
      mock.dispatch('GET', '/concurrent/work', call2.ctx),
    ]);

    assert.deepEqual(call1.res.body, { sharedId: 1, reqId: 1 });
    assert.deepEqual(call2.res.body, { sharedId: 1, reqId: 2 });
    assert.equal(sharedConstructs, 1);
  });

  it('supports lazy @Body() via ctx.readBody(), @Header, and @Redirect', async () => {
    @Controller('/forms')
    class FormController {
      @Post('/submit')
      submit(@Body('email') email: string, @Header('x-req') reqId: string) {
        return { email, reqId };
      }

      @Get('/old')
      @Redirect('/new', 301)
      oldPage() {
        return undefined;
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [FormController]);

    let bodyReadCount = 0;
    const postCall = createMockCtx({
      method: 'POST',
      headersMap: { 'x-req': 'r-1' },
      readBody: async () => {
        bodyReadCount++;
        return { email: 'ada@nextrush.dev' };
      },
    });
    await mock.dispatch('POST', '/forms/submit', postCall.ctx);
    assert.equal(bodyReadCount, 1);
    assert.deepEqual(postCall.res.body, { email: 'ada@nextrush.dev', reqId: 'r-1' });

    const redir = createMockCtx();
    mock.dispatch('GET', '/forms/old', redir.ctx);
    assert.equal(redir.res.status, 301);
    assert.equal(redir.res.headers['location'], '/new');
  });

  it('enforces @Module({ exports }) end-to-end in registerModule()', () => {
    class InternalSecretRepo {
      secret() {
        return 'top-secret';
      }
    }
    class PublicUsersService {
      static readonly inject = [InternalSecretRepo] as const;
      constructor(readonly repo: InternalSecretRepo) {}
      summary() {
        return 'public-summary';
      }
    }

    @Module({
      providers: [InternalSecretRepo, PublicUsersService],
      exports: [PublicUsersService],
    })
    class UsersModule {}

    @Controller('/public')
    class GoodController {
      static readonly inject = [PublicUsersService] as const;
      constructor(readonly users: PublicUsersService) {}
      @Get('/')
      index() {
        return { msg: this.users.summary() };
      }
    }

    @Module({
      imports: [UsersModule],
      controllers: [GoodController],
    })
    class GoodAppModule {}

    const goodMock = createMockApp();
    const reg = registerModule(goodMock.app, GoodAppModule);
    const call = createMockCtx();
    goodMock.dispatch('GET', '/public', call.ctx);
    assert.deepEqual(call.res.body, { msg: 'public-summary' });
    assert.deepEqual(reg.graph.modules, ['GoodAppModule', 'UsersModule']);

    // Now test a controller attempting to bypass UsersModule exports:
    @Controller('/leak')
    class BadController {
      static readonly inject = [InternalSecretRepo] as const;
      constructor(readonly secret: InternalSecretRepo) {}
      @Get('/')
      leak() {
        return this.secret.secret();
      }
    }

    @Module({
      imports: [UsersModule],
      controllers: [BadController],
    })
    class BadAppModule {}

    const badMock = createMockApp();
    assert.throws(
      () => registerModule(badMock.app, BadAppModule),
      (err: unknown) =>
        err instanceof ModuleVisibilityError &&
        err.consumerModule === 'BadAppModule' &&
        err.providerModule === 'UsersModule' &&
        err.token === 'InternalSecretRepo',
    );
  });

  it('supports TC39 Stage 3 standard decorator invocation via context.metadata', () => {
    class Stage3Controller {
      health() {
        return { status: 'ok' };
      }
    }

    const sharedMeta: Record<PropertyKey, unknown> = Object.create(null);
    (Get('/health') as unknown as (fn: unknown, ctx: unknown) => void)(
      Stage3Controller.prototype.health,
      { kind: 'method', name: 'health', metadata: sharedMeta },
    );
    (HttpCode(202) as unknown as (fn: unknown, ctx: unknown) => void)(
      Stage3Controller.prototype.health,
      { kind: 'method', name: 'health', metadata: sharedMeta },
    );
    (Controller('/s3') as unknown as (cls: unknown, ctx: unknown) => void)(
      Stage3Controller,
      { kind: 'class', name: 'Stage3Controller', metadata: sharedMeta },
    );

    const mock = createMockApp();
    registerControllers(mock.app, [Stage3Controller]);
    const call = createMockCtx();
    mock.dispatch('GET', '/s3/health', call.ctx);
    assert.equal(call.res.status, 202);
    assert.deepEqual(call.res.body, { status: 'ok' });
  });

  it('executes Tier 2 (request-scoped) and Tier 3 (sync guard/filter/2x interceptor) synchronously with zero Promise allocation', () => {
    @Service({ scope: 'request' })
    class ReqState {
      readonly ok = true;
    }

    @Controller('/sync-tiers')
    class SyncTiersController {
      static readonly inject = [ReqState] as const;
      constructor(private readonly state: ReqState) {}

      @Get('/req')
      reqOnly() {
        return { req: this.state.ok };
      }

      @Get('/guarded')
      @UseGuard((g) => g.get('x-key') === 'ok')
      guarded() {
        return { guarded: true };
      }

      @Get('/intercepted')
      @UseInterceptor(
        (_ctx, next) => next(),
        (_ctx, next) => next(),
      )
      intercepted() {
        return { ic: 2 };
      }

      @Get('/filtered')
      @UseFilter({ catch: (_err, ctx) => ctx.json({ err: true }, 500) })
      filtered() {
        return { clean: true };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [SyncTiersController], { providers: [ReqState] });

    const r1 = mock.dispatch('GET', '/sync-tiers/req', createMockCtx().ctx);
    assert.equal(r1 instanceof Promise, false);

    const r2 = mock.dispatch(
      'GET',
      '/sync-tiers/guarded',
      createMockCtx({ headersMap: { 'x-key': 'ok' } }).ctx,
    );
    assert.equal(r2 instanceof Promise, false);

    const r3 = mock.dispatch('GET', '/sync-tiers/intercepted', createMockCtx().ctx);
    assert.equal(r3 instanceof Promise, false);

    const r4 = mock.dispatch('GET', '/sync-tiers/filtered', createMockCtx().ctx);
    assert.equal(r4 instanceof Promise, false);
  });

  it('supports Standard Schema @Validate + @Validated (RFC-004 v5) and emits RFC-002 ROUTE_METADATA', () => {
    const querySchema: StandardSchemaV1<unknown, { page: number }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value: unknown) {
          const raw = (value as Record<string, unknown>)?.['page'];
          const num = Number(raw);
          if (!Number.isInteger(num) || num < 1) {
            return { issues: [{ message: 'page must be >= 1', path: ['page'] }] };
          }
          return { value: { page: num } };
        },
      },
    };

    const bodySchema: StandardSchemaV1<unknown, { email: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(value: unknown) {
          const email = (value as Record<string, unknown>)?.['email'];
          if (typeof email !== 'string' || !email.includes('@')) {
            return { issues: [{ message: 'invalid email', path: ['email'] }] };
          }
          return { value: { email: email.trim().toLowerCase() } };
        },
      },
    };

    @Controller('/articles')
    @Tags('articles')
    class ArticlesController {
      @Post('/create')
      @Summary('Create article')
      @Deprecated()
      @Endpoint({ visibility: 'public' })
      @Validate({ query: querySchema, body: bodySchema })
      create(
        @Validated('query') q: { page: number },
        @Validated('body') b: { email: string },
        @Ctx() ctx: RouteContext,
      ) {
        return { page: q.page, rawPage: ctx.query['page'], email: b.email, body: ctx.body };
      }
    }

    const mock = createMockApp();
    const reg = registerControllers(mock.app, [ArticlesController]);

    // Check RFC-002 ROUTE_METADATA on compiled handler & ApplicationGraph
    const route = reg.graph.routes[0]!;
    assert.equal(route.hasValidation, true);
    assert.equal(route.metadata?.summary, 'Create article');
    assert.equal(route.metadata?.deprecated, true);
    assert.deepEqual(route.metadata?.tags, ['articles']);
    assert.equal(route.metadata?.request?.query, querySchema);
    assert.equal(route.metadata?.request?.body, bodySchema);
    assert.equal(route.handler[ROUTE_METADATA], route.metadata);

    // Valid input executes synchronously, coerces query in validated(ctx) while keeping raw ctx.query, and overwrites ctx.body
    const ok = createMockCtx({
      method: 'POST',
      query: { page: '3' },
      body: { email: ' ADA@NextRush.dev ' },
    });
    const out = mock.dispatch('POST', '/articles/create', ok.ctx);
    assert.equal(out instanceof Promise, false);
    assert.deepEqual(ok.res.body, {
      page: 3,
      rawPage: '3',
      email: 'ada@nextrush.dev',
      body: { email: 'ada@nextrush.dev' },
    });

    const bad = createMockCtx({
      method: 'POST',
      query: { page: '0' },
      body: { email: 'ok@test.com' },
    });
    mock.dispatch('POST', '/articles/create', bad.ctx);
    assert.equal(bad.res.status, 400);
    assert.equal((bad.res.body as { code: string }).code, 'VALIDATION_ERROR');
  });

  it('injects live RouteContext via ROUTE_CONTEXT slot token and supports @UseMiddleware', async () => {
    @Service({ scope: 'request' })
    class TenantService {
      static readonly inject = [ROUTE_CONTEXT] as const;
      constructor(private readonly ctx: RouteContext) {}
      getTenant() {
        return this.ctx.get?.('x-tenant') ?? 'default';
      }
    }

    @Controller('/tenants')
    @UseMiddleware((ctx, next) => {
      ctx.state['mwRan'] = true;
      return next();
    })
    class TenantController {
      static readonly inject = [TenantService] as const;
      constructor(private readonly tenant: TenantService) {}

      @Get('/me')
      me(@Ctx() ctx: RouteContext) {
        return { tenant: this.tenant.getTenant(), mwRan: ctx.state['mwRan'] };
      }
    }

    const mock = createMockApp();
    const reg = registerControllers(mock.app, [TenantController], {
      providers: [TenantService],
    });
    assert.equal(reg.graph.requestSlotCount, 3); // ROUTE_CONTEXT + TenantService + TenantController

    const c1 = createMockCtx({ headersMap: { 'x-tenant': 'acme' } });
    const c2 = createMockCtx({ headersMap: { 'x-tenant': 'beta' } });
    await Promise.all([
      mock.dispatch('GET', '/tenants/me', c1.ctx),
      mock.dispatch('GET', '/tenants/me', c2.ctx),
    ]);
    assert.deepEqual(c1.res.body, { tenant: 'acme', mwRan: true });
    assert.deepEqual(c2.res.body, { tenant: 'beta', mwRan: true });
  });

  it('rejects duplicate route registrations at boot with DuplicateRouteError', () => {
    @Controller('/dup')
    class FirstCtrl {
      @Get('/same')
      a() {
        return 'a';
      }
    }
    @Controller('/dup')
    class SecondCtrl {
      @Get('/same')
      b() {
        return 'b';
      }
    }

    const mock = createMockApp();
    assert.throws(
      () => registerControllers(mock.app, [FirstCtrl, SecondCtrl]),
      (err: unknown) =>
        err instanceof DuplicateRouteError &&
        err.routeKey === 'GET /dup/same' &&
        err.existingController === 'FirstCtrl' &&
        err.duplicateController === 'SecondCtrl',
    );
  });

  it('bridges OnInit/OnShutdown into app.extend() ONLY when hooks exist (RFC-009)', async () => {
    const log: string[] = [];
    const registeredExtensions: ExtensionLike[] = [];

    const mockWithExt = createMockApp();
    mockWithExt.app.extend = (ext: ExtensionLike) => {
      registeredExtensions.push(ext);
    };

    // 1. Hook-free app registers ZERO extensions
    @Controller('/plain')
    class PlainCtrl {
      @Get('/')
      ok() {
        return 'ok';
      }
    }
    const rPlain = registerControllers(mockWithExt.app, [PlainCtrl]);
    assert.equal(rPlain.graph.hasLifecycleHooks, false);
    assert.equal(registeredExtensions.length, 0);

    // 2. Service with OnInit/OnShutdown registers exactly 1 lifecycle extension
    @Service()
    class Pool implements OnInit, OnShutdown {
      onInit() {
        log.push('pool:init');
      }
      onShutdown() {
        log.push('pool:close');
      }
    }
    @Controller('/db')
    class DbCtrl {
      static readonly inject = [Pool] as const;
      constructor(readonly pool: Pool) {}
      @Get('/')
      ping() {
        return 'ok';
      }
    }

    const rDb = registerControllers(mockWithExt.app, [DbCtrl], { providers: [Pool] });
    assert.equal(rDb.graph.hasLifecycleHooks, true);
    assert.equal(registeredExtensions.length, 1);

    await registeredExtensions[0]!.setup?.();
    await registeredExtensions[0]!.destroy?.();
    assert.deepEqual(log, ['pool:init', 'pool:close']);
  });

  it('enforces runtime-independence & zero-eval architectural invariants across di and class src', () => {
    const dirs = [
      join(import.meta.dirname, '..'),
      join(import.meta.dirname, '../../../di/src'),
    ];
    for (const dir of dirs) {
      const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
      for (const file of files) {
        const raw = readFileSync(join(dir, file), 'utf8');
        const codeOnly = raw
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/\/\/.*$/gm, '');
        assert.equal(
          /\bnew Function\b|\beval\s*\(/.test(codeOnly),
          false,
          `${file} must not use eval or new Function`,
        );
        assert.equal(
          /from\s+['"]node:/.test(codeOnly),
          false,
          `${file} must remain runtime-independent (no node:* imports)`,
        );
      }
    }
  });

  it('selects Data-Oriented tree (0 slots) vs compact (1 slot) route plans inside a large multi-controller app', async () => {
    let userSeq = 0;

    @Service({ scope: 'request' })
    class RequestUser {
      readonly reqUserId = ++userSeq;
    }

    class UserAuthGuard implements CanActivate {
      static readonly inject = [RequestUser] as const;
      constructor(readonly user: RequestUser) {}
      canActivate(ctx: GuardContext): boolean {
        ctx.state['guardUserId'] = this.user.reqUserId;
        return true;
      }
    }

    @Controller('/diamond')
    @UseGuard(UserAuthGuard)
    class DiamondController {
      static readonly inject = [RequestUser] as const;
      constructor(readonly user: RequestUser) {}
      @Get('/')
      me(@Ctx() ctx: RouteContext) {
        return {
          guardUserId: ctx.state['guardUserId'],
          ctrlUserId: this.user.reqUserId,
        };
      }
    }

    @Service({ scope: 'request' })
    class TreeOnlyDep {
      static readonly inject = [ROUTE_CONTEXT] as const;
      constructor(readonly ctx: RouteContext) {}
    }

    @Controller('/tree')
    class TreeController {
      static readonly inject = [TreeOnlyDep] as const;
      constructor(readonly dep: TreeOnlyDep) {}
      @Get('/')
      ping() {
        return { path: this.dep.ctx.path };
      }
    }

    // Register 20 unrelated request-scoped providers alongside the 2 controllers.
    const extraProviders = Array.from({ length: 20 }, (_, i) => ({
      provide: `EXTRA_REQ_${i}`,
      provider: { useValue: i },
      options: { scope: 'request' as const },
    }));

    const mock = createMockApp();
    const reg = registerControllers(mock.app, [DiamondController, TreeController], {
      providers: [RequestUser, TreeOnlyDep, ...extraProviders],
    });

    assert.ok(reg.graph.requestSlotCount >= 24);
    const diamondRoute = reg.graph.routes.find((r) => r.key === 'GET /diamond')!;
    const treeRoute = reg.graph.routes.find((r) => r.key === 'GET /tree')!;

    assert.equal(treeRoute.allocationPlan, 'tree');
    assert.equal(treeRoute.localSlotCount, 0);
    assert.equal(diamondRoute.allocationPlan, 'compact');
    assert.equal(diamondRoute.localSlotCount, 1); // ONLY RequestUser, NOT 24 app slots!

    const c1 = createMockCtx({ path: '/diamond' });
    const c2 = createMockCtx({ path: '/diamond' });
    mock.dispatch('GET', '/diamond', c1.ctx);
    mock.dispatch('GET', '/diamond', c2.ctx);
    assert.deepEqual(c1.res.body, { guardUserId: 1, ctrlUserId: 1 });
    assert.deepEqual(c2.res.body, { guardUserId: 2, ctrlUserId: 2 });

    const t1 = createMockCtx({ path: '/tree-live' });
    const treeOut = mock.dispatch('GET', '/tree', t1.ctx);
    assert.equal(treeOut instanceof Promise, false);
    assert.deepEqual(t1.res.body, { path: '/tree-live' });
  });

  it('guarantees OnRequestEnd cleanup across sync return, async resolve, filtered throw, and unhandled async rejection', async () => {
    const trace: string[] = [];

    @Service({ scope: 'request' })
    class DbSession {
      onRequestEnd() {
        trace.push('close:session');
      }
    }

    @Service({ scope: 'request' })
    class TraceSpan {
      static readonly inject = [DbSession] as const;
      constructor(readonly db: DbSession) {}
      onRequestEnd() {
        trace.push('close:span');
      }
    }

    @Catch()
    class CleanFilter implements ExceptionFilter {
      catch(_err: unknown, ctx: RouteContext) {
        trace.push('filter:caught');
        return ctx.json({ recovered: true }, 500);
      }
    }

    @Controller('/disposable')
    class DisposableController {
      static readonly inject = [TraceSpan] as const;
      constructor(readonly span: TraceSpan) {}

      @Get('/sync')
      syncOk() {
        trace.push('handler:sync');
        return { ok: true };
      }

      @Get('/async')
      async asyncOk() {
        trace.push('handler:async');
        await Promise.resolve();
        return { ok: 'async' };
      }

      @Get('/filtered-throw')
      @UseFilter(CleanFilter)
      filteredThrow() {
        trace.push('handler:throw');
        throw new Error('boom');
      }

      @Get('/async-reject')
      async asyncReject() {
        trace.push('handler:reject');
        await Promise.resolve();
        throw new Error('unhandled-boom');
      }
    }

    const mock = createMockApp();
    const reg = registerControllers(mock.app, [DisposableController], {
      providers: [DbSession, TraceSpan],
    });

    assert.equal(reg.graph.routes[0]?.hasRequestDisposers, true);

    // 1. Sync return -> 0 Promise allocation + reverse-topo disposal!
    trace.length = 0;
    const rSync = mock.dispatch('GET', '/disposable/sync', createMockCtx().ctx);
    assert.equal(rSync instanceof Promise, false);
    assert.deepEqual(trace, ['handler:sync', 'close:span', 'close:session']);

    // 2. Async resolve -> disposes after resolve!
    trace.length = 0;
    await mock.dispatch('GET', '/disposable/async', createMockCtx().ctx);
    assert.deepEqual(trace, ['handler:async', 'close:span', 'close:session']);

    // 3. Filtered throw -> filter runs inside request scope, THEN disposes!
    trace.length = 0;
    const fCall = createMockCtx();
    mock.dispatch('GET', '/disposable/filtered-throw', fCall.ctx);
    assert.deepEqual(fCall.res.body, { recovered: true });
    assert.deepEqual(trace, ['handler:throw', 'filter:caught', 'close:span', 'close:session']);

    // 4. Unhandled async rejection -> disposes before rejecting!
    trace.length = 0;
    await assert.rejects(
      async () => mock.dispatch('GET', '/disposable/async-reject', createMockCtx().ctx),
      /unhandled-boom/,
    );
    assert.deepEqual(trace, ['handler:reject', 'close:span', 'close:session']);
  });

  it('calls ctx.readBody() AT MOST ONCE even with multiple @Body(key) parameters', async () => {
    @Controller('/multi-body')
    class MultiBodyCtrl {
      @Post('/create')
      create(
        @Body('firstName') first: string,
        @Body('lastName') last: string,
        @Header('x-req') reqId: string,
      ) {
        return { first, last, reqId };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [MultiBodyCtrl]);

    let readCalls = 0;
    const call = createMockCtx({
      method: 'POST',
      headersMap: { 'x-req': 'r-42' },
      readBody: async () => {
        readCalls++;
        return { firstName: 'Ada', lastName: 'Lovelace' };
      },
    });
    await mock.dispatch('POST', '/multi-body/create', call.ctx);
    assert.equal(readCalls, 1);
    assert.deepEqual(call.res.body, { first: 'Ada', last: 'Lovelace', reqId: 'r-42' });
  });

  it('never double-validates sync body schema when query schema validates asynchronously', async () => {
    let bodyCalls = 0;
    let queryCalls = 0;

    const syncBodySchema: StandardSchemaV1<unknown, { title: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(val: unknown) {
          bodyCalls++;
          const title = (val as Record<string, unknown>)?.['title'];
          return { value: { title: String(title).trim() } };
        },
      },
    };

    const asyncQuerySchema: StandardSchemaV1<unknown, { dryRun: boolean }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        async validate(val: unknown) {
          queryCalls++;
          await Promise.resolve();
          return { value: { dryRun: (val as Record<string, unknown>)?.['dryRun'] === 'true' } };
        },
      },
    };

    @Controller('/mixed-val')
    class MixedValCtrl {
      @Post('/')
      submit(
        @Validated('body') body: { title: string },
        @Validated('query') query: { dryRun: boolean },
      ) {
        return { body, query };
      }
    }

    // Apply @Validate programmatically via defineController or decorator:
    const Wired = defineController({
      target: MixedValCtrl,
      prefix: '/mixed-val',
      routes: [
        {
          method: 'POST',
          path: '/submit',
          handler: 'submit',
          validate: { body: syncBodySchema, query: asyncQuerySchema },
          params: [
            { source: 'validated', key: 'body' },
            { source: 'validated', key: 'query' },
          ],
        },
      ],
    });

    const mock = createMockApp();
    registerControllers(mock.app, [Wired]);

    const call = createMockCtx({
      method: 'POST',
      body: { title: ' Hello ' },
      query: { dryRun: 'true' },
    });
    await mock.dispatch('POST', '/mixed-val/submit', call.ctx);
    assert.equal(bodyCalls, 1);
    assert.equal(queryCalls, 1);
    assert.deepEqual(call.res.body, {
      body: { title: 'Hello' },
      query: { dryRun: true },
    });
  });

  it('supports controller inheritance (BaseCrudController -> ChildController) and circular @Module imports', () => {
    @UseGuard((g) => g.get('x-role') === 'admin')
    @Tags('crud')
    class BaseCrudController {
      @Get('/health')
      @SetHeader('X-First', '1')
      @SetHeader('X-Second', '2')
      health() {
        return { inherited: true };
      }

      @Get('/:id')
      findOne(@Param('id') id: string) {
        return { baseId: id };
      }
    }

    @Controller('/products')
    class ProductsController extends BaseCrudController {
      override findOne(@Param('id') id: string) {
        return { childProductId: id };
      }
    }

    // True mutual circular @Module imports (ModA <-> ModB) must never infinite-loop or OOM (NestJS #10548).
    class ModA {}
    @Module({ imports: [ModA] })
    class ModB {}
    Module({ imports: [ModB], controllers: [ProductsController] })(ModA);

    const mock = createMockApp();
    registerModule(mock.app, ModB);

    const hCall = createMockCtx({ headersMap: { 'x-role': 'admin' } });
    mock.dispatch('GET', '/products/health', hCall.ctx);
    assert.deepEqual(hCall.res.body, { inherited: true });
    assert.equal(hCall.res.headers['x-first'], '1');
    assert.equal(hCall.res.headers['x-second'], '2');

    const childCall = createMockCtx({
      params: { id: 'p-9' },
      headersMap: { 'x-role': 'admin' },
    });
    mock.dispatch('GET', '/products/:id', childCall.ctx);
    assert.deepEqual(childCall.res.body, { childProductId: 'p-9' });

    // Guard inherited from BaseCrudController rejects non-admin with 403!
    const denied = createMockCtx({ headersMap: { 'x-role': 'guest' } });
    mock.dispatch('GET', '/products/health', denied.ctx);
    assert.equal(denied.res.status, 403);
    assert.deepEqual(denied.res.body, { error: 'Forbidden' });
  });

  it('guarantees OnRequestEnd cleanup when settle() throws synchronously AND avoids double-settle on async filter', async () => {
    let disposedCount = 0;

    @Service({ scope: 'request' })
    class SyncResource implements OnRequestEnd {
      onRequestEnd() {
        disposedCount++;
      }
    }

    @Controller('/settle-err')
    class SettleErrCtrl {
      static readonly inject = [SyncResource] as const;
      constructor(readonly res: SyncResource) {}

      @Get('/boom')
      boom() {
        return { big: 'payload' };
      }

      @Get('/async-filter')
      @UseFilter({
        async catch(err, ctx) {
          await Promise.resolve();
          ctx.json({ caught: (err as Error).message }, 418);
          return { shouldNotDoubleSettle: true };
        },
      })
      asyncFilter() {
        throw new Error('teapot');
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [SettleErrCtrl], { providers: [SyncResource] });

    // 1. Synchronous throw inside ctx.json() (e.g. BigInt / circular JSON) MUST still dispose SyncResource!
    const throwingCtx = createMockCtx().ctx;
    throwingCtx.json = () => {
      throw new TypeError('Do not know how to serialize a BigInt');
    };
    assert.throws(
      () => mock.dispatch('GET', '/settle-err/boom', throwingCtx),
      (err: unknown) => err instanceof TypeError,
    );
    assert.equal(disposedCount, 1);

    // 2. Async ExceptionFilter with OnRequestEnd settles ONCE and disposes cleanly!
    let jsonCalls = 0;
    const asyncCall = createMockCtx();
    const origJson = asyncCall.ctx.json.bind(asyncCall.ctx);
    asyncCall.ctx.json = (d, s) => {
      jsonCalls++;
      return origJson(d, s);
    };
    await mock.dispatch('GET', '/settle-err/async-filter', asyncCall.ctx);
    assert.equal(asyncCall.res.status, 418);
    assert.deepEqual(asyncCall.res.body, { caught: 'teapot' });
    assert.equal(jsonCalls, 1);
    assert.equal(disposedCount, 2);
  });

  it('gives ChildController @UseFilter precedence over BaseController catch-all AND merges stacked @Tags', () => {
    @UseFilter({ catch: (_e, ctx) => ctx.json({ owner: 'base' }, 500) })
    @Tags('base', 'shared')
    class BaseFilteredCtrl {
      @Get('/fail')
      fail() {
        throw new Error('boom');
      }
    }

    @Controller('/child-filter')
    @UseFilter({ catch: (_e, ctx) => ctx.json({ owner: 'child' }, 422) })
    @Tags('child', 'shared')
    class ChildFilteredCtrl extends BaseFilteredCtrl {}

    const mock = createMockApp();
    const reg = registerControllers(mock.app, [ChildFilteredCtrl]);

    const call = createMockCtx();
    mock.dispatch('GET', '/child-filter/fail', call.ctx);
    assert.equal(call.res.status, 422);
    assert.deepEqual(call.res.body, { owner: 'child' });

    // Stacked/inherited @Tags merge with deduplication!
    assert.deepEqual(reg.graph.routes[0]!.metadata?.tags, ['base', 'shared', 'child']);
  });

  it('auto-registers ROUTE_CONTEXT when only a FactoryProvider injects it', () => {
    const REQ_IP = Symbol('REQ_IP');

    @Controller('/factory-ctx')
    class FactoryCtxCtrl {
      static readonly inject = [REQ_IP] as const;
      constructor(private readonly ip: string) {}

      @Get('/ip')
      getIp() {
        return { ip: this.ip };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [FactoryCtxCtrl], {
      providers: [
        {
          provide: REQ_IP,
          provider: {
            inject: [ROUTE_CONTEXT],
            useFactory: (ctx) => (ctx as RouteContext).get?.('x-forwarded-for') ?? '127.0.0.1',
          },
          options: { scope: 'request' },
        },
      ],
    });

    const call = createMockCtx({ headersMap: { 'x-forwarded-for': '203.0.113.9' } });
    mock.dispatch('GET', '/factory-ctx/ip', call.ctx);
    assert.deepEqual(call.res.body, { ip: '203.0.113.9' });
  });

  it('applies @SetHeader onto returned Web Standard Response AND blocks @Body prototype-chain leakage', async () => {
    @Controller('/web-sec')
    class WebSecCtrl {
      @Get('/resp')
      @SetHeader('X-Powered-By', 'NextRush-v43')
      resp() {
        return new Response('hello-web', { status: 201 });
      }

      @Post('/proto')
      proto(@Body('toString') bad: unknown, @Body('name') good: unknown) {
        return { bad: bad === undefined ? null : bad, good };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [WebSecCtrl]);

    const respCall = createMockCtx();
    await mock.dispatch('GET', '/web-sec/resp', respCall.ctx);
    assert.equal(respCall.res.status, 201);
    assert.equal(respCall.res.headers['x-powered-by'], 'NextRush-v43');
    assert.equal(new TextDecoder().decode(respCall.res.body as Uint8Array), 'hello-web');

    // Sync body prototype isolation
    const syncProto = createMockCtx({ method: 'POST', body: { name: 'Ada' } });
    mock.dispatch('POST', '/web-sec/proto', syncProto.ctx);
    assert.deepEqual(syncProto.res.body, { bad: null, good: 'Ada' });

    // Async readBody() prototype isolation
    const asyncProto = createMockCtx({
      method: 'POST',
      readBody: async () => ({ name: 'Grace' }),
    });
    await mock.dispatch('POST', '/web-sec/proto', asyncProto.ctx);
    assert.deepEqual(asyncProto.res.body, { bad: null, good: 'Grace' });
  });

  it('short-circuits invalid @Validate(body) with 0 stack-trace when unfiltered, and still fires @Catch(ValidationError) when filtered', () => {
    const strictSchema: StandardSchemaV1<unknown, { count: number }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(val: unknown) {
          const n = (val as { count?: unknown })?.count;
          if (typeof n !== 'number') {
            return { issues: [{ message: 'count must be a number', path: ['count'] }] };
          }
          return { value: { count: n } };
        },
      },
    };

    @Catch(ValidationError)
    class CustomValidationFilter implements ExceptionFilter {
      catch(err: unknown, ctx: RouteContext) {
        const ve = err as ValidationError;
        return ctx.json({ customValidation: true, target: ve.target, count: ve.issues.length }, 422);
      }
    }

    @Controller('/val-sc')
    class ValShortCircuitCtrl {
      @Post('/fast')
      @Validate(strictSchema)
      fast(@Validated('body') b: { count: number }) {
        return b;
      }

      @Post('/filtered')
      @Validate(strictSchema)
      @UseFilter(CustomValidationFilter)
      filtered(@Validated('body') b: { count: number }) {
        return b;
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [ValShortCircuitCtrl]);

    // 1. Unfiltered invalid input -> sync 400 JSON short-circuit (0 Error.captureStackTrace!)
    const badFast = createMockCtx({ method: 'POST', body: { count: 'nope' } });
    const out1 = mock.dispatch('POST', '/val-sc/fast', badFast.ctx);
    assert.equal(out1 instanceof Promise, false);
    assert.equal(badFast.res.status, 400);
    assert.equal((badFast.res.body as { code: string }).code, 'VALIDATION_ERROR');

    // 2. Filtered invalid input -> still constructs ValidationError and invokes @Catch(ValidationError)!
    const badFiltered = createMockCtx({ method: 'POST', body: { count: 'nope' } });
    mock.dispatch('POST', '/val-sc/filtered', badFiltered.ctx);
    assert.equal(badFiltered.res.status, 422);
    assert.deepEqual(badFiltered.res.body, { customValidation: true, target: 'body', count: 1 });
  });

  it('fast-paths POST @HttpCode(201), PATCH 2-param, PUT 3-param (sync & async readBody), 4-param GET, and await using app', async () => {
    const lifecycleLog: string[] = [];

    @Service({ scope: 'singleton' })
    class ShutdownWatcher implements OnShutdown {
      onShutdown() {
        lifecycleLog.push('shutdown-ok');
      }
    }

    @Controller('/items')
    class ItemsCrudCtrl {
      static readonly inject = [ShutdownWatcher] as const;
      constructor(readonly watcher: ShutdownWatcher) {}

      @Post('/')
      @HttpCode(201)
      create(@Body() dto: { name: string }) {
        return { created: dto.name };
      }

      @Post('/patch/:id')
      patch(@Param('id') id: string, @Body() dto: { name?: string }) {
        return { id, patched: dto.name };
      }

      @Post('/put/:id')
      put(
        @Param('id') id: string,
        @Body('name') name: string,
        @Header('x-req') reqId: string,
      ) {
        return { id, name, reqId };
      }

      @Get('/quad/:id')
      quad(
        @Param('id') id: string,
        @Query('tab') tab: string,
        @Header('x-req') reqId: string,
        @Ctx() ctx: RouteContext,
      ) {
        return { id, tab, reqId, method: ctx.method };
      }
    }

    const mock = createMockApp();
    {
      await using app = registerControllers(mock.app, [ItemsCrudCtrl], {
        providers: [ShutdownWatcher],
      });
      assert.equal(app.graph.routes.length, 4);

      // 1. POST @HttpCode(201) + @Body() (sync)
      const c1 = createMockCtx({ method: 'POST', body: { name: 'Alpha' } });
      const r1 = mock.dispatch('POST', '/items', c1.ctx);
      assert.equal(r1 instanceof Promise, false);
      assert.equal(c1.res.status, 201);
      assert.deepEqual(c1.res.body, { created: 'Alpha' });

      // 2. PATCH 2-param (@Param, @Body) sync + async readBody
      const c2 = createMockCtx({ method: 'POST', params: { id: '7' }, body: { name: 'Beta' } });
      const r2 = mock.dispatch('POST', '/items/patch/:id', c2.ctx);
      assert.equal(r2 instanceof Promise, false);
      assert.deepEqual(c2.res.body, { id: '7', patched: 'Beta' });

      const c2Async = createMockCtx({
        method: 'POST',
        params: { id: '8' },
        readBody: async () => ({ name: 'BetaAsync' }),
      });
      await mock.dispatch('POST', '/items/patch/:id', c2Async.ctx);
      assert.deepEqual(c2Async.res.body, { id: '8', patched: 'BetaAsync' });

      // 3. PUT 3-param (@Param, @Body('name'), @Header) sync + async readBody
      const c3 = createMockCtx({
        method: 'POST',
        params: { id: '9' },
        headersMap: { 'x-req': 'req-9' },
        body: { name: 'Gamma' },
      });
      const r3 = mock.dispatch('POST', '/items/put/:id', c3.ctx);
      assert.equal(r3 instanceof Promise, false);
      assert.deepEqual(c3.res.body, { id: '9', name: 'Gamma', reqId: 'req-9' });

      const c3Async = createMockCtx({
        method: 'POST',
        params: { id: '10' },
        headersMap: { 'x-req': 'req-10' },
        readBody: async () => ({ name: 'GammaAsync' }),
      });
      await mock.dispatch('POST', '/items/put/:id', c3Async.ctx);
      assert.deepEqual(c3Async.res.body, { id: '10', name: 'GammaAsync', reqId: 'req-10' });

      // 4. GET 4-param (@Param, @Query, @Header, @Ctx)
      const c4 = createMockCtx({
        method: 'GET',
        params: { id: '11' },
        query: { tab: 'metrics' },
        headersMap: { 'x-req': 'req-11' },
      });
      const r4 = mock.dispatch('GET', '/items/quad/:id', c4.ctx);
      assert.equal(r4 instanceof Promise, false);
      assert.deepEqual(c4.res.body, { id: '11', tab: 'metrics', reqId: 'req-11', method: 'GET' });
    }

    // Exiting `await using app` automatically invoked OnShutdown!
    assert.deepEqual(lifecycleLog, ['shutdown-ok']);
  });

  it('supports createParamDecorator, ClassError .code, v3 { root } migration error, and Stage 3 invalid target guards', () => {
    const UserClaim = createParamDecorator<string, unknown>((claim, ctx) => {
      const user = ctx.state['user'] as Record<string, unknown> | undefined;
      return user ? user[claim] : undefined;
    });

    @Controller('/custom-param')
    class CustomParamCtrl {
      @Get('/')
      whoami(@UserClaim('role') role: unknown) {
        return { role };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [CustomParamCtrl]);
    const call = createMockCtx();
    call.ctx.state['user'] = { role: 'admin' };
    mock.dispatch('GET', '/custom-param', call.ctx);
    assert.deepEqual(call.res.body, { role: 'admin' });

    // v3 { root } object error gives actionable migration guidance + typed ClassError.code
    assert.throws(
      () => registerControllers(mock.app, { root: CustomParamCtrl } as unknown as never),
      (err: unknown) =>
        err instanceof ClassError &&
        err.code === 'CLASS_INVALID_ARGUMENTS' &&
        err.message.includes('registerModule'),
    );

    // Stage 3 invalid target guard on @Module and @Catch
    assert.throws(
      () =>
        (Module({}) as unknown as (t: unknown, c: unknown) => void)(() => {}, {
          kind: 'method',
          name: 'bad',
        }),
      (err: unknown) => err instanceof ClassError && err.code === 'CLASS_INVALID_DECORATOR_TARGET',
    );
    assert.throws(
      () =>
        (Catch() as unknown as (t: unknown, c: unknown) => void)(() => {}, {
          kind: 'method',
          name: 'bad',
        }),
      (err: unknown) => err instanceof ClassError && err.code === 'CLASS_INVALID_DECORATOR_TARGET',
    );
  });

  it('fails fast on sibling @Module name collision (H-6) and passes through @Catch no-op filters (H-7)', async () => {
    const makePair = () => {
      function buildA() {
        @Module({})
        class SharedMod {}
        return SharedMod;
      }
      function buildB() {
        @Module({})
        class SharedMod {}
        return SharedMod;
      }
      return [buildA(), buildB()] as const;
    };
    const [ModA, ModB] = makePair();

    @Module({ imports: [ModA, ModB] })
    class RootCollisionApp {}

    const mock1 = createMockApp();
    assert.throws(
      () => registerModule(mock1.app, RootCollisionApp),
      (err: unknown) => err instanceof ModuleCollisionError && err.moduleName === 'SharedMod',
    );

    // @Catch no-op logger returns undefined without writing a response -> falls through to fallback/rethrow
    const seen: string[] = [];

    @Catch()
    class ObserveOnlyFilter implements ExceptionFilter {
      catch(err: unknown) {
        seen.push((err as Error).message);
        return undefined;
      }
    }

    @Controller('/filter-pass')
    class FilterPassCtrl {
      @Get('/boom')
      @UseFilter(ObserveOnlyFilter)
      boom() {
        throw new Error('real-boom');
      }

      @Get('/async-boom')
      @UseFilter(
        new (class implements ExceptionFilter {
          async catch(err: unknown) {
            seen.push(`async:${(err as Error).message}`);
            return undefined;
          }
        })(),
      )
      async asyncBoom() {
        throw new Error('async-real-boom');
      }
    }

    const mock2 = createMockApp();
    registerControllers(mock2.app, [FilterPassCtrl]);

    const c1 = createMockCtx();
    assert.throws(
      () => mock2.dispatch('GET', '/filter-pass/boom', c1.ctx),
      (err: unknown) => err instanceof Error && err.message === 'real-boom',
    );

    const c2 = createMockCtx();
    await assert.rejects(
      async () => mock2.dispatch('GET', '/filter-pass/async-boom', c2.ctx),
      (err: unknown) => err instanceof Error && err.message === 'async-real-boom',
    );
    assert.deepEqual(seen, ['real-boom', 'async:async-real-boom']);
  });

  it('blocks prototype-chain keys across @Param, @Query, and @Body (H-5) and preserves SuppressedError on disposal failure (C-4)', () => {
    @Controller('/sec-keys')
    class SecKeysCtrl {
      @Post('/:toString')
      echo(
        @Param('toString') pProto: unknown,
        @Query('constructor') qCtor: unknown,
        @Body('__proto__') bProto: unknown,
        @Param('id') id: unknown,
      ) {
        return { pProto, qCtor, bProto, id };
      }

      @Get('/param-proto/:p')
      singleParamProto(@Param('toString') val: unknown) {
        return { val };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [SecKeysCtrl]);

    const c1 = createMockCtx({
      method: 'POST',
      params: { id: '42' },
      query: { q: '1' },
      body: JSON.parse('{"__proto__":{"admin":true}}'),
    });
    mock.dispatch('POST', '/sec-keys/:toString', c1.ctx);
    assert.deepEqual(c1.res.body, {
      pProto: undefined,
      qCtor: undefined,
      bProto: undefined,
      id: '42',
    });

    const c2 = createMockCtx({ params: { p: 'x' } });
    mock.dispatch('GET', '/sec-keys/param-proto/:p', c2.ctx);
    assert.deepEqual(c2.res.body, { val: undefined });

    // SuppressedError preservation when route throws AND OnRequestEnd throws
    @Service({ scope: 'request' })
    class BrokenDisposable {
      onRequestEnd() {
        throw new Error('cleanup-boom');
      }
    }

    @Controller('/dispose-err')
    class DisposeErrCtrl {
      static readonly inject = [BrokenDisposable] as const;
      constructor(private readonly res: BrokenDisposable) {}

      @Get('/fail')
      fail() {
        void this.res;
        throw new Error('route-boom');
      }
    }

    const mock3 = createMockApp();
    registerControllers(mock3.app, [DisposeErrCtrl], { providers: [BrokenDisposable] });
    const c3 = createMockCtx();
    assert.throws(
      () => mock3.dispatch('GET', '/dispose-err/fail', c3.ctx),
      (err: unknown) =>
        typeof SuppressedError === 'function'
          ? err instanceof SuppressedError &&
            (err.error as Error).message === 'cleanup-boom' &&
            (err.suppressed as Error).message === 'route-boom'
          : err instanceof Error,
    );
  });

  it('defers compact slot allocation past rejected guards and validators (H-2)', async () => {
    let reqInstantiations = 0;

    @Service({ scope: 'request' })
    class ExpensiveReqService {
      constructor() {
        reqInstantiations++;
      }
      onRequestEnd() {}
    }

    @Controller('/h2-defer')
    class H2DeferCtrl {
      static readonly inject = [ExpensiveReqService] as const;
      constructor(private readonly svc: ExpensiveReqService) {}

      @Get('/guarded')
      @UseGuard((g) => g.get('x-allow') === '1')
      guarded() {
        return { ok: true, svc: this.svc };
      }
    }

    const mock = createMockApp();
    registerControllers(mock.app, [H2DeferCtrl], { providers: [ExpensiveReqService] });

    const denied = createMockCtx();
    await mock.dispatch('GET', '/h2-defer/guarded', denied.ctx);
    assert.equal(denied.res.status, 403);
    assert.equal(reqInstantiations, 0);

    const allowed = createMockCtx({ headersMap: { 'x-allow': '1' } });
    await mock.dispatch('GET', '/h2-defer/guarded', allowed.ctx);
    assert.equal(allowed.res.status, 200);
    assert.equal(reqInstantiations, 1);
  });
});



