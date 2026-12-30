import { describe, it, expect } from 'vitest';
import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Validate,
  Validated,
  createParamDecorator,
  registerControllers,
  type AppLike,
  type HttpMethod,
  type RouteContext,
  type RouteHandler,
  type StandardSchemaV1,
} from '../index.js';

function stringSchema(key: string): StandardSchemaV1<unknown, Record<string, string>> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(input: unknown) {
        const obj = (input ?? {}) as Record<string, unknown>;
        if (typeof obj[key] !== 'string') {
          return { issues: [{ message: `missing ${key}`, path: [key] }] };
        }
        return { value: obj as Record<string, string> };
      },
    },
  };
}

function makeApp() {
  const routes = new Map<string, RouteHandler>();
  const app: AppLike = {
    route(method: HttpMethod, path: string, handler: RouteHandler) {
      routes.set(`${method} ${path}`, handler);
    },
  };
  return { routes, app };
}

function makeCtx(overrides: Partial<RouteContext> = {}): {
  ctx: RouteContext;
  out: () => { status: number; body: unknown };
} {
  let status = 200;
  let body: unknown;
  const rawHeaders = (overrides.headers ?? {}) as Record<string, string>;
  const ctx: RouteContext = {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    headers: rawHeaders,
    state: {},
    get(name: string) {
      if (rawHeaders instanceof Headers) {
        return rawHeaders.get(name) ?? undefined;
      }
      const lower = name.toLowerCase();
      for (const k of Object.keys(rawHeaders)) {
        if (k.toLowerCase() === lower) return rawHeaders[k];
      }
      return undefined;
    },
    body: async () => undefined,
    status(code: number) {
      status = code;
      return this;
    },
    set() {
      return this;
    },
    json(v: unknown) {
      body = v;
      return new Response(JSON.stringify(v), { status });
    },
    text(v: string) {
      body = v;
      return new Response(v, { status });
    },
    send(v: unknown) {
      body = v;
      return new Response(String(v), { status });
    },
    redirect() {
      return new Response(null, { status: 302 });
    },
    ...overrides,
  } as unknown as RouteContext;
  return { ctx, out: () => ({ status, body }) };
}

describe('Single-param fusion, validated bag shape & lowercase headers', () => {
  it('normalizes mixed-case headers across Web Headers and plain Record and keeps 4-key validated bag', async () => {
    const CustomUser = createParamDecorator<string>((prefix, ctx) => `${prefix}:${ctx.get?.('x-user')}`);

    @Controller('/fusion')
    class FusionController {
      @Get('/params/:id')
      @Validate({ params: stringSchema('id') })
      withParams(@Validated('params') p: { id: string }) {
        return { p };
      }

      @Get('/query')
      @Validate({ query: stringSchema('q') })
      withQuery(@Validated('query') q: { q: string }) {
        return { q };
      }

      @Get('/headers-validated')
      @Validate({ headers: stringSchema('x-custom-token') })
      withHeaders(@Validated('headers') h: Record<string, string>) {
        return { h };
      }

      @Get('/header-single')
      singleHeader(@Header('X-Trace-Id') traceId: string | undefined) {
        return { traceId };
      }

      @Get('/custom-single')
      singleCustom(@CustomUser('usr') user: string) {
        return { user };
      }
    }

    const { app, routes } = makeApp();
    registerControllers(app, [FusionController]);

    const c1 = makeCtx({ params: { id: '42' } });
    await routes.get('GET /fusion/params/:id')!(c1.ctx);
    expect(c1.out().body).toEqual({ p: { id: '42' } });
    expect(Object.keys(c1.ctx.state.validated as object)).toEqual([
      'body',
      'query',
      'params',
      'headers',
    ]);

    const c2 = makeCtx({ query: { q: 'hello' } });
    await routes.get('GET /fusion/query')!(c2.ctx);
    expect(c2.out().body).toEqual({ q: { q: 'hello' } });

    const webHeaders = new Headers({ 'X-Custom-Token': 'tok-1', 'X-Other': 'ignored' });
    const c3 = makeCtx({ headers: webHeaders as unknown as Record<string, string> });
    await routes.get('GET /fusion/headers-validated')!(c3.ctx);
    expect(c3.out().body).toEqual({ h: { 'x-custom-token': 'tok-1', 'x-other': 'ignored' } });

    const c4 = makeCtx({ headers: { 'X-Custom-Token': 'tok-plain' } });
    await routes.get('GET /fusion/headers-validated')!(c4.ctx);
    expect(c4.out().body).toEqual({ h: { 'x-custom-token': 'tok-plain' } });

    const c5 = makeCtx({ headers: { 'X-Trace-Id': 'tr-99' } });
    await routes.get('GET /fusion/header-single')!(c5.ctx);
    expect(c5.out().body).toEqual({ traceId: 'tr-99' });

    const c6 = makeCtx({ headers: { 'x-user': 'ada' } });
    await routes.get('GET /fusion/custom-single')!(c6.ctx);
    expect(c6.out().body).toEqual({ user: 'usr:ada' });
  });

  it('reads transformed, coerced, and stripped values from @Validate for keyed and bare @Body, @Query, @Param, and @Header', async () => {
    const bodySchema: StandardSchemaV1<unknown, { email: string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(input: unknown) {
          const rec = (input ?? {}) as Record<string, unknown>;
          if (typeof rec.email !== 'string') {
            return { issues: [{ message: 'email required', path: ['email'] }] };
          }
          return { value: { email: rec.email.trim().toLowerCase() } };
        },
      },
    };
    const querySchema: StandardSchemaV1<unknown, { page: number }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(input: unknown) {
          const rec = (input ?? {}) as Record<string, unknown>;
          const page = Number(rec.page);
          if (!Number.isInteger(page) || page < 1) {
            return { issues: [{ message: 'invalid page', path: ['page'] }] };
          }
          return { value: { page } };
        },
      },
    };
    const paramsSchema: StandardSchemaV1<unknown, { id: number }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(input: unknown) {
          const rec = (input ?? {}) as Record<string, unknown>;
          const id = Number(rec.id);
          if (!Number.isInteger(id)) {
            return { issues: [{ message: 'invalid id', path: ['id'] }] };
          }
          return { value: { id } };
        },
      },
    };
    const headersSchema: StandardSchemaV1<unknown, { 'x-tenant': string }> = {
      '~standard': {
        version: 1,
        vendor: 'test',
        validate(input: unknown) {
          const rec = (input ?? {}) as Record<string, unknown>;
          if (typeof rec['x-tenant'] !== 'string') {
            return { issues: [{ message: 'x-tenant required', path: ['x-tenant'] }] };
          }
          return { value: { 'x-tenant': rec['x-tenant'].trim().toLowerCase() } };
        },
      },
    };

    @Controller('/validated-params')
    class ValidatedParamsController {
      @Post('/:id')
      @Validate({ body: bodySchema, query: querySchema, params: paramsSchema, headers: headersSchema })
      keyed(
        @Body('email') email: string,
        @Body('isAdmin') isAdmin: unknown,
        @Query('page') page: number,
        @Param('id') id: number,
        @Header('X-Tenant') tenant: string,
      ) {
        return { email, isAdmin, page, pageType: typeof page, id, idType: typeof id, tenant };
      }

      @Post('/:id/bare')
      @Validate({ body: bodySchema, query: querySchema, params: paramsSchema, headers: headersSchema })
      bare(
        @Body() body: { email: string },
        @Query() query: { page: number },
        @Param() params: { id: number },
        @Header() headers: { 'x-tenant': string },
      ) {
        return { body, query, params, headers };
      }

      @Get('/:id/query-only')
      @Validate({ query: querySchema })
      queryOnly(
        @Query('page') page: number,
        @Param('id') id: string,
        @Header('X-Tenant') tenant: string,
      ) {
        return { page, pageType: typeof page, id, idType: typeof id, tenant };
      }

      @Post('/:id/proto')
      @Validate({ body: bodySchema, query: querySchema, params: paramsSchema, headers: headersSchema })
      protoGuard(
        @Body('__proto__') bProto: unknown,
        @Query('constructor') qCtor: unknown,
        @Param('toString') pToString: unknown,
        @Header('__proto__') hProto: unknown,
      ) {
        return { bProto, qCtor, pToString, hProto };
      }
    }

    const { app, routes } = makeApp();
    registerControllers(app, [ValidatedParamsController]);

    const keyedCtx = makeCtx({
      method: 'POST',
      body: { email: '  ADA@EXAMPLE.COM  ', isAdmin: true },
      query: { page: '42', extra: 'drop-me' },
      params: { id: '7', extra: 'drop-me' },
      headers: { 'X-Tenant': '  ACME  ', 'X-Extra': 'drop-me' },
    });
    await routes.get('POST /validated-params/:id')!(keyedCtx.ctx);
    expect(keyedCtx.out().body).toEqual({
      email: 'ada@example.com',
      isAdmin: undefined,
      page: 42,
      pageType: 'number',
      id: 7,
      idType: 'number',
      tenant: 'acme',
    });

    const bareCtx = makeCtx({
      method: 'POST',
      body: { email: '  GRACE@EXAMPLE.COM  ', isAdmin: true },
      query: { page: '3', extra: 'drop-me' },
      params: { id: '9', extra: 'drop-me' },
      headers: { 'X-Tenant': '  BETA  ', 'X-Extra': 'drop-me' },
    });
    await routes.get('POST /validated-params/:id/bare')!(bareCtx.ctx);
    expect(bareCtx.out().body).toEqual({
      body: { email: 'grace@example.com' },
      query: { page: 3 },
      params: { id: 9 },
      headers: { 'x-tenant': 'beta' },
    });

    const partialCtx = makeCtx({
      method: 'GET',
      query: { page: '5' },
      params: { id: '7' },
      headers: { 'X-Tenant': '  RAW  ' },
    });
    await routes.get('GET /validated-params/:id/query-only')!(partialCtx.ctx);
    expect(partialCtx.out().body).toEqual({
      page: 5,
      pageType: 'number',
      id: '7',
      idType: 'string',
      tenant: '  RAW  ',
    });

    const protoCtx = makeCtx({
      method: 'POST',
      body: { email: 'ada@example.com' },
      query: { page: '1' },
      params: { id: '1' },
      headers: { 'x-tenant': 'acme' },
    });
    await routes.get('POST /validated-params/:id/proto')!(protoCtx.ctx);
    expect(protoCtx.out().body).toEqual({
      bProto: undefined,
      qCtor: undefined,
      pToString: undefined,
      hProto: undefined,
    });
  });

  it('preserves exact argument binding for 5, 6, 7, and 8 decorated sync parameters without array/apply drift', async () => {
    @Controller('/multi-args')
    class MultiArgsController {
      @Get('/five/:a/:b')
      five(
        @Param('a') a: string,
        @Param('b') b: string,
        @Query('c') c: string,
        @Query('d') d: string,
        @Header('x-e') e: string,
      ) {
        return [a, b, c, d, e];
      }

      @Get('/six/:a/:b')
      six(
        @Param('a') a: string,
        @Param('b') b: string,
        @Query('c') c: string,
        @Query('d') d: string,
        @Header('x-e') e: string,
        @Header('x-f') f: string,
      ) {
        return [a, b, c, d, e, f];
      }

      @Get('/eight/:a/:b/:c/:d')
      eight(
        @Param('a') a: string,
        @Param('b') b: string,
        @Param('c') c: string,
        @Param('d') d: string,
        @Query('e') e: string,
        @Query('f') f: string,
        @Header('x-g') g: string,
        @Header('x-h') h: string,
      ) {
        return [a, b, c, d, e, f, g, h];
      }
    }

    const { routes, app } = makeApp();
    registerControllers(app, [MultiArgsController]);

    const c5 = makeCtx({
      params: { a: '1', b: '2' },
      query: { c: '3', d: '4' },
      headers: { 'x-e': '5' },
    });
    await routes.get('GET /multi-args/five/:a/:b')!(c5.ctx);
    expect(c5.out().body).toEqual(['1', '2', '3', '4', '5']);

    const c6 = makeCtx({
      params: { a: 'acme', b: '42' },
      query: { c: 'items', d: 'USD' },
      headers: { 'x-e': 'Bearer tok', 'x-f': 'req-1' },
    });
    await routes.get('GET /multi-args/six/:a/:b')!(c6.ctx);
    expect(c6.out().body).toEqual(['acme', '42', 'items', 'USD', 'Bearer tok', 'req-1']);

    const c8 = makeCtx({
      params: { a: 'p0', b: 'p1', c: 'p2', d: 'p3' },
      query: { e: 'q4', f: 'q5' },
      headers: { 'x-g': 'h6', 'x-h': 'h7' },
    });
    await routes.get('GET /multi-args/eight/:a/:b/:c/:d')!(c8.ctx);
    expect(c8.out().body).toEqual(['p0', 'p1', 'p2', 'p3', 'q4', 'q5', 'h6', 'h7']);
  });

  it('handles 7-param, sparse-slot, denied-key, and 5-param-with-body controllers in buildFusedAction', async () => {
    @Controller('/fused-extended')
    class FusedExtendedController {
      @Get('/seven/:a/:b')
      seven(
        @Param('a') a: string,
        @Param('b') b: string,
        @Query('c') c: string,
        @Query('d') d: string,
        @Header('x-e') e: string,
        @Header('x-f') f: string,
        @Param('__proto__') g: unknown,
      ) {
        return [a, b, c, d, e, f, g];
      }

      @Get('/sparse/:a/:b')
      sparse(
        @Param('a') a: string,
        unannotated: unknown,
        @Param('b') b: string,
        @Query('c') c: string,
        @Header('x-d') d: string,
      ) {
        return [a, unannotated, b, c, d];
      }

      @Post('/five-body/:a/:b')
      fiveBody(
        @Param('a') a: string,
        @Param('b') b: string,
        @Query('c') c: string,
        @Header('x-d') d: string,
        @Body('payload') payload: string,
      ) {
        return [a, b, c, d, payload];
      }
    }

    const { routes, app } = makeApp();
    registerControllers(app, [FusedExtendedController]);

    const c7 = makeCtx({
      params: { a: '1', b: '2' },
      query: { c: '3', d: '4' },
      headers: { 'x-e': '5', 'x-f': '6' },
    });
    await routes.get('GET /fused-extended/seven/:a/:b')!(c7.ctx);
    expect(c7.out().body).toEqual(['1', '2', '3', '4', '5', '6', undefined]);

    const cSparse = makeCtx({
      params: { a: 'pa', b: 'pb' },
      query: { c: 'qc' },
      headers: { 'x-d': 'hd' },
    });
    await routes.get('GET /fused-extended/sparse/:a/:b')!(cSparse.ctx);
    expect(cSparse.out().body).toEqual(['pa', undefined, 'pb', 'qc', 'hd']);

    const cBody = makeCtx({
      method: 'POST',
      params: { a: 'pa', b: 'pb' },
      query: { c: 'qc' },
      headers: { 'x-d': 'hd' },
      body: { payload: 'hello' },
    });
    await routes.get('POST /fused-extended/five-body/:a/:b')!(cBody.ctx);
    expect(cBody.out().body).toEqual(['pa', 'pb', 'qc', 'hd', 'hello']);
  });
});
