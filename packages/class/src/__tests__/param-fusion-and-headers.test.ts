import { describe, it, expect } from 'vitest';
import {
  Controller,
  Get,
  Header,
  Post,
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
    req: {} as RouteContext['req'],
    res: {} as RouteContext['res'],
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
    setHeader() {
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
  };
  return { ctx, out: () => ({ status, body }) };
}

describe('Single-param fusion, validated bag shape & lowercase headers', () => {
  it('normalizes mixed-case headers across Web Headers and plain Record and keeps 4-key validated bag', async () => {
    const CustomUser = createParamDecorator<string>((prefix, ctx) => `${prefix}:${ctx.get('x-user')}`);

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

      @Post('/body-shape')
      @Validate({ body: stringSchema('name') })
      bodyShape(@Validated('body') b: { name: string }, @CtxStateValidated() _unused?: unknown) {
        return b;
      }
    }

    function CtxStateValidated(): ParameterDecorator {
      return createParamDecorator((_, c) => c.state.validated)();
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
    expect(Object.keys(c2.ctx.state.validated as object)).toEqual([
      'body',
      'query',
      'params',
      'headers',
    ]);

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

    const c7 = makeCtx({ body: async () => ({ name: 'nextrush' }) });
    await routes.get('POST /fusion/body-shape')!(c7.ctx);
    expect(Object.keys(c7.ctx.state.validated as object)).toEqual([
      'body',
      'query',
      'params',
      'headers',
    ]);
  });
});
