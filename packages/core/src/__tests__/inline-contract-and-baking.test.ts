import {
  ROUTE_METADATA,
  StageKind,
  type CompiledMatcher,
  type CompiledRouteIR,
  type Context,
  type HttpMethod,
  type Middleware,
  type RouteEntry,
  type RouteHandler,
  type RouteMatch,
  type Router,
  type StandardSchemaV1,
} from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { ValidationError } from '@nextrush/errors';
import { createApp } from '../application';
import { classifyStageKind } from '@nextrush/shared/executor';

function createStringSchema(minLen: number): StandardSchemaV1<string, string> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        if (typeof value === 'string' && value.length >= minLen) {
          return { value };
        }
        return { issues: [{ message: `Expected string of length >= ${minLen}` }] };
      },
    },
  };
}

function createBodySchema(): StandardSchemaV1<{ name: string }, { name: string }> {
  return {
    '~standard': {
      version: 1,
      vendor: 'test',
      validate(value: unknown) {
        if (
          typeof value === 'object' &&
          value !== null &&
          typeof (value as { name?: unknown }).name === 'string' &&
          ((value as { name: string }).name).length > 0
        ) {
          return { value: { name: (value as { name: string }).name } };
        }
        return { issues: [{ message: 'name must be a non-empty string', path: ['name'] }] };
      },
    },
  };
}

function createStubRouter(): Router & {
  readonly registered: Array<{ method: string; path: string; entries: RouteEntry[] }>;
  readonly mounted: Array<{ path: string | readonly string[]; router: Router }>;
  sealed: boolean;
} {
  const registered: Array<{ method: string; path: string; entries: RouteEntry[] }> = [];
  const mounted: Array<{ path: string | readonly string[]; router: Router }> = [];
  const stub = {
    registered,
    mounted,
    sealed: false,
    get isSealed() {
      return stub.sealed;
    },
    seal() {
      stub.sealed = true;
      return stub;
    },
    mount(path: string | readonly string[], router: Router) {
      mounted.push({ path, router });
      return stub;
    },
    compileRoutes(): readonly CompiledRouteIR[] {
      return [];
    },
    compileMatcher(): CompiledMatcher {
      return {
        match: () => null,
        findAllowed: () => ({ allowed: [], allowHeader: '' }),
      };
    },
    get(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'GET', path, entries });
      return stub;
    },
    post(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'POST', path, entries });
      return stub;
    },
    put(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'PUT', path, entries });
      return stub;
    },
    delete(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'DELETE', path, entries });
      return stub;
    },
    patch(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'PATCH', path, entries });
      return stub;
    },
    query(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'QUERY', path, entries });
      return stub;
    },
    head(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'HEAD', path, entries });
      return stub;
    },
    options(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'OPTIONS', path, entries });
      return stub;
    },
    all(path: string, ...entries: RouteEntry[]) {
      registered.push({ method: 'ALL', path, entries });
      return stub;
    },
    route(method: HttpMethod, path: string, ...entries: RouteEntry[]) {
      registered.push({ method, path, entries });
      return stub;
    },
    use() {
      return stub;
    },
    redirect() {
      return stub;
    },
    routes(): Middleware {
      return async () => {};
    },
    match(): RouteMatch | null {
      return null;
    },
  };
  return stub;
}

describe('M-01c — Registration-time mount baking, router sealing, and inline contracts', () => {
  it('bakes real sub-routers directly into app.router.mount() with zero prefix-mount middleware', async () => {
    const mainRouter = createStubRouter();
    const subRouter = createStubRouter();
    const app = createApp({ router: mainRouter });

    app.route('/api/v1', subRouter);
    expect(mainRouter.mounted).toHaveLength(1);
    expect(mainRouter.mounted[0]).toEqual({ path: '/api/v1', router: subRouter });
    expect(app.middlewareCount).toBe(0);

    await app.ready();
    expect(mainRouter.sealed).toBe(true);
    expect(app.middlewareCount).toBe(0);
  });

  it('expands inline route contracts into ROUTE_METADATA + direct-mode VALIDATE stage', async () => {
    const mainRouter = createStubRouter();
    const app = createApp({ router: mainRouter });
    const handler: RouteHandler = (ctx) => {
      ctx.json({ created: ctx.body });
    };

    const bodySchema = createBodySchema();
    const querySchema = createStringSchema(1);
    const responseSchema = createStringSchema(1);

    app.post(
      '/users',
      {
        summary: 'Create user',
        statusCode: 201,
        body: bodySchema,
        query: querySchema,
        response: { 201: responseSchema },
      },
      handler
    );

    expect(mainRouter.registered).toHaveLength(1);
    const entry = mainRouter.registered[0]!;
    expect(entry.method).toBe('POST');
    expect(entry.path).toBe('/users');
    expect(entry.entries).toHaveLength(3);

    const metaMarker = entry.entries[0] as unknown as Record<symbol, Record<string, unknown>>;
    expect(metaMarker[ROUTE_METADATA]?.['summary']).toBe('Create user');
    expect(metaMarker[ROUTE_METADATA]?.['statusCode']).toBe(201);
    expect(metaMarker[ROUTE_METADATA]?.['request']).toEqual({
      body: bodySchema,
      query: querySchema,
    });
    expect(metaMarker[ROUTE_METADATA]?.['responses']).toEqual({ 201: responseSchema });
    expect(metaMarker[ROUTE_METADATA]?.['bodySchema']).toBeUndefined();
    expect(metaMarker[ROUTE_METADATA]?.['responseSchemas']).toBeUndefined();

    const validateStage = entry.entries[1] as Middleware;
    expect(classifyStageKind(validateStage)).toBe(StageKind.VALIDATE);
    expect(entry.entries[2]).toBe(handler);

    let jsonOut: unknown;
    const badCtx = {
      status: 200,
      params: {},
      query: 'ok',
      headers: {},
      body: { name: '' },
      responded: false,
      json(v: unknown) {
        jsonOut = v;
        (this as unknown as { responded: boolean }).responded = true;
      },
    } as unknown as Context;

    let caught: unknown;
    try {
      await validateStage(badCtx, async () => {});
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    const validationErr = caught as ValidationError;
    expect(validationErr.status).toBe(400);
    expect(validationErr.code).toBe('VALIDATION_ERROR');
    expect(validationErr.details).toMatchObject({ target: 'body' });
    expect(badCtx.responded).toBe(false);

    const goodCtx = {
      status: 200,
      params: {},
      query: 'ok',
      headers: {},
      body: { name: 'Alice' },
      responded: false,
      json() {},
    } as unknown as Context;

    await validateStage(goodCtx, async () => {});
    expect(goodCtx.status).toBe(201);
    expect(goodCtx.responded).toBe(false);
    expect(goodCtx.body).toEqual({ name: 'Alice' });
  });
});
