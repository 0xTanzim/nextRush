import { appFetch } from '../_test-fetch';
import { createApp } from '@nextrush/core';
import { HTTP_METHODS } from '@nextrush/http-codec/http';
import { ROUTE_METADATA } from '@nextrush/stage-meta';
import type { Context, RouteEntry } from '@nextrush/types';
import { describe, expect, it, vi } from 'vitest';
import { acceptQuery, createRouter, endpoint } from '@nextrush/router';

function createDispatchContext(overrides: Partial<Context> = {}): Context {
  const headersSent = new Map<string, string>();
  let currentStatus = overrides.status ?? 404;
  let responded = false;

  const ctx = {
    method: 'GET',
    path: '/',
    originalPath: undefined,
    url: '/',
    params: {},
    query: {},
    body: undefined,
    headers: {},
    ip: '127.0.0.1',
    state: {},
    get status(): number {
      return currentStatus;
    },
    set status(val: number) {
      currentStatus = val;
    },
    get responded(): boolean {
      return responded;
    },
    json: vi.fn((data: unknown, statusOrOpts?: number | { status?: number }) => {
      if (typeof statusOrOpts === 'number') {
        currentStatus = statusOrOpts;
      } else if (statusOrOpts?.status !== undefined) {
        currentStatus = statusOrOpts.status;
      } else if (currentStatus === 404) {
        currentStatus = 200;
      }
      ctx.body = data;
      responded = true;
    }),
    send: vi.fn((data: unknown, statusOrOpts?: number | { status?: number }) => {
      if (typeof statusOrOpts === 'number') {
        currentStatus = statusOrOpts;
      } else if (statusOrOpts?.status !== undefined) {
        currentStatus = statusOrOpts.status;
      } else if (currentStatus === 404) {
        currentStatus = 200;
      }
      ctx.body = data;
      responded = true;
    }),
    html: vi.fn(),
    redirect: vi.fn((_url: string, status = 302) => {
      currentStatus = status;
      responded = true;
    }),
    set: vi.fn((field: string, value: string | number | string[]) => {
      headersSent.set(field.toLowerCase(), Array.isArray(value) ? value.join(', ') : String(value));
    }),
    get: vi.fn((field: string) => {
      const incoming = ctx.headers[field.toLowerCase()];
      return Array.isArray(incoming) ? incoming[0] : incoming;
    }),
    next: vi.fn(async () => {}),
    raw: { req: {} as never, res: {} as never },
    _headersSent: headersSent,
    ...overrides,
  } as Context & { _headersSent: Map<string, string> };

  return ctx;
}

describe('HTTP QUERY method (RFC 10008) in @nextrush/router', () => {
  it('exposes router.query() and matches static QUERY routes via match() and routes()', async () => {
    const router = createRouter();
    const calls: string[] = [];

    router.query('/search', (ctx) => {
      calls.push(ctx.path);
      ctx.json({ ok: true }, 200);
    });

    const match = router.match('QUERY', '/search');
    expect(match).not.toBeNull();

    router.route('QUERY', '/dynamic-search', (ctx) => {
      ctx.json({ dynamic: true }, 200);
    });
    expect(router.match('QUERY', '/dynamic-search')).not.toBeNull();

    const routesMw = router.routes();
    const ctx = createDispatchContext({ method: 'QUERY', path: '/search' });
    await routesMw(ctx, async () => {});

    expect(calls).toEqual(['/search']);
    expect(ctx.status).toBe(200);
    expect(ctx.body).toEqual({ ok: true });
  });

  it('dispatches single-param and multi-param QUERY routes through the DOD table (no wildcard fallback)', async () => {
    const router = createRouter();
    router.query('/tenants/:tenantId/search', (ctx) => {
      ctx.json({ tenantId: ctx.params.tenantId }, 200);
    });
    router.query('/:org/projects/:id/query', (ctx) => {
      ctx.json({ org: ctx.params.org, id: ctx.params.id }, 200);
    });

    const routesMw = router.routes();

    const ctx1 = createDispatchContext({ method: 'QUERY', path: '/tenants/acme/search' });
    await routesMw(ctx1, async () => {});
    expect(ctx1.status).toBe(200);
    expect(ctx1.body).toEqual({ tenantId: 'acme' });

    const ctx2 = createDispatchContext({ method: 'QUERY', path: '/nextrush/projects/p-42/query' });
    await routesMw(ctx2, async () => {});
    expect(ctx2.status).toBe(200);
    expect(ctx2.body).toEqual({ org: 'nextrush', id: 'p-42' });
  });

  it('handles wildcard, case-insensitive, and percent-encoded QUERY routes', async () => {
    const router = createRouter();
    router.query('/files/*', (ctx) => {
      ctx.json({ rest: ctx.params['*'] }, 200);
    });
    router.query('/users/:id/search', (ctx) => {
      ctx.json({ id: ctx.params.id }, 200);
    });

    const routesMw = router.routes();

    const wc = createDispatchContext({ method: 'QUERY', path: '/files/a/b/c' });
    await routesMw(wc, async () => {});
    expect(wc.status).toBe(200);
    expect(wc.body).toEqual({ rest: 'a/b/c' });

    const ci = createDispatchContext({ method: 'QUERY', path: '/Users/Alice%20Smith/Search' });
    await routesMw(ci, async () => {});
    expect(ci.status).toBe(200);
    expect(ci.body).toEqual({ id: 'Alice Smith' });
  });

  it('never auto-registers HEAD for QUERY routes and rejects duplicate QUERY registrations', () => {
    const router = createRouter();
    router.query('/search', (ctx) => ctx.json({ ok: true }, 200));

    expect(router.match('HEAD', '/search')).toBeNull();
    expect(() => router.query('/search', (ctx) => ctx.json({ ok: false }, 200))).toThrow(
      /already registered/
    );
  });

  it('includes QUERY in router.all(), router.group(), and router.mount()', async () => {
    const sub = createRouter();
    sub.query('/items', acceptQuery(['application/json']), (ctx) => {
      ctx.json({ sub: true }, 200);
    });

    const root = createRouter();
    root.all('/any', (ctx) => ctx.json({ method: ctx.method }, 200));
    root.group('/v1', (g) => {
      g.query('/search', (ctx) => ctx.json({ grouped: true }, 200));
    });
    root.mount('/sub', sub);

    expect(HTTP_METHODS).toContain('QUERY');
    expect(root.match('QUERY', '/any')).not.toBeNull();
    expect(root.match('QUERY', '/v1/search')).not.toBeNull();

    const mountedMatch = root.match('QUERY', '/sub/items');
    expect(mountedMatch).not.toBeNull();

    const routesMw = root.routes();
    const allowMw = root.allowedMethods();
    const optsCtx = createDispatchContext({ method: 'OPTIONS', path: '/sub/items' }) as Context & {
      _headersSent: Map<string, string>;
    };
    await allowMw(optsCtx, async () => {
      await routesMw(optsCtx, async () => {});
    });
    expect(optsCtx.status).toBe(200);
    expect(optsCtx._headersSent.get('allow')).toContain('QUERY');
    expect(optsCtx._headersSent.get('accept-query')).toBe('application/json');
  });

  it('preserves QUERY on 307/308 redirects and does not intercept QUERY on 301/302/303', () => {
    const router = createRouter();
    router.redirect('/old-307', '/new-307', 307);
    router.redirect('/old-308', '/new-308', 308);
    router.redirect('/old-301', '/new-301', 301);
    router.redirect('/old-302', '/new-302', 302);
    router.redirect('/old-303', '/new-303', 303);

    expect(router.match('QUERY', '/old-307')).not.toBeNull();
    expect(router.match('QUERY', '/old-308')).not.toBeNull();
    expect(router.match('QUERY', '/old-301')).toBeNull();
    expect(router.match('QUERY', '/old-302')).toBeNull();
    expect(router.match('QUERY', '/old-303')).toBeNull();
  });

  it('emits Accept-Query on OPTIONS and 405 via allowedMethods() and merges acceptQuery metadata', async () => {
    const router = createRouter();
    router.query(
      '/search',
      acceptQuery(['application/json', 'application/graphql']),
      endpoint({ acceptQuery: ['application/sql', 'application/json'] }),
      (ctx) => ctx.json({ ok: true }, 200)
    );

    const defs = router.compileRoutes();
    expect(defs[0]?.metadata?.acceptQuery).toEqual([
      'application/json',
      'application/graphql',
      'application/sql',
    ]);

    const routesMw = router.routes();
    const allowMw = router.allowedMethods();

    const optCtx = createDispatchContext({ method: 'OPTIONS', path: '/search' }) as Context & {
      _headersSent: Map<string, string>;
    };
    await allowMw(optCtx, async () => {
      await routesMw(optCtx, async () => {});
    });
    expect(optCtx.status).toBe(200);
    expect(optCtx._headersSent.get('allow')).toBe('QUERY');
    expect(optCtx._headersSent.get('accept-query')).toBe(
      'application/json, application/graphql, application/sql'
    );

    const postCtx = createDispatchContext({ method: 'POST', path: '/search' }) as Context & {
      _headersSent: Map<string, string>;
    };
    await allowMw(postCtx, async () => {
      await routesMw(postCtx, async () => {});
    });
    expect(postCtx.status).toBe(405);
    expect(postCtx._headersSent.get('allow')).toBe('QUERY');
    expect(postCtx._headersSent.get('accept-query')).toBe(
      'application/json, application/graphql, application/sql'
    );
  });

  it('acceptQuery() enforces Content-Type on QUERY with 415 + Accept-Query and rejects empty input', async () => {
    expect(() => acceptQuery([])).toThrow();
    expect(() => acceptQuery(['   '])).toThrow();
    expect(() => acceptQuery(['not-a-media-type'])).toThrow();

    const router = createRouter();
    const mw = acceptQuery(['application/json', 'application/vnd.search+json']);
    expect((mw as unknown as Record<symbol, unknown>)[ROUTE_METADATA]).toEqual({
      acceptQuery: ['application/json', 'application/vnd.search+json'],
    });

    router.query('/search', mw as RouteEntry, (ctx) => {
      ctx.json({ ok: true }, 200);
    });

    const routesMw = router.routes();

    const badCtx = createDispatchContext({
      method: 'QUERY',
      path: '/search',
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    }) as Context & { _headersSent: Map<string, string> };
    await expect(routesMw(badCtx, async () => {})).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_QUERY_MEDIA_TYPE',
      details: { acceptedMediaTypes: ['application/json', 'application/vnd.search+json'] },
    });
    expect(badCtx._headersSent.get('accept-query')).toBe(
      'application/json, application/vnd.search+json'
    );

    const missingCtx = createDispatchContext({
      method: 'QUERY',
      path: '/search',
      headers: {},
    }) as Context & { _headersSent: Map<string, string> };
    await expect(routesMw(missingCtx, async () => {})).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_QUERY_MEDIA_TYPE',
    });
    expect(missingCtx._headersSent.get('accept-query')).toBe(
      'application/json, application/vnd.search+json'
    );

    const goodCtx = createDispatchContext({
      method: 'QUERY',
      path: '/search',
      headers: { 'content-type': 'APPLICATION/JSON; charset=utf-8' },
    }) as Context & { _headersSent: Map<string, string> };
    await routesMw(goodCtx, async () => {});
    expect(goodCtx.status).toBe(200);
    expect(goodCtx._headersSent.get('accept-query')).toBe(
      'application/json, application/vnd.search+json'
    );

    const wildcardRouter = createRouter();
    wildcardRouter.query(
      '/dsl',
      acceptQuery(['application/*']) as RouteEntry,
      (ctx) => ctx.json({ ok: true }, 200)
    );
    const wildcardMw = wildcardRouter.routes();

    const wildcardOk = createDispatchContext({
      method: 'QUERY',
      path: '/dsl',
      headers: { 'content-type': 'application/sql' },
    }) as Context & { _headersSent: Map<string, string> };
    await wildcardMw(wildcardOk, async () => {});
    expect(wildcardOk.status).toBe(200);

    const wildcardReject = createDispatchContext({
      method: 'QUERY',
      path: '/dsl',
      headers: { 'content-type': 'text/plain' },
    }) as Context & { _headersSent: Map<string, string> };
    await expect(wildcardMw(wildcardReject, async () => {})).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_QUERY_MEDIA_TYPE',
    });
    expect(wildcardReject._headersSent.get('accept-query')).toBe('application/*');

    const errorApp = createApp({ router: createRouter() });
    errorApp.setErrorHandler((err, ctx) => {
      const typed = err as Error & { status?: number; code?: string };
      ctx.status = typed.status ?? 500;
      ctx.json({ customErrorHandler: true, code: typed.code, message: typed.message });
    });
    errorApp.query('/err-search', acceptQuery(['application/json']), (ctx) => ctx.json({ ok: true }));
    const appRes = await appFetch(errorApp, 
      new Request('http://localhost/err-search', {
        method: 'QUERY',
        headers: { 'content-type': 'text/plain' },
        body: 'nope',
      })
    );
    expect(appRes.status).toBe(415);
    expect(appRes.headers.get('accept-query')).toBe('application/json');
    expect(await appRes.json()).toMatchObject({
      customErrorHandler: true,
      code: 'UNSUPPORTED_QUERY_MEDIA_TYPE',
    });
  });

  it('isolates 50 concurrent parametric QUERY dispatches with non-monotonic async delays', async () => {
    const router = createRouter();
    router.query('/orgs/:org/search/:bucket', async (ctx) => {
      const delay = (Number(ctx.params.bucket) % 7) * 2;
      await new Promise((r) => setTimeout(r, delay));
      ctx.json({ org: ctx.params.org, bucket: ctx.params.bucket }, 200);
    });

    const routesMw = router.routes();
    const results = await Promise.all(
      Array.from({ length: 50 }, async (_, i) => {
        const ctx = createDispatchContext({
          method: 'QUERY',
          path: `/orgs/org-${i}/search/${i}`,
        });
        await routesMw(ctx, async () => {});
        return { status: ctx.status, body: ctx.body };
      })
    );

    for (let i = 0; i < 50; i++) {
      expect(results[i]).toEqual({
        status: 200,
        body: { org: `org-${i}`, bucket: String(i) },
      });
    }
  });

  it('merges stacked acceptQuery() and endpoint({ acceptQuery }) into one runtime guard (no split-brain 415)', async () => {
    const router = createRouter();
    router.query(
      '/stacked',
      acceptQuery(['application/json']) as RouteEntry,
      acceptQuery(['application/sql']) as RouteEntry,
      endpoint({ acceptQuery: ['application/graphql'] }),
      (ctx) => ctx.json({ matched: ctx.get('content-type') ?? ctx.headers['content-type'] }, 200)
    );

    const routesMw = router.routes();
    for (const ct of ['application/json', 'application/sql', 'application/graphql']) {
      const okCtx = createDispatchContext({
        method: 'QUERY',
        path: '/stacked',
        headers: { 'content-type': ct },
      }) as Context & { _headersSent: Map<string, string> };
      await routesMw(okCtx, async () => {});
      expect(okCtx.status).toBe(200);
      expect(okCtx._headersSent.get('accept-query')).toBe(
        'application/json, application/sql, application/graphql'
      );
    }

    const rejectCtx = createDispatchContext({
      method: 'QUERY',
      path: '/stacked',
      headers: { 'content-type': 'text/plain' },
    }) as Context & { _headersSent: Map<string, string> };
    await expect(routesMw(rejectCtx, async () => {})).rejects.toMatchObject({
      status: 415,
      code: 'UNSUPPORTED_QUERY_MEDIA_TYPE',
    });
    expect(rejectCtx._headersSent.get('accept-query')).toBe(
      'application/json, application/sql, application/graphql'
    );
  });

  it('rejects malformed or header-injection media types in acceptQuery() per RFC 9110', () => {
    expect(() => acceptQuery(['application/json,text/html'])).toThrow(TypeError);
    expect(() => acceptQuery(['*/json'])).toThrow(TypeError);
    expect(() => acceptQuery(['application/json\r\nX-Bad: 1'])).toThrow(TypeError);
    expect(() => acceptQuery(['application/json\x00'])).toThrow(TypeError);
    expect(() => acceptQuery(['text/html<script>'])).toThrow(TypeError);
    expect(() => acceptQuery([123 as unknown as string])).toThrow(TypeError);
  });

  it('reads headers safely without ctx.get and avoids touching ctx.headers when ctx.get exists', async () => {
    const router = createRouter();
    router.query('/minimal', acceptQuery(['application/json']) as RouteEntry, (ctx) =>
      ctx.json({ ok: true }, 200)
    );
    const routesMw = router.routes();

    const minimalCtx = {
      method: 'QUERY',
      path: '/minimal',
      url: '/minimal',
      params: {},
      query: {},
      headers: { 'content-type': 'application/json' },
      body: undefined,
      ip: '127.0.0.1',
      state: {},
      status: 404,
      json: vi.fn((data: unknown, s = 200) => {
        minimalCtx.status = s;
        minimalCtx.body = data;
      }),
      send: vi.fn(),
      html: vi.fn(),
      redirect: vi.fn(),
      set: vi.fn(),
      raw: { req: {} as never, res: {} as never },
    } as unknown as Context;

    await routesMw(minimalCtx, async () => {});
    expect(minimalCtx.status).toBe(200);

    const headersGetter = vi.fn(() => ({ 'content-type': 'application/json' }));
    const lazyCtx = createDispatchContext({
      method: 'QUERY',
      path: '/minimal',
      get: vi.fn((field: string) => (field.toLowerCase() === 'content-type' ? 'application/json' : undefined)),
    });
    Object.defineProperty(lazyCtx, 'headers', { get: headersGetter });
    await routesMw(lazyCtx, async () => {});
    expect(lazyCtx.status).toBe(200);
    expect(headersGetter).not.toHaveBeenCalled();
  });

  it('supports allowEmptyBody option on acceptQuery() (Fastify #6832 parity)', async () => {
    const router = createRouter();
    router.query(
      '/optional-body',
      acceptQuery(['application/json'], { allowEmptyBody: true }) as RouteEntry,
      (ctx) => ctx.json({ empty: true }, 200)
    );
    const routesMw = router.routes();

    const emptyCtx = createDispatchContext({
      method: 'QUERY',
      path: '/optional-body',
      headers: {},
    }) as Context & { _headersSent: Map<string, string> };
    await routesMw(emptyCtx, async () => {});
    expect(emptyCtx.status).toBe(200);
    expect(emptyCtx._headersSent.get('accept-query')).toBe('application/json');

    const zeroLenCtx = createDispatchContext({
      method: 'QUERY',
      path: '/optional-body',
      headers: { 'content-length': '0' },
    });
    await routesMw(zeroLenCtx, async () => {});
    expect(zeroLenCtx.status).toBe(200);

    const nonEmptyNoCt = createDispatchContext({
      method: 'QUERY',
      path: '/optional-body',
      headers: { 'content-length': '12' },
    });
    await expect(routesMw(nonEmptyNoCt, async () => {})).rejects.toMatchObject({ status: 415 });

    const chunkedNoCt = createDispatchContext({
      method: 'QUERY',
      path: '/optional-body',
      headers: { 'transfer-encoding': 'chunked' },
    });
    await expect(routesMw(chunkedNoCt, async () => {})).rejects.toMatchObject({ status: 415 });

    const wrongCt = createDispatchContext({
      method: 'QUERY',
      path: '/optional-body',
      headers: { 'content-type': 'text/plain' },
    });
    await expect(routesMw(wrongCt, async () => {})).rejects.toMatchObject({ status: 415 });
  });

  it('supports parametric OPTIONS/405 Accept-Query, mounted sub-router 415, and typed group acceptQuery/endpoint', async () => {
    const sub = createRouter();
    sub.query(
      '/tenants/:tenantId/items',
      acceptQuery(['application/json']) as RouteEntry,
      (ctx) => ctx.json({ tenantId: ctx.params.tenantId }, 200)
    );

    const root = createRouter();
    root.mount('/sub', sub);
    root.group('/v2', (g) => {
      g.query(
        '/search',
        acceptQuery(['application/sql']),
        endpoint({ summary: 'SQL query' }),
        (ctx) => ctx.json({ v2: true }, 200)
      );
    });

    const routesMw = root.routes();
    const allowMw = root.allowedMethods();

    const optCtx = createDispatchContext({
      method: 'OPTIONS',
      path: '/sub/tenants/acme/items',
    }) as Context & { _headersSent: Map<string, string> };
    await allowMw(optCtx, async () => {
      await routesMw(optCtx, async () => {});
    });
    expect(optCtx.status).toBe(200);
    expect(optCtx._headersSent.get('allow')).toContain('QUERY');
    expect(optCtx._headersSent.get('accept-query')).toBe('application/json');

    const delCtx = createDispatchContext({
      method: 'DELETE',
      path: '/sub/tenants/acme/items',
    }) as Context & { _headersSent: Map<string, string> };
    await allowMw(delCtx, async () => {
      await routesMw(delCtx, async () => {});
    });
    expect(delCtx.status).toBe(405);
    expect(delCtx._headersSent.get('allow')).toContain('QUERY');
    expect(delCtx._headersSent.get('accept-query')).toBe('application/json');

    const badSubCtx = createDispatchContext({
      method: 'QUERY',
      path: '/sub/tenants/acme/items',
      headers: { 'content-type': 'text/plain' },
    }) as Context & { _headersSent: Map<string, string> };
    await expect(routesMw(badSubCtx, async () => {})).rejects.toMatchObject({ status: 415 });
    expect(badSubCtx._headersSent.get('accept-query')).toBe('application/json');

    const groupOkCtx = createDispatchContext({
      method: 'QUERY',
      path: '/v2/search',
      headers: { 'content-type': 'application/sql' },
    });
    await routesMw(groupOkCtx, async () => {});
    expect(groupOkCtx.status).toBe(200);

    const groupDef = root.compileRoutes().find((r) => r.pattern === '/v2/search' && r.method === 'QUERY');
    expect(groupDef?.metadata?.summary).toBe('SQL query');
    expect(groupDef?.metadata?.acceptQuery).toEqual(['application/sql']);
  });
});
