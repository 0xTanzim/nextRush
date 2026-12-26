import type { Context, Middleware, RouteHandler } from '@nextrush/types';
import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type { MetadataContribution } from '@nextrush/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createRouter, endpoint, Router } from '../router';

function createMockContext(overrides: Partial<Context> = {}): Context {
  return {
    method: 'GET',
    path: '/',
    params: {},
    query: {},
    body: undefined,
    headers: {},
    status: 200,
    state: {},
    json: vi.fn(),
    send: vi.fn(),
    html: vi.fn(),
    redirect: vi.fn(),
    set: vi.fn(),
    get: vi.fn(),
    next: vi.fn(),
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    raw: { req: {} as any, res: {} as any },
    ...overrides,
  } as Context;
}

function contributingMiddleware(contribution: MetadataContribution): Middleware {
  const mw: Middleware = async (_ctx, next) => {
    await next();
  };
  Object.defineProperty(mw, ROUTE_METADATA, { value: contribution, enumerable: false });
  return mw;
}

describe('endpoint()', () => {
  it('returns a marker carrying its metadata under ROUTE_METADATA', () => {
    const marker = endpoint({ summary: 'Create user' });
    expect(marker[ROUTE_METADATA]).toEqual({ summary: 'Create user' });
  });

  it('is not a function (never executed as middleware)', () => {
    expect(typeof endpoint({ summary: 'x' })).not.toBe('function');
  });
});

describe('compileRoutes() metadata and projection', () => {
  let router: Router;
  beforeEach(() => {
    router = createRouter();
  });

  it('lists every registered route (static and param) with method and pattern', () => {
    router.get('/health', vi.fn<RouteHandler>());
    router.get('/users/:id', vi.fn<RouteHandler>());
    router.post('/users', vi.fn<RouteHandler>());

    const routes = router.compileRoutes().filter((r) => !r.autoHead);
    const keys = routes.map((r) => `${r.method} ${r.pattern}`).sort();
    expect(keys).toEqual(['GET /health', 'GET /users/:id', 'POST /users']);

    const byId = routes.find((r) => `${r.method} ${r.pattern}` === 'GET /users/:id');
    expect(byId?.method).toBe('GET');
    expect(byId?.pattern).toBe('/users/:id');
  });

  it('yields a compiled route with no metadata for a bare route', () => {
    router.get('/hello', vi.fn<RouteHandler>());
    const [route] = router.compileRoutes().filter((r) => !r.autoHead);
    expect(`${route?.method} ${route?.pattern}`).toBe('GET /hello');
    expect(route?.metadata).toBeUndefined();
  });

  it('captures endpoint() metadata on the route', () => {
    router.post('/users', endpoint({ summary: 'Create a user', tags: ['users'] }), vi.fn<RouteHandler>());
    const [route] = router.compileRoutes().filter((r) => !r.autoHead);
    expect(route?.metadata?.summary).toBe('Create a user');
    expect(route?.metadata?.tags).toEqual(['users']);
  });

  it('captures a contributing middleware (validate-style) request schema', () => {
    const schema = { '~standard': { version: 1 as const, vendor: 'test', validate: () => ({ value: {} }) } };
    router.post('/users', contributingMiddleware({ request: { body: schema } }), vi.fn<RouteHandler>());
    const [route] = router.compileRoutes().filter((r) => !r.autoHead);
    expect(route?.metadata?.request?.body).toBe(schema);
  });

  it('returns a readonly snapshot', () => {
    router.get('/x', vi.fn<RouteHandler>());
    const routes = router.compileRoutes().filter((r) => !r.autoHead);
    expect(Array.isArray(routes)).toBe(true);
    expect(routes).toHaveLength(1);
  });

  it('preserves route authPolicy in compiled metadata so security analysis can read declared intent', () => {
    router.post('/hooks/stripe', endpoint({ authPolicy: 'webhook-hmac' }), vi.fn<RouteHandler>());
    router.post('/orders', endpoint({ authPolicy: 'authorized' }), vi.fn<RouteHandler>());
    const routes = router.compileRoutes().filter((r) => !r.autoHead);
    const byKey = new Map(routes.map((r) => [`${r.method} ${r.pattern}`, r]));
    expect(byKey.get('POST /hooks/stripe')?.metadata?.authPolicy).toBe('webhook-hmac');
    expect(byKey.get('POST /orders')?.metadata?.authPolicy).toBe('authorized');
  });
});

describe('contribution merge semantics', () => {
  let router: Router;
  beforeEach(() => {
    router = createRouter();
  });

  it('merges across contributors: request from one, responses/summary from another', () => {
    const bodySchema = { '~standard': { version: 1 as const, vendor: 'test', validate: () => ({ value: {} }) } };
    const resSchema = { '~standard': { version: 1 as const, vendor: 'test', validate: () => ({ value: {} }) } };
    router.post('/users',
      contributingMiddleware({ request: { body: bodySchema } }),
      endpoint({ summary: 'Create', responses: { 201: resSchema } }),
      vi.fn<RouteHandler>()
    );
    const [route] = router.compileRoutes().filter((r) => !r.autoHead);
    expect(route?.metadata?.request?.body).toBe(bodySchema);
    expect(route?.metadata?.summary).toBe('Create');
    expect(route?.metadata?.responses?.[201]).toBe(resSchema);
  });

  it('last-write-wins for scalars/arrays; per-key merge for responses map', () => {
    const a = { '~standard': { version: 1 as const, vendor: 't', validate: () => ({ value: {} }) } };
    const b = { '~standard': { version: 1 as const, vendor: 't', validate: () => ({ value: {} }) } };
    router.get('/x',
      endpoint({ summary: 'first', tags: ['a'], responses: { 200: a } }),
      endpoint({ summary: 'second', tags: ['b'], responses: { 404: b } }),
      vi.fn<RouteHandler>()
    );
    const [route] = router.compileRoutes().filter((r) => !r.autoHead);
    expect(route?.metadata?.summary).toBe('second');
    expect(route?.metadata?.tags).toEqual(['b']);
    expect(route?.metadata?.responses).toEqual({ 200: a, 404: b });
  });
});

describe('markers never enter the executed chain', () => {
  it('dispatches correctly with an endpoint() marker present', async () => {
    const router = createRouter();
    const handler = vi.fn();
    router.get('/x', endpoint({ summary: 'x' }), handler);

    const ctx = createMockContext({ method: 'GET', path: '/x' });
    await router.routes()(ctx, async () => {});

    expect(handler).toHaveBeenCalledOnce();
  });

  it('still runs a contributing middleware function in the chain', async () => {
    const router = createRouter();
    const order: string[] = [];
    const mw = contributingMiddleware({ summary: 'x' });
    const wrapped: Middleware = async (ctx, next) => {
      order.push('mw');
      await mw(ctx, next);
    };
    const handler = vi.fn(() => void order.push('handler'));
    router.get('/x', wrapped, handler);

    const ctx = createMockContext({ method: 'GET', path: '/x' });
    await router.routes()(ctx, async () => {});

    expect(order).toEqual(['mw', 'handler']);
    expect(handler).toHaveBeenCalledOnce();
  });
});

describe('mounted route metadata preservation', () => {
  let parent: Router;
  let sub: Router;
  const bodySchema = { '~standard': { version: 1 as const, vendor: 'test', validate: () => ({ value: {} }) } };
  const resSchema = { '~standard': { version: 1 as const, vendor: 'test', validate: () => ({ value: {} }) } };

  beforeEach(() => {
    parent = createRouter();
    sub = createRouter();
  });

  it('keeps a contributing middleware (validate-style) request schema after mount (1.1)', () => {
    sub.post('/register', contributingMiddleware({ request: { body: bodySchema } }), vi.fn<RouteHandler>());
    parent.mount('/auth', sub);

    const row = parent.compileRoutes().find((r) => `${r.method} ${r.pattern}` === 'POST /auth/register');
    expect(row).toBeDefined();
    expect(row?.metadata?.request?.body).toBe(bodySchema);
  });

  it('keeps endpoint() marker metadata (summary/tags/responses) after mount (1.2)', () => {
    sub.post(
      '/register',
      endpoint({ summary: 'Register', tags: ['auth'], responses: { 201: resSchema } }),
      vi.fn<RouteHandler>()
    );
    parent.mount('/auth', sub);

    const row = parent.compileRoutes().find((r) => `${r.method} ${r.pattern}` === 'POST /auth/register');
    expect(row?.metadata?.summary).toBe('Register');
    expect(row?.metadata?.tags).toEqual(['auth']);
    expect(row?.metadata?.responses?.[201]).toBe(resSchema);
  });

  it('exposes the complete merged metadata, content-equal to the source apart from the path (1.3)', () => {
    sub.post(
      '/users/:id',
      contributingMiddleware({ request: { body: bodySchema } }),
      endpoint({ summary: 'Update user', tags: ['users'], responses: { 200: resSchema } }),
      vi.fn<RouteHandler>()
    );
    parent.mount('/api', sub);

    const sourceRow = sub.compileRoutes().find((r) => `${r.method} ${r.pattern}` === 'POST /users/:id');
    const mountedRow = parent.compileRoutes().find((r) => `${r.method} ${r.pattern}` === 'POST /api/users/:id');
    expect(sourceRow).toBeDefined();
    expect(mountedRow).toBeDefined();
    expect(mountedRow?.pattern).toBe('/api/users/:id');
    expect(mountedRow?.metadata).toEqual(sourceRow?.metadata);
    expect(mountedRow?.metadata?.summary).toBe('Update user');
    expect(mountedRow?.metadata?.request?.body).toBe(bodySchema);
  });

  it('does not duplicate metadata rows or merge contributions twice when the parent adds nothing (1.4)', () => {
    sub.post(
      '/login',
      contributingMiddleware({ request: { body: bodySchema } }),
      endpoint({ summary: 'Login' }),
      vi.fn<RouteHandler>()
    );
    parent.mount('/auth', sub);

    const rows = parent.compileRoutes().filter((r) => r.pattern === '/auth/login' && !r.autoHead);
    expect(rows).toHaveLength(1);
    const sourceRow = sub.compileRoutes().find((r) => `${r.method} ${r.pattern}` === 'POST /login');
    expect(rows[0]?.metadata).toEqual(sourceRow?.metadata);
  });

  it('leaves metadata-free mounted routes undefined, like direct registration (1.4)', () => {
    sub.get('/ping', vi.fn<RouteHandler>());
    parent.mount('/ops', sub);

    const row = parent.compileRoutes().find((r) => `${r.method} ${r.pattern}` === 'GET /ops/ping');
    expect(row).toBeDefined();
    expect(row?.metadata).toBeUndefined();
  });

  it('still does not copy derived HEAD entries; the GET metadata is preserved (1.5)', () => {
    sub.get(
      '/status',
      endpoint({ summary: 'Status' }),
      vi.fn<RouteHandler>()
    );
    parent.mount('/auth', sub);

    const routes = parent.compileRoutes().filter((r) => !r.autoHead);
    expect(routes.find((r) => `${r.method} ${r.pattern}` === 'HEAD /auth/status')).toBeUndefined();
    const getRow = routes.find((r) => `${r.method} ${r.pattern}` === 'GET /auth/status');
    expect(getRow?.metadata?.summary).toBe('Status');
  });

  it('carries metadata on the per-method copies of a sub-router all() route (1.5)', () => {
    sub.all(
      '/y',
      endpoint({ summary: 'Any method', tags: ['wild'] }),
      vi.fn<RouteHandler>()
    );
    parent.mount('/auth', sub);

    const routes = parent.compileRoutes().filter((r) => r.pattern === '/auth/y');
    expect(routes.length).toBeGreaterThan(0);
    for (const row of routes) {
      expect(row.metadata?.summary).toBe('Any method');
      expect(row.metadata?.tags).toEqual(['wild']);
    }
  });

  it('executes mounted middleware exactly once, in order, unchanged (1.1 runtime guard)', async () => {
    const order: string[] = [];
    const traced = contributingMiddleware({ request: { body: bodySchema } });
    const wrapped: Middleware = async (ctx, next) => {
      order.push('mw');
      await traced(ctx, next);
    };
    const handler = vi.fn(() => void order.push('handler'));
    sub.post('/register', wrapped, handler);
    parent.mount('/auth', sub);

    const ctx = createMockContext({ method: 'POST', path: '/auth/register' });
    await parent.routes()(ctx, async () => {});

    expect(order).toEqual(['mw', 'handler']);
    expect(handler).toHaveBeenCalledOnce();
  });
});
