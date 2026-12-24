import { describe, expect, it } from 'vitest';
import { createRouter } from '@nextrush/router';
import {
  AcceptQuery,
  Body,
  Catch,
  Controller,
  HttpQuery,
  Module,
  Param,
  Query,
  UseFilter,
  UseGuard,
  UseInterceptor,
  UseMiddleware,
  Validate,
  defineController,
  formatInspectionText,
  registerControllers,
  registerModule,
  type AppLike,
  type RouteContext,
} from '../index.js';

function createMockApp(): AppLike & {
  router: ReturnType<typeof createRouter>;
  dispatch(method: string, url: string, headers?: Record<string, string>, body?: unknown): Promise<{
    status: number;
    headers: Record<string, string>;
    body: unknown;
  }>;
} {
  const router = createRouter();
  const app: AppLike & {
    router: ReturnType<typeof createRouter>;
    dispatch(method: string, url: string, headers?: Record<string, string>, body?: unknown): Promise<{
      status: number;
      headers: Record<string, string>;
      body: unknown;
    }>;
  } = {
    router,
    route(method: never, path: never, handler: never) {
      router.route(method, path, handler);
      return app;
    },
    get(path: string, handler: never) {
      router.get(path, handler);
      return app;
    },
    post(path: string, handler: never) {
      router.post(path, handler);
      return app;
    },
    query(path: string, handler: never) {
      router.query(path, handler);
      return app;
    },
    async dispatch(method: string, url: string, headers: Record<string, string> = {}, body?: unknown) {
      const parsed = new URL(url, 'http://localhost');
      const query: Record<string, string> = {};
      for (const [k, v] of parsed.searchParams.entries()) query[k] = v;
      const outHeaders: Record<string, string> = {};
      let status = 200;
      let outBody: unknown;
      let responded = false;

      const ctx: RouteContext = {
        method,
        path: parsed.pathname,
        url: parsed.pathname + parsed.search,
        params: {},
        query,
        headers,
        body,
        state: {},
        get status() {
          return status;
        },
        set status(v: number) {
          status = v;
        },
        get responded() {
          return responded;
        },
        get(name: string) {
          const val = headers[name.toLowerCase()];
          return Array.isArray(val) ? val[0] : val;
        },
        set(name: string, value: string) {
          outHeaders[name.toLowerCase()] = value;
        },
        json(data: unknown, s?: number) {
          if (typeof s === 'number') status = s;
          outBody = data;
          responded = true;
        },
        send(data?: unknown, s?: number) {
          if (typeof s === 'number') status = s;
          outBody = data;
          responded = true;
        },
      };

      const routesMw = router.routes();
      const allowMw = router.allowedMethods();
      try {
        await allowMw(ctx as never, () => Promise.resolve(routesMw(ctx as never, async () => undefined)));
      } catch (err) {
        const typed = err as { status?: number; toJSON?: () => unknown; message?: string };
        if (typeof typed.status === 'number') {
          status = typed.status;
          outBody = typeof typed.toJSON === 'function' ? typed.toJSON() : { error: typed.message };
        } else {
          throw err;
        }
      }
      return { status, headers: outHeaders, body: outBody };
    },
  };
  return app;
}

describe('HTTP QUERY decorators (@HttpQuery & @AcceptQuery) in @nextrush/class', () => {
  it('supports @HttpQuery, @AcceptQuery, @Body, @Param, and @Query (URL query) without name collisions', async () => {
    @Controller('/api')
    class SearchController {
      @HttpQuery('/tenants/:tenantId/search')
      @AcceptQuery('application/json', 'application/vnd.search+json')
      search(
        @Param('tenantId') tenantId: string,
        @Query('page') page: string | undefined,
        @Body() body: { q: string }
      ) {
        return { tenantId, page, q: body.q };
      }
    }

    const app = createMockApp();
    registerControllers(app, [SearchController]);

    const defs = app.router.compileRoutes();
    const queryRoute = defs.find((d) => d.method === 'QUERY' && d.pattern === '/api/tenants/:tenantId/search');
    expect(queryRoute?.metadata?.acceptQuery).toEqual([
      'application/json',
      'application/vnd.search+json',
    ]);

    const badRes = await app.dispatch(
      'QUERY',
      '/api/tenants/acme/search?page=2',
      { 'content-type': 'text/plain' },
      'SELECT *'
    );
    expect(badRes.status).toBe(415);
    expect(badRes.headers['accept-query']).toBe('application/json, application/vnd.search+json');

    const okRes = await app.dispatch(
      'QUERY',
      '/api/tenants/acme/search?page=2',
      { 'content-type': 'application/json' },
      { q: 'rust' }
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers['accept-query']).toBe('application/json, application/vnd.search+json');
    expect(okRes.body).toEqual({ tenantId: 'acme', page: '2', q: 'rust' });
  });

  it('supports method: QUERY in defineController()', async () => {
    class DefineSearchController {
      run(ctx: { params: Record<string, string>; body: unknown }) {
        return { ok: true, id: ctx.params.id, body: ctx.body };
      }
    }

    defineController({
      target: DefineSearchController,
      prefix: '/v2',
      routes: [
        {
          method: 'QUERY',
          path: '/items/:id',
          handler: 'run',
          params: [{ source: 'ctx' }],
          endpoint: { acceptQuery: ['application/json'] },
        },
      ],
    });

    const app = createMockApp();
    registerControllers(app, [DefineSearchController]);

    const res = await app.dispatch(
      'QUERY',
      '/v2/items/99',
      { 'content-type': 'application/json' },
      { fields: ['id'] }
    );
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, id: '99', body: { fields: ['id'] } });

    const badRes = await app
      .dispatch('QUERY', '/v2/items/99', { 'content-type': 'text/plain' }, 'bad')
      .catch((err: unknown) => ({
        status: (err as { status?: number }).status ?? 500,
        headers: {},
        body: err,
      }));
    expect(badRes.status).toBe(415);
  });

  it('merges stacked @AcceptQuery() decorators cleanly and catches 415 via @Catch(Error)', async () => {
    @Catch(Error)
    class QueryMediaTypeFilter {
      catch(err: Error & { status?: number; code?: string; details?: unknown }, ctx: RouteContext) {
        ctx.json(
          { caught: true, status: err.status, code: err.code, details: err.details },
          err.status ?? 500
        );
      }
    }

    @Controller('/stacked')
    @UseFilter(QueryMediaTypeFilter)
    class StackedController {
      @HttpQuery('/search')
      @AcceptQuery('application/json')
      @AcceptQuery('application/sql')
      search(@Body() body: unknown) {
        return { ok: true, body };
      }
    }

    const app = createMockApp();
    registerControllers(app, [StackedController]);

    const jsonRes = await app.dispatch(
      'QUERY',
      '/stacked/search',
      { 'content-type': 'application/json' },
      { q: 1 }
    );
    expect(jsonRes.status).toBe(200);

    const sqlRes = await app.dispatch(
      'QUERY',
      '/stacked/search',
      { 'content-type': 'application/sql' },
      'SELECT 1'
    );
    expect(sqlRes.status).toBe(200);

    const filteredRes = await app.dispatch(
      'QUERY',
      '/stacked/search',
      { 'content-type': 'text/plain' },
      'nope'
    );
    expect(filteredRes.status).toBe(415);
    expect(filteredRes.headers['accept-query']).toBe('application/sql, application/json');
    expect(filteredRes.body).toEqual({
      caught: true,
      status: 415,
      code: 'UNSUPPORTED_QUERY_MEDIA_TYPE',
      details: { acceptedMediaTypes: ['application/sql', 'application/json'] },
    });
  });

  it('supports Stage 3 metadata, subclass inheritance with sibling isolation, pipeline order, and inspect()', async () => {
    const stage3ClassMeta: Record<PropertyKey, unknown> = {};
    const stage3MethodMeta = stage3ClassMeta;

    class BaseSearchController {
      @HttpQuery('/base-only')
      @AcceptQuery('application/json')
      baseSearch() {
        return { from: 'base' };
      }
    }

    @Controller('/admin')
    class AdminSearchController extends BaseSearchController {
      @HttpQuery('/search')
      adminSearch() {
        return { from: 'admin' };
      }
    }

    @Controller('/public')
    class PublicSearchController extends BaseSearchController {
      @HttpQuery('/search')
      publicSearch() {
        return { from: 'public' };
      }
    }

    class Stage3Controller {
      run() {
        return { stage: 3 };
      }
    }
    HttpQuery('/run')(Stage3Controller.prototype.run as never, {
      kind: 'method',
      name: 'run',
      static: false,
      private: false,
      metadata: stage3MethodMeta,
    } as never);
    AcceptQuery('application/json')(Stage3Controller.prototype.run as never, {
      kind: 'method',
      name: 'run',
      static: false,
      private: false,
      metadata: stage3MethodMeta,
    } as never);
    Controller('/s3')(Stage3Controller as never, {
      kind: 'class',
      name: 'Stage3Controller',
      metadata: stage3ClassMeta,
    } as never);

    const trace: string[] = [];
    const BodySchema = {
      '~standard': {
        version: 1 as const,
        vendor: 'test',
        validate: (v: unknown) => {
          trace.push('validate');
          return { value: v };
        },
      },
    };

    @Controller('/pipeline')
    class PipelineController {
      @HttpQuery('/run')
      @AcceptQuery('application/json')
      @UseMiddleware((_ctx, next) => {
        trace.push('middleware');
        return next();
      })
      @UseGuard(() => {
        trace.push('guard');
        return true;
      })
      @Validate({ body: BodySchema })
      @UseInterceptor(async (_ctx, next) => {
        trace.push('interceptor:before');
        const out = await next();
        trace.push('interceptor:after');
        return out;
      })
      run(@Body() body: unknown) {
        trace.push('handler');
        return body;
      }
    }

    @Module({
      controllers: [
        AdminSearchController,
        PublicSearchController,
        Stage3Controller,
        PipelineController,
      ],
    })
    class QueryClassModule {}

    const app = createMockApp();
    const reg = registerModule(app, QueryClassModule);

    const inspection = reg.inspect();
    expect(
      inspection.routes.some((r) => r.method === 'QUERY' && r.path === '/pipeline/run')
    ).toBe(true);
    expect(
      inspection.routes.some((r) => r.method === 'QUERY' && r.path === '/admin/base-only')
    ).toBe(true);
    expect(
      inspection.routes.some((r) => r.method === 'QUERY' && r.path === '/public/base-only')
    ).toBe(true);
    expect(formatInspectionText(inspection)).toMatch(/QUERY\s+\/pipeline\/run/);

    const adminRes = await app.dispatch('QUERY', '/admin/base-only', {
      'content-type': 'application/json',
    });
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toEqual({ from: 'base' });

    const publicRes = await app.dispatch('QUERY', '/public/base-only', {
      'content-type': 'application/json',
    });
    expect(publicRes.status).toBe(200);
    expect(publicRes.body).toEqual({ from: 'base' });

    const s3Res = await app.dispatch('QUERY', '/s3/run', { 'content-type': 'application/json' });
    expect(s3Res.status).toBe(200);
    expect(s3Res.body).toEqual({ stage: 3 });

    const pipeRes = await app.dispatch(
      'QUERY',
      '/pipeline/run',
      { 'content-type': 'application/json' },
      { ok: true }
    );
    expect(pipeRes.status).toBe(200);
    expect(trace).toEqual([
      'middleware',
      'guard',
      'validate',
      'interceptor:before',
      'handler',
      'interceptor:after',
    ]);
  });
});
