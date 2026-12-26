import { describe, expect, it } from 'vitest';
import {
  Body,
  Controller,
  DuplicateRouteError,
  Get,
  Module,
  Post,
  Validate,
  Validated,
  ValidationError,
  defineController,
  normalizePath,
  registerControllers,
  registerModule,
  validated,
  type AppLike,
  type RouteContext,
  type RouteHandler,
  type StandardSchemaV1,
} from '../index.js';

function makeCtx(overrides: Partial<RouteContext> = {}): RouteContext & {
  _jsonCalls: { body: unknown; status?: number }[];
} {
  const _jsonCalls: { body: unknown; status?: number }[] = [];
  const ctx: RouteContext & {
    text(data: string, status?: number): unknown;
    _jsonCalls: { body: unknown; status?: number }[];
  } = {
    method: 'GET',
    path: '/',
    url: '/',
    headers: {},
    query: {},
    params: {},
    body: undefined,
    state: {},
    status: 200,
    _jsonCalls,
    get(name: string) {
      const value = this.headers[name.toLowerCase()];
      return Array.isArray(value) ? value[0] : value;
    },
    set() {},
    json(data: unknown, status?: number) {
      if (status !== undefined) this.status = status;
      _jsonCalls.push({ body: data, status });
      return undefined as never;
    },
    text(data: string, status?: number) {
      if (status !== undefined) this.status = status;
      _jsonCalls.push({ body: data, status });
      return undefined as never;
    },
    send(data: unknown, status?: number) {
      if (status !== undefined) this.status = status;
      _jsonCalls.push({ body: data, status });
      return undefined as never;
    },
    redirect() {
      return undefined as never;
    },
    ...overrides,
  };
  return ctx;
}

const apiKeyHeaderSchema: StandardSchemaV1<{ 'x-api-key': string; 'x-version': number }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(input: unknown) {
      if (!input || typeof input !== 'object') {
        return { issues: [{ message: 'headers must be an object' }] };
      }
      const rec = input as Record<string, unknown>;
      const key = rec['x-api-key'];
      if (typeof key !== 'string' || !key.startsWith('nr_')) {
        return { issues: [{ message: 'x-api-key must start with nr_', path: ['x-api-key'] }] };
      }
      const rawVer = rec['x-version'];
      const ver = rawVer === undefined ? 1 : Number(rawVer);
      if (!Number.isInteger(ver) || ver < 1) {
        return { issues: [{ message: 'x-version must be positive integer', path: ['x-version'] }] };
      }
      return { value: { 'x-api-key': key, 'x-version': ver } };
    },
  },
};

const asyncTenantHeaderSchema: StandardSchemaV1<{ 'x-tenant': string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    async validate(input: unknown) {
      await Promise.resolve();
      const rec = (input ?? {}) as Record<string, unknown>;
      if (typeof rec['x-tenant'] !== 'string' || rec['x-tenant'].length === 0) {
        return { issues: [{ message: 'x-tenant is required', path: ['x-tenant'] }] };
      }
      return { value: { 'x-tenant': rec['x-tenant'].trim().toLowerCase() } };
    },
  },
};

const bodySchema: StandardSchemaV1<{ name: string }> = {
  '~standard': {
    version: 1,
    vendor: 'test',
    validate(input: unknown) {
      const rec = (input ?? {}) as Record<string, unknown>;
      if (typeof rec.name !== 'string' || rec.name.trim().length === 0) {
        return { issues: [{ message: 'name required', path: ['name'] }] };
      }
      return { value: { name: rec.name.trim() } };
    },
  },
};

describe('Audit Gaps — @Validate({ headers }), Cross-Paradigm Duplicate Routes, defineController Typing', () => {
  it('validates @Validate({ headers }) at runtime, rejects invalid headers with 400 target="headers", and coerces @Validated("headers")', async () => {
    const routes = new Map<string, RouteHandler>();
    const app: AppLike = {
      route(method, path, handler) {
        routes.set(`${method} ${path}`, handler);
      },
    };

    @Controller('/headers-test')
    class HeadersController {
      @Get('/sync')
      @Validate({ headers: apiKeyHeaderSchema })
      getSync(@Validated('headers') hdrs: { 'x-api-key': string; 'x-version': number }) {
        return { key: hdrs['x-api-key'], version: hdrs['x-version'] };
      }

      @Get('/async')
      @Validate({ headers: asyncTenantHeaderSchema })
      getAsync(@Validated('headers') hdrs: { 'x-tenant': string }) {
        return { tenant: hdrs['x-tenant'] };
      }

      @Post('/multi')
      @Validate({ body: bodySchema, headers: apiKeyHeaderSchema })
      postMulti(
        @Body() body: { name: string },
        @Validated('headers') hdrs: { 'x-api-key': string; 'x-version': number },
      ) {
        return { name: body.name, version: hdrs['x-version'] };
      }
    }

    registerControllers(app, [HeadersController]);

    const badCtx = makeCtx({ headers: { 'x-api-key': 'bad' } });
    await routes.get('GET /headers-test/sync')!(badCtx);
    expect(badCtx._jsonCalls[0]?.status).toBe(400);
    expect(badCtx._jsonCalls[0]?.body).toMatchObject({
      code: 'VALIDATION_ERROR',
      target: 'headers',
    });

    const okCtx = makeCtx({ headers: { 'X-API-Key': 'nr_secret', 'X-Version': '2' } });
    await routes.get('GET /headers-test/sync')!(okCtx);
    expect(okCtx.status).toBe(200);
    expect(okCtx._jsonCalls[0]?.body).toEqual({ key: 'nr_secret', version: 2 });
    expect(validated(okCtx).headers).toEqual({ 'x-api-key': 'nr_secret', 'x-version': 2 });

    const asyncBad = makeCtx({ headers: {} });
    await routes.get('GET /headers-test/async')!(asyncBad);
    expect(asyncBad._jsonCalls[0]?.status).toBe(400);

    const asyncOk = makeCtx({ headers: { 'x-tenant': '  ACME  ' } });
    await routes.get('GET /headers-test/async')!(asyncOk);
    expect(asyncOk.status).toBe(200);
    expect(asyncOk._jsonCalls[0]?.body).toEqual({ tenant: 'acme' });

    const multiBadHeader = makeCtx({
      method: 'POST',
      body: { name: 'Ada' },
      headers: { 'x-api-key': 'nope' },
    });
    await routes.get('POST /headers-test/multi')!(multiBadHeader);
    expect(multiBadHeader._jsonCalls[0]?.status).toBe(400);
    expect(multiBadHeader._jsonCalls[0]?.body).toMatchObject({ target: 'headers' });

    const results = await Promise.all(
      Array.from({ length: 20 }, async (_, idx) => {
        const c = makeCtx({
          method: 'POST',
          body: { name: `  User-${idx}  ` },
          headers: { 'x-api-key': `nr_k${idx}`, 'x-version': String(idx + 1) },
        });
        await routes.get('POST /headers-test/multi')!(c);
        return c._jsonCalls[0]?.body;
      }),
    );
    expect(results[7]).toEqual({ name: 'User-7', version: 8 });
  });

  it('throws ValidationError with target="headers" when exception filters are attached or shortCircuit=false', async () => {
    const routes = new Map<string, RouteHandler>();
    const app: AppLike = {
      route(method, path, handler) {
        routes.set(`${method} ${path}`, handler);
      },
    };
    let caught: unknown;

    @Controller('/headers-throw')
    class ThrowController {
      @Get('/check')
      @Validate({ headers: apiKeyHeaderSchema })
      check() {
        return { ok: true };
      }
    }

    registerControllers(app, [ThrowController], {
      filters: [
        {
          catch(err: unknown) {
            caught = err;
            return { caught: true };
          },
        },
      ],
    });

    const ctx = makeCtx({ headers: {} });
    await routes.get('GET /headers-throw/check')!(ctx);
    expect(caught).toBeInstanceOf(ValidationError);
    expect((caught as ValidationError).target).toBe('headers');
    expect((caught as ValidationError).status).toBe(400);
  });

  it('detects duplicate routes when a functional route was already registered on app.router', () => {
    const existingRoutes = [{ method: 'GET', pattern: '/users' }];
    const app: AppLike & { router: { compileRoutes(): readonly { method: string; pattern: string }[] } } = {
      router: {
        compileRoutes: () => existingRoutes,
      },
      route() {},
    };

    @Controller('/users')
    class UsersController {
      @Get('/')
      list() {
        return [];
      }
    }

    expect(() => registerControllers(app, [UsersController])).toThrow(DuplicateRouteError);

    @Module({ controllers: [UsersController] })
    class AppModule {}

    expect(() => registerModule(app, AppModule)).toThrow(DuplicateRouteError);
  });

  it('narrows defineController() handler keys to callable methods on TInstance', () => {
    class TypedCtrl {
      readonly notAMethod = 42;
      ping() {
        return 'pong';
      }
    }

    const Wired = defineController({
      target: TypedCtrl,
      prefix: '/typed',
      routes: [
        { method: 'GET', path: '/ping', handler: 'ping' },
        // @ts-expect-error non-method property must not be accepted as route handler
        { method: 'GET', path: '/bad', handler: 'notAMethod' },
      ],
    });
    expect(Wired).toBe(TypedCtrl);
  });

  it('normalizes paths in linear O(N) time without ReDoS on repeated slashes', () => {
    expect(normalizePath('///api///', '///users///')).toBe('/api/users');
    expect(normalizePath('/', '/')).toBe('/');
    const payload = 'a' + '/'.repeat(50_000) + 'b';
    const t0 = performance.now();
    const out = normalizePath('/', payload);
    expect(performance.now() - t0).toBeLessThan(20);
    expect(out).toBe('/' + payload);
  });
});
