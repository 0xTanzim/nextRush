import { CONTAINER, OnRequestEnd, Service } from '@nextrush/di';
import { describe, expect, it } from 'vitest';
import {
  All,
  Body,
  Catch,
  ClassError,
  Controller,
  Ctx,
  Delete,
  Deprecated,
  Endpoint,
  Get,
  GuardForbiddenError,
  Head,
  Header,
  HttpCode,
  Module,
  Options,
  Param,
  Patch,
  Post,
  Put,
  Query,
  ROUTE_CONTEXT,
  Redirect,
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
  validated,
  type AppLike,
  type CanActivate,
  type ExceptionFilter,
  type GuardContext,
  type Interceptor,
  type RouteContext,
  type RouteHandler,
  type StandardSchemaV1,
} from '../index.js';

function createRouterHarness() {
  const routes = new Map<string, RouteHandler>();
  const app: AppLike = {
    route(m, p, h) {
      routes.set(`${String(m)} ${String(p)}`, h as unknown as RouteHandler);
    },
  };
  return { app, routes };
}

function makeCtx(overrides: Partial<RouteContext> = {}): RouteContext & {
  sentStatus: number;
  sentBody: unknown;
  sentHeaders: Record<string, string>;
} {
  const sentHeaders: Record<string, string> = {};
  const ctx: RouteContext & {
    sentStatus: number;
    sentBody: unknown;
    sentHeaders: Record<string, string>;
  } = {
    method: 'GET',
    path: '/',
    url: 'http://localhost/',
    params: {},
    query: {},
    headers: {},
    state: {},
    responded: false,
    status: 200,
    sentStatus: 200,
    sentBody: undefined,
    sentHeaders,
    set(name: string, value: string) {
      sentHeaders[name.toLowerCase()] = value;
      return this;
    },
    json(data: unknown, status?: number) {
      this.responded = true;
      this.sentStatus = status ?? this.status;
      this.status = this.sentStatus;
      this.sentBody = data;
      return data;
    },
    send(data?: unknown, status?: number) {
      this.responded = true;
      this.sentStatus = status ?? this.status;
      this.status = this.sentStatus;
      this.sentBody = data;
      return data;
    },
    redirect(url: string, status = 302) {
      this.responded = true;
      this.sentStatus = status;
      this.status = status;
      this.set('location', url);
      return url;
    },
    ...overrides,
  };
  return ctx;
}

function makeSchema<T>(
  fn: (v: unknown) => { value: T } | { issues: Array<{ message: string; path?: unknown[] }> },
  asyncMode = false,
): StandardSchemaV1<unknown, T> {
  return {
    '~standard': {
      version: 1,
      vendor: 'cov',
      validate(val: unknown) {
        const res = fn(val);
        return asyncMode ? Promise.resolve(res as never) : (res as never);
      },
    },
  };
}

describe('@nextrush/class comprehensive branch & pipeline coverage', () => {
  it('covers LazyGuardContext getters & header fallback without ctx.get', async () => {
    const { app, routes } = createRouterHarness();
    let captured: Record<string, unknown> = {};

    @Controller('/guard-ctx')
    class GuardCtxController {
      @UseGuard((g: GuardContext) => {
        captured = {
          method: g.method,
          path: g.path,
          url: g.url,
          params: g.params,
          query: g.query,
          headers: g.headers,
          body: g.body,
          state: g.state,
          single: g.get('x-single'),
          arr: g.get('x-arr'),
          missing: g.get('x-none'),
        };
        return true;
      })
      @Get('/:id')
      read() {
        return { ok: true };
      }
    }

    registerControllers(app, [GuardCtxController]);
    const h = routes.get('GET /guard-ctx/:id')!;
    const ctx = makeCtx({
      path: '/guard-ctx/1',
      params: { id: '1' },
      query: { q: 'hi' },
      headers: { 'x-single': 's1', 'x-arr': ['a1', 'a2'] },
      body: { b: 1 },
    });
    await h(ctx);
    expect(captured).toMatchObject({
      method: 'GET',
      path: '/guard-ctx/1',
      url: 'http://localhost/',
      single: 's1',
      arr: 'a1',
      missing: undefined,
    });

    // Guard with explicit ctx.get
    const ctxWithGet = makeCtx({
      get(n) {
        return n === 'x-custom' ? 'via-get' : undefined;
      },
    });
    @Controller('/guard-get')
    class GuardGetCtrl {
      @UseGuard((g) => g.get('x-custom') === 'via-get')
      @Get()
      ping() {
        return 'ok';
      }
    }
    registerControllers(app, [GuardGetCtrl]);
    const hGet = routes.get('GET /guard-get')!;
    await hGet(ctxWithGet);
    expect(ctxWithGet.sentBody).toBe('ok');
  });

  it('covers validation fast paths (query, params, multi-target sync & async resume, errors)', async () => {
    const { app, routes } = createRouterHarness();

    const qSync = makeSchema((v) =>
      v && typeof (v as Record<string, unknown>).page === 'string'
        ? { value: { page: Number((v as Record<string, unknown>).page) } }
        : { issues: [{ message: 'bad query', path: [{ key: 'page' }] }] },
    );
    const qAsync = makeSchema((v) =>
      v && (v as Record<string, unknown>).ok === '1'
        ? { value: { ok: true } }
        : { issues: [{ message: 'bad async query', path: ['ok'] }] },
      true,
    );
    const pSync = makeSchema((v) =>
      v && (v as Record<string, unknown>).id === '42'
        ? { value: { id: 42 } }
        : { issues: [{ message: 'bad id' }] },
    );
    const pAsync = makeSchema((v) =>
      v && (v as Record<string, unknown>).id === '7'
        ? { value: { id: 7 } }
        : { issues: [{ message: 'bad async id' }] },
      true,
    );
    const bAsync = makeSchema((v) =>
      v && (v as Record<string, unknown>).name === 'ok'
        ? { value: { name: 'COERCED' } }
        : { issues: [{ message: 'bad body' }] },
      true,
    );

    @Controller('/val')
    class ValidationController {
      @Get('/q-sync')
      @Validate({ query: qSync })
      qSyncHandler(@Validated('query') q: unknown, @Validated() bag: unknown) {
        return { q, bag };
      }

      @Get('/q-async')
      @Validate({ query: qAsync })
      qAsyncHandler(@Ctx() ctx: RouteContext) {
        return validated(ctx);
      }

      @Get('/p-sync/:id')
      @Validate({ params: pSync })
      pSyncHandler(@Validated('params') p: unknown) {
        return p;
      }

      @Get('/p-async/:id')
      @Validate({ params: pAsync })
      pAsyncHandler(@Validated('params') p: unknown) {
        return p;
      }

      @Post('/multi-rb/:id')
      @Validate({ body: bAsync, query: qSync, params: pSync })
      multiRb(@Validated() bag: unknown, @Body() body: unknown) {
        return { bag, body };
      }

      @Post('/multi-q/:id')
      @Validate({ query: qAsync, params: pAsync })
      multiQ(@Validated() bag: unknown) {
        return bag;
      }

      @Post('/multi-p/:id')
      @Validate({ query: qSync, params: pAsync })
      multiP(@Validated() bag: unknown) {
        return bag;
      }
    }

    registerControllers(app, [ValidationController]);

    // Empty validated()
    expect(validated(makeCtx())).toEqual({ body: undefined, query: undefined, params: undefined });

    // Query sync pass & short-circuit fail
    const cQs = makeCtx({ query: { page: '3' } });
    await routes.get('GET /val/q-sync')!(cQs);
    expect(cQs.sentBody).toEqual({
      q: { page: 3 },
      bag: { body: undefined, query: { page: 3 }, params: undefined },
    });
    const cQsFail = makeCtx({ query: {} });
    await routes.get('GET /val/q-sync')!(cQsFail);
    expect(cQsFail.sentStatus).toBe(400);

    // Query async pass & fail
    const cQa = makeCtx({ query: { ok: '1' } });
    await routes.get('GET /val/q-async')!(cQa);
    expect(cQa.sentBody).toEqual({ body: undefined, query: { ok: true }, params: undefined });
    const cQaFail = makeCtx({ query: { ok: '0' } });
    await routes.get('GET /val/q-async')!(cQaFail);
    expect(cQaFail.sentStatus).toBe(400);

    // Params sync & async pass & fail
    const cPs = makeCtx({ params: { id: '42' } });
    await routes.get('GET /val/p-sync/:id')!(cPs);
    expect(cPs.sentBody).toEqual({ id: 42 });
    const cPsFail = makeCtx({ params: { id: '0' } });
    await routes.get('GET /val/p-sync/:id')!(cPsFail);
    expect(cPsFail.sentStatus).toBe(400);

    const cPa = makeCtx({ params: { id: '7' } });
    await routes.get('GET /val/p-async/:id')!(cPa);
    expect(cPa.sentBody).toEqual({ id: 7 });
    const cPaFail = makeCtx({ params: { id: '0' } });
    await routes.get('GET /val/p-async/:id')!(cPaFail);
    expect(cPaFail.sentStatus).toBe(400);

    // Multi-target readBody + async body + query + params (coercion + assignCtxBody getter fallback!)
    const getterOnlyCtx = makeCtx({
      params: { id: '42' },
      query: { page: '5' },
      readBody: async () => ({ name: 'ok' }),
    });
    Object.defineProperty(getterOnlyCtx, 'body', {
      get() {
        return undefined;
      },
      configurable: false,
    });
    await routes.get('POST /val/multi-rb/:id')!(getterOnlyCtx);
    expect((getterOnlyCtx.sentBody as { bag: { body: unknown } }).bag.body).toEqual({ name: 'COERCED' });

    // Multi-target failure on readBody -> query/params stages
    const multiFailBody = makeCtx({ params: { id: '42' }, query: { page: '5' }, body: { name: 'bad' } });
    await routes.get('POST /val/multi-rb/:id')!(multiFailBody);
    expect(multiFailBody.sentStatus).toBe(400);

    const multiQOk = makeCtx({ params: { id: '7' }, query: { ok: '1' } });
    await routes.get('POST /val/multi-q/:id')!(multiQOk);
    expect(multiQOk.sentBody).toEqual({ body: undefined, query: { ok: true }, params: { id: 7 } });

    const multiPOk = makeCtx({ params: { id: '7' }, query: { page: '2' } });
    await routes.get('POST /val/multi-p/:id')!(multiPOk);
    expect(multiPOk.sentBody).toEqual({ body: undefined, query: { page: 2 }, params: { id: 7 } });

    // Validation errors on construction
    expect(() => Validate({} as never)).toThrow();
    class BadStatusCtrl {
      m() {}
    }
    defineController({
      target: BadStatusCtrl,
      routes: [{ method: 'GET', path: '/bad-st', handler: 'm', validate: qSync, validateOptions: { errorStatus: 200 } }],
    });
    expect(() => registerControllers(app, [BadStatusCtrl])).toThrow();
  });

  it('covers parameter invoker (all arities 0..5+, whole objects, custom param, lazy readBody + body keys)', async () => {
    const { app, routes } = createRouterHarness();
    const UserDecor = createParamDecorator<{ prefix: string } | undefined>((data, ctx) => {
      return `${data?.prefix ?? ''}${String(ctx.state.user ?? 'anon')}`;
    });

    @Controller('/params')
    class ParamsController {
      @Get('/zero')
      zero() {
        return { zero: true };
      }

      @Get('/all-p/:id')
      allP(@Param() p: unknown) {
        return p;
      }

      @Get('/all-q')
      allQ(@Query() q: unknown) {
        return q;
      }

      @Get('/hdr')
      allH(@Header() all: unknown, @Header('x-token') single?: string) {
        return { all, single };
      }

      @Get('/custom')
      custom(@UserDecor({ prefix: 'u:' }) u: string) {
        return { u };
      }

      @Get('/three/:id')
      three(@Param('id') id: string, @Query('q') q: string, @Header('x-k') hk: string) {
        return { id, q, hk };
      }

      @Get('/five/:a')
      five(
        @Param('a') a: string,
        @Query('b') b: string,
        @Header('x-c') c: string,
        @Ctx() ctx: RouteContext,
        @UserDecor() u: string,
      ) {
        return { a, b, c, m: ctx.method, u };
      }

      @Post('/body-key')
      bodyKey(@Body('name') name: unknown) {
        return { name };
      }

      @Post('/body-3/:id')
      body3(@Param('id') id: string, @Body('__proto__') bad: unknown, @Body() full: unknown) {
        return { id, bad, full };
      }

      @Post('/body-async-multi/:id')
      bodyAsyncMulti(
        @Param('id') id: string,
        @Query('q') q: string,
        @Header('x-h') h: string,
        @Body('x') x: unknown,
        @Body('y') y: unknown,
      ) {
        return { id, q, h, x, y };
      }
    }

    registerControllers(app, [ParamsController]);

    const c0 = makeCtx();
    await routes.get('GET /params/zero')!(c0);
    expect(c0.sentBody).toEqual({ zero: true });

    const cAllP = makeCtx({ params: { id: '9' } });
    await routes.get('GET /params/all-p/:id')!(cAllP);
    expect(cAllP.sentBody).toEqual({ id: '9' });

    const cAllQ = makeCtx({ query: { k: 'v' } });
    await routes.get('GET /params/all-q')!(cAllQ);
    expect(cAllQ.sentBody).toEqual({ k: 'v' });

    const cHdr = makeCtx({ headers: { 'x-token': 'tok' } });
    await routes.get('GET /params/hdr')!(cHdr);
    expect(cHdr.sentBody).toEqual({ all: { 'x-token': 'tok' }, single: 'tok' });

    const cCust = makeCtx({ state: { user: 'ada' } });
    await routes.get('GET /params/custom')!(cCust);
    expect(cCust.sentBody).toEqual({ u: 'u:ada' });

    const c3 = makeCtx({ params: { id: '1' }, query: { q: '2' }, headers: { 'x-k': '3' } });
    await routes.get('GET /params/three/:id')!(c3);
    expect(c3.sentBody).toEqual({ id: '1', q: '2', hk: '3' });

    const c5 = makeCtx({ params: { a: 'A' }, query: { b: 'B' }, headers: { 'x-c': 'C' } });
    await routes.get('GET /params/five/:a')!(c5);
    expect(c5.sentBody).toEqual({ a: 'A', b: 'B', c: 'C', m: 'GET', u: 'anon' });

    const cBkAsync = makeCtx({ readBody: async () => ({ name: 'lazy-name' }) });
    await routes.get('POST /params/body-key')!(cBkAsync);
    expect(cBkAsync.sentBody).toEqual({ name: 'lazy-name' });

    const cBkEmpty = makeCtx({});
    await routes.get('POST /params/body-key')!(cBkEmpty);
    expect(cBkEmpty.sentBody).toEqual({ name: undefined });

    const cB3 = makeCtx({ params: { id: '3' }, body: { ok: true } });
    await routes.get('POST /params/body-3/:id')!(cB3);
    expect(cB3.sentBody).toEqual({ id: '3', bad: undefined, full: { ok: true } });

    const cBam = makeCtx({
      params: { id: '4' },
      query: { q: '5' },
      headers: { 'x-h': '6' },
      readBody: async () => ({ x: 10, y: 20 }),
    });
    await routes.get('POST /params/body-async-multi/:id')!(cBam);
    expect(cBam.sentBody).toEqual({ id: '4', q: '5', h: '6', x: 10, y: 20 });

    expect(() => createParamDecorator('not-a-fn' as never)).toThrow(ClassError);
  });

  it('covers guards, 1..3+ interceptors (object/singleton/request), filters, @HttpCode, @Redirect, @SetHeader, FULL slot disposers & Response headers', async () => {
    const { app, routes } = createRouterHarness();
    const events: string[] = [];

    @Service({ scope: 'request' })
    class ReqGuardSvc implements CanActivate, OnRequestEnd {
      disposed = false;
      canActivate(ctx: GuardContext) {
        return Promise.resolve(ctx.get('x-allow') === '1');
      }
      onRequestEnd() {
        this.disposed = true;
        events.push('guard-disposed');
      }
    }

    @Service({ scope: 'request' })
    class ReqIcSvc implements Interceptor {
      intercept(_ctx: RouteContext, next: () => unknown) {
        return next();
      }
    }

    @Service({ scope: 'request' })
    @Catch(GuardForbiddenError)
    class ReqFilter implements ExceptionFilter {
      catch(_err: unknown, ctx: RouteContext) {
        return ctx.json({ filtered: true }, 403);
      }
    }

    const fnIc: Interceptor = {
      intercept(_ctx, next) {
        return next();
      },
    };
    const objGuard: CanActivate = {
      canActivate() {
        return true;
      },
    };
    const objFilter: ExceptionFilter = {
      catch(err) {
        return { recovered: (err as Error).message };
      },
    };

    class CustomErr extends Error {}
    @Catch(CustomErr)
    class AsyncNullFilter implements ExceptionFilter {
      async catch() {
        await Promise.resolve();
        return undefined; // falls through!
      }
    }

    @Catch()
    class FallbackFilter implements ExceptionFilter {
      catch(err: unknown, ctx: RouteContext) {
        return ctx.json({ fallback: (err as Error).message }, 500);
      }
    }

    @Controller('/full')
    @Tags('t1')
    @Deprecated()
    @Summary('full summary')
    @Endpoint({ description: 'full desc' })
    class FullController {
      static readonly inject = [CONTAINER, ROUTE_CONTEXT] as const;
      constructor(public ctr: unknown, public rctx: RouteContext) {}

      @Get('/1-ic')
      @UseInterceptor(fnIc)
      @HttpCode(201)
      @SetHeader('x-h1', 'v1')
      oneIc() {
        return { ok: true };
      }

      @Get('/2-ic')
      @UseInterceptor(fnIc, (_c, next) => next())
      @Redirect('/dest', 301)
      twoIc(@Query('dyn') dyn?: string) {
        return dyn ? { url: '/override', status: 307 } : undefined;
      }

      @Get('/3-ic-req')
      @UseGuard(objGuard, ReqGuardSvc, async () => true)
      @UseInterceptor(ReqIcSvc, fnIc, (_c, next) => next())
      @UseMiddleware((_c, next) => next(), (_c, next) => next())
      @UseFilter(ReqFilter)
      threeIc() {
        return { ctxPath: this.rctx.path };
      }

      @All('/async-err-filter')
      @UseFilter(AsyncNullFilter, FallbackFilter)
      async asyncErr(@Query('mode') mode?: string) {
        if (mode === 'val') throw new ValidationError('body', [{ message: 'v' }]);
        if (mode === 'throw-sync') throw new CustomErr('custom');
        await Promise.resolve();
        throw new CustomErr('async-custom');
      }

      @Put('/put-obj-filter')
      @UseFilter(objFilter)
      putObjFilter() {
        throw new Error('boom');
      }

      @Delete('/status-async')
      @HttpCode(202)
      async delStatusAsync() {
        await Promise.resolve();
        return { accepted: true };
      }

      @Patch('/status-prim')
      @HttpCode(204)
      patchPrim() {
        return undefined;
      }

      @Head('/hdr-response')
      @SetHeader('x-custom', 'yes')
      headResp() {
        return new Response('ok', { status: 200 });
      }

      @Options('/stream-or-fn')
      @HttpCode(201)
      optFn() {
        return Promise.resolve('string-res');
      }
    }

    @Module({
      controllers: [FullController],
      providers: [ReqGuardSvc, ReqIcSvc, ReqFilter, AsyncNullFilter, FallbackFilter],
    })
    class FullModule {}

    registerModule(app, FullModule, { shortCircuitErrors: false });

    const c1 = makeCtx();
    await routes.get('GET /full/1-ic')!(c1);
    expect(c1.sentStatus).toBe(201);
    expect(c1.sentHeaders['x-h1']).toBe('v1');

    const c2Static = makeCtx();
    await routes.get('GET /full/2-ic')!(c2Static);
    expect(c2Static.sentStatus).toBe(301);
    expect(c2Static.sentHeaders.location).toBe('/dest');

    const c2Dyn = makeCtx({ query: { dyn: '1' } });
    await routes.get('GET /full/2-ic')!(c2Dyn);
    expect(c2Dyn.sentStatus).toBe(307);
    expect(c2Dyn.sentHeaders.location).toBe('/override');

    const c3Allow = makeCtx({ path: '/full/3-ic-req', get: (n) => (n === 'x-allow' ? '1' : undefined) });
    await routes.get('GET /full/3-ic-req')!(c3Allow);
    expect(c3Allow.sentBody).toEqual({ ctxPath: '/full/3-ic-req' });
    expect(events).toContain('guard-disposed');

    const c3Deny = makeCtx({ get: () => '0' });
    await routes.get('GET /full/3-ic-req')!(c3Deny);
    expect(c3Deny.sentStatus).toBe(403);
    expect(c3Deny.sentBody).toEqual({ filtered: true });

    const cAsyncErr = makeCtx({ query: { mode: 'throw-sync' } });
    await routes.get('ALL /full/async-err-filter')!(cAsyncErr);
    expect(cAsyncErr.sentStatus).toBe(500);

    const cAsyncReject = makeCtx({});
    await routes.get('ALL /full/async-err-filter')!(cAsyncReject);
    expect(cAsyncReject.sentStatus).toBe(500);

    const cPut = makeCtx({});
    await routes.get('PUT /full/put-obj-filter')!(cPut);
    expect(cPut.sentBody).toEqual({ recovered: 'boom' });

    const cDel = makeCtx({});
    await routes.get('DELETE /full/status-async')!(cDel);
    expect(cDel.sentStatus).toBe(202);
    expect(cDel.sentBody).toEqual({ accepted: true });

    const cPatch = makeCtx({});
    await routes.get('PATCH /full/status-prim')!(cPatch);
    expect(cPatch.status).toBe(204);

    const cHead = makeCtx({});
    await routes.get('HEAD /full/hdr-response')!(cHead);
    expect(cHead.status).toBe(200);

    const cOpt = makeCtx({});
    await routes.get('OPTIONS /full/stream-or-fn')!(cOpt);
    expect(cOpt.sentStatus).toBe(201);
  });

  it('covers async disposeSlots (waitDisposeAndReturn, waitDisposeAndThrow, awaitAndDispose, settleAsyncWithDispose, settleAsyncWithErrorAndDispose)', async () => {
    const { app, routes } = createRouterHarness();

    @Service({ scope: 'request' })
    class AsyncDisposerSvc implements OnRequestEnd {
      mode: 'clean' | 'reject' = 'clean';
      async onRequestEnd() {
        await Promise.resolve();
        if (this.mode === 'reject') {
          throw new Error('async-disposer-fail');
        }
      }
    }

    @Catch(Error)
    class AsyncHandleErrFilter implements ExceptionFilter {
      async catch(err: unknown) {
        await Promise.resolve();
        return { caughtAsync: (err as Error).message };
      }
    }

    @Controller('/disp-async')
    class DispAsyncCtrl {
      static readonly inject = [AsyncDisposerSvc] as const;
      constructor(public d: AsyncDisposerSvc) {}

      @Get('/sync')
      sync(@Query('fail') fail?: string, @Query('rejectDisp') rd?: string) {
        if (rd === '1') this.d.mode = 'reject';
        if (fail === '1') throw new Error('sync-handler-fail');
        return { ok: true };
      }

      @Get('/async')
      async asyncHandler(@Query('fail') fail?: string, @Query('rejectDisp') rd?: string) {
        if (rd === '1') this.d.mode = 'reject';
        await Promise.resolve();
        if (fail === '1') throw new Error('async-handler-fail');
        return { ok: 'async' };
      }

      @Get('/filtered')
      @UseFilter(AsyncHandleErrFilter)
      filtered(@Query('sync') s?: string) {
        if (s === '1') throw new Error('sync-filtered');
        return Promise.reject(new Error('async-filtered'));
      }
    }

    registerControllers(app, [DispAsyncCtrl], { providers: [AsyncDisposerSvc, AsyncHandleErrFilter] });

    // Unfiltered sync clean + async disposer clean (waitDisposeAndReturn)
    const okSync = makeCtx({});
    await routes.get('GET /disp-async/sync')!(okSync);
    expect(okSync.sentBody).toEqual({ ok: true });

    // Unfiltered sync throw + async disposer reject (waitDisposeAndThrow)
    await expect(
      routes.get('GET /disp-async/sync')!(makeCtx({ query: { fail: '1', rejectDisp: '1' } })),
    ).rejects.toThrow();

    // Unfiltered async clean + async disposer clean (settleAsyncWithDispose)
    const okAsync = makeCtx({});
    await routes.get('GET /disp-async/async')!(okAsync);
    expect(okAsync.sentBody).toEqual({ ok: 'async' });

    // Unfiltered async throw + async disposer reject (settleAsyncWithDispose catch+finally)
    await expect(
      routes.get('GET /disp-async/async')!(makeCtx({ query: { fail: '1', rejectDisp: '1' } })),
    ).rejects.toThrow();

    // Filtered sync throw -> async filter -> async disposer (awaitAndDispose)
    const fSync = makeCtx({ query: { sync: '1' } });
    await routes.get('GET /disp-async/filtered')!(fSync);
    expect(fSync.sentBody).toEqual({ caughtAsync: 'sync-filtered' });

    // Filtered async reject -> async filter -> async disposer (settleAsyncWithErrorAndDispose)
    const fAsync = makeCtx({});
    await routes.get('GET /disp-async/filtered')!(fAsync);
    expect(fAsync.sentBody).toEqual({ caughtAsync: 'async-filtered' });
  });

  it('covers Stage 3 decorator paths, deferred/non-deferred slot plans, all response-settler & param-invoker matrices', async () => {
    const { app, routes } = createRouterHarness();

    // 1. Stage 3 decorators & invalid-target throws
    expect(() => Controller()({} as never)).toThrow(ClassError);
    expect(() => Controller()((class {}) as never, { kind: 'method', name: 'x' } as never)).toThrow(ClassError);
    expect(() => Catch()({} as never)).toThrow(ClassError);
    expect(() => Catch()((class {}) as never, { kind: 'field', name: 'x' } as never)).toThrow(ClassError);
    expect(() => Module({})({} as never)).toThrow(ClassError);
    expect(() => Module({})((class {}) as never, { kind: 'field', name: 'x' } as never)).toThrow(ClassError);
    expect(() => Param('id')({}, undefined as never, 0)).toThrow(ClassError);
    expect(() => createParamDecorator(() => 1)()({}, undefined as never, 0)).toThrow(ClassError);

    class Stage3Ctrl {
      doGet() {
        return { s3: true };
      }
      doGuard() {
        return { g: true };
      }
    }
    const meta3: Record<PropertyKey, unknown> = {};
    const methodCtx = { kind: 'method' as const, name: 'doGet', metadata: meta3 };
    Get('/s3')(Stage3Ctrl.prototype.doGet, methodCtx);
    HttpCode(201)(Stage3Ctrl.prototype.doGet, methodCtx);
    SetHeader('x-s3', '1')(Stage3Ctrl.prototype.doGet, methodCtx);
    Redirect('/r')(Stage3Ctrl.prototype.doGet, methodCtx);
    Validate(makeSchema((v) => ({ value: v })))(Stage3Ctrl.prototype.doGet, methodCtx);
    Endpoint({ summary: 's', tags: ['a', 'b'] })(Stage3Ctrl.prototype.doGet, methodCtx);
    Endpoint({ tags: ['b', 'c'], description: 'd' })(Stage3Ctrl.prototype.doGet, methodCtx);
    UseGuard(() => true)(Stage3Ctrl.prototype.doGet, methodCtx);
    UseInterceptor((_c, n) => n())(Stage3Ctrl.prototype.doGet, methodCtx);
    UseMiddleware((_c, n) => n())(Stage3Ctrl.prototype.doGet, methodCtx);
    UseFilter({ catch: () => undefined })(Stage3Ctrl.prototype.doGet, methodCtx);
    Controller('/s3-base')(Stage3Ctrl, { kind: 'class', name: 'Stage3Ctrl', metadata: meta3 });
    UseGuard(() => true)(Stage3Ctrl, { kind: 'class', name: 'Stage3Ctrl', metadata: meta3 });
    UseInterceptor((_c, n) => n())(Stage3Ctrl, { kind: 'class', name: 'Stage3Ctrl', metadata: meta3 });
    UseMiddleware((_c, n) => n())(Stage3Ctrl, { kind: 'class', name: 'Stage3Ctrl', metadata: meta3 });
    UseFilter({ catch: () => undefined })(Stage3Ctrl, { kind: 'class', name: 'Stage3Ctrl', metadata: meta3 });
    registerControllers(app, [Stage3Ctrl]);
    expect(routes.has('GET /s3-base/s3')).toBe(true);

    // 2. Response settler types + Redirect fallback + 2-interceptor singleton/fn matrix
    @Service()
    class SingletonIc implements Interceptor {
      intercept(_c: RouteContext, n: () => unknown) {
        return n();
      }
    }
    @Service()
    @Catch(Error)
    class SingletonFilter implements ExceptionFilter {
      catch(e: unknown) {
        return { singleErr: (e as Error).message };
      }
    }
    @Service({ scope: 'request' })
    class ReqNode {
      id = 'rn';
    }
    @Service({ scope: 'request' })
    class ReqNodeDisp implements OnRequestEnd {
      onRequestEnd() {}
    }

    @Controller('/mat')
    class MatrixCtrl {
      static readonly inject = [ReqNode] as const;
      constructor(public node: ReqNode) {}

      @Get('/num')
      num() {
        return 42;
      }

      @Get('/resp')
      resp() {
        return new Response('raw', { status: 202 });
      }

      @Get('/async-arr')
      asyncArr() {
        return Promise.resolve([1, 2]);
      }

      @Get('/status-resp')
      @HttpCode(201)
      statusResp() {
        return new Response('r', { status: 201 });
      }

      @Get('/status-arr')
      @HttpCode(201)
      statusArr() {
        return [1, 2];
      }

      @Get('/err-num')
      @UseFilter(SingletonFilter)
      errNum() {
        return 7;
      }

      @Get('/err-undef')
      @UseFilter(SingletonFilter)
      errUndef() {
        return undefined;
      }

      @Get('/err-resp')
      @UseFilter(SingletonFilter)
      errResp() {
        return new Response('e');
      }

      @Get('/redir-fallback')
      @Redirect('/fb', 303)
      redirFallback() {
        return undefined;
      }

      @Get('/ic-s-s')
      @UseInterceptor(SingletonIc, SingletonIc)
      icSS() {
        return { ic: 'ss' };
      }

      @Get('/ic-s-f')
      @UseInterceptor(SingletonIc, (_c, n) => n())
      icSF() {
        return { ic: 'sf' };
      }

      @Get('/ic-f-s')
      @UseInterceptor((_c, n) => n(), SingletonIc)
      icFS() {
        return { ic: 'fs' };
      }
    }

    // Deferred compact routes (guard + shared req node, with & without disposer, with & without filter)
    @Controller('/def')
    class DeferredCtrl {
      static readonly inject = [ReqNode, ReqNode] as const;
      constructor(public a: ReqNode, public b: ReqNode) {}

      @Get('/no-disp')
      @UseGuard(() => true)
      noDisp() {
        return { ok: this.a === this.b };
      }

      @Get('/no-disp-st')
      @UseGuard(() => true)
      @HttpCode(201)
      noDispSt() {
        return Promise.resolve({ st: 201 });
      }

      @Get('/with-mw')
      @UseMiddleware((_c, n) => n())
      withMw(@Param('x') _x?: string) {
        return { mw: true };
      }

      @Get('/with-mw-filt')
      @UseMiddleware((_c, n) => n())
      @UseFilter(SingletonFilter)
      withMwFilt() {
        throw new Error('mwf');
      }
    }

    @Controller('/def-disp')
    class DeferredDispCtrl {
      static readonly inject = [ReqNodeDisp, ReqNodeDisp] as const;
      constructor(public d1: ReqNodeDisp, public d2: ReqNodeDisp) {}

      @Get('/ok')
      @UseGuard(() => true)
      @UseFilter(SingletonFilter)
      ok() {
        return { disp: this.d1 === this.d2 };
      }

      @Get('/st')
      @UseGuard(() => true)
      @HttpCode(201)
      st(@Query('boom') boom?: string) {
        if (boom === '1') throw new Error('unfiltered-sync');
        return { st: true };
      }
    }

    // Request-scoped arities & FULL slot table with filters & without disposers
    @Controller('/req-arity')
    class ReqArityCtrl {
      static readonly inject = [ReqNode] as const;
      constructor(public node: ReqNode) {}

      @Get('/p2/:id')
      p2(@Param('id') id: string, @Query('q') q: string) {
        return { id, q };
      }

      @Get('/p3/:id')
      p3(@Param('id') id: string, @Query('q') q: string, @Header('x-h') h: string) {
        return { id, q, h };
      }

      @Post('/b2/:id')
      b2(@Param('id') id: string, @Body() b: unknown) {
        return { id, b };
      }

      @Post('/b3/:id')
      b3(@Param('id') id: string, @Query('q') q: string, @Body('name') name: unknown) {
        return { id, q, name };
      }
    }

    // FULL slot table WITHOUT disposer + WITH filter
    @Controller('/full-nodisp')
    @UseFilter(SingletonFilter)
    class FullNoDispCtrl {
      static readonly inject = [CONTAINER, ReqNode] as const;
      constructor(public ctr: unknown, public n: ReqNode) {}

      @Get('/plain')
      plain() {
        return { fn: true };
      }
    }

    registerControllers(
      app,
      [MatrixCtrl, DeferredCtrl, DeferredDispCtrl, ReqArityCtrl, FullNoDispCtrl],
      { providers: [SingletonIc, SingletonFilter, ReqNode, ReqNodeDisp] },
    );

    await routes.get('GET /mat/num')!(makeCtx({}));
    await routes.get('GET /mat/resp')!(makeCtx({}));
    await routes.get('GET /mat/async-arr')!(makeCtx({}));
    await routes.get('GET /mat/status-resp')!(makeCtx({}));
    await routes.get('GET /mat/status-arr')!(makeCtx({}));
    await routes.get('GET /mat/err-num')!(makeCtx({}));
    await routes.get('GET /mat/err-undef')!(makeCtx({}));
    await routes.get('GET /mat/err-resp')!(makeCtx({}));

    const rf = makeCtx({ redirect: undefined });
    await routes.get('GET /mat/redir-fallback')!(rf);
    expect(rf.sentStatus).toBe(303);
    expect(rf.sentHeaders.location).toBe('/fb');

    await routes.get('GET /mat/ic-s-s')!(makeCtx({}));
    await routes.get('GET /mat/ic-s-f')!(makeCtx({}));
    await routes.get('GET /mat/ic-f-s')!(makeCtx({}));

    await routes.get('GET /def/no-disp')!(makeCtx({}));
    await routes.get('GET /def/no-disp-st')!(makeCtx({}));
    await routes.get('GET /def/with-mw')!(makeCtx({}));
    const mwfCtx = makeCtx({});
    await routes.get('GET /def/with-mw-filt')!(mwfCtx);
    expect(mwfCtx.sentBody).toEqual({ singleErr: 'mwf' });

    await routes.get('GET /def-disp/ok')!(makeCtx({}));
    await routes.get('GET /def-disp/st')!(makeCtx({}));
    expect(() => routes.get('GET /def-disp/st')!(makeCtx({ query: { boom: '1' } }))).toThrow(
      'unfiltered-sync',
    );

    await routes.get('GET /req-arity/p2/:id')!(makeCtx({ params: { id: '1' }, query: { q: '2' } }));
    await routes.get('GET /req-arity/p3/:id')!(
      makeCtx({ params: { id: '1' }, query: { q: '2' }, headers: { 'x-h': '3' } }),
    );
    await routes.get('POST /req-arity/b2/:id')!(
      makeCtx({ params: { id: '1' }, readBody: async () => ({ ok: 1 }) }),
    );
    await routes.get('POST /req-arity/b3/:id')!(
      makeCtx({ params: { id: '1' }, query: { q: '2' }, readBody: async () => ({ name: 'n' }) }),
    );
    await routes.get('GET /full-nodisp/plain')!(makeCtx({}));

    // App without .route() or .get() throws CLASS_UNSUPPORTED_APP
    expect(() => registerControllers({} as AppLike, [MatrixCtrl], { providers: [ReqNode] })).toThrow(
      ClassError,
    );
  });

  it('covers singleton/request buildFusedPlainHandler variants, multi-validators, request guards, and FULL/deferred combos', async () => {
    const { app, routes } = createRouterHarness();

    const bodySync = makeSchema((v) =>
      v && typeof (v as Record<string, unknown>).name === 'string'
        ? { value: { name: String((v as Record<string, unknown>).name).trim() } }
        : { issues: [{ message: 'bad body' }] },
    );
    const bodyAsync = makeSchema((v) =>
      v && (v as Record<string, unknown>).ok === true
        ? { value: { ok: true, coerced: 1 } }
        : { issues: [{ message: 'bad async body' }] },
      true,
    );
    const qSync = makeSchema((v) =>
      v && (v as Record<string, unknown>).q === '1'
        ? { value: { q: '1' } }
        : { issues: [{ message: 'bad q' }] },
    );
    const qAsync = makeSchema((v) =>
      v && (v as Record<string, unknown>).q === 'a'
        ? { value: { q: 'async' } }
        : { issues: [{ message: 'bad qa' }] },
      true,
    );
    const pSync = makeSchema((v) => ({ value: v }));

    @Service()
    class SingletonGuard implements CanActivate {
      canActivate(ctx: GuardContext) {
        return ctx.get('x-sg') !== 'no';
      }
    }
    @Service({ scope: 'request' })
    class AsyncReqGuard implements CanActivate {
      canActivate(ctx: GuardContext) {
        return Promise.resolve(ctx.get('x-rg') === '1');
      }
    }
    @Service()
    class SingletonIc implements Interceptor {
      intercept(_c: RouteContext, n: () => unknown) {
        return n();
      }
    }
    @Service({ scope: 'request' })
    class ReqIc implements Interceptor {
      intercept(_c: RouteContext, n: () => unknown) {
        return n();
      }
    }
    @Service()
    class SvcNode {
      n = 1;
    }
    @Service({ scope: 'request' })
    class ReqNode {
      n = 2;
    }

    // Singleton controller covering EVERY buildFusedPlainHandler fast path
    @Controller('/fused-s')
    class FusedSingletonCtrl {
      @Get('/ctx')
      fCtx(@Ctx() c: RouteContext) {
        return { p: c.path };
      }

      @Get('/qkey')
      fQKey(@Query('k') k: unknown, @Query('__proto__') bad?: unknown) {
        return { k, bad };
      }

      @Get('/qbad')
      fQBad(@Query('constructor') k: unknown) {
        return { k };
      }

      @Get('/pbad/:id')
      fPBad(@Param('__proto__') k: unknown) {
        return { k };
      }

      @Get('/qall')
      fQAll(@Query() q: unknown) {
        return q;
      }

      @Post('/body-async')
      @Validate(bodyAsync)
      fValAsync(@Validated('body') b: unknown) {
        return b;
      }

      @Post('/body-sync-rb')
      @Validate(bodySync)
      fValSyncRb(@Body() b: unknown) {
        return b;
      }

      @Post('/body-plain')
      fBodyPlain(@Body() b: unknown) {
        return b;
      }

      @Post('/body2-rb/:id')
      fBody2Rb(@Param('id') id: string, @Body() b: unknown) {
        return { id, b };
      }

      @Post('/body2-val/:id')
      @Validate(bodySync)
      fBody2Val(@Param('id') id: string, @Body() b: unknown) {
        return { id, b };
      }

      @Get('/responded')
      fResponded(@Ctx() c: RouteContext) {
        c.json({ direct: true });
        return { ignored: true };
      }

      @Post('/multi-sync-qasync/:id')
      @Validate({ body: bodySync, query: qAsync, params: pSync })
      fMultiBodySyncQAsync(@Validated() v: unknown) {
        return v;
      }

      @Post('/multi-all-sync')
      @Validate({ body: bodySync, query: qSync })
      fMultiAllSync(@Validated() v: unknown) {
        return v;
      }

      @Get('/stack-val')
      @Validate({ query: qSync })
      @Validate({ query: qAsync })
      fStackVal(@Validated('query') q: unknown) {
        return q;
      }
    }

    // Request-scoped controller hitting Tier 2 buildFusedPlainHandler & pipeline permutations
    @Controller('/fused-r')
    class FusedReqCtrl {
      static readonly inject = [ReqNode] as const;
      constructor(public r: ReqNode) {}

      @Get('/zero')
      zero() {
        return { r: this.r.n };
      }

      @Get('/p1/:id')
      p1(@Param('id') id: string) {
        return { id };
      }

      @Get('/ic-single')
      @UseInterceptor(SingletonIc)
      icSingle() {
        return { ok: 1 };
      }

      @Get('/ic-req')
      @UseInterceptor(ReqIc)
      icReq() {
        return { ok: 2 };
      }

      @Get('/g-single')
      @UseGuard(SingletonGuard)
      gSingle() {
        return { sg: true };
      }

      @Get('/g-req')
      @UseGuard(AsyncReqGuard)
      gReq() {
        return { rg: true };
      }

      @Get('/g-multi')
      @UseGuard(AsyncReqGuard, SingletonGuard)
      gMulti() {
        return { multi: true };
      }
    }

    // Full slot table WITHOUT disposer + @HttpCode(201) + no error boundary
    @Controller('/full-plain-st')
    class FullPlainStatusCtrl {
      static readonly inject = [CONTAINER, SvcNode] as const;
      constructor(public ctr: unknown, public s: SvcNode) {}

      @Get('/ok')
      @HttpCode(201)
      ok() {
        return Promise.resolve({ created: true });
      }
    }

    registerControllers(app, [FusedSingletonCtrl, FusedReqCtrl, FullPlainStatusCtrl], {
      providers: [SingletonGuard, AsyncReqGuard, SingletonIc, ReqIc, SvcNode, ReqNode],
    });

    await routes.get('GET /fused-s/ctx')!(makeCtx({ path: '/fused-s/ctx' }));
    await routes.get('GET /fused-s/qkey')!(makeCtx({ query: { k: 'v' } }));
    await routes.get('GET /fused-s/qbad')!(makeCtx({}));
    await routes.get('GET /fused-s/pbad/:id')!(makeCtx({ params: { id: '1' } }));
    await routes.get('GET /fused-s/qall')!(makeCtx({ query: { a: '1' } }));

    // Async body schema via readBody + ctx.body
    const ba1 = makeCtx({ readBody: async () => ({ ok: true }) });
    await routes.get('POST /fused-s/body-async')!(ba1);
    expect(ba1.sentBody).toEqual({ ok: true, coerced: 1 });
    const ba2 = makeCtx({ body: { ok: false } });
    await routes.get('POST /fused-s/body-async')!(ba2);
    expect(ba2.sentStatus).toBe(400);

    // Sync schema + async readBody (hits readAndValidateBodyAsync -> validateRawBody!)
    const bsr = makeCtx({ readBody: async () => ({ name: '  ada  ' }) });
    await routes.get('POST /fused-s/body-sync-rb')!(bsr);
    expect(bsr.sentBody).toEqual({ name: 'ada' });
    const bsrBad = makeCtx({ readBody: async () => ({}) });
    await routes.get('POST /fused-s/body-sync-rb')!(bsrBad);
    expect(bsrBad.sentStatus).toBe(400);

    // Body() sync & async 1-param and 2-param
    await routes.get('POST /fused-s/body-plain')!(makeCtx({ body: { x: 1 } }));
    await routes.get('POST /fused-s/body-plain')!(makeCtx({ readBody: async () => ({ x: 2 }) }));
    await routes.get('POST /fused-s/body-plain')!(makeCtx({}));
    await routes.get('POST /fused-s/body2-rb/:id')!(makeCtx({ params: { id: '9' }, readBody: async () => ({ z: 3 }) }));
    await routes.get('POST /fused-s/body2-rb/:id')!(makeCtx({ params: { id: '9' } }));
    await routes.get('POST /fused-s/body2-val/:id')!(makeCtx({ params: { id: '9' }, body: { name: 'ada' } }));

    // Already responded object bypasses json serialization
    const respDone = makeCtx({});
    await routes.get('GET /fused-s/responded')!(respDone);
    expect(respDone.sentBody).toEqual({ direct: true });

    // Multi sync body + async query -> resume stage 'query'
    const mqa = makeCtx({ params: { id: '1' }, query: { q: 'a' }, body: { name: '  x ' } });
    await routes.get('POST /fused-s/multi-sync-qasync/:id')!(mqa);
    expect((mqa.sentBody as { query: unknown }).query).toEqual({ q: 'async' });
    const mqFail = makeCtx({ params: { id: '1' }, query: { q: 'no' }, body: { name: 'x' } });
    await routes.get('POST /fused-s/multi-sync-qasync/:id')!(mqFail);
    expect(mqFail.sentStatus).toBe(400);

    // Multi all sync (with body coerced update + without)
    const masOk = makeCtx({ query: { q: '1' }, body: { name: ' ok ' } });
    await routes.get('POST /fused-s/multi-all-sync')!(masOk);
    expect((masOk.sentBody as { body: unknown }).body).toEqual({ name: 'ok' });

    // Stacked 2 validators (1st sync pass/fail, 2nd async pass/fail)
    await routes.get('GET /fused-s/stack-val')!(makeCtx({ query: { q: 'bad' } }));
    await routes.get('GET /fused-s/stack-val')!(makeCtx({ query: { q: '1' } }));

    // Request-scoped fused + pipeline routes
    await routes.get('GET /fused-r/zero')!(makeCtx({}));
    await routes.get('GET /fused-r/p1/:id')!(makeCtx({ params: { id: '7' } }));
    await routes.get('GET /fused-r/ic-single')!(makeCtx({}));
    await routes.get('GET /fused-r/ic-req')!(makeCtx({}));
    await routes.get('GET /fused-r/g-single')!(makeCtx({ get: () => 'yes' }));
    await routes.get('GET /fused-r/g-single')!(makeCtx({ get: () => 'no' }));
    await routes.get('GET /fused-r/g-req')!(makeCtx({ get: () => '1' }));
    await routes.get('GET /fused-r/g-req')!(makeCtx({ get: () => '0' }));
    await routes.get('GET /fused-r/g-multi')!(makeCtx({ get: (k) => (k === 'x-rg' ? '1' : 'no') }));
    await routes.get('GET /fused-r/g-multi')!(makeCtx({ get: (k) => (k === 'x-rg' ? '1' : 'yes') }));

    const fps = makeCtx({});
    await routes.get('GET /full-plain-st/ok')!(fps);
    expect(fps.sentStatus).toBe(201);

    // Inherited controller with tags/middlewares/guards merge + defineController guards/interceptors/filters/headers
    @Controller('/base-inh')
    @Tags('base-tag')
    @UseMiddleware((_c, n) => n())
    class BaseCtrl {
      @Get('/a')
      @Tags('route-tag')
      a() {
        return 'a';
      }
    }
    @Controller('/child-inh')
    @Tags('child-tag', 'base-tag')
    class ChildCtrl extends BaseCtrl {
      @Get('/b')
      b() {
        return 'b';
      }
    }
    class PlainDefCtrl {
      h() {
        return { d: 1 };
      }
    }
    defineController({
      target: PlainDefCtrl,
      prefix: '/def-c',
      tags: ['def'],
      guards: [() => true],
      interceptors: [(_c, n) => n()],
      middlewares: [(_c, n) => n()],
      filters: [{ catch: () => undefined }],
      routes: [
        {
          method: 'GET',
          path: '/h',
          handler: 'h',
          headers: { 'x-def': '1' },
          guards: [() => true],
          interceptors: [(_c, n) => n()],
          middlewares: [(_c, n) => n()],
          filters: [{ catch: () => undefined }],
          endpoint: { summary: 'def summary', tags: ['r'] },
        },
      ],
    });
    registerControllers(app, [ChildCtrl, PlainDefCtrl]);
    expect(routes.has('GET /child-inh/a')).toBe(true);
    expect(routes.has('GET /def-c/h')).toBe(true);
  });

  it('covers buildMethodInvoker all single/multi param branches, pipeline-stages 2+ guards/validators, response-settler edge values, and remaining route-compiler branches', async () => {
    const { app, routes } = createRouterHarness();
    const { vi } = await import('vitest');
    const CustomP = createParamDecorator((d, ctx) => `${String(d ?? '')}:${ctx.method}`);

    @Service()
    class SNode {
      id = 1;
    }
    @Service({ scope: 'request' })
    class RShared {
      id = 2;
    }
    @Service({ scope: 'request' })
    class RDisposer implements OnRequestEnd {
      rejectNext = false;
      async onRequestEnd() {
        await Promise.resolve();
        if (this.rejectNext) throw new Error('disp-boom');
      }
    }
    @Service()
    @Catch(Error)
    class ThrowFilter implements ExceptionFilter {
      catch(e: unknown) {
        if ((e as Error).message === 'rethrow') throw e;
        return { handled: (e as Error).message };
      }
    }

    const q1 = makeSchema((v) =>
      (v as Record<string, unknown>).a === '1' ? { value: { a: 1 } } : { issues: [{ message: 'q1' }] },
    );
    const q2 = makeSchema((v) =>
      (v as Record<string, unknown>).b === '2' ? { value: { b: 2 } } : { issues: [{ message: 'q2' }] },
      true,
    );

    const noopIc = (_c: RouteContext, n: () => unknown) => n();

    // Every single route below has @UseInterceptor(noopIc) so buildMethodInvoker handles param extraction!
    @Controller('/mi')
    @UseInterceptor(noopIc)
    class MethodInvokerCtrl {
      @Get('/p-all') pAll(@Param() p: unknown) { return p; }
      @Get('/p-bad/:id') pBad(@Param('__proto__') p: unknown) { return { p }; }
      @Get('/q-all') qAll(@Query() q: unknown) { return q; }
      @Get('/q-key') qKey(@Query('k') k: unknown) { return { k }; }
      @Get('/q-bad') qBad(@Query('constructor') k: unknown) { return { k }; }
      @Get('/ctx') ctxOnly(@Ctx() c: RouteContext) { return { p: c.path }; }
      @Get('/vb') vb(@Validated('body') b: unknown) { return { b }; }
      @Get('/vq') vq(@Validated('query') q: unknown) { return { q }; }
      @Get('/vp') vp(@Validated('params') p: unknown) { return { p }; }
      @Get('/va') va(@Validated() a: unknown) { return a; }
      @Get('/h-all') hAll(@Header() h: unknown) { return h; }
      @Get('/h-one') hOne(@Header('x-one') h: unknown) { return { h }; }
      @Get('/cust') cust(@CustomP('tag') v: unknown) { return { v }; }
      @Post('/b-all') bAll(@Body() b: unknown) { return b; }
      @Post('/b-key') bKey(@Body('k') k: unknown) { return { k }; }
      @Get('/p4/:a') p4(@Param('a') a: string, @Query('b') b: string, @Header('x-c') c: string, @Ctx() ctx: RouteContext) {
        return { a, b, c, m: ctx.method };
      }
      @Post('/b-mix/:a') bMix(@Param('a') a: string, @Body('x') x: unknown, @Query('q') q: string) {
        return { a, x, q };
      }
      @Post('/b-mix4/:a') bMix4(@Param('a') a: string, @Query('q') q: string, @Header('x-h') h: string, @Body() b: unknown) {
        return { a, q, h, b };
      }
    }

    // Response settler edge values & route-compiler Tier 3 combinations
    @Controller('/rc')
    class RouteCompilerCtrl {
      @Get('/fn-then')
      fnThen() {
        return Object.assign(() => {}, {
          then(res: (v: unknown) => void) {
            res({ fnThen: true });
          },
        });
      }

      @Get('/responded-obj')
      respondedObj(@Ctx() c: RouteContext) {
        c.responded = true;
        return { x: 1 };
      }

      @Get('/err-st-filter')
      @HttpCode(201)
      @UseFilter(ThrowFilter)
      errStFilter(@Query('fail') f?: string, @Query('async') a?: string) {
        if (f === '1') throw new Error('err-st');
        if (a === '1') return Promise.resolve({ st: 'async' });
        return { st: 'sync' };
      }

      @Get('/err-fn-then')
      @UseFilter(ThrowFilter)
      errFnThen(@Query('resp') r?: string, @Ctx() c?: RouteContext) {
        if (r === '1' && c) {
          c.responded = true;
          return { x: 1 };
        }
        return Object.assign(() => {}, {
          then(res: (v: unknown) => void) {
            res({ errFnThen: true });
          },
        });
      }

      @Get('/st-cold')
      @HttpCode(201)
      stCold(@Query('mode') mode?: string, @Ctx() c?: RouteContext) {
        if (mode === 'responded' && c) {
          c.responded = true;
          return { x: 1 };
        }
        if (mode === 'async-resp') return Promise.resolve(new Response('async-r', { status: 201 }));
        if (mode === 'fn-then') {
          return Object.assign(() => {}, {
            then(res: (v: unknown) => void) {
              res('fn-st');
            },
          });
        }
        return 'plain-st';
      }

      @Get('/g-sync-2')
      @UseGuard(() => true, (ctx) => ctx.get('x-g') === '1')
      gSync2() {
        return { ok: true };
      }

      @Get('/g-truthy')
      @UseGuard((() => 1) as never, (() => 0) as never)
      gTruthy() {
        return { ok: false };
      }

      @Get('/g-req-deny')
      @UseGuard(async () => false)
      @UseFilter(ThrowFilter)
      gReqDeny() {
        return { nope: true };
      }
    }

    // Compact shared RShared (no disposer) + @UseMiddleware (no defer) + @HttpCode(201) / filters
    @Controller('/cmp-nodisp')
    class CompactNoDispCtrl {
      static readonly inject = [RShared, RShared] as const;
      constructor(public a: RShared, public b: RShared) {}

      @Get('/st-mw')
      @HttpCode(201)
      @UseMiddleware((_c, n) => n())
      stMw(@Query('a') a?: string) {
        if (a === 'async') return Promise.resolve({ c: 'async' });
        return { c: 'sync' };
      }

      @Get('/mw-filt-plain')
      @UseMiddleware((_c, n) => n())
      @UseFilter(ThrowFilter)
      mwFiltPlain(@Query('fail') f?: string) {
        if (f === '1') throw new Error('cmp-plain');
        return { ok: true };
      }

      @Get('/mw-filt-st')
      @HttpCode(201)
      @UseMiddleware((_c, n) => n())
      @UseFilter(ThrowFilter)
      mwFiltSt(@Query('fail') f?: string, @Query('a') a?: string) {
        if (f === '1') throw new Error('cmp-st');
        if (a === '1') return Promise.resolve({ ok: 'async' });
        return { ok: true };
      }

      @Get('/stack-val-compact')
      @Validate({ query: q1 })
      @Validate({ query: q2 })
      @UseMiddleware((_c, n) => n())
      stackVal(@Query('a') _a?: string) {
        return { sv: true };
      }
    }

    // Full slot table WITHOUT disposer + filter
    @Controller('/full-cov')
    @UseFilter(ThrowFilter)
    class FullCovCtrl {
      static readonly inject = [CONTAINER, RShared] as const;
      constructor(public ctr: unknown, public s: RShared) {}

      @Get('/run')
      run(@Query('fail') f?: string, @Query('a') a?: string) {
        if (f === '1') throw new Error('full-fail');
        if (a === '1') return Promise.resolve({ f: 'async' });
        return { f: 'sync' };
      }
    }

    // Deferred compact controller WITH disposer + guard + ThrowFilter for rethrow & disposal rejection
    @Controller('/def-disp-cov')
    class DefDispCovCtrl {
      static readonly inject = [RDisposer, RDisposer] as const;
      constructor(public d1: RDisposer, public d2: RDisposer) {}

      @Get('/guard-fail-filt')
      @UseGuard(async () => false)
      @UseFilter(ThrowFilter)
      guardFail() {
        return { never: true };
      }

      @Get('/rethrow')
      @UseGuard(() => true)
      @UseFilter(ThrowFilter)
      rethrow(@Query('r') r?: string, @Query('a') a?: string) {
        if (r === '1') this.d1.rejectNext = true;
        if (a === '1') return Promise.reject(new Error('rethrow'));
        throw new Error('rethrow');
      }

      @Get('/handled-reject-disp')
      @UseGuard(() => true)
      @UseFilter(ThrowFilter)
      handledRejectDisp() {
        this.d1.rejectNext = true;
        throw new Error('handled-msg');
      }
    }

    registerControllers(
      app,
      [MethodInvokerCtrl, RouteCompilerCtrl, CompactNoDispCtrl, FullCovCtrl, DefDispCovCtrl],
      { providers: [SNode, RShared, RDisposer, ThrowFilter] },
    );

    await routes.get('GET /mi/p-all')!(makeCtx({ params: { id: '1' } }));
    await routes.get('GET /mi/p-bad/:id')!(makeCtx({ params: { id: '1' } }));
    await routes.get('GET /mi/q-all')!(makeCtx({ query: { x: '1' } }));
    await routes.get('GET /mi/q-key')!(makeCtx({ query: { k: 'v' } }));
    await routes.get('GET /mi/q-bad')!(makeCtx({ query: {} }));
    await routes.get('GET /mi/ctx')!(makeCtx({ path: '/mi/ctx' }));
    await routes.get('GET /mi/vb')!(makeCtx({ state: { validated: { body: 1 } } }));
    await routes.get('GET /mi/vq')!(makeCtx({ state: { validated: { query: 2 } } }));
    await routes.get('GET /mi/vp')!(makeCtx({ state: { validated: { params: 3 } } }));
    await routes.get('GET /mi/va')!(makeCtx({}));
    await routes.get('GET /mi/h-all')!(makeCtx({ headers: { a: '1' } }));
    await routes.get('GET /mi/h-one')!(makeCtx({ headers: { 'x-one': 'yes' } }));
    await routes.get('GET /mi/cust')!(makeCtx({}));
    await routes.get('POST /mi/b-all')!(makeCtx({ body: { b: 1 } }));
    await routes.get('POST /mi/b-all')!(makeCtx({ readBody: async () => ({ b: 2 }) }));
    await routes.get('POST /mi/b-key')!(makeCtx({ body: { k: 'v' } }));
    await routes.get('POST /mi/b-key')!(makeCtx({ readBody: async () => ({ k: 'v2' }) }));
    await routes.get('POST /mi/b-key')!(makeCtx({}));
    await routes.get('GET /mi/p4/:a')!(makeCtx({ params: { a: '1' }, query: { b: '2' }, headers: { 'x-c': '3' } }));
    await routes.get('POST /mi/b-mix/:a')!(makeCtx({ params: { a: '1' }, query: { q: '2' }, body: { x: 9 } }));
    await routes.get('POST /mi/b-mix4/:a')!(makeCtx({ params: { a: '1' }, query: { q: '2' }, headers: { 'x-h': '3' }, readBody: async () => ({ b: 4 }) }));

    await routes.get('GET /rc/fn-then')!(makeCtx({}));
    await routes.get('GET /rc/responded-obj')!(makeCtx({}));
    await routes.get('GET /rc/err-st-filter')!(makeCtx({}));
    await routes.get('GET /rc/err-st-filter')!(makeCtx({ query: { a: '1' } }));
    await routes.get('GET /rc/err-st-filter')!(makeCtx({ query: { fail: '1' } }));
    await routes.get('GET /rc/err-fn-then')!(makeCtx({}));
    await routes.get('GET /rc/err-fn-then')!(makeCtx({ query: { resp: '1' } }));
    await routes.get('GET /rc/st-cold')!(makeCtx({}));
    await routes.get('GET /rc/st-cold')!(makeCtx({ query: { mode: 'responded' } }));
    await routes.get('GET /rc/st-cold')!(makeCtx({ query: { mode: 'async-resp' } }));
    await routes.get('GET /rc/st-cold')!(makeCtx({ query: { mode: 'fn-then' } }));
    await routes.get('GET /rc/g-sync-2')!(makeCtx({ get: () => '1' }));
    await routes.get('GET /rc/g-sync-2')!(makeCtx({ get: () => '0' }));
    await routes.get('GET /rc/g-truthy')!(makeCtx({}));
    await routes.get('GET /rc/g-req-deny')!(makeCtx({}));

    await routes.get('GET /cmp-nodisp/st-mw')!(makeCtx({}));
    await routes.get('GET /cmp-nodisp/st-mw')!(makeCtx({ query: { a: 'async' } }));
    await routes.get('GET /cmp-nodisp/mw-filt-plain')!(makeCtx({}));
    await routes.get('GET /cmp-nodisp/mw-filt-plain')!(makeCtx({ query: { fail: '1' } }));
    await routes.get('GET /cmp-nodisp/mw-filt-st')!(makeCtx({}));
    await routes.get('GET /cmp-nodisp/mw-filt-st')!(makeCtx({ query: { a: '1' } }));
    await routes.get('GET /cmp-nodisp/mw-filt-st')!(makeCtx({ query: { fail: '1' } }));
    await routes.get('GET /cmp-nodisp/stack-val-compact')!(makeCtx({ query: { a: '0', b: '2' } }));
    await routes.get('GET /cmp-nodisp/stack-val-compact')!(makeCtx({ query: { a: '1', b: '0' } }));
    await routes.get('GET /cmp-nodisp/stack-val-compact')!(makeCtx({ query: { a: '1', b: '2' } }));

    await routes.get('GET /full-cov/run')!(makeCtx({}));
    await routes.get('GET /full-cov/run')!(makeCtx({ query: { a: '1' } }));
    await routes.get('GET /full-cov/run')!(makeCtx({ query: { fail: '1' } }));

    await routes.get('GET /def-disp-cov/guard-fail-filt')!(makeCtx({}));
    const r1Res = await routes.get('GET /def-disp-cov/rethrow')!(makeCtx({ query: { r: '1' } }));
    expect(r1Res).toEqual({ handled: 'Resource disposal failed after handler error' });
    const r2Res = await routes.get('GET /def-disp-cov/rethrow')!(
      makeCtx({ query: { r: '1', a: '1' } }),
    );
    expect(r2Res).toEqual({ handled: 'Resource disposal failed after handler error' });
    const r3Res = await routes.get('GET /def-disp-cov/handled-reject-disp')!(makeCtx({}));
    expect(r3Res).toEqual({ handled: 'disp-boom' });

    // SuppressedError fallback in response-settler
    vi.stubGlobal('SuppressedError', undefined);
    try {
      const { combineWithPrimaryError } = await import('../response-settler.js');
      const m = combineWithPrimaryError(new Error('p'), new Error('d')) as Error & { suppressed?: Error };
      expect(m.message).toBe('p');
      expect(m.suppressed?.message).toBe('d');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('covers remaining branches across route-compiler (fullCtxSlotId, diamond compact), validation async stages, module-bootstrap hooks, and decorators', async () => {
    const { app, routes } = createRouterHarness();

    @Service({ scope: 'request' })
    class LeafReq {
      x = 1;
    }
    @Service({ scope: 'request' })
    class BranchA {
      static readonly inject = [LeafReq] as const;
      constructor(public l: LeafReq) {}
    }
    @Service({ scope: 'request' })
    class BranchB {
      static readonly inject = [LeafReq] as const;
      constructor(public l: LeafReq) {}
    }
    @Service()
    @Catch(Error)
    class FilterCatch implements ExceptionFilter {
      catch(e: unknown) {
        if ((e as Error).message === 'rethrow') throw e;
        return { okErr: (e as Error).message };
      }
    }

    // 1. Real diamond compact (two branches sharing LeafReq -> compact plan with fullCtxSlotId === undefined)
    @Controller('/true-cmp')
    class TrueCompactCtrl {
      static readonly inject = [BranchA, BranchB] as const;
      constructor(public a: BranchA, public b: BranchB) {}

      @Get('/st-mw')
      @HttpCode(201)
      @UseMiddleware((_c, n) => n())
      stMw(@Query('a') a?: string) {
        if (a === 'async') return Promise.resolve({ t: 1 });
        return { t: 0 };
      }

      @Get('/filt-plain')
      @UseMiddleware((_c, n) => n())
      @UseFilter(FilterCatch)
      filtPlain(@Query('f') f?: string, @Query('a') a?: string) {
        if (f === '1') throw new Error('fp');
        if (a === '1') return Promise.resolve({ a: 1 });
        return { p: 1 };
      }

      @Get('/filt-st')
      @HttpCode(201)
      @UseMiddleware((_c, n) => n())
      @UseFilter(FilterCatch)
      filtSt(@Query('f') f?: string, @Query('a') a?: string) {
        if (f === '1') throw new Error('fs');
        if (a === '1') return Promise.resolve({ a: 2 });
        return { p: 2 };
      }
    }

    // 2. Full plan WITH ROUTE_CONTEXT + CONTAINER + @UseFilter + without disposer (hits fullCtxSlotId !== undefined!)
    @Controller('/full-ctx')
    class FullCtxCtrl {
      static readonly inject = [CONTAINER, ROUTE_CONTEXT] as const;
      constructor(public ctr: unknown, public rctx: RouteContext) {}

      @Get('/plain')
      plain(@Query('a') a?: string) {
        return a ? Promise.resolve({ path: this.rctx.path }) : { path: this.rctx.path };
      }

      @Get('/filt')
      @UseFilter(FilterCatch)
      filt(@Query('f') f?: string, @Query('a') a?: string) {
        if (f === '1') throw new Error('full-f');
        if (a === '1') return Promise.resolve({ ok: 1 });
        return { ok: 0 };
      }
    }

    // 3. Deferred compact WITH disposer + guard + filter (no error-boundary inner catch rethrow)
    @Service({ scope: 'request' })
    class ReqDispCov implements OnRequestEnd {
      fail = false;
      async onRequestEnd() {
        await Promise.resolve();
        if (this.fail) throw new Error('disp-fail');
      }
    }
    @Service({ scope: 'request' })
    class ReqDispBranchA {
      static readonly inject = [ReqDispCov] as const;
      constructor(public d: ReqDispCov) {}
    }
    @Service({ scope: 'request' })
    class ReqDispBranchB {
      static readonly inject = [ReqDispCov] as const;
      constructor(public d: ReqDispCov) {}
    }
    @Controller('/def-edge')
    class DefEdgeCtrl {
      static readonly inject = [ReqDispBranchA, ReqDispBranchB] as const;
      constructor(public a: ReqDispBranchA, public b: ReqDispBranchB) {}

      @Get('/run')
      @UseGuard(() => true)
      run(@Query('f') f?: string, @Query('d') d?: string) {
        if (d === '1') this.a.d.fail = true;
        if (f === '1') throw new Error('raw-fail');
        return { ok: 1 };
      }
    }

    registerControllers(app, [TrueCompactCtrl, FullCtxCtrl, DefEdgeCtrl], {
      providers: [LeafReq, BranchA, BranchB, FilterCatch, ReqDispCov, ReqDispBranchA, ReqDispBranchB],
    });

    await routes.get('GET /true-cmp/st-mw')!(makeCtx({}));
    await routes.get('GET /true-cmp/st-mw')!(makeCtx({ query: { a: 'async' } }));
    await routes.get('GET /true-cmp/filt-plain')!(makeCtx({}));
    await routes.get('GET /true-cmp/filt-plain')!(makeCtx({ query: { a: '1' } }));
    await routes.get('GET /true-cmp/filt-plain')!(makeCtx({ query: { f: '1' } }));
    await routes.get('GET /true-cmp/filt-st')!(makeCtx({}));
    await routes.get('GET /true-cmp/filt-st')!(makeCtx({ query: { a: '1' } }));
    await routes.get('GET /true-cmp/filt-st')!(makeCtx({ query: { f: '1' } }));

    await routes.get('GET /full-ctx/plain')!(makeCtx({ path: '/full-ctx/plain' }));
    await routes.get('GET /full-ctx/plain')!(makeCtx({ path: '/full-ctx/plain', query: { a: '1' } }));
    await routes.get('GET /full-ctx/filt')!(makeCtx({}));
    await routes.get('GET /full-ctx/filt')!(makeCtx({ query: { a: '1' } }));
    await routes.get('GET /full-ctx/filt')!(makeCtx({ query: { f: '1' } }));

    await expect(
      routes.get('GET /def-edge/run')!(makeCtx({ query: { f: '1', d: '1' } })),
    ).rejects.toThrow();

    // 4. Multi-target async schema failure in all stages + existing ctx.state.validated
    const bAsyncSchema = makeSchema((v) =>
      (v as Record<string, unknown>).ok === true ? { value: { ok: true } } : { issues: [{ message: 'b' }] },
      true,
    );
    const qAsyncSchema = makeSchema((v) =>
      (v as Record<string, unknown>).q === '1' ? { value: { q: 1 } } : { issues: [{ message: 'q' }] },
      true,
    );
    const pAsyncSchema = makeSchema((v) =>
      (v as Record<string, unknown>).id === '1' ? { value: { id: 1 } } : { issues: [{ message: 'p' }] },
      true,
    );

    @Controller('/mval')
    class MValCtrl {
      @Post('/all-async/:id')
      @Validate({ body: bAsyncSchema, query: qAsyncSchema, params: pAsyncSchema })
      allAsync(@Validated() v: unknown) {
        return v;
      }

      @Post('/sync-existing')
      @Validate({
        body: makeSchema((v) => ({ value: { wrapped: v } })),
        query: makeSchema((v) => ({ value: v })),
      })
      syncExisting(@Validated() v: unknown) {
        return v;
      }
    }
    registerControllers(app, [MValCtrl]);

    await routes.get('POST /mval/all-async/:id')!(
      makeCtx({ params: { id: '1' }, query: { q: '1' }, readBody: async () => ({ ok: true }) }),
    );
    await routes.get('POST /mval/all-async/:id')!(
      makeCtx({ params: { id: '1' }, query: { q: '0' }, body: { ok: true } }),
    );
    await routes.get('POST /mval/all-async/:id')!(
      makeCtx({ params: { id: '0' }, query: { q: '1' }, body: { ok: true } }),
    );
    await routes.get('POST /mval/sync-existing')!(
      makeCtx({ state: { validated: { body: 0, query: 0, params: 0 } }, body: { raw: 1 }, query: {} }),
    );

    // 5. module-bootstrap app.get/router.options + extend().destroy() single & aggregate shutdown errors + onClose fallback
    const mountedPaths: string[] = [];
    const registeredExtensions: Array<{ setup(): unknown; destroy?: () => Promise<void> }> = [];
    const customApp: AppLike = {
      router: {
        options(p) {
          mountedPaths.push(`OPTIONS ${p}`);
        },
      },
      get(p) {
        mountedPaths.push(`GET ${p}`);
      },
      extend(ext) {
        registeredExtensions.push(ext);
      },
    };
    @Service()
    class FailShut1 {
      onShutdown() {
        throw new Error('shut-1');
      }
    }
    @Service()
    class FailShut2 {
      onShutdown() {
        throw new Error('shut-2');
      }
    }
    @Controller('/mb')
    class MbCtrl {
      @Get('/g') g() { return 1; }
      @Options('/o') o() { return 1; }
    }
    registerControllers(customApp, [MbCtrl], { providers: [FailShut1] });
    expect(mountedPaths).toEqual(['GET /mb/g', 'OPTIONS /mb/o']);
    await expect(registeredExtensions[0]!.destroy!()).rejects.toThrow('shut-1');

    const closeHooks: Array<() => Promise<void>> = [];
    const onCloseApp: AppLike = {
      route() {},
      onClose(hook) {
        closeHooks.push(hook as () => Promise<void>);
      },
    };
    registerControllers(onCloseApp, [MbCtrl], { providers: [FailShut1, FailShut2] });
    expect(closeHooks).toHaveLength(1);
    await closeHooks[0]!();

    const aggExtensions: Array<{ destroy?: () => Promise<void> }> = [];
    const aggApp: AppLike = {
      route() {},
      extend(ext) {
        aggExtensions.push(ext);
      },
    };
    registerControllers(aggApp, [MbCtrl], { providers: [FailShut1, FailShut2] });
    await expect(aggExtensions[0]!.destroy!()).rejects.toThrow(AggregateError);

    // 6. Decorator Stage 3 invalid target for method decorators
    expect(() => Get()((class {}) as never, { kind: 'class', name: 'X' } as never)).toThrow(ClassError);
    expect(() => SetHeader('a', 'b')((() => {}) as never, { kind: 'getter', name: 'x' } as never)).toThrow(ClassError);
  });

  it('covers all buildSyncParamExtractor, multi-param async body, unvalidated single-param @Validated, and remaining validation/pipeline branches', async () => {
    const { app, routes } = createRouterHarness();
    const CustomTag = createParamDecorator((d, ctx) => `${String(d ?? '')}:${ctx.method}`);

    @Controller('/mi2')
    @UseInterceptor((_c, n) => n())
    class MultiInvokerCtrl {
      @Get('/vb-undef') vbU(@Validated('body') b: unknown) { return { b }; }
      @Get('/vq-undef') vqU(@Validated('query') q: unknown) { return { q }; }
      @Get('/vp-undef') vpU(@Validated('params') p: unknown) { return { p }; }
      @Get('/h-noget') hNoGet(@Header('x-k') h: unknown) { return { h }; }
      @Post('/b-missing') bMissing(@Body() b: unknown) { return { b }; }
      @Post('/bk-arr') bkArr(@Body('k') k: unknown) { return { k }; }

      @Get('/all-sync-extractors/:id')
      allSync(
        @Param() pAll: unknown,
        @Param('id') pId: string,
        @Param('__proto__') pBad: unknown,
        @Query() qAll: unknown,
        @Query('q') qOne: unknown,
        @Query('constructor') qBad: unknown,
        @Header() hAll: unknown,
        @Header('x-h') hOne: unknown,
        @Validated() vAll: unknown,
        @Validated('body') vB: unknown,
        @Validated('query') vQ: unknown,
        @Validated('params') vP: unknown,
        @Ctx() ctx: RouteContext,
        @CustomTag('t') custom: unknown,
      ) {
        return { pAll, pId, pBad, qAll, qOne, qBad, hAll, hOne, vAll, vB, vQ, vP, m: ctx.method, custom };
      }

      @Post('/b2-key/:id')
      b2Key(@Param('id') id: string, @Body('name') name: unknown) {
        return { id, name };
      }
      @Post('/b3-mix/:id')
      b3Mix(@Param('id') id: string, @Body() b: unknown, @Query('q') q: string) {
        return { id, b, q };
      }
      @Post('/b4-multi')
      b4Multi(
        @Query('a') a: string,
        @Body('x') x: unknown,
        @Body('y') y: unknown,
        @Body() all: unknown,
      ) {
        return { a, x, y, all };
      }
    }

    const bAsync = makeSchema((v) =>
      (v as Record<string, unknown>).ok === 1 ? { value: { ok: 1 } } : { issues: [{ message: 'b' }] },
      true,
    );
    const qSync2 = makeSchema((v) =>
      (v as Record<string, unknown>).q === '1' ? { value: { q: 1 } } : { issues: [{ message: 'q' }] },
    );
    const pSync2 = makeSchema((v) =>
      (v as Record<string, unknown>).id === '1' ? { value: { id: 1 } } : { issues: [{ message: 'p' }] },
    );
    @Controller('/val2')
    class Val2Ctrl {
      @Post('/two-v')
      @Validate({ body: bAsync })
      @Validate({ query: qSync2 })
      twoV(@Validated() v: unknown) {
        return v;
      }

      @Get('/q-commit')
      @Validate({ query: qSync2 })
      qCommit(@Validated() v: unknown) {
        return v;
      }

      @Get('/p-commit/:id')
      @Validate({ params: pSync2 })
      pCommit(@Validated() v: unknown) {
        return v;
      }
    }

    @Controller('/rs2')
    class Rs2Ctrl {
      @Get('/date') date() { return new Date(0); }
      @Get('/async-date') asyncDate() { return Promise.resolve(new Date(0)); }
      @Get('/err-date')
      @UseFilter({ catch: () => undefined })
      errDate() {
        return new Date(0);
      }
    }

    registerControllers(app, [MultiInvokerCtrl, Val2Ctrl, Rs2Ctrl]);

    await routes.get('GET /mi2/vb-undef')!(makeCtx({}));
    await routes.get('GET /mi2/vq-undef')!(makeCtx({}));
    await routes.get('GET /mi2/vp-undef')!(makeCtx({}));
    await routes.get('GET /mi2/h-noget')!(makeCtx({ get: undefined, headers: { 'x-k': 'val' } }));
    await routes.get('POST /mi2/b-missing')!(makeCtx({}));
    await routes.get('POST /mi2/bk-arr')!(makeCtx({ body: [1, 2] }));

    await routes.get('GET /mi2/all-sync-extractors/:id')!(
      makeCtx({
        params: { id: '5' },
        query: { q: 'hi' },
        headers: { 'x-h': 'hv' },
        get: undefined,
        state: { validated: { body: 1, query: 2, params: 3 } },
      }),
    );
    await routes.get('GET /mi2/all-sync-extractors/:id')!(
      makeCtx({
        params: { id: '5' },
        query: { q: 'hi' },
        headers: { 'x-h': 'hv' },
        get: (n) => (n === 'x-h' ? 'g' : undefined),
      }),
    );

    await routes.get('POST /mi2/b2-key/:id')!(makeCtx({ params: { id: '1' }, body: { name: 'ada' } }));
    await routes.get('POST /mi2/b2-key/:id')!(makeCtx({ params: { id: '1' }, readBody: async () => ({ name: 'l' }) }));
    await routes.get('POST /mi2/b2-key/:id')!(makeCtx({ params: { id: '1' } }));
    await routes.get('POST /mi2/b3-mix/:id')!(makeCtx({ params: { id: '1' }, query: { q: 'q' }, readBody: async () => ({ ok: 1 }) }));
    await routes.get('POST /mi2/b3-mix/:id')!(makeCtx({ params: { id: '1' }, query: { q: 'q' } }));
    await routes.get('POST /mi2/b4-multi')!(makeCtx({ query: { a: '1' }, body: { x: 1, y: 2 } }));
    await routes.get('POST /mi2/b4-multi')!(makeCtx({ query: { a: '1' }, readBody: async () => ({ x: 3, y: 4 }) }));
    await routes.get('POST /mi2/b4-multi')!(makeCtx({ query: { a: '1' } }));

    await routes.get('POST /val2/two-v')!(makeCtx({ body: { ok: 0 }, query: { q: '1' } }));
    await routes.get('POST /val2/two-v')!(makeCtx({ body: { ok: 1 }, query: { q: '0' } }));
    await routes.get('POST /val2/two-v')!(makeCtx({ body: { ok: 1 }, query: { q: '1' } }));
    await routes.get('GET /val2/q-commit')!(makeCtx({ state: { validated: { body: 9, query: 0, params: 0 } }, query: { q: '1' } }));
    await routes.get('GET /val2/p-commit/:id')!(makeCtx({ state: { validated: { body: 9, query: 0, params: 0 } }, params: { id: '1' } }));

    await routes.get('GET /rs2/date')!(makeCtx({}));
    await routes.get('GET /rs2/async-date')!(makeCtx({}));
    await routes.get('GET /rs2/err-date')!(makeCtx({}));

    // Hits remaining Tier-1 buildFusedPlainHandler (632,648-650,656-658), response-settler non-fn `.then`, Stage3 @Tags
    @Controller('/final-cov')
    class FinalCovCtrl {
      @Get('/implicit-ctx')
      implicitCtx(ctx: RouteContext) {
        return { p: ctx.path };
      }

      @Get('/q1-only')
      q1Only(@Query('q') q: unknown) {
        return { q };
      }

      @Get('/val-body-only')
      valBodyOnly(@Validated('body') b: unknown) {
        return { b };
      }

      @Get('/nonfn-then-plain')
      nonFnThenPlain(@Query('d') d?: string) {
        if (d === '1') return Object.assign(new Date(0), { then: 123 });
        return { then: 123, ok: true };
      }

      @Get('/nonfn-then-err')
      @UseFilter({ catch: () => undefined })
      nonFnThenErr(@Query('d') d?: string) {
        if (d === '1') return Object.assign(new Date(0), { then: 123 });
        return { then: 123, errPath: true };
      }

      @Get('/nonfn-then-status')
      @HttpCode(201)
      nonFnThenStatus(@Query('d') d?: string) {
        if (d === '1') return Object.assign(new Response('x'), { then: 123 });
        if (d === '2') return Object.assign(new Date(0), { then: 123 });
        return { then: 123, st: 201 };
      }
    }

    registerControllers(app, [FinalCovCtrl]);
    await routes.get('GET /final-cov/implicit-ctx')!(makeCtx({ path: '/final-cov/implicit-ctx' }));
    await routes.get('GET /final-cov/q1-only')!(makeCtx({ query: { q: 'hi' } }));
    await routes.get('GET /final-cov/val-body-only')!(makeCtx({}));
    await routes.get('GET /final-cov/val-body-only')!(makeCtx({ state: { validated: { body: 42 } } }));
    await routes.get('GET /final-cov/nonfn-then-plain')!(makeCtx({}));
    await routes.get('GET /final-cov/nonfn-then-plain')!(makeCtx({ query: { d: '1' } }));
    await routes.get('GET /final-cov/nonfn-then-err')!(makeCtx({}));
    await routes.get('GET /final-cov/nonfn-then-err')!(makeCtx({ query: { d: '1' } }));
    await routes.get('GET /final-cov/nonfn-then-status')!(makeCtx({}));
    await routes.get('GET /final-cov/nonfn-then-status')!(makeCtx({ query: { d: '1' } }));
    await routes.get('GET /final-cov/nonfn-then-status')!(makeCtx({ query: { d: '2' } }));

    // Stage3 @Tags class & method
    class S3Tagged {
      m() {}
    }
    const s3Meta: Record<PropertyKey, unknown> = {};
    Tags('m1')(S3Tagged.prototype.m, { kind: 'method', name: 'm', metadata: s3Meta });
    Tags('c1')(S3Tagged, { kind: 'class', name: 'S3Tagged', metadata: s3Meta });

    // Multi-target body coercion on pre-populated validated bag + 3-param sync body
    @Controller('/b-tail')
    class BTailCtrl {
      @Post('/coerce-bag')
      @Validate({
        body: makeSchema((v) => ({ value: { wrapped: v } })),
        query: makeSchema((v) => ({ value: v })),
      })
      coerceBag(@Validated() v: unknown) {
        return v;
      }

      @Post('/b3-sync/:id')
      @UseInterceptor((_c, n) => n())
      b3Sync(@Param('id') id: string, @Query('q') q: string, @Body('x') x: unknown) {
        return { id, q, x };
      }

      @Get('/ctx-only-nonfn')
      @HttpCode(201)
      ctxOnlyResponded(@Ctx() c: RouteContext) {
        c.responded = true;
        return Object.assign(() => {}, { then: 123 });
      }
    }
    registerControllers(app, [BTailCtrl]);
    await routes.get('POST /b-tail/coerce-bag')!(
      makeCtx({ state: { validated: { body: 0, query: 0, params: 0 } }, body: { a: 1 }, query: {} }),
    );
    await routes.get('POST /b-tail/b3-sync/:id')!(
      makeCtx({ params: { id: '1' }, query: { q: '2' }, body: { x: 3 } }),
    );
    await routes.get('POST /b-tail/b3-sync/:id')!(
      makeCtx({ params: { id: '1' }, query: { q: '2' }, readBody: async () => ({ x: 4 }) }),
    );
    await routes.get('GET /b-tail/ctx-only-nonfn')!(makeCtx({}));
  });

  it('covers bitwise RF_SLOTS_ONLY/RF_SLOTS_AND_DISPOSERS and Object.prototype key fallback branches', async () => {
    const { app, routes } = createRouterHarness();
    let asyncDisposed = false;

    @Service({ scope: 'request' })
    class ReqLeaf {
      v = 1;
    }

    @Service({ scope: 'request' })
    class ReqLeaf2 {
      v = 2;
    }

    @Service({ scope: 'request' })
    class ReqLeaf3 {
      v = 3;
    }

    @Service({ scope: 'request' })
    class ReqMidA {
      static readonly inject = [ReqLeaf, ReqLeaf2, ReqLeaf3] as const;
      constructor(
        readonly l: ReqLeaf,
        readonly l2: ReqLeaf2,
        readonly l3: ReqLeaf3,
      ) {}
    }

    @Service({ scope: 'request' })
    class ReqMidB {
      static readonly inject = [ReqLeaf, ReqLeaf2, ReqLeaf3] as const;
      constructor(
        readonly l: ReqLeaf,
        readonly l2: ReqLeaf2,
        readonly l3: ReqLeaf3,
      ) {}
    }

    @Service({ scope: 'request' })
    class ReqMidC {
      static readonly inject = [ReqLeaf, ReqLeaf2, ReqLeaf3] as const;
      constructor(
        readonly l: ReqLeaf,
        readonly l2: ReqLeaf2,
        readonly l3: ReqLeaf3,
      ) {}
    }

    @Service({ scope: 'request' })
    class ReqDispThrow implements OnRequestEnd {
      onRequestEnd() {
        throw new Error('dispose boom');
      }
    }

    @Service({ scope: 'request' })
    class ReqDispAsync implements OnRequestEnd {
      async onRequestEnd() {
        asyncDisposed = true;
      }
    }

    @Service({ scope: 'request' })
    class ReqDispAsyncReject implements OnRequestEnd {
      async onRequestEnd() {
        throw new Error('async dispose boom');
      }
    }

    @Controller('/bw-tail')
    class BwSingletonCtrl {
      @Get('/shadow/:toString')
      shadowed(@Param('toString') p: unknown, @Query('toString') q: unknown) {
        return { p, q };
      }

      @Get('/shadow-p/:toString')
      shadowP(@Param('toString') p: unknown) {
        return { p };
      }

      @Get('/shadow-q')
      shadowQ(@Query('toString') q: unknown) {
        return { q };
      }

      @Get('/guarded-shadow-p/:toString')
      @UseGuard(() => true)
      guardedShadowP(@Param('toString') p: unknown) {
        return { p };
      }

      @Get('/guarded-shadow-q')
      @UseGuard(() => true)
      guardedShadowQ(@Query('toString') q: unknown) {
        return { q };
      }

      @Get('/quad/:id')
      quad(@Param('id') id: string, @Query('q') q: string, @Header('x-h') h: unknown, @Ctx() c: RouteContext) {
        return { id, q, h, m: c.method };
      }

      @Put('/put-shadow/:id')
      putShadow(@Param('id') id: string, @Body('toString') b: unknown, @Header('x-h') h: unknown) {
        return { id, b, h };
      }

      @Put('/put-fast/:id')
      putFast(@Param('id') id: string, @Body('name') b: unknown, @Header('x-h') h: unknown) {
        return { id, b, h };
      }

      @Put('/put-full/:id')
      putFull(@Param('id') id: string, @Body() b: unknown, @Header('x-h') h: unknown) {
        return { id, b, h };
      }

      @Get('/quad-guarded/:id')
      @UseGuard(() => true)
      quadGuarded(@Param('id') id: string, @Query('q') q: string, @Header('x-h') h: unknown, @Ctx() c: RouteContext) {
        return { id, q, h, m: c.method };
      }

      @Post('/val-async')
      @Validate({
        '~standard': {
          version: 1,
          vendor: 'test',
          async validate(v: unknown) {
            if (typeof v === 'object' && v !== null && 'ok' in v) return { value: v };
            return { issues: [{ message: 'bad', path: ['ok'] }] };
          },
        },
      })
      valAsync(@Body() b: unknown) {
        return { b };
      }
    }

    @Controller('/bw-slots')
    class BwSlotsCtrl {
      static readonly inject = [ReqMidA, ReqMidB, ROUTE_CONTEXT, CONTAINER] as const;
      constructor(
        readonly a: ReqMidA,
        readonly b: ReqMidB,
        readonly ctx: RouteContext,
        readonly ctr: unknown,
      ) {}

      @Get('/async-status')
      @HttpCode(201)
      async asyncStatus() {
        return { ok: true };
      }

      @Get('/sync-status')
      @HttpCode(202)
      syncStatus() {
        return { ok: true };
      }
    }

    @Controller('/bw-disp')
    class BwDispErrCtrl {
      static readonly inject = [ReqDispThrow] as const;
      constructor(readonly d: ReqDispThrow) {}

      @Get('/boom')
      boom() {
        throw new Error('primary boom');
      }
    }

    @Controller('/bw-slots-noctx')
    class BwSlotsNoCtxCtrl {
      static readonly inject = [ReqMidA, ReqMidB, ReqMidC] as const;
      constructor(
        readonly a: ReqMidA,
        readonly b: ReqMidB,
        readonly c: ReqMidC,
      ) {}

      @Get('/plain')
      plain() {
        return { ok: true };
      }

      @Get('/status')
      @HttpCode(201)
      status() {
        return { ok: true };
      }

      @Get('/async-status')
      @HttpCode(202)
      async asyncStatus() {
        return { ok: true };
      }

      @Get('/req-shadow/:toString')
      reqShadow(@Param('toString') p: unknown) {
        return { p };
      }
    }

    @Controller('/bw-disp-async')
    class BwDispAsyncCtrl {
      static readonly inject = [ReqDispAsync, ROUTE_CONTEXT] as const;
      constructor(
        readonly d: ReqDispAsync,
        readonly ctx: RouteContext,
      ) {}

      @Get('/ok')
      ok() {
        return { ok: true };
      }

      @Get('/async-ok')
      async asyncOk() {
        return { ok: true };
      }

      @Get('/bad/:id')
      bad(@Param('id') id: string) {
        return { id };
      }
    }

    @Controller('/bw-disp-async-err')
    class BwDispAsyncErrCtrl {
      static readonly inject = [ReqDispAsyncReject] as const;
      constructor(readonly d: ReqDispAsyncReject) {}

      @Get('/boom')
      boom() {
        throw new Error('primary sync boom');
      }
    }

    @Controller('/bw-tree')
    class BwTreeCtrl {
      static readonly inject = [ReqLeaf] as const;
      constructor(readonly l: ReqLeaf) {}
      @Get('/shadow/:toString')
      shadow(@Param('toString') p: unknown) {
        return { p };
      }
    }

    registerControllers(
      app,
      [BwSingletonCtrl, BwSlotsCtrl, BwSlotsNoCtxCtrl, BwTreeCtrl, BwDispErrCtrl, BwDispAsyncCtrl, BwDispAsyncErrCtrl],
      {
        providers: [
          ReqLeaf,
          ReqLeaf2,
          ReqLeaf3,
          ReqMidA,
          ReqMidB,
          ReqMidC,
          ReqDispThrow,
          ReqDispAsync,
          ReqDispAsyncReject,
        ],
      },
    );

    const sRes = await routes.get('GET /bw-tail/shadow/:toString')!(
      makeCtx({ params: {}, query: {} }),
    );
    expect(sRes).toBeDefined();
    await routes.get('GET /bw-tail/shadow-p/:toString')!(makeCtx({ params: { toString: 'x' } }));
    await routes.get('GET /bw-tail/shadow-q')!(makeCtx({ query: null as unknown as Record<string, string> }));
    await routes.get('GET /bw-tail/guarded-shadow-p/:toString')!(makeCtx({ params: { toString: 'y' } }));
    await routes.get('GET /bw-tail/guarded-shadow-q')!(makeCtx({ query: { toString: 'z' } }));

    await routes.get('GET /bw-tail/quad/:id')!(
      makeCtx({ params: { id: '7' }, query: { q: 'hi' }, headers: { 'x-h': 'v' } }),
    );
    await routes.get('GET /bw-tail/quad/:id')!(
      makeCtx({ params: null as unknown as Record<string, string>, query: null as unknown as Record<string, string>, headers: { 'x-h': 'v' }, get: undefined }),
    );
    await routes.get('PUT /bw-tail/put-shadow/:id')!(
      makeCtx({ params: { id: '1' }, body: { toString: 'ok' }, headers: { 'x-h': 'v' }, get: undefined }),
    );
    await routes.get('PUT /bw-tail/put-fast/:id')!(
      makeCtx({ params: { id: '1' }, body: { name: 'ok' }, headers: { 'x-h': 'v' } }),
    );
    await routes.get('PUT /bw-tail/put-full/:id')!(
      makeCtx({ params: { id: '1' }, body: { name: 'ok' }, headers: { 'x-h': 'v' } }),
    );
    await routes.get('GET /bw-tail/quad-guarded/:id')!(
      makeCtx({ params: { id: '7' }, query: { q: 'hi' }, headers: { 'x-h': 'v' } }),
    );
    await routes.get('POST /bw-tail/val-async')!(makeCtx({ body: { ok: 1 } }));
    await routes.get('POST /bw-tail/val-async')!(makeCtx({ body: {} }));
    await routes.get('GET /bw-slots/async-status')!(makeCtx({}));
    await routes.get('GET /bw-slots/sync-status')!(makeCtx({}));
    await routes.get('GET /bw-slots-noctx/plain')!(makeCtx({}));
    await routes.get('GET /bw-slots-noctx/status')!(makeCtx({}));
    await routes.get('GET /bw-slots-noctx/async-status')!(makeCtx({}));
    await routes.get('GET /bw-slots-noctx/req-shadow/:toString')!(makeCtx({ params: { toString: 'ok' } }));
    await routes.get('GET /bw-tree/shadow/:toString')!(makeCtx({ params: { toString: 'ok' } }));
    expect(() => routes.get('GET /bw-disp/boom')!(makeCtx({}))).toThrow();
    await expect(routes.get('GET /bw-disp-async-err/boom')!(makeCtx({}))).rejects.toThrow();
    await routes.get('GET /bw-disp-async/ok')!(makeCtx({}));
    await routes.get('GET /bw-disp-async/async-ok')!(makeCtx({}));
    await routes.get('GET /bw-disp-async/bad/:id')!(makeCtx({ params: { id: '9' } }));
    expect(asyncDisposed).toBe(true);
  });

  it('covers fused RF_GUARDS and RF_GUARDS_AND_SLOTS allow, deny, async, and non-boolean branches', async () => {
    const { app, routes } = createRouterHarness();
    let mode: 'true' | 'false' | 'asyncTrue' | 'asyncFalse' | 'falsy' | 'truthy' = 'true';

    @Service()
    class SingletonGuard implements CanActivate {
      canActivate(): boolean | Promise<boolean> {
        if (mode === 'true') return true;
        if (mode === 'false') return false;
        if (mode === 'asyncTrue') return Promise.resolve(true);
        if (mode === 'asyncFalse') return Promise.resolve(false);
        if (mode === 'falsy') return 0 as unknown as boolean;
        return 1 as unknown as boolean;
      }
    }

    @Service({ scope: 'request' })
    class ReqState {
      ok = true;
    }

    @Service({ scope: 'request' })
    class ReqGuard implements CanActivate {
      static readonly inject = [ReqState] as const;
      constructor(readonly st: ReqState) {}
      canActivate(): boolean | Promise<boolean> {
        if (mode === 'true') return this.st.ok;
        if (mode === 'false') return false;
        return Promise.resolve(mode === 'asyncTrue');
      }
    }

    @Controller('/fg')
    class FusedGuardCtrl {
      @Get('/fn')
      @UseGuard(() => {
        if (mode === 'true') return true;
        if (mode === 'false') return false;
        return Promise.resolve(mode === 'asyncTrue');
      })
      fn() {
        return { ok: 'fn' };
      }

      @Get('/sing')
      @UseGuard(SingletonGuard)
      sing() {
        return { ok: 'sing' };
      }

      @Get('/sing-status')
      @HttpCode(201)
      @UseGuard(SingletonGuard)
      singStatus() {
        return { ok: 'sing-status' };
      }

      @Get('/fn-status')
      @HttpCode(201)
      @UseGuard(() => {
        if (mode === 'true') return true;
        if (mode === 'false') return false;
        return Promise.resolve(mode === 'asyncTrue');
      })
      fnStatus() {
        return { ok: 'fn-status' };
      }
    }

    @Controller('/fg-req')
    class FusedReqGuardCtrl {
      static readonly inject = [ReqState] as const;
      constructor(readonly st: ReqState) {}

      @Get('/d')
      @UseGuard(ReqGuard)
      d() {
        return { ok: this.st.ok };
      }

      @Get('/d-status')
      @HttpCode(201)
      @UseGuard(ReqGuard)
      dStatus() {
        return { ok: this.st.ok };
      }
    }

    registerControllers(app, [FusedGuardCtrl, FusedReqGuardCtrl], {
      providers: [SingletonGuard, ReqState, ReqGuard],
    });

    for (const m of ['true', 'false', 'asyncTrue', 'asyncFalse', 'falsy', 'truthy'] as const) {
      mode = m;
      await routes.get('GET /fg/sing')!(makeCtx({}));
      await routes.get('GET /fg/sing-status')!(makeCtx({}));
    }
    for (const m of ['true', 'false', 'asyncTrue', 'asyncFalse'] as const) {
      mode = m;
      await routes.get('GET /fg/fn')!(makeCtx({}));
      await routes.get('GET /fg/fn-status')!(makeCtx({}));
      await routes.get('GET /fg-req/d')!(makeCtx({}));
      await routes.get('GET /fg-req/d-status')!(makeCtx({}));
    }
  });
});
