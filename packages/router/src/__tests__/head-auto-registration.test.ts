import type { HttpMethod } from '@nextrush/types';
import { describe, expect, it } from 'vitest';
import { createRouter, Router } from '../router';

const noop = (): void => {};

describe('HEAD auto-registration for GET routes', () => {
  it.each([
    { route: '/health', url: '/health', params: {} },
    { route: '/users/:id', url: '/users/42', params: { id: '42' } },
    { route: '/static/*', url: '/static/a/b.txt', params: { '*': 'a/b.txt' } },
  ])('HEAD mirrors GET for $route with the same handler, params, and routes() dispatch', async ({ route, url, params }) => {
    const router = createRouter();
    router.get(route, noop);
    const get = router.match('GET', url);
    const head = router.match('HEAD', url);
    expect(get?.handler).toBe(noop);
    expect(head?.handler).toBe(noop);
    expect(get?.params).toEqual(params);
    expect(head?.params).toEqual(params);

    const dispatch = router.routes();
    const headCtx = {
      method: 'HEAD',
      path: url,
      params: {},
      status: 200,
      responded: false,
      state: {},
      setNext: () => undefined,
      json: () => undefined,
    };
    await expect(dispatch(headCtx as never, async () => undefined)).resolves.toBeUndefined();
  });

  it('does not auto-register HEAD for non-GET methods', () => {
    const router = createRouter();
    router.post('/submit', noop);
    router.put('/replace', noop);

    expect(router.match('HEAD', '/submit')).toBeNull();
    expect(router.match('HEAD', '/replace')).toBeNull();
  });

  describe('an explicit router.head() always wins', () => {
    it.each(['after', 'before'] as const)('explicit head wins when registered %s the GET route', (when) => {
      const router = createRouter();
      const getHandler = (): void => {};
      const headHandler = (): void => {};
      if (when === 'after') {
        router.get('/x', getHandler);
        router.head('/x', headHandler);
      } else {
        router.head('/x', headHandler);
        router.get('/x', getHandler);
      }
      expect(router.match('HEAD', '/x')?.handler).toBe(headHandler);
      expect(router.match('GET', '/x')?.handler).toBe(getHandler);
      expect(router.match('HEAD', '/x')?.params).toEqual({});
      expect(router.match('GET', '/x')?.params).toEqual({});
    });
  });

  it.each([
    { label: 'HEAD', register: (r: Router) => r.head('/x', noop) },
    { label: 'GET', register: (r: Router) => r.get('/x', noop) },
  ])('rejects a genuine duplicate $label registration', ({ register }) => {
    const router = createRouter();
    register(router);
    expect(() => register(router)).toThrow(/already registered/);
  });

  it('marks derived HEAD with autoHead: true, and autoHead: false when explicit', () => {
    const derived = createRouter();
    derived.get('/users/:id', noop);
    const rows = derived.compileRoutes();
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.method === 'GET')?.autoHead).toBe(false);
    expect(rows.find((r) => r.method === 'HEAD')?.autoHead).toBe(true);
    const explicit = createRouter();
    const getHandler = (): void => {};
    const headHandler = (): void => {};
    explicit.get('/x', getHandler);
    const autoHeadId = explicit.match('HEAD', '/x')?.routeId;
    explicit.head('/x', headHandler);
    const headRows = explicit.compileRoutes().filter((r) => r.method === 'HEAD');
    expect(headRows).toHaveLength(1);
    expect(headRows[0]?.autoHead).toBe(false);
    expect(headRows[0]?.handler).toBe(headHandler);
    expect(explicit.match('HEAD', '/x')?.routeId).toBe(autoHeadId);
    expect(explicit.compileRoutes().filter((r) => r.method === 'GET')).toHaveLength(1);
    expect(() => explicit.head('/x', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_ROUTE_CONFLICT' }),
    );
  });

  it('replaces autoHead cleanly on parameterized and URI-aliased routes and enforces duplicate conflicts', () => {
    const router = createRouter();
    const getHandler = (): void => {};
    const headHandler = (): void => {};

    router.get('/users/:id', getHandler);
    expect(router.compileRoutes().find((r) => r.method === 'HEAD' && r.pattern === '/users/:id')?.autoHead).toBe(true);
    router.head('/users/:id', headHandler);
    const paramHead = router.compileRoutes().find((r) => r.method === 'HEAD' && r.pattern === '/users/:id');
    expect(paramHead?.autoHead).toBe(false);
    expect(paramHead?.handler).toBe(headHandler);
    expect(() => router.head('/users/:id', noop)).toThrowError(
      expect.objectContaining({ code: 'NR_RTR_ROUTE_CONFLICT' }),
    );

    router.get('/café%20bar', getHandler);
    router.head('/café%20bar', headHandler);
    expect(router.match('HEAD', '/café bar')?.handler).toBe(headHandler);
    expect(router.match('HEAD', '/café%20bar')?.handler).toBe(headHandler);
    expect(router.match('GET', '/café bar')?.handler).toBe(getHandler);
  });

  it('leaves router.all() working (its own HEAD registration must not conflict)', () => {
    const router = createRouter();
    router.all('/any', noop);

    const methods: HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
    for (const method of methods) {
      const matched = router.match(method, '/any');
      expect(matched?.handler).toBe(noop);
      expect(matched?.params).toEqual({});
    }
    const compiled = router.compileRoutes();
    expect(compiled.every((r) => r.isAnyMethod === true)).toBe(true);
    expect(compiled.filter((r) => r.method === 'HEAD')).toHaveLength(1);
  });

  it('leaves redirect() working (it registers GET and HEAD itself)', () => {
    const router = createRouter();
    router.redirect('/old', '/new');

    expect(router.compileRoutes().map((r) => [r.method, r.pattern, `${r.method} ${r.pattern}`])).toEqual([
      ['GET', '/old', 'GET /old'],
      ['HEAD', '/old', 'HEAD /old'],
    ]);
    const get = router.match('GET', '/old');
    const head = router.match('HEAD', '/old');
    expect(typeof get?.handler).toBe('function');
    expect(typeof head?.handler).toBe('function');
    expect(get?.params).toEqual({});
    expect(head?.params).toEqual({});
  });

  it('survives a mounted sub-router without a route conflict or duplicate rows', () => {
    const sub = createRouter();
    sub.get('/list', noop);
    sub.get('/:id', noop);

    const parent = createRouter();
    parent.mount('/users', sub);

    expect(parent.match('GET', '/users/list')?.handler).toBe(noop);
    expect(parent.match('HEAD', '/users/list')?.handler).toBe(noop);
    expect(parent.match('HEAD', '/users/list')?.params).toEqual({});
    expect(parent.match('HEAD', '/users/7')?.handler).toBe(noop);
    expect(parent.match('HEAD', '/users/7')?.params).toEqual({ id: '7' });

    const rows = parent.compileRoutes().filter((r) => !r.autoHead);
    expect(rows.filter((r) => r.method === 'HEAD')).toHaveLength(0);
    expect(rows.filter((r) => r.method === 'GET')).toHaveLength(2);
  });

  it('reports HEAD in the Allow set for a GET-only route', async () => {
    const router = createRouter();
    router.get('/only-get', noop);

    const middleware = router.allowedMethods();
    expect(typeof middleware).toBe('function');
    expect(router.match('HEAD', '/only-get')?.handler).toBe(noop);
    expect(router.match('HEAD', '/only-get')?.params).toEqual({});

    const headers = new Map<string, string>();
    const denied = {
      method: 'DELETE',
      path: '/only-get',
      status: 404,
      set: (name: string, value: string) => {
        headers.set(name, value);
      },
    };
    await middleware(denied as never, async () => {});
    expect(denied.status).toBe(405);
    expect(headers.get('Allow')).toBe('GET, HEAD');
    expect(headers.has('Accept-Query')).toBe(false);

    const optionsHeaders = new Map<string, string>();
    const options = {
      method: 'OPTIONS',
      path: '/only-get',
      status: 404,
      body: undefined as unknown,
      set: (name: string, value: string) => {
        optionsHeaders.set(name, value);
      },
    };
    await middleware(options as never, async () => {});
    expect(options.status).toBe(200);
    expect(options.body).toBe('');
    expect(optionsHeaders.get('Allow')).toBe('GET, HEAD');
  });

  it('clears derived HEAD entries on reset()', () => {
    const router = new Router();
    router.get('/x', noop);
    expect(router.match('HEAD', '/x')?.handler).toBe(noop);
    expect(router.match('HEAD', '/x')?.params).toEqual({});

    router.reset();
    expect(router.match('GET', '/x')).toBeNull();
    expect(router.match('HEAD', '/x')).toBeNull();

    router.get('/x', noop);
    expect(router.match('HEAD', '/x')?.handler).toBe(noop);
    expect(router.match('GET', '/x')?.handler).toBe(noop);
  });

  it('honours a case-insensitive static route for HEAD too', () => {
    const router = createRouter();
    router.get('/Health', noop);

    expect(router.match('HEAD', '/health')?.handler).toBe(noop);
    expect(router.match('HEAD', '/health')?.params).toEqual({});
    expect(router.match('HEAD', '/HEALTH')?.handler).toBe(noop);
    expect(router.match('HEAD', '/HEALTH')?.params).toEqual({});
  });
});
